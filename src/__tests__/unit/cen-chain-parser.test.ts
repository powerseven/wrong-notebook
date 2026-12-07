import { describe, expect, it } from "vitest";
import { parseRootCauseChain } from "@/lib/cen/chain-parser";
import { MAX_CEN_CHAIN_NODES } from "@/lib/cen/types";

describe("CEN 根因链解析", () => {
    it("按中文标签与编号列表顺序生成稳定节点 ID", () => {
        const result = parseRootCauseChain("根因：公式记错\n1、符号写反\n- 单位换算漏掉");
        expect(result).toEqual([
            { id: "c1", label: "公式记错" },
            { id: "c2", label: "符号写反" },
            { id: "c3", label: "单位换算漏掉" },
        ]);
    });

    it("识别英文标签与两层前缀，并去掉重复节点", () => {
        const result = parseRootCauseChain("Root cause: missed domain\r\n1. Root cause: missed domain\r\n2. sign error");
        expect(result).toEqual([
            { id: "c1", label: "missed domain" },
            { id: "c2", label: "sign error" },
        ]);
    });

    it("没有标签或列表时把整段文本作为单个节点", () => {
        expect(parseRootCauseChain("  符号错误  ")).toEqual([{ id: "c1", label: "符号错误" }]);
    });

    it("空输入返回空数组，超长文本按节点数与长度截断", () => {
        expect(parseRootCauseChain(null)).toEqual([]);
        expect(parseRootCauseChain(undefined)).toEqual([]);
        expect(parseRootCauseChain("")).toEqual([]);

        const lines = Array.from({ length: MAX_CEN_CHAIN_NODES + 5 }, (_, index) => `根因：原因${index}`);
        const result = parseRootCauseChain(lines.join("\n"));
        expect(result).toHaveLength(MAX_CEN_CHAIN_NODES);
        expect(result[0]).toEqual({ id: "c1", label: "原因0" });
        expect(result.at(-1)?.id).toBe(`c${MAX_CEN_CHAIN_NODES}`);
    });

    it("忽略空行与无内容标签，长标签被裁剪", () => {
        const long = "x".repeat(300);
        expect(parseRootCauseChain(`根因：\n\n原因：${long}`)).toEqual([
            { id: "c1", label: "x".repeat(200) },
        ]);
    });
});
