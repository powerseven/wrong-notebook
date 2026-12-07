/** CEN 根因追寻体系的共享类型（客户端与服务端均可导入，不含运行时依赖）。 */

/** CEN 知识点在 KnowledgeTag.tagSet 中的固定值，与上游 default / 教材体系隔离 */
export const CEN_TAG_SET = "cen";

/** 关系变化后通知知识点管理刷新使用次数（仅客户端事件） */
export const CEN_TAGS_CHANGED_EVENT = "cen-tags-changed";

/** 关系方向固定为 from → to */
export type CenRelationKind = "root-cause" | "prerequisite";

export const CEN_RELATION_KINDS: readonly CenRelationKind[] = ["root-cause", "prerequisite"];

export interface CenChainNode {
    /** 链路内稳定 ID，形如 c1；不是 KnowledgeTag ID */
    id: string;
    /** 展示文本 */
    label: string;
    /** 可选：绑定到 tagSet='cen' 的 KnowledgeTag ID；旧备份没有此字段 */
    tagId?: string;
}

/** 链路 JSON 的最大节点数，防止 mistakeAnalysis 超长文本产生巨型 JSON */
export const MAX_CEN_CHAIN_NODES = 20;
/** 单个节点文本的最大长度 */
export const MAX_CEN_CHAIN_LABEL_LENGTH = 200;
/** CEN 知识点标签名的最大长度 */
export const MAX_CEN_TAG_LABEL_LENGTH = 200;

/** API 返回的链路（日期为 ISO 字符串） */
export interface CenTraceDto {
    id: string;
    userId: string;
    errorItemId: string;
    cenSet: string;
    chain: CenChainNode[];
    version: number;
    createdAt: string;
    updatedAt: string;
}

/** API 返回的 CEN 标签；count 为关系与链路引用的合计使用次数 */
export interface CenTagDto {
    id: string;
    name: string;
    subject: string;
    count: number;
    relationCount: number;
    traceCount: number;
}

/** API 返回的关系 */
export interface CenRelationDto {
    id: string;
    userId: string;
    cenSet: string;
    fromTagId: string;
    toTagId: string;
    kind: CenRelationKind;
    createdAt: string;
}

/** 统计概览的响应上限：聚合与最近链路都只取最近 N 条，避免 unbounded dump */
export const MAX_CEN_STATS_TRACES = 500;
export const MAX_CEN_STATS_BREAKDOWN = 10;
export const MAX_CEN_STATS_RECENT = 5;
export const MAX_CEN_STATS_TAG_CANDIDATES = 200;
export const MAX_CEN_STATS_SUMMARY_LENGTH = 120;

/** 统计概览：按学科/根因标签/关系类型的聚合项 */
export interface CenStatsCount {
    subject: string;
    count: number;
}

export interface CenStatsTagCount {
    id: string;
    name: string;
    count: number;
}

export interface CenStatsRelationCounts {
    rootCause: number;
    prerequisite: number;
}

export interface CenStatsRecentTrace {
    id: string;
    errorItemId: string;
    summary: string;
    updatedAt: string;
}

export interface CenStatsDto {
    /** 可读范围内的链路总数（精确值，不随采样截断） */
    totalTraces: number;
    /** 参与聚合的链路数（最近 MAX_CEN_STATS_TRACES 条） */
    sampledTraces: number;
    nodeCount: number;
    tracesPerSubject: CenStatsCount[];
    topRootCauseTags: CenStatsTagCount[];
    relationCounts: CenStatsRelationCounts;
    recentTraces: CenStatsRecentTrace[];
}
