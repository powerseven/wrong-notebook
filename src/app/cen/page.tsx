import { CenOverview } from "./cen-overview";
import { CenTraceList } from "./trace-list";

/** CEN 根因追寻首页（fork 自有路由）：概览 + 链路列表 */
export default function CenPage() {
    return (
        <>
            <CenOverview />
            <CenTraceList />
        </>
    );
}