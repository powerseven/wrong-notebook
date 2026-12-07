// @vitest-environment node
/** CEN 保存钩子（真实 SQLite）：新题生成链路、重复题保留原链路、空备注不覆盖人工编辑。 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { PrismaClient } from '@prisma/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    prisma: undefined as PrismaClient | undefined,
    analyzeImage: vi.fn(),
    recognizeGrade: vi.fn(),
    session: { user: { id: 'user-1', email: 'cen-hook@example.com', role: 'user' }, expires: '2099-01-01' },
}));

vi.mock('@/lib/prisma', () => ({ get prisma() { return mocks.prisma; } }));
vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => mocks.session) }));
vi.mock('@/lib/auth', () => ({ authOptions: {} }));
vi.mock('@/lib/ai', () => ({ getAIService: () => ({ analyzeImage: mocks.analyzeImage, recognizeGrade: mocks.recognizeGrade }) }));
vi.mock('@/lib/ai/tag-service', () => ({ getNotebookCandidateTags: vi.fn(async () => undefined) }));
vi.mock('@/lib/logger', () => ({ createLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }) }));
vi.mock('@/lib/mastery', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/lib/mastery')>()),
    scheduleMasteryEvaluation: vi.fn(),
}));

import { POST as SAVE_QUESTION } from '@/app/api/error-items/route';
import { clearQuestionSaveHooksForTest } from '@/lib/question/question-save-hooks';
import { registerCenQuestionSaveHook } from '@/lib/cen/save-hook';

let database: PrismaClient;
let directory: string;
const questionText = 'CEN 钩子测试：求解 x + 8 = 13';

const saveRequest = (body: Record<string, unknown>) => new Request('http://localhost/api/error-items', {
    method: 'POST',
    body: JSON.stringify({ questionText, subjectId: 'math', originalImageUrl: '', ...body }),
    headers: { 'Content-Type': 'application/json' },
});

beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), 'cen-save-hook-test-'));
    const url = `file:${join(directory, 'test.db')}`;
    execFileSync(process.execPath, [resolve('node_modules/prisma/build/index.js'), 'migrate', 'deploy'], {
        env: { ...process.env, DATABASE_URL: url },
        stdio: 'pipe',
    });
    const { PrismaClient } = await import('@prisma/client');
    database = new PrismaClient({ datasources: { db: { url } } });
    mocks.prisma = database;
}, 120000);

beforeEach(async () => {
    await database.cenTrace.deleteMany();
    await database.errorItem.deleteMany();
    await database.subject.deleteMany();
    await database.user.deleteMany();
    await database.user.create({ data: { id: 'user-1', email: 'cen-hook@example.com', password: 'test-only' } });
    await database.subject.create({ data: { id: 'math', name: '数学', userId: 'user-1' } });
    registerCenQuestionSaveHook();
});

afterEach(() => clearQuestionSaveHooksForTest());

afterAll(async () => {
    clearQuestionSaveHooksForTest();
    await database?.$disconnect();
    if (directory) rmSync(directory, { recursive: true, force: true });
});

describe('CEN 题目保存钩子', () => {
    it('新错题按 mistakeAnalysis 的标签确定性地创建 CenTrace', async () => {
        const response = await SAVE_QUESTION(saveRequest({ mistakeAnalysis: '根因：公式记错\n1、符号写反' }));
        expect(response.status).toBe(201);
        const { id } = await response.json() as { id: string };

        const trace = await database.cenTrace.findFirstOrThrow({ where: { errorItemId: id, userId: 'user-1' } });
        expect(trace.cenSet).toBe('cen');
        expect(trace.version).toBe(1);
        expect(JSON.parse(trace.chain)).toEqual([
            { id: 'c1', label: '公式记错' },
            { id: 'c2', label: '符号写反' },
        ]);
    });

    it('重复题保留已有链路，不覆盖也不递增 version', async () => {
        const first = await SAVE_QUESTION(saveRequest({ mistakeAnalysis: '根因：公式记错' }));
        expect(first.status).toBe(201);
        const second = await SAVE_QUESTION(saveRequest({ mistakeAnalysis: '根因：审题不清' }));
        expect(second.status).toBe(200);

        const traces = await database.cenTrace.findMany({ where: { userId: 'user-1' } });
        expect(traces).toHaveLength(1);
        expect(traces[0].version).toBe(1);
        expect(JSON.parse(traces[0].chain)).toEqual([{ id: 'c1', label: '公式记错' }]);
    });

    it('人工编辑过的链路即使重复题带新备注也不被覆盖', async () => {
        const first = await SAVE_QUESTION(saveRequest({ mistakeAnalysis: '根因：公式记错' }));
        const { id } = await first.json() as { id: string };
        const trace = await database.cenTrace.findFirstOrThrow({ where: { errorItemId: id } });
        await database.cenTrace.update({
            where: { id: trace.id },
            data: { chain: JSON.stringify([{ id: 'c1', label: '人工整理' }]) },
        });

        await SAVE_QUESTION(saveRequest({ mistakeAnalysis: '根因：审题不清' }));
        const after = await database.cenTrace.findUniqueOrThrow({ where: { id: trace.id } });
        expect(JSON.parse(after.chain)).toEqual([{ id: 'c1', label: '人工整理' }]);
        expect(after.version).toBe(1);
    });

    it('空 mistakeAnalysis 不创建链路，也不覆盖已有人工编辑', async () => {
        const first = await SAVE_QUESTION(saveRequest({ mistakeAnalysis: '根因：公式记错' }));
        expect(first.status).toBe(201);
        const trace = await database.cenTrace.findFirstOrThrow();
        await database.cenTrace.update({ where: { id: trace.id }, data: { chain: JSON.stringify([{ id: 'c1', label: '人工整理' }]) } });

        await SAVE_QUESTION(saveRequest({ mistakeAnalysis: '' }));
        const afterEmpty = await database.cenTrace.findUniqueOrThrow({ where: { id: trace.id } });
        expect(JSON.parse(afterEmpty.chain)).toEqual([{ id: 'c1', label: '人工整理' }]);
        expect(afterEmpty.version).toBe(1);

        await database.errorItem.deleteMany();
        const noNote = await SAVE_QUESTION(saveRequest({}));
        expect(noNote.status).toBe(201);
        expect(await database.cenTrace.count()).toBe(1);
    });
});
