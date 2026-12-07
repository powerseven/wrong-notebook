// @vitest-environment node
/** CEN fork AI 提取：自有提示词、严格 JSON 回复解析、失败时回退确定性解析器。 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getAIService: vi.fn() }));
vi.mock("@/lib/ai", () => ({ getAIService: mocks.getAIService }));
vi.mock("@/lib/logger", () => ({ createLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }) }));

import {
    buildCenExtractPrompt,
    CEN_EXTRACT_PROTOCOL_MARKER,
    CEN_EXTRACT_TASK,
    MAX_CEN_EXTRACT_SOURCE_LENGTH,
} from "@/lib/cen/ai-prompt";
import { extractCenChainWithAI, normalizeSuggestedLabels, parseSuggestedChain } from "@/lib/cen/ai-extract";
import { MAX_CEN_CHAIN_LABEL_LENGTH, MAX_CEN_CHAIN_NODES } from "@/lib/cen/types";

const source = "根因：公式记错\n导致符号写反";
const run = vi.fn();

beforeEach(() => {
    run.mockReset();
    mocks.getAIService.mockReset();
    mocks.getAIService.mockResolvedValue({ run });
});

describe("CEN AI 提示词", () => {
    it("要求严格 JSON 数组并带上协议标记与原文，且截断超长输入", () => {
        const prompt = buildCenExtractPrompt(source, "zh");
        expect(prompt.system).toContain(CEN_EXTRACT_PROTOCOL_MARKER);
        expect(prompt.system).toContain("JSON 数组");
        expect(prompt.system).not.toContain("tagId\":");
        expect(prompt.user).toContain(source);
        expect(buildCenExtractPrompt(source, "en").system).toContain("strict JSON array");
        expect(buildCenExtractPrompt("x".repeat(20000)).user).toContain("x".repeat(MAX_CEN_EXTRACT_SOURCE_LENGTH));
        expect(buildCenExtractPrompt("x".repeat(20000)).user).not.toContain("x".repeat(MAX_CEN_EXTRACT_SOURCE_LENGTH + 1));
    });
});

describe("CEN AI 回复解析与校验", () => {
    it("接受严格数组、代码块与思考块，归一化为确定性解析器同形节点", () => {
        const reply = `<think>内部推理</think>\n\`\`\`json\n[{"label":"公式记错","tagId":"t1"},{"label":"符号写反"},{"label":"公式记错"}]\n\`\`\``;
        expect(parseSuggestedChain(reply)).toEqual([
            { id: "c1", label: "公式记错" },
            { id: "c2", label: "符号写反" },
        ]);
    });

    it("过滤非对象项、空标签、超长标签与超出上限的节点", () => {
        const labels = ["正确", "", 42, "x".repeat(MAX_CEN_CHAIN_LABEL_LENGTH + 10), ...Array.from({ length: MAX_CEN_CHAIN_NODES + 3 }, (_, index) => `节点${index}`)];
        const nodes = normalizeSuggestedLabels(labels.map((label) => ({ label })));
        expect(nodes).toHaveLength(MAX_CEN_CHAIN_NODES);
        expect(nodes[0]).toEqual({ id: "c1", label: "正确" });
        expect(nodes[1].label).toHaveLength(MAX_CEN_CHAIN_LABEL_LENGTH);
        expect(nodes.at(-1)?.id).toBe(`c${MAX_CEN_CHAIN_NODES}`);
    });

    it("非 JSON 数组、对象包裹或全无效项返回 null", () => {
        expect(parseSuggestedChain("抱歉，无法完成")).toBeNull();
        expect(parseSuggestedChain('{"chain":[{"label":"x"}]}')).toBeNull();
        expect(parseSuggestedChain('[{"label":""},{"id":1}]')).toBeNull();
    });
});

describe("CEN AI 提取的显式调用与回退", () => {
    it("调用既有 retag 额度并发送 fork 自有提示词", async () => {
        run.mockResolvedValue('[{"label":"公式记错"},{"label":"符号写反"}]');
        const result = await extractCenChainWithAI({ userId: "u1", mistakeAnalysis: source });
        expect(result).toEqual({
            chain: [{ id: "c1", label: "公式记错" }, { id: "c2", label: "符号写反" }],
            source: "ai",
        });
        expect(mocks.getAIService).toHaveBeenCalledWith({ userId: "u1", kind: "retag" });
        expect(run).toHaveBeenCalledWith(expect.objectContaining({
            task: CEN_EXTRACT_TASK,
            system: expect.stringContaining(CEN_EXTRACT_PROTOCOL_MARKER),
            user: expect.stringContaining(source),
        }));
    });

    it("AI 抛错或回复不合法时回退到确定性链", async () => {
        run.mockRejectedValue(new Error("AI_QUOTA_EXCEEDED"));
        expect(await extractCenChainWithAI({ userId: "u1", mistakeAnalysis: source })).toEqual({
            chain: [{ id: "c1", label: "公式记错" }, { id: "c2", label: "导致符号写反" }],
            source: "deterministic",
            fallbackReason: "AI_QUOTA_EXCEEDED",
        });

        run.mockResolvedValue("not json");
        expect(await extractCenChainWithAI({ userId: "u1", mistakeAnalysis: source })).toMatchObject({
            source: "deterministic", fallbackReason: "AI_RESPONSE_ERROR",
        });
    });

    it("空原文不调用 AI", async () => {
        expect(await extractCenChainWithAI({ userId: "u1", mistakeAnalysis: null })).toEqual({
            chain: [], source: "deterministic",
        });
        expect(mocks.getAIService).not.toHaveBeenCalled();
    });
});
