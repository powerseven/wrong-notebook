// @vitest-environment node
/** CEN API（真实 SQLite）：链路 CRUD/版本冲突、关系幂等与自环、按用户隔离。 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    prisma: undefined as PrismaClient | undefined,
    session: { user: { id: 'user-1', email: 'cen-api@example.com', role: 'user' }, expires: '2099-01-01' },
}));

vi.mock('@/lib/prisma', () => ({ get prisma() { return mocks.prisma; } }));
vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => mocks.session) }));
vi.mock('@/lib/auth', () => ({ authOptions: {} }));
vi.mock('@/lib/logger', () => ({ createLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }) }));

import { GET as LIST_TRACES, POST as CREATE_TRACE } from '@/app/api/cen/traces/route';
import { DELETE as DELETE_TRACE, GET as GET_TRACE, PUT as UPDATE_TRACE } from '@/app/api/cen/traces/[id]/route';
import { GET as LIST_RELATIONS, POST as CREATE_RELATION } from '@/app/api/cen/relations/route';
import { DELETE as DELETE_RELATION } from '@/app/api/cen/relations/[id]/route';
import { GET as LIST_TAGS, POST as CREATE_TAG } from '@/app/api/cen/tags/route';
import { DELETE as DELETE_TAG, PATCH as UPDATE_TAG } from '@/app/api/cen/tags/[id]/route';
import { GET as GET_STATS } from '@/app/api/cen/stats/route';
import type { CenStatsDto } from '@/lib/cen/types';

let database: PrismaClient;
let directory: string;

function jsonRequest(path: string, method: string, body?: unknown): Request {
    return new Request(`http://localhost${path}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
}

beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), 'cen-api-test-'));
    const url = `file:${join(directory, 'test.db')}`;
    execFileSync(process.execPath, [resolve('node_modules/prisma/build/index.js'), 'migrate', 'deploy'], {
        env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe',
    });
    const { PrismaClient } = await import('@prisma/client');
    database = new PrismaClient({ datasources: { db: { url } } });
    mocks.prisma = database;
}, 120000);

beforeEach(async () => {
    mocks.session = { user: { id: 'user-1', email: 'cen-api@example.com', role: 'user' }, expires: '2099-01-01' };
    await database.cenRelation.deleteMany();
    await database.cenTrace.deleteMany();
    await database.errorItem.deleteMany();
    await database.knowledgeTag.deleteMany();
    await database.user.deleteMany();
    await database.user.create({ data: { id: 'user-1', email: 'cen-api@example.com', password: 'test-only' } });
    await database.user.create({ data: { id: 'user-2', email: 'other@example.com', password: 'test-only' } });
    for (const userId of ['user-1', 'user-2']) {
        await database.errorItem.create({ data: { id: `item-${userId}`, userId, originalImageUrl: '', questionText: `题目 ${userId}` } });
    }
});

afterAll(async () => {
    await database?.$disconnect();
    if (directory) rmSync(directory, { recursive: true, force: true });
});

describe('CEN API', () => {
    it('创建、读取、按版本更新与删除链路', async () => {
        const created = await CREATE_TRACE(jsonRequest('/api/cen/traces', 'POST', {
            errorItemId: 'item-user-1', chain: [{ id: 'c1', label: '符号错误' }],
        }));
        expect(created.status).toBe(201);
        const { trace } = await created.json() as { trace: { id: string; version: number; chain: { label: string }[] } };
        expect(trace.version).toBe(1);

        const context = { params: Promise.resolve({ id: trace.id }) };
        expect((await GET_TRACE(jsonRequest('/api/cen/traces/' + trace.id, 'GET'), context)).status).toBe(200);
        const stale = await UPDATE_TRACE(jsonRequest('/api/cen/traces/' + trace.id, 'PUT', {
            version: 5, chain: [],
        }), context);
        expect(stale.status).toBe(409);

        const updated = await UPDATE_TRACE(jsonRequest('/api/cen/traces/' + trace.id, 'PUT', {
            version: 1, chain: [{ id: 'c1', label: '审题不清' }],
        }), context);
        expect(updated.status).toBe(200);
        expect((await updated.json() as { trace: { version: number; chain: { label: string }[] } }).trace).toMatchObject({
            version: 2, chain: [{ label: '审题不清' }],
        });

        expect((await DELETE_TRACE(jsonRequest('/api/cen/traces/' + trace.id, 'DELETE'), context)).status).toBe(200);
        expect((await GET_TRACE(jsonRequest('/api/cen/traces/' + trace.id, 'GET'), context)).status).toBe(404);
    });

    it('不能为其他用户的错题建链路，列表也只返回本人数据', async () => {
        const foreign = await CREATE_TRACE(jsonRequest('/api/cen/traces', 'POST', { errorItemId: 'item-user-2' }));
        expect(foreign.status).toBe(404);
        await CREATE_TRACE(jsonRequest('/api/cen/traces', 'POST', { errorItemId: 'item-user-1' }));

        mocks.session = { user: { id: 'user-2', email: 'other@example.com', role: 'user' }, expires: '2099-01-01' };
        const list = await LIST_TRACES(jsonRequest('/api/cen/traces', 'GET'));
        expect((await list.json() as { traces: unknown[] }).traces).toEqual([]);
    });

    it('用标签名创建关系幂等，拒绝自环，且按用户隔离', async () => {
        const body = { fromLabel: '根因A', toLabel: '影响B', kind: 'root-cause' };
        const first = await CREATE_RELATION(jsonRequest('/api/cen/relations', 'POST', body));
        expect(first.status).toBe(201);
        const second = await CREATE_RELATION(jsonRequest('/api/cen/relations', 'POST', body));
        expect(second.status).toBe(201);
        expect(await database.cenRelation.count()).toBe(1);
        expect(await database.knowledgeTag.count({ where: { tagSet: 'cen' } })).toBe(2);

        const tags = await database.knowledgeTag.findMany({ where: { tagSet: 'cen' } });
        const loop = await CREATE_RELATION(jsonRequest('/api/cen/relations', 'POST', {
            fromTagId: tags[0].id, toTagId: tags[0].id, kind: 'prerequisite',
        }));
        expect(loop.status).toBe(400);

        const list = await LIST_RELATIONS(jsonRequest('/api/cen/relations', 'GET'));
        const { relations } = await list.json() as { relations: { id: string; kind: string }[] };
        expect(relations).toHaveLength(1);
        expect(relations[0].kind).toBe('root-cause');

        mocks.session = { user: { id: 'user-2', email: 'other@example.com', role: 'user' }, expires: '2099-01-01' };
        const otherList = await LIST_RELATIONS(jsonRequest('/api/cen/relations', 'GET'));
        expect(otherList.status).toBe(200);
        expect((await otherList.json() as { relations: unknown[] }).relations).toEqual([]);
        expect((await DELETE_RELATION(jsonRequest('/api/cen/relations/' + relations[0].id, 'DELETE'), {
            params: Promise.resolve({ id: relations[0].id }),
        })).status).toBe(404);
        expect(await database.cenRelation.count()).toBe(1);
    });

    it('重复创建返回已有链路，且不覆盖手工编辑过的根因链', async () => {
        const body = { errorItemId: 'item-user-1', chain: [{ id: 'c1', label: '符号错误' }] };
        const first = await CREATE_TRACE(jsonRequest('/api/cen/traces', 'POST', body));
        expect(first.status).toBe(201);
        const { trace } = await first.json() as { trace: { id: string; chain: { label: string }[] } };

        const duplicate = await CREATE_TRACE(jsonRequest('/api/cen/traces', 'POST', {
            errorItemId: 'item-user-1', chain: [{ id: 'c1', label: '另写一份' }],
        }));
        expect(duplicate.status).toBe(200);
        expect((await duplicate.json() as { trace: { id: string; chain: { label: string }[] } }).trace).toMatchObject({
            id: trace.id, chain: [{ label: '符号错误' }],
        });
        expect(await database.cenTrace.count({ where: { errorItemId: 'item-user-1' } })).toBe(1);

        const edited = await UPDATE_TRACE(jsonRequest('/api/cen/traces/' + trace.id, 'PUT', {
            version: 1, chain: [{ id: 'c1', label: '人工整理' }],
        }), { params: Promise.resolve({ id: trace.id }) });
        expect(edited.status).toBe(200);

        const third = await CREATE_TRACE(jsonRequest('/api/cen/traces', 'POST', body));
        expect(third.status).toBe(200);
        const stored = await database.cenTrace.findUniqueOrThrow({ where: { id: trace.id } });
        expect(JSON.parse(stored.chain)).toEqual([{ id: 'c1', label: '人工整理' }]);
        expect(stored.version).toBe(2);
    });

    it('链路节点可绑定本人 CEN 标签，外来或不存在标签 ID 被拒绝', async () => {
        const tagResponse = await CREATE_TAG(jsonRequest('/api/cen/tags', 'POST', { name: '公式记错' }));
        expect(tagResponse.status).toBe(201);
        const { tag } = await tagResponse.json() as { tag: { id: string } };

        const created = await CREATE_TRACE(jsonRequest('/api/cen/traces', 'POST', {
            errorItemId: 'item-user-1', chain: [{ id: 'c1', label: '公式记错', tagId: tag.id }],
        }));
        expect(created.status).toBe(201);
        const { trace } = await created.json() as { trace: { id: string; chain: { tagId?: string }[] } };
        expect(trace.chain[0].tagId).toBe(tag.id);

        const missing = await CREATE_TRACE(jsonRequest('/api/cen/traces', 'POST', {
            errorItemId: 'item-user-1', chain: [{ id: 'c1', label: '公式记错', tagId: 'not-exist' }],
        }));
        expect(missing.status).toBe(400);

        mocks.session = { user: { id: 'user-2', email: 'other@example.com', role: 'user' }, expires: '2099-01-01' };
        const staleUpdate = await UPDATE_TRACE(jsonRequest('/api/cen/traces/' + trace.id, 'PUT', {
            version: 1, chain: [{ id: 'c1', label: '公式记错', tagId: tag.id }],
        }), { params: Promise.resolve({ id: trace.id }) });
        expect(staleUpdate.status).toBe(404);
    });

    it('CEN 标签可幂等创建、统计关系与链路次数、重命名并在删除时清理绑定', async () => {
        const created = await CREATE_TAG(jsonRequest('/api/cen/tags', 'POST', { name: '公式记错' }));
        expect(created.status).toBe(201);
        const { tag } = await created.json() as { tag: { id: string; name: string; subject: string; count: number } };
        expect(tag).toMatchObject({ name: '公式记错', subject: 'cen', count: 0 });

        const duplicate = await CREATE_TAG(jsonRequest('/api/cen/tags', 'POST', { name: '公式记错' }));
        expect(duplicate.status).toBe(201);
        expect((await duplicate.json() as { tag: { id: string } }).tag.id).toBe(tag.id);

        await CREATE_RELATION(jsonRequest('/api/cen/relations', 'POST', {
            fromLabel: '公式记错', toLabel: '符号写反', kind: 'root-cause',
        }));
        const traceResponse = await CREATE_TRACE(jsonRequest('/api/cen/traces', 'POST', {
            errorItemId: 'item-user-1', chain: [{ id: 'c1', label: '公式记错', tagId: tag.id }],
        }));
        const { trace } = await traceResponse.json() as { trace: { id: string } };

        const list = await LIST_TAGS(jsonRequest('/api/cen/tags', 'GET'));
        expect(list.status).toBe(200);
        const tags = (await list.json() as { tags: { id: string; count: number; relationCount: number; traceCount: number }[] }).tags;
        expect(tags.find((item) => item.id === tag.id)).toMatchObject({ relationCount: 1, traceCount: 1, count: 2 });

        const context = { params: Promise.resolve({ id: tag.id }) };
        const renamed = await UPDATE_TAG(jsonRequest('/api/cen/tags/' + tag.id, 'PATCH', { name: '公式记错（订正）' }), context);
        expect(renamed.status).toBe(200);
        expect((await renamed.json() as { tag: { name: string } }).tag.name).toBe('公式记错（订正）');

        mocks.session = { user: { id: 'user-2', email: 'other@example.com', role: 'user' }, expires: '2099-01-01' };
        expect((await UPDATE_TAG(jsonRequest('/api/cen/tags/' + tag.id, 'PATCH', { name: '别人的标签' }), context)).status).toBe(404);
        expect((await DELETE_TAG(jsonRequest('/api/cen/tags/' + tag.id, 'DELETE'), context)).status).toBe(404);

        mocks.session = { user: { id: 'user-1', email: 'cen-api@example.com', role: 'user' }, expires: '2099-01-01' };
        expect((await DELETE_TAG(jsonRequest('/api/cen/tags/' + tag.id, 'DELETE'), context)).status).toBe(200);
        expect(await database.knowledgeTag.count({ where: { id: tag.id } })).toBe(0);
        expect(await database.cenRelation.count()).toBe(0);
        const stored = await database.cenTrace.findUniqueOrThrow({ where: { id: trace.id } });
        expect(JSON.parse(stored.chain)).toEqual([{ id: 'c1', label: '公式记错' }]);
        expect(stored.version).toBe(1);
    });

    it('标签列表隔离上游体系，改名生效，删除清理各体系的关系', async () => {
        const firstResponse = await CREATE_TAG(jsonRequest('/api/cen/tags', 'POST', { name: '根因X' }));
        const secondResponse = await CREATE_TAG(jsonRequest('/api/cen/tags', 'POST', { name: '根因Y' }));
        const { tag: first } = await firstResponse.json() as { tag: { id: string } };
        const { tag: second } = await secondResponse.json() as { tag: { id: string } };
        await database.knowledgeTag.create({
            data: { name: '上游知识点', subject: 'math', userId: 'user-1', tagSet: 'default', isSystem: false, order: 0 },
        });

        const list = await LIST_TAGS(jsonRequest('/api/cen/tags', 'GET'));
        const tags = (await list.json() as { tags: { id: string; name: string; count: number }[] }).tags;
        expect(tags.map((item) => item.name)).toEqual(['根因X', '根因Y']);
        expect(tags.every((item) => item.count === 0)).toBe(true);

        const context = { params: Promise.resolve({ id: first.id }) };
        const renamed = await UPDATE_TAG(jsonRequest('/api/cen/tags/' + first.id, 'PATCH', { name: '根因Z' }), context);
        expect(renamed.status).toBe(200);
        expect(await database.knowledgeTag.findUniqueOrThrow({ where: { id: first.id } })).toMatchObject({ name: '根因Z' });

        await database.cenRelation.createMany({ data: [
            { userId: 'user-1', cenSet: 'cen', fromTagId: first.id, toTagId: second.id, kind: 'root-cause' },
            { userId: 'user-1', cenSet: 'custom', fromTagId: second.id, toTagId: first.id, kind: 'prerequisite' },
            { userId: 'user-2', cenSet: 'cen', fromTagId: first.id, toTagId: second.id, kind: 'root-cause' },
        ] });
        expect((await DELETE_TAG(jsonRequest('/api/cen/tags/' + first.id, 'DELETE'), context)).status).toBe(200);
        expect(await database.knowledgeTag.count({ where: { id: first.id } })).toBe(0);
        expect(await database.cenRelation.count({ where: { userId: 'user-1' } })).toBe(0);
        // 生命周期清理只处理当前用户的关系，其他用户的数据不受影响
        expect(await database.cenRelation.count({ where: { userId: 'user-2' } })).toBe(1);
    });

    it('统计接口返回总量、节点数、学科/标签/关系统计与最近链路', async () => {
        await database.subject.create({
            data: { id: 'subject-math', name: '数学', stage: 'junior_high', subjectKey: 'math', userId: 'user-1' },
        });
        await database.errorItem.update({ where: { id: 'item-user-1' }, data: { subjectId: 'subject-math' } });
        const tagResponse = await CREATE_TAG(jsonRequest('/api/cen/tags', 'POST', { name: '公式记错' }));
        const { tag } = await tagResponse.json() as { tag: { id: string } };
        await CREATE_TRACE(jsonRequest('/api/cen/traces', 'POST', {
            errorItemId: 'item-user-1',
            chain: [{ id: 'c1', label: '公式记错', tagId: tag.id }, { id: 'c2', label: '符号写反' }],
        }));
        await CREATE_RELATION(jsonRequest('/api/cen/relations', 'POST', {
            fromLabel: '根因A', toLabel: '影响B', kind: 'root-cause',
        }));
        await CREATE_RELATION(jsonRequest('/api/cen/relations', 'POST', {
            fromLabel: '前置C', toLabel: '后继D', kind: 'prerequisite',
        }));

        const response = await GET_STATS(jsonRequest('/api/cen/stats', 'GET'));
        expect(response.status).toBe(200);
        const stats = await response.json() as CenStatsDto;
        expect(stats.totalTraces).toBe(1);
        expect(stats.sampledTraces).toBe(1);
        expect(stats.nodeCount).toBe(2);
        expect(stats.tracesPerSubject).toEqual([{ subject: '数学', count: 1 }]);
        expect(stats.topRootCauseTags).toEqual([{ id: tag.id, name: '公式记错', count: 1 }]);
        expect(stats.relationCounts).toEqual({ rootCause: 1, prerequisite: 1 });
        expect(stats.recentTraces).toHaveLength(1);
        expect(stats.recentTraces[0]).toMatchObject({ errorItemId: 'item-user-1', summary: '公式记错 → 符号写反' });
    });

    it('统计接口按错题本共享关系限定链路与关系的可见范围', async () => {
        await database.subject.create({
            data: { id: 'subject-shared', name: '共享数学', stage: 'junior_high', subjectKey: 'math', userId: 'user-1' },
        });
        await database.errorItem.update({ where: { id: 'item-user-1' }, data: { subjectId: 'subject-shared' } });
        await database.notebookShare.create({
            data: { subjectId: 'subject-shared', memberId: 'user-2', invitedById: 'user-1', role: 'read', status: 'active' },
        });
        await CREATE_TRACE(jsonRequest('/api/cen/traces', 'POST', {
            errorItemId: 'item-user-1', chain: [{ id: 'c1', label: '根因' }],
        }));
        await CREATE_RELATION(jsonRequest('/api/cen/relations', 'POST', {
            fromLabel: '根因A', toLabel: '影响B', kind: 'root-cause',
        }));

        mocks.session = { user: { id: 'user-2', email: 'other@example.com', role: 'user' }, expires: '2099-01-01' };
        const shared = await (await GET_STATS(jsonRequest('/api/cen/stats', 'GET'))).json() as CenStatsDto;
        expect(shared.totalTraces).toBe(1);
        expect(shared.relationCounts.rootCause).toBe(1);
        await CREATE_TRACE(jsonRequest('/api/cen/traces', 'POST', {
            errorItemId: 'item-user-2', chain: [{ id: 'c1', label: '自己的根因' }],
        }));

        mocks.session = { user: { id: 'user-1', email: 'cen-api@example.com', role: 'user' }, expires: '2099-01-01' };
        const own = await (await GET_STATS(jsonRequest('/api/cen/stats', 'GET'))).json() as CenStatsDto;
        expect(own.totalTraces).toBe(1);
        expect(own.recentTraces[0].errorItemId).toBe('item-user-1');

        await database.notebookShare.updateMany({ where: { subjectId: 'subject-shared' }, data: { status: 'invited' } });
        mocks.session = { user: { id: 'user-2', email: 'other@example.com', role: 'user' }, expires: '2099-01-01' };
        const revoked = await (await GET_STATS(jsonRequest('/api/cen/stats', 'GET'))).json() as CenStatsDto;
        expect(revoked.totalTraces).toBe(1);
        expect(revoked.recentTraces[0].errorItemId).toBe('item-user-2');
        expect(revoked.relationCounts.rootCause).toBe(0);
    });
});
