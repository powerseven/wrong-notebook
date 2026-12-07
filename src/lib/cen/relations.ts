/** CEN 关系的服务层：端点标签必须属于当前用户的 tagSet='cen'，否则拒绝。 */
import "server-only";

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { createCenRelationSchema } from "./schemas";
import type { CreateCenRelationInput } from "./schemas";
import { CEN_TAG_SET } from "./types";
import type { CenRelationDto } from "./types";
import { CenNotFoundError, CenValidationError } from "./errors";

const MAX_LIST_RELATIONS = 1000;

function toDto(row: {
    id: string;
    userId: string;
    cenSet: string;
    fromTagId: string;
    toTagId: string;
    kind: string;
    createdAt: Date;
}): CenRelationDto {
    return {
        id: row.id,
        userId: row.userId,
        cenSet: row.cenSet,
        fromTagId: row.fromTagId,
        toTagId: row.toTagId,
        kind: row.kind === "prerequisite" ? "prerequisite" : "root-cause",
        createdAt: row.createdAt.toISOString(),
    };
}

export async function listCenRelations(
    userId: string,
    filters: { cenSet?: string; kind?: "root-cause" | "prerequisite"; tagId?: string; userIds?: string[] } = {},
): Promise<CenRelationDto[]> {
    // 默认只读自己的关系；传入 notebookId 时才由路由加入当前用户可访问的共享错题本所有者
    const userIds = filters.userIds ?? [userId];
    const rows = await prisma.cenRelation.findMany({
        where: {
            userId: userIds.length === 1 ? userIds[0] : { in: userIds },
            ...(filters.cenSet ? { cenSet: filters.cenSet } : {}),
            ...(filters.kind ? { kind: filters.kind } : {}),
            ...(filters.tagId ? { OR: [{ fromTagId: filters.tagId }, { toTagId: filters.tagId }] } : {}),
        },
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        take: MAX_LIST_RELATIONS,
    });
    return rows.map(toDto);
}

/** 在调用方事务内复用「按名字找或建 CEN 标签」逻辑，供关系创建与题目保存钩子共用 */
export async function ensureCenTagInTx(
    tx: Prisma.TransactionClient,
    userId: string,
    name: string,
    options: { subject?: string; cenSet?: string } = {},
): Promise<string> {
    const label = name.trim();
    if (!label) throw new CenValidationError("CEN tag name required");
    const subject = options.subject?.trim() || "cen";
    const cenSet = options.cenSet ?? CEN_TAG_SET;
    const existing = await tx.knowledgeTag.findFirst({
        where: { name: label, subject, userId, tagSet: cenSet, parentId: null },
    });
    if (existing) return existing.id;
    const created = await tx.knowledgeTag.create({
        data: { name: label, subject, userId, tagSet: cenSet, parentId: null, isSystem: false, order: 0 },
    });
    return created.id;
}

/**
 * 在调用方事务内创建/幂等获取一条 CEN 关系。
 * 题目保存钩子在错题事务内调用本函数；独立 API 则通过下方的 createCenRelation 包裹自己的事务。
 */
export async function createCenRelationInTx(
    tx: Prisma.TransactionClient,
    userId: string,
    input: CreateCenRelationInput,
): Promise<CenRelationDto> {
    const parsed = createCenRelationSchema.parse(input);
    const cenSet = parsed.cenSet ?? CEN_TAG_SET;
    if (parsed.fromTagId && parsed.toTagId && parsed.fromTagId === parsed.toTagId) {
        throw new CenValidationError("from/to must differ");
    }

    const findOrCreate = async (id: string | undefined, label: string | undefined): Promise<string> => {
        if (id) {
            const existing = await tx.knowledgeTag.findFirst({ where: { id, userId, tagSet: cenSet } });
            if (!existing) throw new CenNotFoundError("CEN tag not found");
            return id;
        }
        return ensureCenTagInTx(tx, userId, label!, { subject: parsed.subject, cenSet });
    };

    const fromTagId = await findOrCreate(parsed.fromTagId, parsed.fromLabel);
    const toTagId = await findOrCreate(parsed.toTagId, parsed.toLabel);
    if (fromTagId === toTagId) throw new CenValidationError("from/to must differ");
    const row = await tx.cenRelation.upsert({
        where: {
            userId_cenSet_fromTagId_toTagId_kind: { userId, cenSet, fromTagId, toTagId, kind: parsed.kind },
        },
        create: { userId, cenSet, fromTagId, toTagId, kind: parsed.kind },
        update: {},
    });
    return toDto(row);
}

export async function createCenRelation(userId: string, input: CreateCenRelationInput): Promise<CenRelationDto> {
    return prisma.$transaction((tx) => createCenRelationInTx(tx, userId, input));
}

export async function deleteCenRelation(userId: string, id: string): Promise<boolean> {
    const result = await prisma.cenRelation.deleteMany({ where: { id, userId } });
    return result.count > 0;
}
