/** 按 ID 删除当前用户的一条 CEN 关系。 */
import { NextResponse } from "next/server";
import { withUser } from "@/lib/api-handler";
import type { AuthenticatedContext } from "@/lib/api-handler";
import { notFound } from "@/lib/api-errors";
import { deleteCenRelation } from "@/lib/cen/relations";

type RouteContext = { params: Promise<{ id: string }> };

export const DELETE = withUser(async (_req: Request, { user, params }: AuthenticatedContext & RouteContext) => {
    const { id } = await params;
    const deleted = await deleteCenRelation(user.id, id);
    if (!deleted) return notFound("CEN relation not found");
    return NextResponse.json({ success: true });
});
