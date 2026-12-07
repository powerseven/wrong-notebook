import { describe, expect, it } from 'vitest';
import { aggregateCenStats, summarizeCenChain } from '@/lib/cen/stats';
import {
    MAX_CEN_STATS_BREAKDOWN,
    MAX_CEN_STATS_RECENT,
    MAX_CEN_STATS_SUMMARY_LENGTH,
} from '@/lib/cen/types';
import type { CenStatsTraceInput } from '@/lib/cen/stats';

function trace(index: number, overrides: Partial<CenStatsTraceInput> = {}): CenStatsTraceInput {
    return {
        id: `trace-${index}`,
        errorItemId: `item-${index}`,
        chain: [{ id: 'c1', label: `根因${index}` }, { id: 'c2', label: '后果' }],
        updatedAt: `2026-01-${String(index + 1).padStart(2, '0')}T00:00:00.000Z`,
        subject: index < 5 ? '数学' : '语文',
        ...overrides,
    };
}

describe('CEN 统计聚合', () => {
    it('空输入返回零值与空榜单', () => {
        expect(aggregateCenStats({ totalTraces: 0, traces: [], relations: [], tagNames: {} })).toEqual({
            totalTraces: 0,
            sampledTraces: 0,
            nodeCount: 0,
            tracesPerSubject: [],
            topRootCauseTags: [],
            relationCounts: { rootCause: 0, prerequisite: 0 },
            recentTraces: [],
        });
    });

    it('汇总总数、节点、学科、标签、关系并按时间给出最近链路', () => {
        const traces = Array.from({ length: 7 }, (_, index) => trace(index, {
            chain: [
                { id: 'c1', label: `根因${index}`, tagId: index === 0 ? 'tag-a' : 'tag-b' },
                { id: 'c2', label: '后果' },
            ],
        }));
        const stats = aggregateCenStats({
            totalTraces: 9,
            traces,
            relations: [
                { kind: 'root-cause', count: 3 },
                { kind: 'prerequisite', count: 2 },
                { kind: 'legacy', count: 4 },
            ],
            tagNames: { 'tag-a': '公式记错', 'tag-b': '符号写反' },
        });

        expect(stats.totalTraces).toBe(9);
        expect(stats.sampledTraces).toBe(7);
        expect(stats.nodeCount).toBe(14);
        expect(stats.tracesPerSubject).toEqual([{ subject: '数学', count: 5 }, { subject: '语文', count: 2 }]);
        expect(stats.topRootCauseTags).toEqual([
            { id: 'tag-b', name: '符号写反', count: 6 },
            { id: 'tag-a', name: '公式记错', count: 1 },
        ]);
        expect(stats.relationCounts).toEqual({ rootCause: 3, prerequisite: 2 });
        expect(stats.recentTraces).toHaveLength(MAX_CEN_STATS_RECENT);
        expect(stats.recentTraces[0]).toEqual({
            id: 'trace-6',
            errorItemId: 'item-6',
            summary: '根因6 → 后果',
            updatedAt: '2026-01-07T00:00:00.000Z',
        });
    });

    it('榜单限制为 top N，忽略查不到名字的标签与无学科的旧题', () => {
        const chain = Array.from({ length: MAX_CEN_STATS_BREAKDOWN + 2 }, (_, index) => ({
            id: `c${index + 1}`,
            label: `节点${index}`,
            tagId: `tag-${index}`,
        }));
        const tagNames: Record<string, string> = {};
        for (let index = 0; index < MAX_CEN_STATS_BREAKDOWN + 2; index += 1) {
            tagNames[`tag-${index}`] = `标签${index}`;
        }
        const stats = aggregateCenStats({
            totalTraces: 2,
            traces: [
                trace(1, { chain, subject: null }),
                trace(2, { chain: [{ id: 'c1', label: '裸 ID', tagId: 'unknown-tag' }], subject: undefined }),
            ],
            relations: [],
            tagNames,
        });

        expect(stats.tracesPerSubject).toEqual([]);
        expect(stats.topRootCauseTags).toHaveLength(MAX_CEN_STATS_BREAKDOWN);
        expect(stats.topRootCauseTags[0]).toEqual({ id: 'tag-0', name: '标签0', count: 1 });
        expect(stats.topRootCauseTags.some((tag) => tag.id === 'unknown-tag')).toBe(false);
    });

    it('最近链路摘要按上限截断', () => {
        const summary = summarizeCenChain([
            { id: 'c1', label: '根因'.repeat(100) },
            { id: 'c2', label: '后果'.repeat(100) },
        ]);
        expect(summary.length).toBeLessThanOrEqual(MAX_CEN_STATS_SUMMARY_LENGTH);
        expect(summary.endsWith('…')).toBe(true);
    });
});
