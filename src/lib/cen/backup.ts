/**
 * CEN 数据的导出辅助清洗与事务内导入（fork 自有）。
 * 导出在 src/app/api/export/route.ts 中直接读表；导入由上游 import-writer 在既有事务内调用本模块，
 * 以便使用 errorItemIdMap / tagIdMap 完成旧 ID → 新 ID 的映射。
 */
import "server-only";

import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { MAX_BACKUP_CEN_CHAIN_LENGTH, MAX_BACKUP_CEN_RELATIONS, MAX_BACKUP_CEN_TRACES } from "./backup-types";
import type { ImportedBackupCenRelation, ImportedBackupCenTrace } from "./backup-types";
import { cenChainNodeSchema, cenRelationKindSchema } from "./schemas";
import { CEN_TAG_SET } from "./types";

const backupIdSchema = z.string().trim().min(1).max(200);

const backupTraceSchema = z.object({
    id: backupIdSchema,
    userId: backupIdSchema,
    errorItemId: backupIdSchema,
    cenSet: z.string().trim().min(1).max(40),
    chain: z.string().max(MAX_BACKUP_CEN_CHAIN_LENGTH),
    version: z.number().int().min(1),
    createdAt: z.string(),
    updatedAt: z.string(),
}).passthrough();

const backupRelationSchema = z.object({
    id: backupIdSchema,
    userId: backupIdSchema,
    cenSet: z.string().trim().min(1).max(40),
    fromTagId: backupIdSchema,
    toTagId: backupIdSchema,
    kind: cenRelationKindSchema,
    createdAt: z.string(),
}).passthrough();

function limitedArray<T>(raw: unknown, schema: z.ZodType<T>, max: number): T[] {
    if (!Array.isArray(raw)) return [];
    const result: T[] = [];
    for (const item of raw.slice(0, max)) {
        const parsed = schema.safeParse(item);
        if (parsed.success) result.push(parsed.data);
    }
    return result;
}

/**
 * 在导入事务开始前原地清洗 CEN 数组：非法行与超长链直接丢弃。
 * 旧版备份没有这两个字段时按空数组处理，不影响其它数据导入。
 */
export function prepareCenBackupForImport(data: { cenTraces?: unknown; cenRelations?: unknown }): void {
    data.cenTraces = limitedArray(data.cenTraces, backupTraceSchema, MAX_BACKUP_CEN_TRACES) as unknown as ImportedBackupCenTrace[];
    data.cenRelations = limitedArray(data.cenRelations, backupRelationSchema, MAX_BACKUP_CEN_RELATIONS) as unknown as ImportedBackupCenRelation[];
}

export interface CenBackupImportContext {
    tx: Prisma.TransactionClient;
    /** 当前登录用户 */
    userId: string;
    /** 管理员全量导入时保留原用户 ID */
    importAll: boolean;
    errorItemIdMap: ReadonlyMap<string, string>;
    tagIdMap: ReadonlyMap<string, string>;
    systemTagIdMap: ReadonlyMap<string, string>;
    cenTraces: readonly ImportedBackupCenTrace[] | undefined;
    cenRelations: readonly ImportedBackupCenRelation[] | undefined;
}

function parseChain(
    raw: string,
    tagIdMap: ReadonlyMap<string, string>,
    systemTagIdMap: ReadonlyMap<string, string>,
): string | null {
    try {
        const parsed = z.array(cenChainNodeSchema).max(20).safeParse(JSON.parse(raw));
        if (!parsed.success) return null;
        // 节点 tagId 是用户标签 ID：导入时跟随 customTags 一起重映射；映射不到则退化为纯文本节点
        const chain = parsed.data.map((node) => {
            if (!node.tagId) return node;
            const mapped = tagIdMap.get(node.tagId) ?? systemTagIdMap.get(node.tagId);
            return mapped ? { ...node, tagId: mapped } : { ...node, tagId: undefined };
        });
        return JSON.stringify(chain);
    } catch {
        return null;
    }
}

function safeDate(raw: string): Date | undefined {
    const date = new Date(raw);
    return Number.isNaN(date.getTime()) ? undefined : date;
}

/** 在调用方的事务内写入 CEN 行；重复导入按唯一键 upsert，返回两种行数 */
export async function importCenBackup(ctx: CenBackupImportContext): Promise<{ traces: number; relations: number }> {
    const targetUserId = (oldUserId: string): string => (ctx.importAll ? oldUserId : ctx.userId);
    let traces = 0;
    let relations = 0;

    for (const row of ctx.cenTraces ?? []) {
        // 重复题映射到原题的新 ID；映射不到的题（如备份被裁剪）跳过，避免产生孤儿链
        const errorItemId = ctx.errorItemIdMap.get(row.errorItemId);
        if (!errorItemId) continue;
        const chain = parseChain(row.chain, ctx.tagIdMap, ctx.systemTagIdMap);
        if (!chain) continue;
        const userId = targetUserId(row.userId);
        const where = {
            userId_errorItemId_cenSet: { userId, errorItemId, cenSet: row.cenSet || CEN_TAG_SET },
        };
        await ctx.tx.cenTrace.upsert({
            where,
            create: {
                userId,
                errorItemId,
                cenSet: row.cenSet || CEN_TAG_SET,
                chain,
                version: row.version,
                ...(safeDate(row.createdAt) ? { createdAt: safeDate(row.createdAt)! } : {}),
                updatedAt: safeDate(row.updatedAt) ?? new Date(),
            },
            update: {
                chain,
                version: row.version,
                updatedAt: safeDate(row.updatedAt) ?? new Date(),
            },
        });
        traces += 1;
    }

    for (const row of ctx.cenRelations ?? []) {
        const fromTagId = ctx.tagIdMap.get(row.fromTagId) ?? ctx.systemTagIdMap.get(row.fromTagId);
        const toTagId = ctx.tagIdMap.get(row.toTagId) ?? ctx.systemTagIdMap.get(row.toTagId);
        // CEN 标签是用户自定义标签，必须能在 tagIdMap 中找到；系统标签映射仅为兼容历史数据
        if (!fromTagId || !toTagId || fromTagId === toTagId) continue;
        await ctx.tx.cenRelation.upsert({
            where: {
                userId_cenSet_fromTagId_toTagId_kind: {
                    userId: targetUserId(row.userId),
                    cenSet: row.cenSet || CEN_TAG_SET,
                    fromTagId,
                    toTagId,
                    kind: row.kind,
                },
            },
            create: {
                userId: targetUserId(row.userId),
                cenSet: row.cenSet || CEN_TAG_SET,
                fromTagId,
                toTagId,
                kind: row.kind,
                ...(safeDate(row.createdAt) ? { createdAt: safeDate(row.createdAt)! } : {}),
            },
            update: {},
        });
        relations += 1;
    }

    return { traces, relations };
}
