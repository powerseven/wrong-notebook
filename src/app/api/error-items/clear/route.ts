import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { internalError } from "@/lib/api-errors";
import { withUser } from "@/lib/api-handler";
import type { AuthenticatedContext } from "@/lib/api-handler";
import { createLogger } from "@/lib/logger";
import { deleteCenTracesForAuthorizedErrorItems } from "@/lib/cen/lifecycle";

const logger = createLogger('api:error-items:clear');

export const DELETE = withUser(async (_req: Request, { user }: AuthenticatedContext) => {
    try {
        // 清空自有数据：无错题本的自己的题，以及自己错题本中的全部题目（含成员录入的题）；
        // 成员录入到他人错题本的题归该错题本所有，不在此清空
        const clearWhere: Prisma.ErrorItemWhereInput = {
            OR: [
                { userId: user.id, subjectId: null },
                { subject: { userId: user.id } },
            ],
        };
        await prisma.$transaction(async (tx) => {
            const items = await tx.errorItem.findMany({ where: clearWhere, select: { id: true } });
            await tx.errorItem.deleteMany({ where: clearWhere });
            await deleteCenTracesForAuthorizedErrorItems(items.map((item) => item.id), tx);
        });

        return NextResponse.json({ message: "Error data cleared successfully" });
    } catch (error) {
        logger.error({ error }, 'Error clearing error data');
        return internalError("Failed to clear error data");
    }
});
