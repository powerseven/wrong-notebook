/** CEN 链路的服务层：按错题本共享关系判定访问权限，API 路由只做 HTTP 适配。 */
import "server-only";

import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { canReadCenErrorItem, canWriteCenErrorItem, getCenReadableErrorItemIds } from "./access";
import { cenChainNodeSchema, createCenTraceSchema, updateCenTraceSchema } from "./schemas";
import type { CreateCenTraceInput, UpdateCenTraceInput } from "./schemas";
import { CEN_TAG_SET, MAX_CEN_CHAIN_NODES } from "./types";
import type { CenChainNode, CenTraceDto } from "./types";
import { CenForbiddenError, CenNotFoundError, CenValidationError, CenVersionConflictError, isUniqueConstraintError } from "./errors";

export type { CreateCenTraceInput, UpdateCenTraceInput };

const MAX_LIST_TRACES = 500;

type TraceRow = {
    id: string;
    userId: string;
    errorItemId: string;
    cenSet: string;
    chain: string;
    version: number;
    createdAt: Date;
    updatedAt: Date;
};

/** 解析库内链路 JSON；历史手工坏数据返回空链，不向上抛异常 */
export function parseCenChainJson(raw: string): CenChainNode[] {
    try {
        const parsed = z.array(cenChainNodeSchema).max(MAX_CEN_CHAIN_NODES).safeParse(JSON.parse(raw));
        return parsed.success ? parsed.data : [];
    } catch {
        return [];
    }
}

/** 链节点只能绑定链路所有者本人的 CEN 标签，避免跨用户探测/悬挂 ID */
function boundTagIds(chain: readonly CenChainNode[]): string[] {
    return [...new Set(chain.map((node) => node.tagId).filter((id): id is string => Boolean(id)))];
}

function toDto(row: TraceRow): CenTraceDto {
    const chain = parseCenChainJson(row.chain);
    return {
        id: row.id,
        userId: row.userId,
        errorItemId: row.errorItemId,
        cenSet: row.cenSet,
        chain,
        version: row.version,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    };
}

/** 读取详情前校验链路所属错题的可读性；无权限按不存在处理，避免探测他人 CEN 数据 */
async function findReadableTrace(userId: string, id: string): Promise<TraceRow> {
    const row = await prisma.cenTrace.findUnique({ where: { id } });
    if (!row || !(await canReadCenErrorItem(userId, row.errorItemId))) throw new CenNotFoundError();
    return row;
}

/** 修改链路要求错题本所有者或 edit 角色；read 成员只见不可改 */
async function findWritableTrace(userId: string, id: string): Promise<TraceRow> {
    const row = await findReadableTrace(userId, id);
    if (!(await canWriteCenErrorItem(userId, row.errorItemId))) {
        throw new CenForbiddenError("Only notebook owners and editors can modify CEN traces");
    }
    return row;
}

export async function listCenTraces(userId: string, filters: { errorItemId?: string; cenSet?: string } = {}): Promise<CenTraceDto[]> {
    // 共享错题本中由其他成员创建的链路同样可见；仅看 userId 会漏掉这些题
    const readableIds = await getCenReadableErrorItemIds(userId);
    if (readableIds.length === 0) return [];
    const rows = await prisma.cenTrace.findMany({
        where: {
            errorItemId: { in: readableIds },
            ...(filters.errorItemId ? { errorItemId: filters.errorItemId } : {}),
            ...(filters.cenSet ? { cenSet: filters.cenSet } : {}),
        },
        orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
        take: MAX_LIST_TRACES,
    });
    return rows.map(toDto);
}

export async function getCenTrace(userId: string, id: string): Promise<CenTraceDto> {
    return toDto(await findReadableTrace(userId, id));
}

/**
 * 为可写的错题创建链路。同一 (userId, errorItemId, cenSet) 已存在时返回原链路且不改动内容，
 * 避免保存重复题时覆盖用户手工编辑过的根因链。
 */
export async function createCenTrace(userId: string, input: CreateCenTraceInput): Promise<{ trace: CenTraceDto; created: boolean }> {
    const parsed = createCenTraceSchema.parse(input);
    if (!(await canWriteCenErrorItem(userId, parsed.errorItemId))) throw new CenNotFoundError("Error item not found");

    const cenSet = parsed.cenSet ?? CEN_TAG_SET;
    const tagIds = boundTagIds(parsed.chain);
    if (tagIds.length > 0 && (await prisma.knowledgeTag.count({ where: { id: { in: tagIds }, userId, tagSet: CEN_TAG_SET } })) !== tagIds.length) {
        throw new CenValidationError("CEN tag binding must reference an owned CEN tag");
    }
    const where = { userId_errorItemId_cenSet: { userId, errorItemId: parsed.errorItemId, cenSet } };
    const existing = await prisma.cenTrace.findUnique({ where });
    if (existing) return { trace: toDto(existing), created: false };

    try {
        const row = await prisma.cenTrace.create({
            data: {
                userId,
                errorItemId: parsed.errorItemId,
                cenSet,
                chain: JSON.stringify(parsed.chain),
                version: 1,
            },
        });
        return { trace: toDto(row), created: true };
    } catch (error) {
        // 并发创建撞唯一约束时返回已落库的链路，不把 P2002 泄漏成 500
        if (!isUniqueConstraintError(error)) throw error;
        const raced = await prisma.cenTrace.findUniqueOrThrow({ where });
        return { trace: toDto(raced), created: false };
    }
}

export async function updateCenTrace(userId: string, id: string, input: UpdateCenTraceInput): Promise<CenTraceDto> {
    const parsed = updateCenTraceSchema.parse(input);
    await findWritableTrace(userId, id);
    const row = await prisma.$transaction(async (tx) => {
        const existing = await tx.cenTrace.findUnique({ where: { id } });
        if (!existing) throw new CenNotFoundError();
        if (existing.version !== parsed.version) throw new CenVersionConflictError(existing.version);
        const tagIds = boundTagIds(parsed.chain);
        if (tagIds.length > 0 && (await tx.knowledgeTag.count({ where: { id: { in: tagIds }, userId: existing.userId, tagSet: CEN_TAG_SET } })) !== tagIds.length) {
            throw new CenValidationError("CEN tag binding must reference an owned CEN tag");
        }
        return tx.cenTrace.update({
            where: { id },
            data: { chain: JSON.stringify(parsed.chain), version: { increment: 1 } },
        });
    });
    return toDto(row);
}

export async function deleteCenTrace(userId: string, id: string): Promise<boolean> {
    await findWritableTrace(userId, id);
    const result = await prisma.cenTrace.deleteMany({ where: { id } });
    return result.count > 0;
}
