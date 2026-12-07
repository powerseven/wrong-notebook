/**
 * CEN 关系集合：GET 按用户/体系/类型列出，POST 创建（可按需创建 tagSet='cen' 的知识点）。
 */
import { NextResponse } from "next/server";
import { withUser } from "@/lib/api-handler";
import type { AuthenticatedContext } from "@/lib/api-handler";
import { badRequest, notFound, validationError } from "@/lib/api-errors";
import { CenValidationError } from "@/lib/cen/errors";
import { createCenRelation, listCenRelations } from "@/lib/cen/relations";
import { createCenRelationSchema } from "@/lib/cen/schemas";
import { CenNotFoundError } from "@/lib/cen/errors";
import { CEN_RELATION_KINDS } from "@/lib/cen/types";
import type { CenRelationKind } from "@/lib/cen/types";

export const GET = withUser(async (req: Request, { user }: AuthenticatedContext) => {
    const { searchParams } = new URL(req.url);
    const rawKind = searchParams.get("kind");
    const kind = CEN_RELATION_KINDS.find((value) => value === rawKind) as CenRelationKind | undefined;
    const relations = await listCenRelations(user.id, {
        cenSet: searchParams.get("cenSet") ?? undefined,
        kind,
        tagId: searchParams.get("tagId") ?? undefined,
    });
    return NextResponse.json({ relations });
});

export const POST = withUser(async (req: Request, { user }: AuthenticatedContext) => {
    let raw: unknown;
    try {
        raw = await req.json();
    } catch {
        return badRequest("Invalid JSON body");
    }
    const parsed = createCenRelationSchema.safeParse(raw);
    if (!parsed.success) return validationError("Invalid CEN relation", parsed.error.issues);

    try {
        const relation = await createCenRelation(user.id, parsed.data);
        return NextResponse.json({ relation }, { status: 201 });
    } catch (error) {
        if (error instanceof CenNotFoundError) return notFound("CEN tag not found");
        if (error instanceof CenValidationError) return validationError(error.message);
        throw error;
    }
});
