"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { useLanguage } from "@/contexts/LanguageContext";
import { apiClient } from "@/lib/api-client";
import { frontendLogger } from "@/lib/frontend-logger";
import { usePageTitle } from "@/lib/page-title";
import { cn } from "@/lib/utils";
import { buildCenRelationTree, findCenGraphRoots, findCenRelationCycles } from "@/lib/cen/relation-graph";
import type { CenGraphNode } from "@/lib/cen/relation-graph";
import { CEN_TAGS_CHANGED_EVENT } from "@/lib/cen/types";
import type { CenRelationDto, CenRelationKind, CenTagDto } from "@/lib/cen/types";

interface CenRelationGraphProps {
    className?: string;
}

/** CEN 关系图：用嵌套列表呈现 from → to，无需图表库 */
export function CenRelationGraph({ className }: CenRelationGraphProps) {
    const { t } = useLanguage();
    usePageTitle(t.cen.graphTitle);
    const [relations, setRelations] = useState<CenRelationDto[]>([]);
    const [tags, setTags] = useState<CenTagDto[]>([]);
    const [kind, setKind] = useState<CenRelationKind>("root-cause");
    const [rootId, setRootId] = useState("");
    const [fromLabel, setFromLabel] = useState("");
    const [toLabel, setToLabel] = useState("");
    const [loading, setLoading] = useState(true);
    const [notice, setNotice] = useState("");

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const [relationData, tagData] = await Promise.all([
                apiClient.get<{ relations: CenRelationDto[] }>("/api/cen/relations"),
                apiClient.get<{ tags: CenTagDto[] }>("/api/cen/tags"),
            ]);
            setRelations(relationData.relations);
            setTags(tagData.tags);
        } catch (error) {
            frontendLogger.error("[CEN]", "Failed to load relation graph", { error });
            setNotice(t.cen.loadFailed);
        } finally {
            setLoading(false);
        }
    }, [t.cen.loadFailed]);

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- 数据请求：进入页面时读取关系与标签
        void load();
    }, [load]);

    const nameById = useMemo(() => new Map(tags.map((tag) => [tag.id, tag.name])), [tags]);
    const scoped = useMemo(() => relations.filter((relation) => relation.kind === kind), [relations, kind]);
    const roots = useMemo(() => findCenGraphRoots(scoped, kind, tags.map((tag) => tag.id)), [scoped, kind, tags]);
    const tree = useMemo(() => buildCenRelationTree(scoped, kind, rootId || undefined, tags.map((tag) => tag.id)), [scoped, kind, rootId, tags]);
    const cycles = useMemo(() => findCenRelationCycles(scoped, kind), [scoped, kind]);

    const create = async (): Promise<void> => {
        if (!fromLabel.trim() || !toLabel.trim()) return;
        try {
            await apiClient.post("/api/cen/relations", { fromLabel: fromLabel.trim(), toLabel: toLabel.trim(), kind });
            setFromLabel("");
            setToLabel("");
            setNotice(t.cen.relationCreated);
            await load();
            window.dispatchEvent(new CustomEvent(CEN_TAGS_CHANGED_EVENT));
        } catch (error) {
            frontendLogger.error("[CEN]", "Failed to create relation", { error });
            setNotice(t.cen.relationFailed);
        }
    };

    const remove = async (id: string): Promise<void> => {
        try {
            await apiClient.delete(`/api/cen/relations/${encodeURIComponent(id)}`);
            await load();
            window.dispatchEvent(new CustomEvent(CEN_TAGS_CHANGED_EVENT));
        } catch (error) {
            frontendLogger.error("[CEN]", "Failed to delete relation", { error });
            setNotice(t.cen.relationFailed);
        }
    };

    const renderNode = (node: CenGraphNode, depth: number): ReactNode => (
        <li key={`${node.tagId}-${depth}`} className="ml-2 border-l pl-3">
            <span className="text-sm">{nameById.get(node.tagId) ?? node.tagId}</span>
            {node.children.length > 0 && <ul className="mt-1 space-y-1">{node.children.map((child) => renderNode(child, depth + 1))}</ul>}
        </li>
    );

    return (
        <main className={cn("mx-auto min-h-screen max-w-5xl px-4 py-6 md:px-8 md:py-8", className)}>
            <div className="space-y-6">
                <PageHeader title={t.cen.graphTitle} description={t.cen.subtitle} backHref="/cen" />

                <div className="flex flex-wrap gap-2">
                    <Button variant={kind === "root-cause" ? "default" : "outline"} size="sm" onClick={() => { setKind("root-cause"); setRootId(""); }}>
                        {t.cen.rootCause}
                    </Button>
                    <Button variant={kind === "prerequisite" ? "default" : "outline"} size="sm" onClick={() => { setKind("prerequisite"); setRootId(""); }}>
                        {t.cen.prerequisite}
                    </Button>
                </div>

                <div className="space-y-2 rounded-lg border p-4">
                    <div className="flex flex-col gap-2 sm:flex-row">
                        <input aria-label={t.cen.fromLabel} className="min-w-0 flex-1 rounded-md border bg-background px-3 py-2 text-sm" value={fromLabel} onChange={(event) => setFromLabel(event.target.value)} placeholder={t.cen.fromLabel} />
                        <input aria-label={t.cen.toLabel} className="min-w-0 flex-1 rounded-md border bg-background px-3 py-2 text-sm" value={toLabel} onChange={(event) => setToLabel(event.target.value)} placeholder={t.cen.toLabel} />
                        <Button size="sm" data-testid="cen-create-relation" onClick={() => void create()} disabled={!fromLabel.trim() || !toLabel.trim()}>{t.cen.createRelation}</Button>
                    </div>
                    <label className="flex flex-wrap items-center gap-2 text-sm">
                        {t.cen.rootSelect}
                        <select className="rounded-md border bg-background px-2 py-1" value={rootId} onChange={(event) => setRootId(event.target.value)}>
                            <option value="">{t.cen.allRoots}</option>
                            {roots.map((id) => <option key={id} value={id}>{nameById.get(id) ?? id}</option>)}
                        </select>
                    </label>
                </div>
                {notice && <p className="text-sm text-muted-foreground" data-testid="cen-graph-notice">{notice}</p>}

                {loading ? (
                    <div className="flex justify-center py-8"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
                ) : (
                    <section className="space-y-3">
                        {cycles.length > 0 && <p className="text-sm text-destructive">{t.cen.cycleWarning}</p>}
                        {tree.length === 0 ? (
                            <p className="text-sm text-muted-foreground">{t.cen.graphEmpty}</p>
                        ) : (
                            <ul data-testid="cen-graph-tree" className="space-y-4">
                                {tree.map((node, index) => renderNode(node, index))}
                            </ul>
                        )}
                        {scoped.length > 0 && (
                            <ul className="space-y-1" data-testid="cen-relation-list">
                                {scoped.map((relation) => (
                                    <li key={relation.id} className="flex flex-wrap items-center justify-between gap-2 rounded border px-3 py-2 text-sm">
                                        <span>{nameById.get(relation.fromTagId) ?? relation.fromTagId} → {nameById.get(relation.toTagId) ?? relation.toTagId}</span>
                                        <Button variant="ghost" size="sm" onClick={() => void remove(relation.id)}>{t.cen.deleteRelation}</Button>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </section>
                )}
            </div>
        </main>
    );
}
