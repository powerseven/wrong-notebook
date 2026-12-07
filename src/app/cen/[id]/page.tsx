import { CenTraceDetail } from "../trace-detail";

interface CenTraceDetailPageProps {
    params: Promise<{ id: string }>;
}

/** CEN 链路详情路由 */
export default async function CenTraceDetailPage({ params }: CenTraceDetailPageProps) {
    const { id } = await params;
    return <CenTraceDetail id={id} />;
}
