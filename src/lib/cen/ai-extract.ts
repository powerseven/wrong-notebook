/**
 * CEN fork 自有的 AI 根因链提取：只在用户显式点击「AI 生成根因链」后由 API 路由调用。
 * 提取失败、回复不合法或额度不足时一律回退到确定性的 chain-parser 结果，不写入数据库。
 * 不改动上游 AI 提示词、账户接口或 AIService 类型。
 */
import "server-only";

import { z } from "zod";
import { getAIService } from "@/lib/ai";
import { getErrorMessage } from "@/lib/error-message";
import { createLogger } from "@/lib/logger";
import { buildCenExtractPrompt, CEN_EXTRACT_TASK } from "./ai-prompt";
import { parseRootCauseChain } from "./chain-parser";
import { cenChainNodeSchema } from "./schemas";
import { MAX_CEN_CHAIN_LABEL_LENGTH, MAX_CEN_CHAIN_NODES } from "./types";
import type { CenChainNode } from "./types";

const logger = createLogger("cen:ai-extract");

/**
 * 上游 AIService 接口没有暴露原始补全方法，这里只按结构取基类的 run（包含用量观察与超时），
 * 不修改上游接口定义；run 本身按请求里的 system/user 发送，因此提示词完全由 fork 控制。
 */
interface CenCompletionService {
    run(request: { task: string; system: string; user: string }): Promise<string>;
}

const aiNodeSchema = z.object({ label: z.string() });

export interface CenAiExtractionResult {
    chain: CenChainNode[];
    source: "ai" | "deterministic";
    /** 回退原因（AI 错误码或响应不合法），成功时为 undefined */
    fallbackReason?: string;
}

/** 剥离推理模型的思考块，避免把 <think> 内容当成 JSON */
function stripThinkingTags(text: string): string {
    return text.replace(/<(think|thinking)\b[^>]*>[\s\S]*?<\/\1>/gi, "").trim();
}

/**
 * 只接受整段回复或代码块里的严格 JSON 数组，不从散文/对象里截取方括号，
 * 避免把 `{"chain":[...]}` 这类不合规回复误判成功。
 */
function jsonCandidates(text: string): string[] {
    const cleaned = stripThinkingTags(text);
    const candidates = [cleaned];
    const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced) candidates.push(fenced[1].trim());
    return [...new Set(candidates.filter(Boolean))];
}

/** 与确定性解析器一致的节点形态：c1... 顺序 ID、去重、截断到 200 字、限制节点数 */
export function normalizeSuggestedLabels(labels: unknown[]): CenChainNode[] {
    const seen = new Set<string>();
    const nodes: CenChainNode[] = [];
    for (const raw of labels) {
        if (nodes.length >= MAX_CEN_CHAIN_NODES) break;
        const parsed = aiNodeSchema.safeParse(raw);
        if (!parsed.success) continue;
        let label = parsed.data.label.trim();
        if (!label) continue;
        if (label.length > MAX_CEN_CHAIN_LABEL_LENGTH) {
            label = `${label.slice(0, MAX_CEN_CHAIN_LABEL_LENGTH - 1).trimEnd()}…`;
        }
        if (seen.has(label)) continue;
        // 用 CEN 现有 schema 做最终校验，并剥掉模型可能夹带的 tagId 等字段
        const node = cenChainNodeSchema.safeParse({ id: `c${nodes.length + 1}`, label });
        if (!node.success) continue;
        seen.add(label);
        nodes.push(node.data);
    }
    return nodes;
}

/**
 * 解析模型回复为 CEN 链节点；不是合法 JSON 数组、或没有任何可用节点时返回 null，
 * 由调用方回退到确定性解析器。
 */
export function parseSuggestedChain(text: string): CenChainNode[] | null {
    if (typeof text !== "string") return null;
    for (const candidate of jsonCandidates(text)) {
        let value: unknown;
        try {
            value = JSON.parse(candidate);
        } catch {
            continue;
        }
        if (!Array.isArray(value)) continue;
        const nodes = normalizeSuggestedLabels(value);
        if (nodes.length > 0) return nodes;
    }
    return null;
}

/**
 * 显式触发的 AI 提取；只负责读取已传入的文本，不访问数据库。
 * AI 不可用或输出不合法时返回确定性链，并附上回退原因供界面提示。
 */
export async function extractCenChainWithAI(options: {
    userId: string;
    mistakeAnalysis: string | null | undefined;
    language?: "zh" | "en";
}): Promise<CenAiExtractionResult> {
    const deterministic = parseRootCauseChain(options.mistakeAnalysis);
    const source = typeof options.mistakeAnalysis === "string" ? options.mistakeAnalysis.trim() : "";
    if (!source) return { chain: deterministic, source: "deterministic" };

    try {
        const prompt = buildCenExtractPrompt(source, options.language);
        const service = await getAIService({ userId: options.userId, kind: "retag" });
        const raw = await (service as unknown as CenCompletionService).run({
            task: CEN_EXTRACT_TASK,
            system: prompt.system,
            user: prompt.user,
        });
        const chain = parseSuggestedChain(raw);
        if (!chain) return { chain: deterministic, source: "deterministic", fallbackReason: "AI_RESPONSE_ERROR" };
        return { chain, source: "ai" };
    } catch (error) {
        logger.warn({ error, userId: options.userId }, "CEN AI extraction failed; falling back to deterministic chain");
        const reason = getErrorMessage(error).split(":")[0].trim().slice(0, 80) || "AI_UNKNOWN_ERROR";
        return { chain: deterministic, source: "deterministic", fallbackReason: reason };
    }
}
