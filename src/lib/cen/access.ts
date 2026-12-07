/**
 * CEN 数据的错题本访问判定（fork 自有）。
 * CEN 行没有外键，不能靠 userId 判断可见性：以错题本共享关系为准，
 * 自有 + 已接受共享的错题本都可读取，写入需要 owner / edit 角色。
 */
import "server-only";

import { prisma } from "@/lib/prisma";
import {
    accessibleErrorItemWhere,
    canWriteNotebook,
    getErrorItemRole,
    getNotebookAccessSets,
    getNotebookRole,
} from "@/lib/notebook-access";

/** 当前用户可读的错题 ID（自有历史题 + 自有/共享错题本中的题目） */
export async function getCenReadableErrorItemIds(userId: string): Promise<string[]> {
    const access = await getNotebookAccessSets(userId);
    const items = await prisma.errorItem.findMany({
        where: accessibleErrorItemWhere(userId, access.readIds),
        select: { id: true },
    });
    return items.map((item) => item.id);
}

/** 单题可读：角色非空即所有者或已生效共享成员 */
export async function canReadCenErrorItem(userId: string, errorItemId: string): Promise<boolean> {
    return (await getErrorItemRole(userId, errorItemId)) !== null;
}

/** 单题可写：所有者或 edit 成员；read 成员不能改链路 */
export async function canWriteCenErrorItem(userId: string, errorItemId: string): Promise<boolean> {
    return canWriteNotebook(await getErrorItemRole(userId, errorItemId));
}

/**
 * 共享错题本场景下另一个用户的 CEN 标签/关系是否可读。
 * 只有已生效成员（含只读）才能按 notebookId 读取所有者的数据，未授权返回 null。
 */
export async function getCenSharedNotebookOwnerId(userId: string, notebookId: string): Promise<string | null> {
    if (!(await getNotebookRole(userId, notebookId))) return null;
    const subject = await prisma.subject.findUnique({ where: { id: notebookId }, select: { userId: true } });
    return subject && subject.userId !== userId ? subject.userId : null;
}

/** 当前用户可读 CEN 数据的归属用户：自己 + 已生效共享错题本的所有者（关系统计与 traces 共用同一范围） */
export async function getCenAccessibleOwnerIds(userId: string): Promise<string[]> {
    const { sharedIds } = await getNotebookAccessSets(userId);
    if (sharedIds.length === 0) return [userId];
    const subjects = await prisma.subject.findMany({ where: { id: { in: sharedIds } }, select: { userId: true } });
    return [...new Set([userId, ...subjects.map((subject) => subject.userId)])];
}
