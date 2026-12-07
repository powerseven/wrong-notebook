/**
 * CEN 根因链集合：GET 按当前用户列出，POST 为已有错题新建链路。
 */
import { NextResponse } from "next/server";
import { withUser } from "@/lib/api-handler";
import type { AuthenticatedContext } from "@/lib/api-handler";
import { badRequest, notFound, validationError } from "@/lib/api-errors";
import { createCenTrace, listCenTraces } from "@/lib/cen/traces";
import { createCenTraceSchema } from "@/lib/cen/schemas";
import { CenNotFoundError, CenValidationError } from "@/lib/cen/errors";

export const GET = withUser(async (req: Request, { user }: AuthenticatedContext) => {
    const { searchParams } = new URL(req.url);
    const traces = await listCenTraces(user.id, {
        errorItemId: searchParams.get("errorItemId") ?? undefined,
        cenSet: searchParams.get("cenSet") ?? undefined,
    });
    return NextResponse.json({ traces });
});

export const POST = withUser(async (req: Request, { user }: AuthenticatedContext) => {
    let raw: unknown;
    try {
        raw = await req.json();
    } catch {
        return badRequest("Invalid JSON body");
    }
    const parsed = createCenTraceSchema.safeParse(raw);
    if (!parsed.success) return validationError("Invalid CEN trace", parsed.error.issues);

    try {
        const { trace, created } = await createCenTrace(user.id, parsed.data);
        // 重复创建直接返回已有链路（200），不覆盖手工编辑结果
        return NextResponse.json({ trace }, { status: created ? 201 : 200 });
    } catch (error) {
        if (error instanceof CenNotFoundError) return notFound("Error item not found");
        if (error instanceof CenValidationError) return validationError(error.message);
        throw error;
    }
});
