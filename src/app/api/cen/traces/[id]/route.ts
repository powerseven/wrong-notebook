/**
 * 单条 CEN 根因链：GET 读取，PUT 按 version 更新，DELETE 删除。
 */
import { NextResponse } from "next/server";
import { withUser } from "@/lib/api-handler";
import type { AuthenticatedContext } from "@/lib/api-handler";
import { badRequest, conflict, forbidden, notFound, validationError } from "@/lib/api-errors";
import { deleteCenTrace, getCenTrace, updateCenTrace } from "@/lib/cen/traces";
import { updateCenTraceSchema } from "@/lib/cen/schemas";
import { CenForbiddenError, CenNotFoundError, CenValidationError, CenVersionConflictError } from "@/lib/cen/errors";

type RouteContext = { params: Promise<{ id: string }> };

export const GET = withUser(async (_req: Request, { user, params }: AuthenticatedContext & RouteContext) => {
    const { id } = await params;
    try {
        return NextResponse.json({ trace: await getCenTrace(user.id, id) });
    } catch (error) {
        if (error instanceof CenNotFoundError) return notFound("CEN trace not found");
        throw error;
    }
});

export const PUT = withUser(async (req: Request, { user, params }: AuthenticatedContext & RouteContext) => {
    const { id } = await params;
    let raw: unknown;
    try {
        raw = await req.json();
    } catch {
        return badRequest("Invalid JSON body");
    }
    const parsed = updateCenTraceSchema.safeParse(raw);
    if (!parsed.success) return validationError("Invalid CEN trace", parsed.error.issues);

    try {
        return NextResponse.json({ trace: await updateCenTrace(user.id, id, parsed.data) });
    } catch (error) {
        if (error instanceof CenNotFoundError) return notFound("CEN trace not found");
        if (error instanceof CenForbiddenError) return forbidden("Only notebook owners and editors can modify CEN traces");
        if (error instanceof CenValidationError) return validationError(error.message);
        if (error instanceof CenVersionConflictError) {
            return conflict(`Trace was updated by another edit; current version is ${error.currentVersion}`);
        }
        throw error;
    }
});

export const DELETE = withUser(async (_req: Request, { user, params }: AuthenticatedContext & RouteContext) => {
    const { id } = await params;
    try {
        const deleted = await deleteCenTrace(user.id, id);
        if (!deleted) return notFound("CEN trace not found");
        return NextResponse.json({ success: true });
    } catch (error) {
        if (error instanceof CenNotFoundError) return notFound("CEN trace not found");
        if (error instanceof CenForbiddenError) return forbidden("Only notebook owners and editors can modify CEN traces");
        throw error;
    }
});
