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

    it("真实中文错因散文按句与因果词拆成多节点，不丢未加标签的叙述", () => {
        const result = parseRootCauseChain(
            "这道题我第一步把公式记错了，导致后面符号写反；其次单位换算也没有做，因此结果偏大。以后要先审题。",
        );
        expect(result).toEqual([
            { id: "c1", label: "这道题我第一步把公式记错了" },
            { id: "c2", label: "导致后面符号写反" },
            { id: "c3", label: "其次单位换算也没有做" },
            { id: "c4", label: "因此结果偏大" },
            { id: "c5", label: "以后要先审题" },
        ]);
    });

    it("识别「原因」冒号可省略、①②③与（二），并保留连接词文本", () => {
        const result = parseRootCauseChain("原因：审题不清。原因 没有验算。① 单位写错。（二）符号写反。所以最后答案错了。");
        expect(result).toEqual([
            { id: "c1", label: "审题不清" },
            { id: "c2", label: "没有验算" },
            { id: "c3", label: "单位写错" },
            { id: "c4", label: "符号写反" },
            { id: "c5", label: "所以最后答案错了" },
        ]);
    });

    it("无标签散文按。；！？与换行拆分，结果仍确定性去重", () => {
        const result = parseRootCauseChain("先算错了！再抄错单位？最后忘记验算。先算错了\n再抄错单位");
        expect(result).toEqual([
            { id: "c1", label: "先算错了" },
            { id: "c2", label: "再抄错单位" },
            { id: "c3", label: "最后忘记验算" },
        ]);
    });

    it("长散文按句拆开后不会出现半句截断", () => {
        const first = "甲".repeat(150);
        const second = "乙".repeat(150);
        const result = parseRootCauseChain(`${first}。${second}。`);
        expect(result).toEqual([{ id: "c1", label: first }, { id: "c2", label: second }]);
        expect(result.every((node) => !node.label.includes("…"))).toBe(true);
    });

    it("空输入返回空数组，超长文本按节点数截断", () => {
        expect(parseRootCauseChain(null)).toEqual([]);
        expect(parseRootCauseChain(undefined)).toEqual([]);
        expect(parseRootCauseChain("")).toEqual([]);

        const lines = Array.from({ length: MAX_CEN_CHAIN_NODES + 5 }, (_, index) => `根因：原因${index}`);
        const result = parseRootCauseChain(lines.join("\n"));
        expect(result).toHaveLength(MAX_CEN_CHAIN_NODES);
        expect(result[0]).toEqual({ id: "c1", label: "原因0" });
        expect(result.at(-1)?.id).toBe(`c${MAX_CEN_CHAIN_NODES}`);
    });

    it("忽略空行与无内容标签，超长单句在 200 字安全上限处以省略号收尾", () => {
        const long = "x".repeat(300);
        expect(parseRootCauseChain(`根因：\n\n原因：${long}`)).toEqual([
            { id: "c1", label: `${"x".repeat(199)}…` },
        ]);
    });
});
