// @vitest-environment node
/** CEN AI 提取 API（真实 SQLite + 模拟 AI/额度）：显式触发、只读、不写库、失败回退。 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({
    prisma: undefined as PrismaClient | undefined,
    session: null as null | { user: { id: string; email: string; role: string }; expires: string },
    getAIService: vi.fn(),
    consumeAiQuota: vi.fn(),
    run: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ get prisma() { return mocks.prisma; } }));
vi.mock("next-auth", () => ({ getServerSession: vi.fn(async () => mocks.session) }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/logger", () => ({ createLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }) }));
vi.mock("@/lib/ai", () => ({ getAIService: mocks.getAIService }));
vi.mock("@/lib/ai-quota", () => ({
    consumeAiQuota: mocks.consumeAiQuota,
    quotaRejectionCode: async (response: Response) => {
        const body = await response.clone().json().catch(() => null) as { code?: unknown } | null;
        return typeof body?.code === "string" ? body.code : "AI_DAILY_LIMIT_EXCEEDED";
    },
}));

import { POST as EXTRACT } from "@/app/api/cen/extract/route";

let database: PrismaClient;
let directory: string;

function jsonRequest(body: unknown): Request {
    return new Request("http://localhost/api/cen/extract", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
    });
}

beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), "cen-extract-test-"));
    const url = `file:${join(directory, "test.db")}`;
    execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "migrate", "deploy"], {
        env: { ...process.env, DATABASE_URL: url }, stdio: "pipe",
    });
    const { PrismaClient } = await import("@prisma/client");
    database = new PrismaClient({ datasources: { db: { url } } });
    mocks.prisma = database;
}, 120000);

beforeEach(async () => {
    mocks.session = { user: { id: "user-1", email: "cen-extract@example.com", role: "user" }, expires: "2099-01-01" };
    mocks.run.mockReset();
    mocks.getAIService.mockReset();
    mocks.consumeAiQuota.mockReset();
    mocks.getAIService.mockResolvedValue({ run: mocks.run });
    mocks.consumeAiQuota.mockResolvedValue(null);
    await database.cenTrace.deleteMany();
    await database.errorItem.deleteMany();
    await database.user.deleteMany();
    await database.user.create({ data: { id: "user-1", email: "cen-extract@example.com", password: "test-only" } });
    await database.user.create({ data: { id: "user-2", email: "other@example.com", password: "test-only" } });
    await database.errorItem.create({ data: {
        id: "item-1", userId: "user-1", originalImageUrl: "", questionText: "题目 1",
        mistakeAnalysis: "根因：公式记错\n导致符号写反",
    } });
    await database.errorItem.create({ data: { id: "item-2", userId: "user-2", originalImageUrl: "", questionText: "题目 2" } });
});

afterAll(async () => {
    await database?.$disconnect();
    if (directory) rmSync(directory, { recursive: true, force: true });
});

describe("CEN /api/cen/extract", () => {
    it("返回 AI 建议但不写库，按 retag 既有额度调用 AI", async () => {
        mocks.run.mockResolvedValue('[{"label":"公式记错"},{"label":"符号写反"}]');
        const response = await EXTRACT(jsonRequest({ errorItemId: "item-1" }));
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({
            chain: [{ id: "c1", label: "公式记错" }, { id: "c2", label: "符号写反" }],
            source: "ai",
        });
        expect(mocks.consumeAiQuota).toHaveBeenCalledWith(expect.objectContaining({ id: "user-1" }), "retag");
        expect(mocks.getAIService).toHaveBeenCalledWith({ userId: "user-1", kind: "retag" });
        expect(await database.cenTrace.count()).toBe(0);
        expect(await database.aiCompletion.count()).toBe(0);
    });

    it("未登录、越权错题与非法请求体都不触发 AI", async () => {
        mocks.session = null;
        expect((await EXTRACT(jsonRequest({ errorItemId: "item-1" }))).status).toBe(401);
        mocks.session = { user: { id: "user-1", email: "cen-extract@example.com", role: "user" }, expires: "2099-01-01" };

        expect((await EXTRACT(jsonRequest({ errorItemId: "item-2" }))).status).toBe(404);
        expect((await EXTRACT(jsonRequest({ text: "随便一段文字" }))).status).toBe(400);
        expect((await EXTRACT(jsonRequest({}))).status).toBe(400);
        expect(mocks.consumeAiQuota).not.toHaveBeenCalled();
        expect(mocks.getAIService).not.toHaveBeenCalled();
    });

    it("直接传文本需要 confirm: true 显式授权", async () => {
        mocks.run.mockResolvedValue('[{"label":"显式文本的根因"}]');
        const response = await EXTRACT(jsonRequest({ text: "显式文本的根因", confirm: true }));
        expect(response.status).toBe(200);
        expect((await response.json() as { chain: { label: string }[] }).chain).toEqual([{ id: "c1", label: "显式文本的根因" }]);
        expect(mocks.getAIService).toHaveBeenCalledTimes(1);
        expect(await database.cenTrace.count()).toBe(0);
    });

    it("额度不足时回退确定性链且不调用 AI；未授权时返回 403", async () => {
        mocks.consumeAiQuota.mockResolvedValueOnce(NextResponse.json({ code: "AI_DAILY_LIMIT_EXCEEDED" }, { status: 429 }));
        const limited = await EXTRACT(jsonRequest({ errorItemId: "item-1" }));
        expect(limited.status).toBe(200);
        expect(await limited.json()).toEqual({
            chain: [{ id: "c1", label: "公式记错" }, { id: "c2", label: "导致符号写反" }],
            source: "deterministic",
            fallbackReason: "AI_DAILY_LIMIT_EXCEEDED",
        });
        expect(mocks.getAIService).not.toHaveBeenCalled();

        mocks.consumeAiQuota.mockResolvedValueOnce(NextResponse.json({ code: "AI_CONSENT_REQUIRED" }, { status: 403 }));
        const denied = await EXTRACT(jsonRequest({ errorItemId: "item-1" }));
        expect(denied.status).toBe(403);
        expect(mocks.getAIService).not.toHaveBeenCalled();
        expect(await database.cenTrace.count()).toBe(0);
    });

    it("AI 报错或输出不合法时返回确定性链", async () => {
        mocks.run.mockRejectedValueOnce(new Error("AI_AUTH_ERROR"));
        const failed = await EXTRACT(jsonRequest({ errorItemId: "item-1" }));
        expect(failed.status).toBe(200);
        expect(await failed.json()).toMatchObject({ source: "deterministic", fallbackReason: "AI_AUTH_ERROR" });

        mocks.run.mockResolvedValueOnce("this is not json");
        const malformed = await EXTRACT(jsonRequest({ errorItemId: "item-1" }));
        expect(await malformed.json()).toMatchObject({ source: "deterministic", fallbackReason: "AI_RESPONSE_ERROR" });
        expect(await database.cenTrace.count()).toBe(0);
    });
});
