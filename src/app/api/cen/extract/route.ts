/**
 * CEN AI 根因链建议：只在用户显式点击「AI 生成根因链」时调用，只读错因分析，绝不写库。
 * 直接传文本时必须带 confirm: true 作为显式授权；按错题 ID 调用时按错题本共享关系校验可读性。
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { withUser } from "@/lib/api-handler";
import type { AuthenticatedContext } from "@/lib/api-handler";
import { badRequest, notFound, validationError } from "@/lib/api-errors";
import { consumeAiQuota, quotaRejectionCode } from "@/lib/ai-quota";
import { canReadCenErrorItem } from "@/lib/cen/access";
import { extractCenChainWithAI } from "@/lib/cen/ai-extract";
import { parseRootCauseChain } from "@/lib/cen/chain-parser";
import { prisma } from "@/lib/prisma";

/** text 分支的明确授权标记；不传 confirm 即拒绝，避免误把任意文本送去 AI */
const extractSchema = z.union([
    z.object({ errorItemId: z.string().trim().min(1).max(200) }).strict(),
    z.object({ text: z.string().trim().min(1).max(12000), confirm: z.literal(true) }).strict(),
]);

/** 读取本人可读错题的错因分析；无权限按不存在处理，避免探测他人数据 */
async function readMistakeAnalysis(userId: string, errorItemId: string): Promise<Response | string> {
    if (!(await canReadCenErrorItem(userId, errorItemId))) return notFound("Error item not found");
    const item = await prisma.errorItem.findUnique({
        where: { id: errorItemId },
        select: { mistakeAnalysis: true },
    });
    if (!item) return notFound("Error item not found");
    return item.mistakeAnalysis ?? "";
}

export const POST = withUser(async (req: Request, { user }: AuthenticatedContext) => {
    let raw: unknown;
    try {
        raw = await req.json();
    } catch {
        return badRequest("Invalid JSON body");
    }
    const parsed = extractSchema.safeParse(raw);
    if (!parsed.success) return validationError("Invalid CEN extraction request", parsed.error.issues);

    const source = "errorItemId" in parsed.data
        ? await readMistakeAnalysis(user.id, parsed.data.errorItemId)
        : parsed.data.text;
    if (source instanceof Response) return source;

    // AI 额度/授权检查只发生在显式请求里；额度不足时仍给出本地解析的建议
    const limited = await consumeAiQuota(user, "retag");
    if (limited) {
        if (limited.status === 429) {
            return NextResponse.json({
                chain: parseRootCauseChain(source),
                source: "deterministic",
                fallbackReason: await quotaRejectionCode(limited),
            });
        }
        return limited;
    }

    return NextResponse.json(await extractCenChainWithAI({ userId: user.id, mistakeAnalysis: source }));
});
