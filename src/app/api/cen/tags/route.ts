/** 列出当前用户的 CEN 知识点（tagSet='cen'），供关系图展示节点名称。 */
import { NextResponse } from "next/server";
import { withUser } from "@/lib/api-handler";
import type { AuthenticatedContext } from "@/lib/api-handler";
import { prisma } from "@/lib/prisma";
import { CEN_TAG_SET } from "@/lib/cen/types";

export const GET = withUser(async (req: Request, { user }: AuthenticatedContext) => {
    const { searchParams } = new URL(req.url);
    const cenSet = searchParams.get("cenSet") ?? CEN_TAG_SET;
    const tags = await prisma.knowledgeTag.findMany({
        where: { userId: user.id, tagSet: cenSet },
        select: { id: true, name: true, subject: true },
        orderBy: [{ name: "asc" }, { id: "asc" }],
        take: 1000,
    });
    return NextResponse.json({ tags });
});
