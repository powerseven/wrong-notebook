/**
 * CEN 根因链的题目保存钩子：通过上游注册机制在错题入库的同一事务内写 CenTrace。
 * 只做本地解析与数据库写入，不调用 AI 或网络；已有链路一律保留，不覆盖人工编辑。
 */
import "server-only";

import { registerQuestionSaveHook } from "@/lib/question/question-save-hooks";
import type { QuestionSaveHook } from "@/lib/question/question-save-hooks";
import { parseRootCauseChain } from "./chain-parser";
import { isUniqueConstraintError } from "./errors";
import { CEN_TAG_SET } from "./types";

export const cenQuestionSaveHook: QuestionSaveHook = async (tx, event) => {
    const chain = parseRootCauseChain(event.input.mistakeAnalysis);
    // 空备注不产生链路；重复导入常不带 mistakeAnalysis
    if (chain.length === 0) return;

    const where = {
        userId_errorItemId_cenSet: {
            userId: event.userId,
            errorItemId: event.errorItemId,
            cenSet: CEN_TAG_SET,
        },
    };
    const existing = await tx.cenTrace.findUnique({ where, select: { id: true } });
    if (existing) return;

    try {
        await tx.cenTrace.create({
            data: {
                userId: event.userId,
                errorItemId: event.errorItemId,
                cenSet: CEN_TAG_SET,
                chain: JSON.stringify(chain),
                version: 1,
            },
        });
    } catch (error) {
        // 并发保存撞唯一约束时保留先写入的链路，不覆盖用户编辑
        if (!isUniqueConstraintError(error)) throw error;
    }
};

/** 在 instrumentation 的 Node.js 启动分支调用；返回取消注册函数供测试使用 */
export function registerCenQuestionSaveHook(): () => void {
    return registerQuestionSaveHook(cenQuestionSaveHook);
}
