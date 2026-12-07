/** 列出 CEN 知识点（tagSet='cen'），供关系图展示节点名称；带 notebookId 时可读共享错题本所有者的标签。 */
import { NextResponse } from "next/server";
import { withUser } from "@/lib/api-handler";
import type { AuthenticatedContext } from "@/lib/api-handler";
import { forbidden } from "@/lib/api-errors";
import { prisma } from "@/lib/prisma";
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
    const tags = await prisma.knowledgeTag.findMany({
        where: {
            tagSet: cenSet,
            userId: sharedOwnerId ? { in: [user.id, sharedOwnerId] } : user.id,
        },
        select: { id: true, name: true, subject: true },
        orderBy: [{ name: "asc" }, { id: "asc" }],
        take: 1000,
    });
    return NextResponse.json({ tags });
});
