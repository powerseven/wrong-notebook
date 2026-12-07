/**
 * CEN 知识点（tagSet='cen'）：GET 列出并附带关系/链路使用次数，POST 幂等创建。
 * 带 notebookId 时共享成员可连带读取该错题本所有者的标签，但管理接口只对本人标签生效。
 */
import { NextResponse } from "next/server";
import { withUser } from "@/lib/api-handler";
import type { AuthenticatedContext } from "@/lib/api-handler";
import { badRequest, forbidden, validationError } from "@/lib/api-errors";
import { createCenTagSchema } from "@/lib/cen/schemas";
import { createCenTag, listCenTags } from "@/lib/cen/tags";
import { CEN_TAG_SET } from "@/lib/cen/types";
import { getCenSharedNotebookOwnerId } from "@/lib/cen/access";

export const GET = withUser(async (req: Request, { user }: AuthenticatedContext) => {
    const { searchParams } = new URL(req.url);
    const cenSet = searchParams.get("cenSet") ?? CEN_TAG_SET;
    const notebookId = searchParams.get("notebookId")?.trim();
    let sharedOwnerId: string | null = null;
    if (notebookId) {
        sharedOwnerId = await getCenSharedNotebookOwnerId(user.id, notebookId);
        if (!sharedOwnerId) return forbidden("Not authorized to access this notebook");
    }
    const tags = await listCenTags(user.id, {
        cenSet,
        userIds: sharedOwnerId ? [user.id, sharedOwnerId] : undefined,
    });
    return NextResponse.json({ tags });
});

export const POST = withUser(async (req: Request, { user }: AuthenticatedContext) => {
    let raw: unknown;
    try {
        raw = await req.json();
    } catch {
        return badRequest("Invalid JSON body");
    }
    const parsed = createCenTagSchema.safeParse(raw);
    if (!parsed.success) return validationError("Invalid CEN tag", parsed.error.issues);

    const tag = await createCenTag(user.id, parsed.data);
    return NextResponse.json({ tag }, { status: 201 });
});
