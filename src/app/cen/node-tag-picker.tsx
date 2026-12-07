"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/contexts/LanguageContext";
import { apiClient } from "@/lib/api-client";
import { frontendLogger } from "@/lib/frontend-logger";
import type { CenTagDto } from "@/lib/cen/types";

const CREATE_VALUE = "__create__";

interface CenNodeTagPickerProps {
    /** 节点序号，仅用于无障碍标签 */
    index: number;
    tagId?: string;
    tags: CenTagDto[];
    onBind: (tagId: string | undefined) => void;
    onCreated: (tag: CenTagDto) => void;
}

/** 单个链路节点的 CEN 知识点选择器：绑定已有标签，或就地新建并绑定 */
export function CenNodeTagPicker({ index, tagId, tags, onBind, onCreated }: CenNodeTagPickerProps) {
    const { t } = useLanguage();
    const [creating, setCreating] = useState(false);
    const [name, setName] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");

    const create = async (): Promise<void> => {
        const trimmed = name.trim();
        if (!trimmed || busy) return;
        setBusy(true);
        setError("");
        try {
            const data = await apiClient.post<{ tag: CenTagDto }>("/api/cen/tags", { name: trimmed });
            onCreated(data.tag);
            onBind(data.tag.id);
            setCreating(false);
            setName("");
        } catch (cause) {
            frontendLogger.error("[CEN]", "Failed to create tag", { error: cause });
            setError(t.cen.tagCreateFailed);
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="flex flex-wrap items-center gap-1">
            <select
                aria-label={`${t.cen.nodeTag} ${index}`}
                data-testid="cen-chain-tag"
                className="max-w-full rounded-md border bg-background px-2 py-1 text-sm"
                value={creating ? CREATE_VALUE : tagId ?? ""}
                onChange={(event) => {
                    const value = event.target.value;
                    setError("");
                    if (value === CREATE_VALUE) {
                        setCreating(true);
                        return;
                    }
                    setCreating(false);
                    onBind(value || undefined);
                }}
            >
                <option value="">{t.cen.tagUnbound}</option>
                {tags.map((tag) => (
                    <option key={tag.id} value={tag.id}>{tag.name}（{tag.count}）</option>
                ))}
                <option value={CREATE_VALUE}>{t.cen.tagCreate}</option>
            </select>
            {creating && (
                <>
                    <input
                        aria-label={`${t.cen.tagCreate} ${index}`}
                        data-testid="cen-chain-tag-new"
                        className="min-w-0 flex-1 rounded-md border bg-background px-2 py-1 text-sm"
                        value={name}
                        onChange={(event) => setName(event.target.value)}
                        placeholder={t.cen.tagCreatePlaceholder}
                    />
                    <Button type="button" size="sm" data-testid="cen-chain-tag-create" disabled={!name.trim() || busy} onClick={() => void create()}>
                        {t.cen.create}
                    </Button>
                </>
            )}
            {error && <span className="text-xs text-destructive" data-testid="cen-chain-tag-error">{error}</span>}
        </div>
    );
}
