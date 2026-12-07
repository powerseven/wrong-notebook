/**
 * CEN 数据的生命周期清理（fork 自有）。
 * CenTrace / CenRelation 没有外键，删除错题、用户、标签时必须由服务层显式清理；
 * 所有函数都在调用方传入的客户端上运行：传入事务即复用该事务，绝不开启嵌套事务。
 */
import "server-only";

import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";

/** 既接受全局客户端，也接受调用方事务客户端 */
type CenDb = Prisma.TransactionClient | PrismaClient;

/** 删除指定用户、指定错题的链路 */
export async function deleteCenTracesForErrorItems(userId: string, errorItemIds: string[], tx: CenDb = prisma): Promise<number> {
    if (errorItemIds.length === 0) return 0;
    const result = await tx.cenTrace.deleteMany({ where: { userId, errorItemId: { in: errorItemIds } } });
    return result.count;
}

/**
 * 删除若干已授权错题的全部链路。
 * 共享错题本的链路可能由不同成员创建，因此先查出实际 userId，再逐个走带 userId 的删除。
 */
export async function deleteCenTracesForAuthorizedErrorItems(errorItemIds: string[], tx: CenDb = prisma): Promise<number> {
    if (errorItemIds.length === 0) return 0;
    const owners = await tx.cenTrace.findMany({
        where: { errorItemId: { in: errorItemIds } },
        select: { userId: true },
        distinct: ["userId"],
    });
    let count = 0;
    for (const owner of owners) {
        count += await deleteCenTracesForErrorItems(owner.userId, errorItemIds, tx);
    }
    return count;
}

/** 删除指定用户的全部链路 */
export async function deleteCenTracesForUser(userId: string, tx: CenDb = prisma): Promise<number> {
    const result = await tx.cenTrace.deleteMany({ where: { userId } });
    return result.count;
}

/** 删除指定用户中端点为给定标签的关系（CEN 标签删除时调用） */
export async function deleteCenRelationsForTags(userId: string, tagIds: string[], tx: CenDb = prisma): Promise<number> {
    if (tagIds.length === 0) return 0;
    const result = await tx.cenRelation.deleteMany({
        where: { userId, OR: [{ fromTagId: { in: tagIds } }, { toTagId: { in: tagIds } }] },
    });
    return result.count;
}

/** 删除指定用户的全部关系 */
export async function deleteCenRelationsForUser(userId: string, tx: CenDb = prisma): Promise<number> {
    const result = await tx.cenRelation.deleteMany({ where: { userId } });
    return result.count;
}

/** 用户注销/管理员删除用户时的组合清理 */
export async function deleteCenDataForUser(userId: string, tx: CenDb = prisma): Promise<{ traces: number; relations: number }> {
    const traces = await deleteCenTracesForUser(userId, tx);
    const relations = await deleteCenRelationsForUser(userId, tx);
    return { traces, relations };
}

/** 系统重置：清空全部 CEN 数据 */
export async function deleteAllCenData(tx: CenDb = prisma): Promise<{ traces: number; relations: number }> {
    const traces = await tx.cenTrace.deleteMany({});
    const relations = await tx.cenRelation.deleteMany({});
    return { traces: traces.count, relations: relations.count };
}
