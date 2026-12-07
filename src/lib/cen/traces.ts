/** CEN 链路的服务层：所有查询强制按 userId 过滤，API 路由只做 HTTP 适配。 */
import "server-only";

import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { cenChainNodeSchema, createCenTraceSchema, updateCenTraceSchema } from "./schemas";
import type { CreateCenTraceInput, UpdateCenTraceInput } from "./schemas";
import { CEN_TAG_SET, MAX_CEN_CHAIN_NODES } from "./types";
import type { CenTraceDto } from "./types";
import { CenNotFoundError, CenVersionConflictError } from "./errors";

export type { CreateCenTraceInput, UpdateCenTraceInput };

const MAX_LIST_TRACES = 500;

function deserializeChain(raw: string) {
    const parsed = z.array(cenChainNodeSchema).max(MAX_CEN_CHAIN_NODES).safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : [];
}

function toDto(row: {
    id: string;
    userId: string;
    errorItemId: string;
    cenSet: string;
    chain: string;
    version: number;
    createdAt: Date;
    updatedAt: Date;
}): CenTraceDto {
    let chain: CenTraceDto["chain"] = [];
    try {
        chain = deserializeChain(row.chain);
    } catch {
        // 手工写坏的历史数据不阻断列表
    }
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

export async function listCenTraces(userId: string, filters: { errorItemId?: string; cenSet?: string } = {}): Promise<CenTraceDto[]> {
    const rows = await prisma.cenTrace.findMany({
        where: {
            userId,
            ...(filters.errorItemId ? { errorItemId: filters.errorItemId } : {}),
            ...(filters.cenSet ? { cenSet: filters.cenSet } : {}),
        },
        orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
        take: MAX_LIST_TRACES,
    });
    return rows.map(toDto);
}

export async function getCenTrace(userId: string, id: string): Promise<CenTraceDto> {
    const row = await prisma.cenTrace.findFirst({ where: { id, userId } });
    if (!row) throw new CenNotFoundError();
    return toDto(row);
}

/** 创建前确认错题属于当前用户；没有外键时由服务层承担归属校验 */
export async function createCenTrace(userId: string, input: CreateCenTraceInput): Promise<CenTraceDto> {
    const parsed = createCenTraceSchema.parse(input);
    const owned = await prisma.errorItem.findFirst({ where: { id: parsed.errorItemId, userId }, select: { id: true } });
    if (!owned) throw new CenNotFoundError("Error item not found");

    const row = await prisma.cenTrace.create({
        data: {
            userId,
            errorItemId: parsed.errorItemId,
            cenSet: parsed.cenSet ?? CEN_TAG_SET,
            chain: JSON.stringify(parsed.chain),
            version: 1,
        },
    });
    return toDto(row);
}

export async function updateCenTrace(userId: string, id: string, input: UpdateCenTraceInput): Promise<CenTraceDto> {
    const parsed = updateCenTraceSchema.parse(input);
    const row = await prisma.$transaction(async (tx) => {
        const existing = await tx.cenTrace.findFirst({ where: { id, userId } });
        if (!existing) throw new CenNotFoundError();
        if (existing.version !== parsed.version) throw new CenVersionConflictError(existing.version);
        return tx.cenTrace.update({
            where: { id },
            data: { chain: JSON.stringify(parsed.chain), version: { increment: 1 } },
        });
    });
    return toDto(row);
}

export async function deleteCenTrace(userId: string, id: string): Promise<boolean> {
    const result = await prisma.cenTrace.deleteMany({ where: { id, userId } });
    return result.count > 0;
}
