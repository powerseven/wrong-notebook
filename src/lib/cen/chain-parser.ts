/**
 * 从 mistakeAnalysis 确定性解析根因链：无网络、无 AI，同一输入永远得到同一输出。
 * 中文错因分析通常是散文（「分析错误可能发生在哪一步、为什么错、导致了什么后果」），
 * 因此按句切分并识别常见顺序/因果连接词，未加标签的叙述也保留为节点。
 * 解析失败时返回空数组，由调用方决定是否保留旧链路。
 */
import { MAX_CEN_CHAIN_LABEL_LENGTH, MAX_CEN_CHAIN_NODES } from "./types";
import type { CenChainNode } from "./types";

/** 英文「Root cause: xxx」等必须带冒号的显式标签 */
const LABEL_PREFIX = /^(?:cause|root\s*cause|前置知识|prerequisite)\s*(?:\d+|[一二三四五六七八九十]+)?\s*[:：]\s*/i;
/** 中文「原因：xxx」「原因 1 xxx」「原因 xxx」等，冒号可省略（后接空白或冒号，避免吃掉「原因分析」） */
const CAUSE_PREFIX = /^(?:根本原因|根因|原因)\s*(?:\d+|[一二三四五六七八九十]+)?\s*(?:[:：]\s*|\s+)/;
/** 「1. xxx」「1、xxx」「（1）xxx」「（一）xxx」「① xxx」「一、xxx」「- xxx」等列表符号 */
const LIST_PREFIX = /^(?:\d{1,2}\s*[.、)]|[（(]\d{1,2}[）)]|[（(][一二三四五六七八九十]{1,3}[）)]|[一二三四五六七八九十]+\s*[、.]|[①②③④⑤⑥⑦⑧⑨⑩]|[-*•·])\s*/;
/** 句首因果/顺序连接词；作为切句信号，文本本身保留以体现因果方向 */
const CLAUSE_MARKERS = "导致|后果|所以|因此|第一步|首先|其次|最后|原因";
/** 句中「，导致…」「，因此…」也切分，避免把多个根因塞进一个节点 */
const COMMA_MARKER = new RegExp(`[，,、]\\s*(?=${CLAUSE_MARKERS})`, "g");
/** 句末标点：中文为主，兼容常见半角符号 */
const SENTENCE_BOUNDARIES = /[。；！？!?;]/;

function cleanLabel(raw: string): string {
    let label = raw.trim();
    // 连续剥掉「1. 根因：xxx」这类两层前缀，最多三层，避免误吃正文
    for (let i = 0; i < 3; i += 1) {
        const next = label.replace(LABEL_PREFIX, "").replace(CAUSE_PREFIX, "").replace(LIST_PREFIX, "").trim();
        if (next === label) break;
        label = next;
    }
    return truncateLabel(label);
}

/** 超长单句不从中途硬切：优先在可见句末标点处断开，否则在安全上限前加省略号 */
function truncateLabel(label: string): string {
    if (label.length <= MAX_CEN_CHAIN_LABEL_LENGTH) return label;
    const head = label.slice(0, MAX_CEN_CHAIN_LABEL_LENGTH - 1);
    let boundary = -1;
    for (let index = 0; index < head.length; index += 1) {
        if (SENTENCE_BOUNDARIES.test(head[index])) boundary = index;
    }
    return `${(boundary > 0 ? head.slice(0, boundary) : head).trimEnd()}…`;
}

/**
 * 把散文切成句子/分句：换行与。；！？为硬边界，逗号后的因果词为软边界。
 * 保留连接词文本（如「导致后面符号写反」），便于阅读时看出因果顺序。
 */
function splitSentences(text: string): string[] {
    const marked = text.replace(COMMA_MARKER, "\n");
    const segments: string[] = [];
    let current = "";
    for (const char of marked) {
        if (char === "\n" || SENTENCE_BOUNDARIES.test(char)) {
            if (current.trim()) segments.push(current);
            current = "";
        } else {
            current += char;
        }
    }
    if (current.trim()) segments.push(current);
    return segments;
}

/**
 * 解析根因链。
 * - 按出现顺序取每个句子/分句（含无标签的散文）；显式标签与列表前缀会被剥掉；
 * - 识别「首先/其次/最后」「导致/因此」「（一）」「①」「原因（冒号可选）」等中文写法；
 * - 去重并限制节点数，节点 id 按最终顺序生成，便于前端稳定渲染。
 */
export function parseRootCauseChain(mistakeAnalysis: string | null | undefined): CenChainNode[] {
    if (typeof mistakeAnalysis !== "string") return [];
    const text = mistakeAnalysis.replace(/\r\n?/g, "\n").trim();
    if (!text) return [];

    const labels: string[] = [];
    const seen = new Set<string>();
    for (const segment of splitSentences(text)) {
        if (labels.length >= MAX_CEN_CHAIN_NODES) break;
        const label = cleanLabel(segment);
        if (!label || seen.has(label)) continue;
        seen.add(label);
        labels.push(label);
    }

    return labels.map((label, index) => ({ id: `c${index + 1}`, label }));
}
