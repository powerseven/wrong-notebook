/** CEN 统计概览：纯聚合函数（可单测）+ 服务端读取（按错题本共享范围取数）。 */
import "server-only";

import { prisma } from "@/lib/prisma";
import { getCenAccessibleOwnerIds, getCenReadableErrorItemIds } from "./access";
import { parseCenChainJson } from "./traces";
import {
    CEN_RELATION_KINDS,
    CEN_TAG_SET,
    MAX_CEN_STATS_BREAKDOWN,
    MAX_CEN_STATS_RECENT,
    MAX_CEN_STATS_SUMMARY_LENGTH,
    MAX_CEN_STATS_TAG_CANDIDATES,
    MAX_CEN_STATS_TRACES,
} from "./types";
import type {
    CenChainNode,
    CenStatsDto,
    CenStatsRecentTrace,
    CenStatsRelationCounts,
} from "./types";

export interface CenStatsTraceInput {
    id: string;
    errorItemId: string;
    chain: CenChainNode[];
    updatedAt: string;
    subject?: string | null;
}

/** Prisma groupBy 的一行：kind 为库内原值，count 为该 kind 的关系数 */
export interface CenStatsRelationInput {
    kind: string;
    count: number;
}

export interface CenStatsAggregateInput {
    totalTraces: number;
    traces: CenStatsTraceInput[];
    relations: CenStatsRelationInput[];
    /** 只传 CEN 标签：查不到名字的 tagId 不进入榜单，避免把裸 ID 展示给用户 */
    tagNames: Record<string, string>;
}

function sortedCounts(counts: Map<string, number>): { key: string; count: number }[] {
    return [...counts]
        .map(([key, count]) => ({ key, count }))
        .sort((left, right) => right.count - left.count || (left.key < right.key ? -1 : left.key > right.key ? 1 : 0));
}

/** 最近链路的摘要：节点文本用箭头串起，超长在安全位置截断 */
export function summarizeCenChain(chain: readonly CenChainNode[]): string {
    const text = chain.map((node) => node.label).join(" → ");
    return text.length <= MAX_CEN_STATS_SUMMARY_LENGTH
        ? text
        : `${text.slice(0, MAX_CEN_STATS_SUMMARY_LENGTH - 1).trimEnd()}…`;
}

/** 纯聚合：输入已按可读范围取好，输出全部是有上限的 DTO，不含数据库访问 */
export function aggregateCenStats(input: CenStatsAggregateInput): CenStatsDto {
    const subjectCounts = new Map<string, number>();
    const tagCounts = new Map<string, number>();
    let nodeCount = 0;

    for (const trace of input.traces) {
        nodeCount += trace.chain.length;
        // 学科来自可访问的错题；无错题本的旧题没有学科，不进入学科榜但计入总数
        if (trace.subject) {
            subjectCounts.set(trace.subject, (subjectCounts.get(trace.subject) ?? 0) + 1);
        }
        for (const node of trace.chain) {
            if (!node.tagId) continue;
            tagCounts.set(node.tagId, (tagCounts.get(node.tagId) ?? 0) + 1);
        }
    }

    const relationCounts: CenStatsRelationCounts = { rootCause: 0, prerequisite: 0 };
    for (const relation of input.relations) {
        if (relation.kind === CEN_RELATION_KINDS[0]) relationCounts.rootCause += relation.count;
        if (relation.kind === CEN_RELATION_KINDS[1]) relationCounts.prerequisite += relation.count;
    }

    const topRootCauseTags = sortedCounts(tagCounts)
        .filter(({ key }) => Boolean(input.tagNames[key]))
        .slice(0, MAX_CEN_STATS_BREAKDOWN)
        .map(({ key, count }) => ({ id: key, name: input.tagNames[key], count }));

    const recentTraces: CenStatsRecentTrace[] = [...input.traces]
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
        .slice(0, MAX_CEN_STATS_RECENT)
        .map((trace) => ({
            id: trace.id,
            errorItemId: trace.errorItemId,
            summary: summarizeCenChain(trace.chain),
            updatedAt: trace.updatedAt,
        }));

    return {
        totalTraces: input.totalTraces,
        sampledTraces: input.traces.length,
        nodeCount,
        tracesPerSubject: sortedCounts(subjectCounts)
            .slice(0, MAX_CEN_STATS_BREAKDOWN)
            .map(({ key, count }) => ({ subject: key, count })),
        topRootCauseTags,
        relationCounts,
        recentTraces,
    };
}

/**
 * 服务端读取：链路与学科按可读错题集合过滤，关系按可读错题本所有者集合过滤；
 * 总数用 count 精确统计，聚合与最近链路只取最近 MAX_CEN_STATS_TRACES 条。
 */
export async function getCenStats(userId: string): Promise<CenStatsDto> {
    const [readableIds, ownerIds] = await Promise.all([
        getCenReadableErrorItemIds(userId),
        getCenAccessibleOwnerIds(userId),
    ]);
    const traceWhere = { errorItemId: { in: readableIds } };

    const [totalTraces, traceRows, relationGroups, errorItems] = await Promise.all([
        prisma.cenTrace.count({ where: traceWhere }),
        prisma.cenTrace.findMany({
            where: traceWhere,
            orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
            take: MAX_CEN_STATS_TRACES,
            select: { id: true, errorItemId: true, chain: true, updatedAt: true },
        }),
        prisma.cenRelation.groupBy({
            by: ["kind"],
            where: { userId: { in: ownerIds } },
            _count: { _all: true },
        }),
        readableIds.length > 0
            ? prisma.errorItem.findMany({
                where: { id: { in: readableIds } },
                select: { id: true, subject: { select: { name: true } } },
            })
            : Promise.resolve([] as { id: string; subject: { name: string } | null }[]),
    ]);

    const subjectById = new Map(errorItems.map((item) => [item.id, item.subject?.name ?? null]));
    const traces: CenStatsTraceInput[] = traceRows.map((row) => ({
        id: row.id,
        errorItemId: row.errorItemId,
        chain: parseCenChainJson(row.chain),
        updatedAt: row.updatedAt.toISOString(),
        subject: subjectById.get(row.errorItemId) ?? null,
    }));

    const tagIds = [...new Set(traces.flatMap((trace) => trace.chain.map((node) => node.tagId).filter((id): id is string => Boolean(id))))]
        .slice(0, MAX_CEN_STATS_TAG_CANDIDATES);
    const tags = tagIds.length > 0
        ? await prisma.knowledgeTag.findMany({
            where: { id: { in: tagIds }, tagSet: CEN_TAG_SET },
            select: { id: true, name: true },
        })
        : [];
    const tagNames = Object.fromEntries(tags.map((tag) => [tag.id, tag.name]));

    return aggregateCenStats({
        totalTraces,
        traces,
        relations: relationGroups.map((group) => ({ kind: group.kind, count: group._count._all })),
        tagNames,
    });
}
