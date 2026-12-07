// @vitest-environment node
/** CEN 生命周期与共享访问（真实 SQLite）：各删除路径清理孤儿行，错题本成员按角色读写链路。 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { hash } from 'bcryptjs';
import type { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    prisma: undefined as PrismaClient | undefined,
    session: null as null | { user: { id: string; email: string; role: string }; expires: string },
    notifyAiAccountUsersDeleted: vi.fn(async (ids: string[]) => ids),
}));

vi.mock('@/lib/prisma', () => ({ get prisma() { return mocks.prisma; } }));
vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => mocks.session) }));
vi.mock('@/lib/auth', () => ({ authOptions: {} }));
vi.mock('@/lib/logger', () => ({ createLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }) }));
vi.mock('@/lib/config', () => ({ getAppTimeZone: () => 'Asia/Shanghai' }));
vi.mock('@/lib/mastery', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/lib/mastery')>()),
    syncMasteryLevels: vi.fn(),
    scheduleMasteryEvaluation: vi.fn(),
}));
vi.mock('@/lib/ai/account-provider', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/lib/ai/account-provider')>()),
    notifyAiAccountUsersDeleted: mocks.notifyAiAccountUsersDeleted,
}));

import { DELETE as DELETE_ITEM } from '@/app/api/error-items/[id]/delete/route';
import { POST as BATCH_DELETE } from '@/app/api/error-items/batch-delete/route';
import { DELETE as CLEAR_ITEMS } from '@/app/api/error-items/clear/route';
import { DELETE as DELETE_ACCOUNT } from '@/app/api/user/route';
import { DELETE as ADMIN_DELETE_USER } from '@/app/api/admin/users/[id]/route';
import { POST as SYSTEM_RESET } from '@/app/api/admin/system-reset/route';
import { DELETE as DELETE_TAG } from '@/app/api/tags/route';
import { GET as LIST_TRACES, POST as CREATE_TRACE } from '@/app/api/cen/traces/route';
import { DELETE as DELETE_TRACE, GET as GET_TRACE, PUT as UPDATE_TRACE } from '@/app/api/cen/traces/[id]/route';
import { GET as LIST_RELATIONS } from '@/app/api/cen/relations/route';
import { GET as LIST_CEN_TAGS } from '@/app/api/cen/tags/route';

let database: PrismaClient;
let directory: string;

const signIn = (id: string, role = 'user') => {
    mocks.session = { user: { id, email: `${id}@example.com`, role }, expires: '2099-01-01' };
};
/** withAdmin 以数据库角色为准，测试提升角色后再登录 */
async function signInAsAdmin(id: string) {
    await database.user.update({ where: { id }, data: { role: 'admin' } });
    signIn(id, 'admin');
}
const request = (path: string, method: string, body?: unknown) => new Request(`http://localhost${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
});
const params = (id: string) => ({ params: Promise.resolve({ id }) });

beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), 'cen-lifecycle-test-'));
    const url = `file:${join(directory, 'test.db')}`;
    execFileSync(process.execPath, [resolve('node_modules/prisma/build/index.js'), 'migrate', 'deploy'], {
        env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe',
    });
    const { PrismaClient } = await import('@prisma/client');
    database = new PrismaClient({ datasources: { db: { url } } });
    mocks.prisma = database;
}, 120000);

beforeEach(async () => {
    mocks.session = null;
    await database.cenRelation.deleteMany();
    await database.cenTrace.deleteMany();
    await database.notebookShare.deleteMany();
    await database.errorItem.deleteMany();
    await database.knowledgeTag.deleteMany();
    await database.subject.deleteMany();
    await database.user.deleteMany();
    for (const id of ['user-1', 'user-2', 'user-3']) {
        await database.user.create({
            data: { id, email: `${id}@example.com`, password: await hash('pass123', 10), role: 'user' },
        });
    }
});

afterAll(async () => {
    await database?.$disconnect();
    if (directory) rmSync(directory, { recursive: true, force: true });
});

async function seedItem(id: string, userId: string, subjectId: string | null = null) {
    return database.errorItem.create({ data: { id, userId, subjectId, originalImageUrl: '', questionText: `题目 ${id}` } });
}

async function seedTrace(errorItemId: string, userId: string) {
    return database.cenTrace.create({
        data: { userId, errorItemId, cenSet: 'cen', chain: JSON.stringify([{ id: 'c1', label: '根因' }]), version: 1 },
    });
}

async function seedRelation(userId: string, from = 'tag-a', to = 'tag-b') {
    for (const id of [from, to]) {
        await database.knowledgeTag.create({ data: { id, name: id, subject: 'cen', userId, tagSet: 'cen', isSystem: false } });
    }
    return database.cenRelation.create({ data: { userId, cenSet: 'cen', fromTagId: from, toTagId: to, kind: 'root-cause' } });
}

async function seedNotebook(ownerId: string, memberId?: string, role = 'read') {
    const subject = await database.subject.create({
        data: { id: 'subject-1', name: '共享数学', userId: ownerId, stage: 'junior_high', subjectKey: 'math' },
    });
    if (memberId) {
        await database.notebookShare.create({
            data: { subjectId: subject.id, memberId, invitedById: ownerId, role, status: 'active' },
        });
    }
    return subject;
}

describe('CEN 删除路径清理', () => {
    it('删除单道错题时清理对应链路', async () => {
        const item = await seedItem('item-1', 'user-1');
        await seedTrace(item.id, 'user-1');
        signIn('user-1');
        expect((await DELETE_ITEM(request(`/api/error-items/${item.id}/delete`, 'DELETE'), params(item.id))).status).toBe(200);
        expect(await database.cenTrace.count()).toBe(0);
    });

    it('批量删除错题时清理全部对应链路', async () => {
        for (const id of ['item-1', 'item-2', 'item-3']) {
            const item = await seedItem(id, 'user-1');
            await seedTrace(item.id, 'user-1');
        }
        signIn('user-1');
        const response = await BATCH_DELETE(request('/api/error-items/batch-delete', 'POST', { ids: ['item-1', 'item-2'] }));
        expect((await response.json() as { deleted: number }).deleted).toBe(2);
        expect((await database.cenTrace.findMany()).map((trace) => trace.errorItemId)).toEqual(['item-3']);
    });

    it('清空错题本时清理本内链路，保留他人私有链路', async () => {
        await seedNotebook('user-1', 'user-2', 'edit');
        const shared = await seedItem('item-shared', 'user-2', 'subject-1');
        const own = await seedItem('item-own', 'user-1');
        const foreign = await seedItem('item-foreign', 'user-3');
        await seedTrace(shared.id, 'user-2');
        await seedTrace(own.id, 'user-1');
        await seedTrace(foreign.id, 'user-3');
        signIn('user-1');
        expect((await CLEAR_ITEMS(request('/api/error-items/clear', 'DELETE'))).status).toBe(200);
        expect((await database.cenTrace.findMany()).map((trace) => trace.errorItemId)).toEqual(['item-foreign']);
    });

    it('管理员删除用户时清理该用户的链路与关系', async () => {
        await seedItem('item-1', 'user-2');
        await seedTrace('item-1', 'user-2');
        await seedRelation('user-2');
        await seedItem('item-2', 'user-1');
        await seedTrace('item-2', 'user-1');
        await signInAsAdmin('user-1');
        expect((await ADMIN_DELETE_USER(request('/api/admin/users/user-2', 'DELETE'), params('user-2'))).status).toBe(200);
        expect(await database.cenTrace.findMany()).toHaveLength(1);
        expect(await database.cenRelation.count()).toBe(0);
    });

    it('用户注销时清理本人链路与关系', async () => {
        await seedItem('item-1', 'user-1');
        await seedTrace('item-1', 'user-1');
        await seedRelation('user-1');
        await signInAsAdmin('user-1');
        const response = await DELETE_ACCOUNT(request('/api/user', 'DELETE', { password: 'pass123', confirmEmail: 'user-1@example.com' }));
        expect(response.status).toBe(200);
        expect(await database.cenTrace.count()).toBe(0);
        expect(await database.cenRelation.count()).toBe(0);
        expect(mocks.notifyAiAccountUsersDeleted).toHaveBeenCalledWith(['user-1']);
    });

    it('系统重置清空全部 CEN 数据', async () => {
        await seedItem('item-1', 'user-1');
        await seedItem('item-2', 'user-2');
        await seedTrace('item-1', 'user-1');
        await seedTrace('item-2', 'user-2');
        await seedRelation('user-1');
        await signInAsAdmin('user-1');
        expect((await SYSTEM_RESET(request('/api/admin/system-reset', 'POST'))).status).toBe(200);
        expect(await database.cenTrace.count()).toBe(0);
        expect(await database.cenRelation.count()).toBe(0);
    });

    it('删除 CEN 标签时清理以该标签为端点的关系', async () => {
        await seedRelation('user-1');
        await database.knowledgeTag.create({ data: { id: 'tag-c', name: 'tag-c', subject: 'cen', userId: 'user-1', tagSet: 'cen', isSystem: false } });
        await database.cenRelation.create({
            data: { userId: 'user-1', cenSet: 'cen', fromTagId: 'tag-c', toTagId: 'tag-b', kind: 'prerequisite' },
        });
        signIn('user-1');
        expect((await DELETE_TAG(request('/api/tags?id=tag-a', 'DELETE'))).status).toBe(200);
        expect((await database.cenRelation.findMany()).map((relation) => relation.kind)).toEqual(['prerequisite']);
    });
});

describe('CEN 错题本共享访问', () => {
    async function seedShared(role: 'read' | 'edit') {
        await seedNotebook('user-1', 'user-2', role);
        const item = await seedItem('item-shared', 'user-1', 'subject-1');
        const trace = await seedTrace(item.id, 'user-1');
        return { item, trace };
    }

    it('只读成员可见共享本内链路，但不能修改或删除；撤销共享后立即失效', async () => {
        const { trace } = await seedShared('read');
        signIn('user-2');
        const list = await LIST_TRACES(request('/api/cen/traces', 'GET'));
        expect((await list.json() as { traces: { id: string }[] }).traces.map((row) => row.id)).toContain(trace.id);
        expect((await GET_TRACE(request(`/api/cen/traces/${trace.id}`, 'GET'), params(trace.id))).status).toBe(200);
        expect((await UPDATE_TRACE(request(`/api/cen/traces/${trace.id}`, 'PUT', {
            version: 1, chain: [{ id: 'c1', label: '成员改写' }],
        }), params(trace.id))).status).toBe(403);
        expect((await DELETE_TRACE(request(`/api/cen/traces/${trace.id}`, 'DELETE'), params(trace.id))).status).toBe(403);

        await database.notebookShare.deleteMany({ where: { subjectId: 'subject-1' } });
        const after = await LIST_TRACES(request('/api/cen/traces', 'GET'));
        expect((await after.json() as { traces: unknown[] }).traces).toEqual([]);
        expect((await GET_TRACE(request(`/api/cen/traces/${trace.id}`, 'GET'), params(trace.id))).status).toBe(404);
    });

    it('edit 成员可编辑共享本内链路并为共享题创建链路', async () => {
        const { item, trace } = await seedShared('edit');
        signIn('user-2');
        const updated = await UPDATE_TRACE(request(`/api/cen/traces/${trace.id}`, 'PUT', {
            version: 1, chain: [{ id: 'c1', label: '成员整理' }],
        }), params(trace.id));
        expect(updated.status).toBe(200);
        expect((await updated.json() as { trace: { version: number } }).trace.version).toBe(2);

        const secondItem = await seedItem('item-member', 'user-2', 'subject-1');
        const created = await CREATE_TRACE(request('/api/cen/traces', 'POST', { errorItemId: secondItem.id }));
        expect(created.status).toBe(201);
        expect((await database.cenTrace.findFirstOrThrow({ where: { errorItemId: item.id } })).userId).toBe('user-1');
    });

    it('无关用户看不到共享本内的链路，未授权 notebookId 不能读取 CEN 标签/关系', async () => {
        const { trace } = await seedShared('read');
        await seedRelation('user-1');
        signIn('user-3');
        const list = await LIST_TRACES(request('/api/cen/traces', 'GET'));
        expect((await list.json() as { traces: { id: string }[] }).traces).toEqual([]);
        expect((await GET_TRACE(request(`/api/cen/traces/${trace.id}`, 'GET'), params(trace.id))).status).toBe(404);
        expect((await LIST_CEN_TAGS(request('/api/cen/tags?notebookId=subject-1', 'GET'))).status).toBe(403);
        expect((await LIST_RELATIONS(request('/api/cen/relations?notebookId=subject-1', 'GET'))).status).toBe(403);
    });

    it('共享成员按 notebookId 读取所有者的 CEN 标签与关系', async () => {
        await seedNotebook('user-1', 'user-2', 'read');
        await seedRelation('user-1');
        signIn('user-2');
        const tags = await LIST_CEN_TAGS(request('/api/cen/tags?notebookId=subject-1', 'GET'));
        expect((await tags.json() as { tags: { id: string }[] }).tags.map((tag) => tag.id)).toEqual(['tag-a', 'tag-b']);
        const relations = await LIST_RELATIONS(request('/api/cen/relations?notebookId=subject-1', 'GET'));
        expect((await relations.json() as { relations: unknown[] }).relations).toHaveLength(1);
    });
});
