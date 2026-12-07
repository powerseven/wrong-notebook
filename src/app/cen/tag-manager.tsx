"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/contexts/LanguageContext";
import { apiClient } from "@/lib/api-client";
import { frontendLogger } from "@/lib/frontend-logger";
import { cn } from "@/lib/utils";
import { CEN_TAGS_CHANGED_EVENT } from "@/lib/cen/types";
import type { CenTagDto } from "@/lib/cen/types";

interface CenTagManagerProps {
    className?: string;
}

/** CEN 知识点自助管理：列表/统计、搜索、创建、改名与二次确认删除（fork 自有组件）。 */
export function CenTagManager({ className }: CenTagManagerProps) {
    const { t } = useLanguage();
    const [tags, setTags] = useState<CenTagDto[]>([]);
    const [search, setSearch] = useState("");
    const [newName, setNewName] = useState("");
    const [editingId, setEditingId] = useState<string | null>(null);
    const [editingName, setEditingName] = useState("");
    const [deletingId, setDeletingId] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);
    const [notice, setNotice] = useState("");

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const data = await apiClient.get<{ tags: CenTagDto[] }>("/api/cen/tags");
            setTags(data.tags);
        } catch (error) {
            frontendLogger.error("[CEN]", "Failed to load tags", { error });
            setNotice(t.cen.tagManagerFailed);
        } finally {
            setLoading(false);
        }
    }, [t.cen.tagManagerFailed]);

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- 数据请求：进入页面时读取知识点列表
        void load();
    }, [load]);

    useEffect(() => {
        const refresh = () => { void load(); };
        window.addEventListener(CEN_TAGS_CHANGED_EVENT, refresh);
        return () => window.removeEventListener(CEN_TAGS_CHANGED_EVENT, refresh);
    }, [load]);

    const filtered = useMemo(() => {
        const keyword = search.trim().toLowerCase();
        return keyword ? tags.filter((tag) => tag.name.toLowerCase().includes(keyword)) : tags;
    }, [search, tags]);

    const create = async (): Promise<void> => {
        const name = newName.trim();
        if (!name) {
            setNotice(t.cen.tagManagerNameRequired);
            return;
        }
        try {
            await apiClient.post("/api/cen/tags", { name });
            setNewName("");
            setNotice(t.cen.tagManagerCreated);
            await load();
        } catch (error) {
            frontendLogger.error("[CEN]", "Failed to create tag", { error });
            setNotice(t.cen.tagManagerFailed);
        }
    };

    const saveRename = async (id: string): Promise<void> => {
        const name = editingName.trim();
        if (!name) {
            setNotice(t.cen.tagManagerNameRequired);
            return;
        }
        try {
            await apiClient.patch(`/api/cen/tags/${encodeURIComponent(id)}`, { name });
            setEditingId(null);
            setNotice(t.cen.tagManagerRenamed);
            await load();
        } catch (error) {
            frontendLogger.error("[CEN]", "Failed to rename tag", { error });
            setNotice(t.cen.tagManagerFailed);
        }
    };

    const remove = async (id: string): Promise<void> => {
        try {
            await apiClient.delete(`/api/cen/tags/${encodeURIComponent(id)}`);
            setDeletingId(null);
            setNotice(t.cen.tagManagerDeleted);
            await load();
        } catch (error) {
            frontendLogger.error("[CEN]", "Failed to delete tag", { error });
            setNotice(t.cen.tagManagerFailed);
        }
    };

    return (
        <section className={cn("space-y-3 rounded-lg border p-4", className)} data-testid="cen-tag-manager">
            <div>
                <h2 className="text-sm font-semibold">{t.cen.tagManagerTitle}</h2>
                <p className="text-xs text-muted-foreground">{t.cen.tagManagerHint}</p>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
                <input
                    aria-label={t.cen.tagManagerSearch}
                    data-testid="cen-tag-search"
                    className="min-w-0 flex-1 rounded-md border bg-background px-3 py-2 text-sm"
                    placeholder={t.cen.tagManagerSearch}
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                />
                <input
                    aria-label={t.cen.tagManagerCreatePlaceholder}
                    data-testid="cen-tag-new-name"
                    className="min-w-0 flex-1 rounded-md border bg-background px-3 py-2 text-sm"
                    placeholder={t.cen.tagManagerCreatePlaceholder}
                    value={newName}
                    onChange={(event) => setNewName(event.target.value)}
                />
                <Button size="sm" data-testid="cen-tag-create" disabled={!newName.trim()} onClick={() => void create()}>
                    {t.cen.tagManagerCreate}
                </Button>
                <Button size="sm" variant="outline" data-testid="cen-tag-refresh" onClick={() => void load()}>
                    {t.cen.refresh}
                </Button>
            </div>
            {notice && <p className="text-sm text-muted-foreground" role="status" data-testid="cen-tag-notice">{notice}</p>}
            {loading ? (
                <div className="flex justify-center py-4"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
            ) : filtered.length === 0 ? (
                <p className="text-sm text-muted-foreground">{search ? t.cen.graphEmpty : t.cen.tagManagerEmpty}</p>
            ) : (
                <ul className="space-y-1" data-testid="cen-tag-list">
                    {filtered.map((tag) => (
                        <li key={tag.id} data-testid="cen-tag-row" data-tag-id={tag.id} className="flex flex-wrap items-center justify-between gap-2 rounded border px-3 py-2 text-sm">
                            {editingId === tag.id ? (
                                <input
                                    aria-label={t.cen.tagManagerRename}
                                    data-testid="cen-tag-rename-input"
                                    className="min-w-0 flex-1 rounded-md border bg-background px-2 py-1 text-sm"
                                    value={editingName}
                                    onChange={(event) => setEditingName(event.target.value)}
                                />
                            ) : (
                                <span data-testid="cen-tag-name">{tag.name}</span>
                            )}
                            <span className="text-muted-foreground" data-testid="cen-tag-count">{t.cen.tagManagerCount.replace("{count}", String(tag.count))}</span>
                            {editingId === tag.id ? (
                                <span className="flex gap-1">
                                    <Button size="sm" data-testid="cen-tag-rename-save" onClick={() => void saveRename(tag.id)}>{t.cen.tagManagerRenameSave}</Button>
                                    <Button size="sm" variant="ghost" data-testid="cen-tag-rename-cancel" onClick={() => setEditingId(null)}>{t.cen.tagManagerRenameCancel}</Button>
                                </span>
                            ) : deletingId === tag.id ? (
                                <span className="flex flex-wrap items-center gap-2">
                                    <span className="text-destructive">{t.cen.tagManagerDeleteAsk.replace("{name}", tag.name)}</span>
                                    <Button size="sm" variant="destructive" data-testid="cen-tag-delete-confirm" onClick={() => void remove(tag.id)}>{t.cen.tagManagerDeleteConfirm}</Button>
                                    <Button size="sm" variant="ghost" data-testid="cen-tag-delete-cancel" onClick={() => setDeletingId(null)}>{t.cen.tagManagerDeleteCancel}</Button>
                                </span>
                            ) : (
                                <span className="flex gap-1">
                                    <Button size="sm" variant="ghost" data-testid="cen-tag-rename" onClick={() => { setEditingId(tag.id); setEditingName(tag.name); }}>{t.cen.tagManagerRename}</Button>
                                    <Button size="sm" variant="ghost" data-testid="cen-tag-delete" onClick={() => setDeletingId(tag.id)}>{t.cen.tagManagerDelete}</Button>
                                </span>
                            )}
                        </li>
                    ))}
                </ul>
            )}
        </section>
    );
}
