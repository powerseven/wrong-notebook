"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useLanguage } from "@/contexts/LanguageContext";
import { apiClient } from "@/lib/api-client";
import { frontendLogger } from "@/lib/frontend-logger";
import type { CenStatsDto } from "@/lib/cen/types";

/** CEN 概览：只读统计接口的数字、榜单与最近链路（fork 自有页面组件） */
export function CenOverview() {
    const { t } = useLanguage();
    const [stats, setStats] = useState<CenStatsDto | null>(null);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        let cancelled = false;
        apiClient.get<CenStatsDto>("/api/cen/stats")
            .then((data) => { if (!cancelled) setStats(data); })
            .catch((error: unknown) => {
                frontendLogger.error("[CEN]", "Failed to load stats", { error });
                if (!cancelled) setFailed(true);
            });
        return () => { cancelled = true; };
    }, []);

    return (
        <Card data-testid="cen-overview">
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
                <CardTitle>{t.cen.overviewTitle}</CardTitle>
                <div className="flex flex-wrap gap-2">
                    <Button asChild variant="link" size="sm">
                        <Link href="#cen-trace-list">{t.cen.openTraceList}</Link>
                    </Button>
                    <Button asChild variant="outline" size="sm">
                        <Link href="/cen/graph">{t.cen.openGraph}</Link>
                    </Button>
                </div>
            </CardHeader>
            <CardContent className="space-y-4">
                {!stats ? (
                    failed ? (
                        <p className="text-sm text-destructive">{t.cen.loadFailed}</p>
                    ) : (
                        <div className="flex justify-center py-4"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
                    )
                ) : (
                    <>
                        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                            <div>
                                <p className="text-sm text-muted-foreground">{t.cen.totalTraces}</p>
                                <p className="text-xl font-semibold" data-testid="cen-overview-total">{stats.totalTraces}</p>
                            </div>
                            <div>
                                <p className="text-sm text-muted-foreground">{t.cen.nodeCount}</p>
                                <p className="text-xl font-semibold" data-testid="cen-overview-nodes">{stats.nodeCount}</p>
                            </div>
                            <div>
                                <p className="text-sm text-muted-foreground">{t.cen.rootCauseRelations}</p>
                                <p className="text-xl font-semibold">{stats.relationCounts.rootCause}</p>
                            </div>
                            <div>
                                <p className="text-sm text-muted-foreground">{t.cen.prerequisiteRelations}</p>
                                <p className="text-xl font-semibold">{stats.relationCounts.prerequisite}</p>
                            </div>
                        </div>
                        <div className="grid gap-4 md:grid-cols-2">
                            <div data-testid="cen-overview-subjects">
                                <h3 className="text-sm font-semibold">{t.cen.tracesBySubject}</h3>
                                {stats.tracesPerSubject.length ? (
                                    <ul className="mt-1 space-y-1 text-sm">
                                        {stats.tracesPerSubject.map((entry) => (
                                            <li key={entry.subject} className="flex justify-between gap-2">
                                                <span>{entry.subject}</span><span>{entry.count}</span>
                                            </li>
                                        ))}
                                    </ul>
                                ) : <p className="mt-1 text-sm text-muted-foreground">{t.cen.overviewEmpty}</p>}
                            </div>
                            <div data-testid="cen-overview-top-tags">
                                <h3 className="text-sm font-semibold">{t.cen.topTags}</h3>
                                {stats.topRootCauseTags.length ? (
                                    <ul className="mt-1 space-y-1 text-sm">
                                        {stats.topRootCauseTags.map((tag) => (
                                            <li key={tag.id} className="flex justify-between gap-2">
                                                <Link className="text-primary underline" href="/cen/graph">{tag.name}</Link>
                                                <span>{tag.count}</span>
                                            </li>
                                        ))}
                                    </ul>
                                ) : <p className="mt-1 text-sm text-muted-foreground">{t.cen.overviewEmpty}</p>}
                            </div>
                        </div>
                        <div data-testid="cen-overview-recent">
                            <h3 className="text-sm font-semibold">{t.cen.recentTraces}</h3>
                            {stats.recentTraces.length ? (
                                <ul className="mt-1 space-y-1 text-sm">
                                    {stats.recentTraces.map((trace) => (
                                        <li key={trace.id}>
                                            <Link className="text-primary underline" href={`/cen/${trace.id}`}>
                                                {trace.summary || trace.errorItemId}
                                            </Link>
                                        </li>
                                    ))}
                                </ul>
                            ) : <p className="mt-1 text-sm text-muted-foreground">{t.cen.overviewEmpty}</p>}
                        </div>
                        {stats && stats.sampledTraces < stats.totalTraces && (
                            <p className="text-xs text-muted-foreground">
                                {t.cen.sampleNote.replace("{count}", String(stats.sampledTraces))}
                            </p>
                        )}
                    </>
                )}
            </CardContent>
        </Card>
    );
}
