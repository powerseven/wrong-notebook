/** CEN 知识点标签的服务层：只允许 tagSet='cen' 的用户自定义标签，统计关系与链路引用次数。 */
import "server-only";

import { prisma } from "@/lib/prisma";
import { z } from "zod";
import { cenChainNodeSchema, createCenTagSchema, updateCenTagSchema } from "./schemas";
import type { CreateCenTagInput, UpdateCenTagInput } from "./schemas";
import { CEN_TAG_SET, MAX_CEN_CHAIN_NODES } from "./types";
import type { CenTagDto } from "./types";
import { CenValidationError, isUniqueConstraintError } from "./errors";

const MAX_COUNT_TRACES = 5000;
const tagIdSchema = z.string().trim().min(1).max(200);

async function usageCounts(userIds: string[], cenSet: string): Promise<Map<string, { relationCount: number; traceCount: number }>> {
    const counts = new Map<string, { relationCount: number; traceCount: number }>();
    const ensure = (id: string) => {
        let entry = counts.get(id);
        if (!entry) {
            entry = { relationCount: 0, traceCount: 0 };
            counts.set(id, entry);
        }
        return entry;
    };

    const userFilter = userIds.length === 1 ? userIds[0] : { in: userIds };
    const [outgoing, incoming, traces] = await Promise.all([
        prisma.cenRelation.groupBy({
            by: ["fromTagId"],
            where: { userId: userFilter, cenSet },
            _count: { _all: true },
        }),
        prisma.cenRelation.groupBy({
            by: ["toTagId"],
            where: { userId: userFilter, cenSet },
            _count: { _all: true },
        }),
        prisma.cenTrace.findMany({
            where: { userId: userFilter, cenSet },
            select: { chain: true },
            take: MAX_COUNT_TRACES,
        }),
    ]);
    for (const row of outgoing) ensure(row.fromTagId).relationCount += row._count._all;
    for (const row of incoming) ensure(row.toTagId).relationCount += row._count._all;
    for (const row of traces) {
        try {
            const parsed = z.array(cenChainNodeSchema).max(MAX_CEN_CHAIN_NODES).safeParse(JSON.parse(row.chain));
            if (!parsed.success) continue;
            for (const node of parsed.data) if (node.tagId) ensure(node.tagId).traceCount += 1;
        } catch {
            // 手工写坏的历史 chain 不影响其它标签统计
        }
    }
    return counts;
}

function toDto(
    row: { id: string; name: string; subject: string },
    usage: { relationCount: number; traceCount: number } | undefined,
): CenTagDto {
    const relationCount = usage?.relationCount ?? 0;
    const traceCount = usage?.traceCount ?? 0;
    return { id: row.id, name: row.name, subject: row.subject, relationCount, traceCount, count: relationCount + traceCount };
}

/** 列出 CEN 标签并附带使用次数；notebookId 场景由路由传入当前用户与共享所有者 */
export async function listCenTags(
    userId: string,
    options: { cenSet?: string; userIds?: string[] } = {},
): Promise<CenTagDto[]> {
    const cenSet = options.cenSet ?? CEN_TAG_SET;
    const userIds = options.userIds ?? [userId];
    const userFilter = userIds.length === 1 ? userIds[0] : { in: userIds };
    const [rows, usage] = await Promise.all([
        prisma.knowledgeTag.findMany({
            where: { tagSet: cenSet, userId: userFilter },
            select: { id: true, name: true, subject: true },
            orderBy: [{ name: "asc" }, { id: "asc" }],
            take: 1000,
        }),
        usageCounts(userIds, cenSet),
    ]);
    return rows.map((row) => toDto(row, usage.get(row.id)));
}

/** 按名字幂等创建 CEN 标签；重名（同用户/体系/学科/根节点）直接返回原标签 */
export async function createCenTag(userId: string, input: CreateCenTagInput): Promise<CenTagDto> {
    const parsed = createCenTagSchema.parse(input);
    const cenSet = parsed.cenSet ?? CEN_TAG_SET;
    const where = {
        name: parsed.name,
        subject: parsed.subject,
        userId,
        tagSet: cenSet,
        parentId: null,
    };
    const existing = await prisma.knowledgeTag.findFirst({ where });
    if (existing) {
        const usage = await usageCounts([userId], cenSet);
        return toDto(existing, usage.get(existing.id));
    }

    try {
        const created = await prisma.knowledgeTag.create({
            data: { ...where, isSystem: false, order: 0 },
        });
        return toDto(created, undefined);
    } catch (error) {
        if (!isUniqueConstraintError(error)) throw error;
        const raced = await prisma.knowledgeTag.findFirstOrThrow({ where });
        return toDto(raced, undefined);
    }
}

/** 重命名 CEN 标签；不存在的标签返回 null，重名冲突返回 400 */
export async function updateCenTag(userId: string, id: string, input: UpdateCenTagInput): Promise<CenTagDto | null> {
    const parsed = updateCenTagSchema.parse(input);
    const existing = await prisma.knowledgeTag.findFirst({
        where: { id, userId, tagSet: CEN_TAG_SET, isSystem: false },
    });
    if (!existing) return null;

    try {
        const updated = await prisma.knowledgeTag.update({ where: { id }, data: { name: parsed.name } });
        const usage = await usageCounts([userId], CEN_TAG_SET);
        return toDto(updated, usage.get(id));
    } catch (error) {
        if (!isUniqueConstraintError(error)) throw error;
        throw new CenValidationError("CEN tag name already exists");
    }
}

/** 删除 CEN 标签并清理关系与链路绑定；只处理当前用户自己的标签 */
export async function deleteCenTag(userId: string, id: string): Promise<boolean> {
    if (!tagIdSchema.safeParse(id).success) return false;
    return prisma.$transaction(async (tx) => {
        const existing = await tx.knowledgeTag.findFirst({
            where: { id, userId, tagSet: CEN_TAG_SET, isSystem: false },
            select: { id: true },
        });
        if (!existing) return false;

        await tx.cenRelation.deleteMany({
            where: {
                userId,
                cenSet: CEN_TAG_SET,
                OR: [{ fromTagId: id }, { toTagId: id }],
            },
        });
        // 只清掉被删标签的绑定，节点文本与手工编辑内容保持原样（version 不变）
        const traces = await tx.cenTrace.findMany({
            where: { userId, cenSet: CEN_TAG_SET },
            select: { id: true, chain: true },
            take: MAX_COUNT_TRACES,
        });
        for (const trace of traces) {
            try {
                const parsed = z.array(cenChainNodeSchema).max(MAX_CEN_CHAIN_NODES).safeParse(JSON.parse(trace.chain));
                if (!parsed.success) continue;
                const chain = parsed.data.map((node) => (node.tagId === id ? { ...node, tagId: undefined } : node));
                if (chain.some((node, index) => node.tagId !== parsed.data[index].tagId)) {
                    await tx.cenTrace.update({ where: { id: trace.id }, data: { chain: JSON.stringify(chain) } });
                }
            } catch {
                // 坏数据原样保留，不阻断删除
            }
        }
        await tx.knowledgeTag.delete({ where: { id } });
        return true;
    });
}
