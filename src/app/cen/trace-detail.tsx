"use client";

import { useCallback, useEffect, useState } from "react";
import { GitBranch, Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { useLanguage } from "@/contexts/LanguageContext";
import { apiClient, ApiError } from "@/lib/api-client";
import { frontendLogger } from "@/lib/frontend-logger";
import { usePageTitle } from "@/lib/page-title";
import type { CenChainNode, CenTagDto, CenTraceDto } from "@/lib/cen/types";
import { MAX_CEN_CHAIN_NODES } from "@/lib/cen/types";
import { CenNodeTagPicker } from "./node-tag-picker";

interface CenTraceDetailProps {
    id: string;
}

/** AI 只返回建议，不写库；用户仍需走现有 PUT 显式保存 */
interface CenExtractResponse {
    chain: CenChainNode[];
    source: "ai" | "deterministic";
    fallbackReason?: string;
}

function nextNodeId(nodes: CenChainNode[]): string {
    const max = nodes.reduce((value, node) => {
        const n = Number(node.id.slice(1));
        return Number.isFinite(n) ? Math.max(value, n) : value;
    }, 0);
    return `c${max + 1}`;
}

/** CEN 单条链路编辑：增删、改名、调整顺序，保存时带 version 做并发校验 */
export function CenTraceDetail({ id }: CenTraceDetailProps) {
    const { t } = useLanguage();
    usePageTitle(t.cen.detailTitle);
    const [trace, setTrace] = useState<CenTraceDto | null>(null);
    const [nodes, setNodes] = useState<CenChainNode[]>([]);
    const [tags, setTags] = useState<CenTagDto[]>([]);
    const [loading, setLoading] = useState(true);
    const [notice, setNotice] = useState("");
    const [saving, setSaving] = useState(false);
    const [extracting, setExtracting] = useState(false);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const [data, tagData] = await Promise.all([
                apiClient.get<{ trace: CenTraceDto }>(`/api/cen/traces/${encodeURIComponent(id)}`),
                apiClient.get<{ tags: CenTagDto[] }>("/api/cen/tags"),
            ]);
            setTrace(data.trace);
            setNodes(data.trace.chain);
            setTags(tagData.tags);
        } catch (error) {
            frontendLogger.error("[CEN]", "Failed to load trace", { error });
            setNotice(t.cen.notFound);
        } finally {
            setLoading(false);
        }
    }, [id, t.cen.notFound]);

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- 数据请求：进入页面时读取链路
        void load();
    }, [load]);

    const move = (index: number, offset: number): void => {
        setNodes((current) => {
            const target = index + offset;
            if (target < 0 || target >= current.length) return current;
            const next = [...current];
            [next[index], next[target]] = [next[target], next[index]];
            return next;
        });
    };

    const bindTag = (nodeId: string, tagId: string | undefined): void => {
        setNodes((current) => current.map((node) => (node.id === nodeId ? { ...node, tagId } : node)));
    };

    const handleTagCreated = (tag: CenTagDto): void => {
        setTags((current) => [...current.filter((item) => item.id !== tag.id), tag].sort((a, b) => a.name.localeCompare(b.name)));
    };

    const extractSuggestion = async (): Promise<void> => {
        if (!trace) return;
        setExtracting(true);
        setNotice("");
        try {
            const data = await apiClient.post<CenExtractResponse>("/api/cen/extract", {
                errorItemId: trace.errorItemId,
            });
            setNodes(data.chain);
            setNotice(data.source === "ai" ? t.cen.aiExtracted : t.cen.aiExtractFallback);
        } catch (error) {
            frontendLogger.error("[CEN]", "Failed to generate chain suggestion", { error });
            setNotice(t.cen.aiExtractFailed);
        } finally {
            setExtracting(false);
        }
    };

    const save = async (): Promise<void> => {
        if (!trace) return;
        setSaving(true);
        setNotice("");
        try {
            const data = await apiClient.put<{ trace: CenTraceDto }>(`/api/cen/traces/${encodeURIComponent(id)}`, {
                version: trace.version,
                chain: nodes.filter((node) => node.label.trim().length > 0),
            });
            setTrace(data.trace);
            setNodes(data.trace.chain);
            setNotice(t.cen.saved);
        } catch (error) {
            frontendLogger.error("[CEN]", "Failed to save trace", { error });
            setNotice(error instanceof ApiError && error.status === 409 ? t.cen.versionConflict : t.cen.saveFailed);
            await load();
        } finally {
            setSaving(false);
        }
    };

    return (
        <main className="mx-auto min-h-screen max-w-3xl px-4 py-6 md:px-8 md:py-8">
            <div className="space-y-6">
                <PageHeader title={t.cen.detailTitle} description={t.cen.subtitle} backHref="/cen" />
                {loading ? (
                    <div className="flex justify-center py-8"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
                ) : !trace ? (
                    <p className="text-sm text-destructive">{notice || t.cen.notFound}</p>
                ) : (
                    <section className="space-y-4">
                        <p className="text-sm text-muted-foreground">
                            {t.cen.errorItem}: {trace.errorItemId} · {t.cen.chainVersion}: {trace.version}
                        </p>
                        <h2 className="text-lg font-semibold">{t.cen.chainTitle}</h2>
                        <p className="text-xs text-muted-foreground">{t.cen.chainHint}</p>
                        {nodes.length === 0 && <p className="text-sm text-muted-foreground">{t.cen.chainEmpty}</p>}
                        <ol className="space-y-2" data-testid="cen-chain">
                            {nodes.map((node, index) => (
                                <li key={node.id} className="flex flex-wrap items-center gap-2 rounded-lg border p-2">
                                    <span className="w-8 shrink-0 text-center text-sm text-muted-foreground">{index + 1}</span>
                                    <input
                                        aria-label={`${t.cen.nodeLabel} ${index + 1}`}
                                        data-testid="cen-chain-input"
                                        className="min-w-0 flex-1 rounded-md border bg-background px-3 py-2 text-sm"
                                        value={node.label}
                                        onChange={(event) => {
                                            const label = event.target.value;
                                            setNodes((current) => current.map((item) => item.id === node.id ? { ...item, label } : item));
                                        }}
                                    />
                                    <CenNodeTagPicker
                                        index={index + 1}
                                        tagId={node.tagId}
                                        tags={tags}
                                        onBind={(tagId) => bindTag(node.id, tagId)}
                                        onCreated={handleTagCreated}
                                    />
                                    <Button type="button" variant="outline" size="sm" onClick={() => move(index, -1)} disabled={index === 0}>
                                        ↑ <span className="sr-only">{t.cen.moveUp}</span>
                                    </Button>
                                    <Button type="button" variant="outline" size="sm" onClick={() => move(index, 1)} disabled={index === nodes.length - 1}>
                                        ↓ <span className="sr-only">{t.cen.moveDown}</span>
                                    </Button>
                                    <Button type="button" variant="ghost" size="sm" onClick={() => setNodes((current) => current.filter((item) => item.id !== node.id))}>
                                        {t.cen.remove}
                                    </Button>
                                </li>
                            ))}
                        </ol>
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            data-testid="cen-add-node"
                            disabled={nodes.length >= MAX_CEN_CHAIN_NODES}
                            onClick={() => setNodes((current) => [...current, { id: nextNodeId(current), label: "" }])}
                        >
                            <GitBranch className="mr-2 h-4 w-4" />{t.cen.addNode}
                        </Button>
                        <div className="flex flex-wrap items-center gap-3">
                            <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                data-testid="cen-ai-extract"
                                disabled={extracting || saving}
                                onClick={() => void extractSuggestion()}
                            >
                                {extracting
                                    ? <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                    : <Sparkles className="mr-2 h-4 w-4" />}
                                {extracting ? t.cen.aiExtracting : t.cen.aiExtract}
                            </Button>
                        </div>
                        <div className="flex items-center gap-3">
                            <Button type="button" size="sm" data-testid="cen-save" onClick={() => void save()} disabled={saving}>
                                {saving ? t.cen.saving : t.cen.save}
                            </Button>
                            {notice && <span className="text-sm text-muted-foreground" data-testid="cen-detail-notice">{notice}</span>}
                        </div>
                    </section>
                )}
            </div>
        </main>
    );
}
