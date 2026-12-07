/**
 * CEN 根因链的题目保存钩子：通过上游注册机制在错题入库的同一事务内写 CenTrace。
 * 只做本地解析与数据库写入，不调用 AI 或网络；重复题事件更新原题链路。
 */
import "server-only";

import { registerQuestionSaveHook } from "@/lib/question/question-save-hooks";
import type { QuestionSaveHook } from "@/lib/question/question-save-hooks";
import { parseRootCauseChain } from "./chain-parser";
import { CEN_TAG_SET } from "./types";

export const cenQuestionSaveHook: QuestionSaveHook = async (tx, event) => {
    const chain = parseRootCauseChain(event.input.mistakeAnalysis);
    // 空备注不覆盖已人工编辑过的链路（重复导入常不带 mistakeAnalysis）
    if (chain.length === 0) return;

    await tx.cenTrace.upsert({
        where: {
            userId_errorItemId_cenSet: {
                userId: event.userId,
                errorItemId: event.errorItemId,
                cenSet: CEN_TAG_SET,
            },
        },
        create: {
            userId: event.userId,
            errorItemId: event.errorItemId,
            cenSet: CEN_TAG_SET,
            chain: JSON.stringify(chain),
            version: 1,
        },
        update: {
            chain: JSON.stringify(chain),
            version: { increment: 1 },
        },
    });
};

/** 在 instrumentation 的 Node.js 启动分支调用；返回取消注册函数供测试使用 */
export function registerCenQuestionSaveHook(): () => void {
    return registerQuestionSaveHook(cenQuestionSaveHook);
}
