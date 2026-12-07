/**
 * 从 mistakeAnalysis 确定性解析根因链：只识别显式标签与编号/列表符号，无网络、无 AI。
 * 同一输入永远得到同一输出；解析失败时返回空数组，由调用方决定是否保留旧链路。
 */
import { MAX_CEN_CHAIN_LABEL_LENGTH, MAX_CEN_CHAIN_NODES } from "./types";
import type { CenChainNode } from "./types";

/** 「根因：xxx」「原因1: xxx」「Root cause: xxx」等显式标签 */
const LABEL_PREFIX = /^(?:根因|根本原因|原因|cause|root\s*cause|前置知识|prerequisite)\s*(?:\d+|[一二三四五六七八九十]+)?\s*[:：]\s*/i;
/** 「1. xxx」「1、xxx」「（1）xxx」「一、xxx」「- xxx」等列表符号 */
const LIST_PREFIX = /^(?:\d{1,2}\s*[.、)]|[（(]\d{1,2}[）)]|[一二三四五六七八九十]+\s*[、.]|[-*•·])\s*/;

function cleanLabel(raw: string): string {
    let label = raw.trim();
    // 连续剥掉「1. 根因：xxx」这类两层前缀，最多两层，避免误吃正文
    for (let i = 0; i < 2; i += 1) {
        const next = label.replace(LABEL_PREFIX, "").replace(LIST_PREFIX, "");
        if (next === label) break;
        label = next.trim();
    }
    return label.length > MAX_CEN_CHAIN_LABEL_LENGTH ? label.slice(0, MAX_CEN_CHAIN_LABEL_LENGTH) : label;
}

/**
 * 解析根因链。
 * - 有标签/列表行时按出现顺序取这些行；
 * - 没有任何可识别结构时，把整段文本作为单个节点（常见的人工短备注）；
 * - 去重并限制节点数，节点 id 按最终顺序生成，便于前端稳定渲染。
 */
export function parseRootCauseChain(mistakeAnalysis: string | null | undefined): CenChainNode[] {
    if (typeof mistakeAnalysis !== "string") return [];
    const text = mistakeAnalysis.replace(/\r\n?/g, "\n").trim();
    if (!text) return [];

    const labels: string[] = [];
    const seen = new Set<string>();
    const add = (raw: string): void => {
        const label = cleanLabel(raw);
        if (!label || seen.has(label)) return;
        seen.add(label);
        labels.push(label);
    };

    for (const line of text.split("\n")) {
        if (labels.length >= MAX_CEN_CHAIN_NODES) break;
        const trimmed = line.trim();
        if (!trimmed) continue;
        if (LABEL_PREFIX.test(trimmed) || LIST_PREFIX.test(trimmed)) {
            add(trimmed);
        }
    }

    if (labels.length === 0) add(text);

    return labels.slice(0, MAX_CEN_CHAIN_NODES).map((label, index) => ({ id: `c${index + 1}`, label }));
}
