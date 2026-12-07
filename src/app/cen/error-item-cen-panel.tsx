"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { GitBranch, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/contexts/LanguageContext";
import { apiClient } from "@/lib/api-client";
import { frontendLogger } from "@/lib/frontend-logger";
import type { CenTraceDto } from "@/lib/cen/types";

interface CenErrorItemPanelProps {
    errorItemId: string;
    /** 只读共享成员不能创建链路，只显示已有链路的入口 */
    readOnly?: boolean;
}

/** 错题详情里的 CEN 入口：有链路展示根因摘要，无链路提供新建动作（fork 自有组件） */
export function CenErrorItemPanel({ errorItemId, readOnly = false }: CenErrorItemPanelProps) {
    const { t } = useLanguage();
    const [trace, setTrace] = useState<CenTraceDto | null>(null);
    const [loading, setLoading] = useState(true);
    const [creating, setCreating] = useState(false);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        let cancelled = false;
        apiClient.get<{ traces: CenTraceDto[] }>(`/api/cen/traces?errorItemId=${encodeURIComponent(errorItemId)}`)
            .then((data) => { if (!cancelled) setTrace(data.traces[0] ?? null); })
            .catch((error: unknown) => {
                frontendLogger.error("[CEN]", "Failed to check trace for error item", { error });
                if (!cancelled) setFailed(true);
            })
            .finally(() => { if (!cancelled) setLoading(false); });
        return () => { cancelled = true; };
    }, [errorItemId]);

    const create = async (): Promise<void> => {
        if (creating) return;
        setCreating(true);
        setFailed(false);
        try {
            const { trace: created } = await apiClient.post<{ trace: CenTraceDto }>("/api/cen/traces", {
                errorItemId,
                chain: [],
            });
            setTrace(created);
        } catch (error) {
            frontendLogger.error("[CEN]", "Failed to create trace from error item", { error });
            setFailed(true);
        } finally {
            setCreating(false);
        }
    };

    return (
        <section className="space-y-2 rounded-lg border p-4" data-testid="cen-error-item-panel">
            <div className="flex items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 font-semibold">
                    <GitBranch className="h-4 w-4" />
                    {t.cen.panelTitle}
                </h2>
                <Button asChild variant="link" size="sm">
                    <Link href="/cen">{t.cen.openTraceList}</Link>
                </Button>
            </div>
            {loading ? (
                <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
            ) : trace ? (
                <>
                    <p className="text-sm text-muted-foreground" data-testid="cen-error-item-summary">
                        {trace.chain.map((node) => node.label).join(" → ") || t.cen.chainEmpty}
                    </p>
                    <Button asChild variant="outline" size="sm">
                        <Link href={`/cen/${trace.id}`} data-testid="cen-error-item-trace-link">{t.cen.panelOpen}</Link>
                    </Button>
                </>
            ) : (
                <div className="space-y-2">
                    <p className="text-sm text-muted-foreground">{t.cen.panelNoTrace}</p>
                    {!readOnly && (
                        <Button size="sm" onClick={() => void create()} disabled={creating} data-testid="cen-create-trace">
                            {creating ? t.cen.panelCreating : t.cen.panelCreate}
                        </Button>
                    )}
                </div>
            )}
            {failed && <p className="text-sm text-destructive">{t.cen.panelCreateFailed}</p>}
        </section>
    );
}
