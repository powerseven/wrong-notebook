/** 单个 CEN 知识点：PATCH 重命名，DELETE 删除并清理关系/链路绑定；仅限本人 tagSet='cen' 标签。 */
import { NextResponse } from "next/server";
import { withUser } from "@/lib/api-handler";
import type { AuthenticatedContext } from "@/lib/api-handler";
import { badRequest, notFound, validationError } from "@/lib/api-errors";
import { updateCenTagSchema } from "@/lib/cen/schemas";
import { CenValidationError } from "@/lib/cen/errors";
import { deleteCenTag, updateCenTag } from "@/lib/cen/tags";

type RouteContext = { params: Promise<{ id: string }> };

export const PATCH = withUser(async (req: Request, { user, params }: AuthenticatedContext & RouteContext) => {
    const { id } = await params;
    let raw: unknown;
    try {
        raw = await req.json();
    } catch {
        return badRequest("Invalid JSON body");
    }
    const parsed = updateCenTagSchema.safeParse(raw);
    if (!parsed.success) return validationError("Invalid CEN tag", parsed.error.issues);

    try {
        const tag = await updateCenTag(user.id, id, parsed.data);
        if (!tag) return notFound("CEN tag not found");
        return NextResponse.json({ tag });
    } catch (error) {
        if (error instanceof CenValidationError) return validationError(error.message);
        throw error;
    }
});

export const DELETE = withUser(async (_req: Request, { user, params }: AuthenticatedContext & RouteContext) => {
    const { id } = await params;
    const deleted = await deleteCenTag(user.id, id);
    if (!deleted) return notFound("CEN tag not found");
    return NextResponse.json({ success: true });
});
