/**
 * CEN 统计概览（只读）：按当前用户可访问的错题本范围返回聚合数字与最近链路。
 */
import { NextResponse } from "next/server";
import { withUser } from "@/lib/api-handler";
import type { AuthenticatedContext } from "@/lib/api-handler";
import { getCenStats } from "@/lib/cen/stats";

export const GET = withUser(async (_req: Request, { user }: AuthenticatedContext) => {
    return NextResponse.json(await getCenStats(user.id));
});
