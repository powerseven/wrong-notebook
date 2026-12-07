"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { GitBranch, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { useLanguage } from "@/contexts/LanguageContext";
import { apiClient } from "@/lib/api-client";
import { frontendLogger } from "@/lib/frontend-logger";
import { usePageTitle } from "@/lib/page-title";
import type { CenTraceDto } from "@/lib/cen/types";

/** CEN 根因链列表（fork 自有页面组件） */
export function CenTraceList() {
    const { t } = useLanguage();
    usePageTitle(t.cen.title);
    const [traces, setTraces] = useState<CenTraceDto[]>([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState(false);
    const [errorItemId, setErrorItemId] = useState("");
    const [notice, setNotice] = useState("");

    const load = useCallback(async () => {
        setLoadError(false);
        try {
            const data = await apiClient.get<{ traces: CenTraceDto[] }>("/api/cen/traces");
            setTraces(data.traces);
        } catch (error) {
            frontendLogger.error("[CEN]", "Failed to load traces", { error });
            setLoadError(true);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- 数据请求：进入页面时读取 CEN 链路
        void load();
    }, [load]);

    const create = async (): Promise<void> => {
        const id = errorItemId.trim();
        if (!id) return;
        try {
            await apiClient.post("/api/cen/traces", { errorItemId: id, chain: [] });
            setErrorItemId("");
            setNotice(t.cen.created);
            await load();
        } catch (error) {
            frontendLogger.error("[CEN]", "Failed to create trace", { error });
            setNotice(t.cen.createFailed);
        }
    };

    return (
        <main className="mx-auto min-h-screen max-w-5xl px-4 py-6 md:px-8 md:py-8">
            <div className="space-y-6">
                <PageHeader
                    title={t.cen.title}
                    description={t.cen.subtitle}
                    actions={
                        <Button variant="outline" size="sm" onClick={() => void load()}>
                            {t.cen.refresh}
                        </Button>
                    }
                />

                <div className="flex flex-col gap-2 rounded-lg border p-4 sm:flex-row sm:items-center">
                    <label className="text-sm font-medium" htmlFor="cen-error-item-id">{t.cen.errorItemId}</label>
                    <input
                        id="cen-error-item-id"
                        className="min-w-0 flex-1 rounded-md border bg-background px-3 py-2 text-sm"
                        value={errorItemId}
                        onChange={(event) => setErrorItemId(event.target.value)}
                        placeholder={t.cen.errorItemId}
                    />
                    <Button size="sm" onClick={() => void create()} disabled={!errorItemId.trim()}>
                        {t.cen.newTrace}
                    </Button>
                </div>
                {notice && <p className="text-sm text-muted-foreground">{notice}</p>}

                <section id="cen-trace-list" className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="text-lg font-semibold">{t.cen.listTitle}</h2>
                        <Link className="text-sm text-primary underline" href="/cen/graph">{t.cen.openGraph}</Link>
                    </div>
                    {loading ? (
                        <div className="flex justify-center py-8"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
                    ) : loadError ? (
                        <p className="text-sm text-destructive">{t.cen.loadFailed}</p>
                    ) : traces.length === 0 ? (
                        <EmptyState icon={GitBranch} title={t.cen.listTitle} description={t.cen.listEmpty} />
                    ) : (
                        <ul className="space-y-2" data-testid="cen-trace-list">
                            {traces.map((trace) => (
                                <li key={trace.id} className="rounded-lg border p-4">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <Link className="font-medium text-primary underline" href={`/cen/${trace.id}`}>
                                            {trace.chain.map((node) => node.label).join(" → ") || t.cen.chainEmpty}
                                        </Link>
                                        <span className="text-xs text-muted-foreground">
                                            {t.cen.chainVersion} {trace.version} · {new Date(trace.updatedAt).toLocaleString()}
                                        </span>
                                    </div>
                                    <p className="mt-1 text-sm text-muted-foreground">
                                        {t.cen.errorItem}: {trace.errorItemId} · {t.cen.nodes}: {trace.chain.length}
                                    </p>
                                </li>
                            ))}
                        </ul>
                    )}
                </section>
            </div>
        </main>
    );
}
