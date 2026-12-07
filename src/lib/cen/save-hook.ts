/**
 * CEN 根因链的题目保存钩子：通过上游注册机制在错题入库的同一事务内写 CenTrace。
 * 只做本地解析与数据库写入，不调用 AI 或网络；已有链路一律保留，不覆盖人工编辑。
 * 首次建链时可把解析出的节点物化为 tagSet='cen' 标签，并顺次连成根因边，接到关系图。
 */
import "server-only";

import { registerQuestionSaveHook } from "@/lib/question/question-save-hooks";
import type { QuestionSaveHook } from "@/lib/question/question-save-hooks";
import { parseRootCauseChain } from "./chain-parser";
import { isUniqueConstraintError } from "./errors";
import { createCenRelationInTx, ensureCenTagInTx } from "./relations";
import { CEN_TAG_SET } from "./types";

export interface CenSaveHookOptions {
    /** 首次建链时物化 CEN 标签并连成根因边（默认开启；可显式关闭以只保留文本链路） */
    materializeGraph?: boolean;
}

function createCenQuestionSaveHook(options: CenSaveHookOptions): QuestionSaveHook {
    const materializeGraph = options.materializeGraph !== false;
    return async (tx, event) => {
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
        // 已有链路（可能是人工编辑过）一律跳过，既不覆盖也不补建关系
        if (existing) return;

        let traceId: string;
        try {
            const created = await tx.cenTrace.create({
                data: {
                    userId: event.userId,
                    errorItemId: event.errorItemId,
                    cenSet: CEN_TAG_SET,
                    chain: JSON.stringify(chain),
                    version: 1,
                },
                select: { id: true },
            });
            traceId = created.id;
        } catch (error) {
            // 并发保存撞唯一约束时保留先写入的链路，不覆盖用户编辑
            if (!isUniqueConstraintError(error)) throw error;
            return;
        }

        if (!materializeGraph || chain.length === 0) return;
        // 相邻节点 c1→c2→… 连成根因边；标签按名字幂等复用，重名不会重复建点
        const tagIds: string[] = [];
        for (const node of chain) {
            const tagId = await ensureCenTagInTx(tx, event.userId, node.label);
            node.tagId = tagId;
            tagIds.push(tagId);
        }
        for (let index = 0; index + 1 < tagIds.length; index += 1) {
            await createCenRelationInTx(tx, event.userId, {
                fromTagId: tagIds[index],
                toTagId: tagIds[index + 1],
                subject: "cen",
                kind: "root-cause",
            });
        }
        await tx.cenTrace.update({ where: { id: traceId }, data: { chain: JSON.stringify(chain) } });
    };
}

export const cenQuestionSaveHook = createCenQuestionSaveHook({});

/** 在 instrumentation 的 Node.js 启动分支调用；返回取消注册函数供测试使用 */
export function registerCenQuestionSaveHook(options?: CenSaveHookOptions): () => void {
    return registerQuestionSaveHook(options ? createCenQuestionSaveHook(options) : cenQuestionSaveHook);
}
