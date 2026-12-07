import { test, expect } from './support/fixtures';

/**
 * CEN 根因追寻端到端：用真实错题 ID 建链路 → 编辑节点 → 在关系图里添加根因关系。
 * 页面文案按中英双语匹配，避免与默认语言设置耦合。
 */
test('[E2E-CEN01] /cen 建链路、编辑根因节点并生成关系图', async ({ page, scenario }) => {
    const item = await scenario.item('C');
    const fromLabel = `根因${scenario.marker}`;
    const toLabel = `影响${scenario.marker}`;
    const boundLabel = `绑定${scenario.marker}`;

    try {
        await scenario.login(page);
        await page.goto('/cen');

        await page.locator('#cen-error-item-id').fill(item.id);
        await page.getByRole('button', { name: /新建链路|New trace/ }).click();
        const list = page.getByTestId('cen-trace-list');
        await expect(list).toBeVisible();
        await expect(list.getByText(item.id)).toBeVisible();

        await list.getByRole('link').first().click();
        await expect(page).toHaveURL(/\/cen\/[^/]+/);
        await page.getByTestId('cen-add-node').click();
        await page.getByTestId('cen-chain-input').first().fill(fromLabel);
        await page.getByTestId('cen-chain-tag').first().selectOption('__create__');
        await page.getByTestId('cen-chain-tag-new').first().fill(boundLabel);
        await page.getByTestId('cen-chain-tag-create').first().click();
        await expect(page.getByTestId('cen-chain-tag').first().locator('option:checked')).toContainText(boundLabel);
        await page.getByTestId('cen-save').click();
        await expect(page.getByTestId('cen-detail-notice')).toContainText(/已保存|Saved/);
        await expect(page.getByTestId('cen-chain-input').first()).toHaveValue(fromLabel);

        await page.goto('/cen');
        const overview = page.getByTestId('cen-overview');
        await expect(overview).toBeVisible();
        await expect(page.getByTestId('cen-overview-total')).toHaveText('1');
        await expect(page.getByTestId('cen-overview-top-tags')).toContainText(boundLabel);
        await expect(page.getByTestId('cen-overview-recent')).toContainText(fromLabel);
        await expect(overview.getByRole('link', { name: /关系图|Relation graph/ })).toHaveAttribute('href', '/cen/graph');
        await expect(overview.getByRole('link', { name: /查看链路|View traces/ })).toHaveAttribute('href', '#cen-trace-list');

        await page.goto('/cen/graph');
        await page.getByLabel(/起点知识点|From knowledge point/).fill(fromLabel);
        await page.getByLabel(/终点知识点|To knowledge point/).fill(toLabel);
        await page.getByTestId('cen-create-relation').click();
        await expect(page.getByTestId('cen-graph-notice')).toContainText(/关系已添加|Relation added/);
        await expect(page.getByTestId('cen-graph-tree')).toContainText(fromLabel);
        await expect(page.getByTestId('cen-relation-list')).toContainText(toLabel);

        const trace = await scenario.db.cenTrace.findFirstOrThrow({ where: { userId: scenario.user.id, errorItemId: item.id } });
        const boundTag = await scenario.db.knowledgeTag.findFirstOrThrow({ where: { name: boundLabel, tagSet: 'cen', userId: scenario.user.id } });
        expect(JSON.parse(trace.chain)).toEqual([{ id: 'c1', label: fromLabel, tagId: boundTag.id }]);
        expect(trace.version).toBe(2);
        const relation = await scenario.db.cenRelation.findFirstOrThrow({ where: { userId: scenario.user.id } });
        const from = await scenario.db.knowledgeTag.findFirstOrThrow({ where: { name: fromLabel, tagSet: 'cen' } });
        const to = await scenario.db.knowledgeTag.findFirstOrThrow({ where: { name: toLabel, tagSet: 'cen' } });
        expect(relation).toMatchObject({ fromTagId: from.id, toTagId: to.id, kind: 'root-cause' });
    } finally {
        await scenario.db.cenRelation.deleteMany({ where: { userId: scenario.user.id } });
        await scenario.db.cenTrace.deleteMany({ where: { userId: scenario.user.id } });
        await scenario.db.knowledgeTag.deleteMany({ where: { userId: scenario.user.id, tagSet: 'cen' } });
    }
});

test('[E2E-CEN02] 错题详情可发现 CEN 入口并创建根因链', async ({ page, scenario }) => {
    const item = await scenario.item('D');

    try {
        await scenario.login(page);
        await page.goto(`/error-items/${item.id}`);

        const panel = page.getByTestId('cen-error-item-panel');
        await expect(panel).toBeVisible();
        await expect(panel.getByTestId('cen-create-trace')).toBeVisible();
        await panel.getByTestId('cen-create-trace').click();

        const link = panel.getByTestId('cen-error-item-trace-link');
        await expect(link).toBeVisible();
        const href = await link.getAttribute('href');
        expect(href).toMatch(/^\/cen\//);
        await link.click();
        await expect(page).toHaveURL(/\/cen\/[^/]+/);
        await expect(page.getByTestId('cen-add-node')).toBeVisible();

        const trace = await scenario.db.cenTrace.findFirstOrThrow({ where: { userId: scenario.user.id, errorItemId: item.id } });
        expect(JSON.parse(trace.chain)).toEqual([]);
    } finally {
        await scenario.db.cenTrace.deleteMany({ where: { userId: scenario.user.id, errorItemId: item.id } });
    }
});

test('[E2E-CEN03] /cen/graph 知识点管理可搜索、改名并二次确认删除', async ({ page, scenario }) => {
    const fromLabel = `管理起点${scenario.marker}`;
    const toLabel = `管理终点${scenario.marker}`;
    const renamed = `改名后${scenario.marker}`;

    try {
        await scenario.login(page);
        await page.goto('/cen/graph');
        const manager = page.getByTestId('cen-tag-manager');
        await expect(manager).toBeVisible();

        for (const name of [fromLabel, toLabel]) {
            await manager.getByTestId('cen-tag-new-name').fill(name);
            await manager.getByTestId('cen-tag-create').click();
            await expect(manager.getByTestId('cen-tag-notice')).toContainText(/知识点已创建|Knowledge point created/);
            await expect(manager.getByTestId('cen-tag-row').filter({ hasText: name })).toBeVisible();
        }

        await page.getByLabel(/起点知识点|From knowledge point/).fill(fromLabel);
        await page.getByLabel(/终点知识点|To knowledge point/).fill(toLabel);
        await page.getByTestId('cen-create-relation').click();
        await expect(page.getByTestId('cen-graph-notice')).toContainText(/关系已添加|Relation added/);
        await manager.getByTestId('cen-tag-refresh').click();
        const row = manager.getByTestId('cen-tag-row').filter({ hasText: fromLabel });
        await expect(row.getByTestId('cen-tag-count')).toContainText(/使用 1 次|Used 1 times/);
        const tagId = await row.getAttribute('data-tag-id');
        expect(tagId).toBeTruthy();
        const rowById = manager.locator(`[data-testid="cen-tag-row"][data-tag-id="${tagId}"]`);

        await manager.getByTestId('cen-tag-search').fill(toLabel);
        await expect(manager.getByTestId('cen-tag-row')).toHaveCount(1);
        await expect(manager.getByText(fromLabel)).toHaveCount(0);
        await manager.getByTestId('cen-tag-search').fill('');

        await rowById.getByTestId('cen-tag-rename').click();
        await rowById.getByTestId('cen-tag-rename-input').fill(renamed);
        await rowById.getByTestId('cen-tag-rename-save').click();
        await expect(manager.getByTestId('cen-tag-notice')).toContainText(/知识点已改名|Knowledge point renamed/);
        await expect(rowById.getByTestId('cen-tag-name')).toHaveText(renamed);

        await rowById.getByTestId('cen-tag-delete').click();
        await expect(rowById.getByTestId('cen-tag-delete-confirm')).toBeVisible();
        await rowById.getByTestId('cen-tag-delete-cancel').click();
        await expect(rowById.getByTestId('cen-tag-name')).toHaveText(renamed);
        await rowById.getByTestId('cen-tag-delete').click();
        await rowById.getByTestId('cen-tag-delete-confirm').click();
        await expect(manager.getByTestId('cen-tag-notice')).toContainText(/知识点已删除|Knowledge point deleted/);
        await expect(manager.locator(`[data-testid="cen-tag-row"][data-tag-id="${tagId}"]`)).toHaveCount(0);

        expect(await scenario.db.knowledgeTag.findUnique({ where: { id: tagId! } })).toBeNull();
        expect(await scenario.db.cenRelation.count({ where: { userId: scenario.user.id } })).toBe(0);
    } finally {
        await scenario.db.cenRelation.deleteMany({ where: { userId: scenario.user.id } });
        await scenario.db.knowledgeTag.deleteMany({ where: { userId: scenario.user.id, tagSet: 'cen' } });
    }
});

test('[E2E-CEN04] 显式点击后由本地模拟模型生成根因链建议，仍需手动保存', async ({ page, scenario }) => {
    const marker = `E2E_${scenario.id}_C`;
    const item = await scenario.item('C', { mistakeAnalysis: `根因：公式记错。${marker}` });

    try {
        await scenario.login(page);
        await page.goto('/cen');
        await page.locator('#cen-error-item-id').fill(item.id);
        await page.getByRole('button', { name: /新建链路|New trace/ }).click();
        await page.getByTestId('cen-trace-list').getByRole('link').first().click();

        // 打开页面或建链都不应触发 AI；只有点击按钮才调用
        expect((await scenario.model()).calls.filter((call) => call.operation === 'cen-extract')).toHaveLength(0);
        const beforeSave = await scenario.db.cenTrace.findFirstOrThrow({ where: { userId: scenario.user.id, errorItemId: item.id } });
        expect(JSON.parse(beforeSave.chain)).toEqual([]);

        await page.getByTestId('cen-ai-extract').click();
        await expect(page.getByTestId('cen-detail-notice')).toContainText(/AI 建议已载入|AI suggestion loaded/);
        await expect(page.getByTestId('cen-chain-input')).toHaveCount(2);
        await expect(page.getByTestId('cen-chain-input').first()).toHaveValue(`根因：${marker}`);
        expect(JSON.parse((await scenario.db.cenTrace.findUniqueOrThrow({ where: { id: beforeSave.id } })).chain)).toEqual([]);

        await page.getByTestId('cen-save').click();
        await expect(page.getByTestId('cen-detail-notice')).toContainText(/已保存|Saved/);
        const model = await scenario.model();
        expect(model.calls.filter((call) => call.operation === 'cen-extract')).toHaveLength(1);
        const saved = await scenario.db.cenTrace.findUniqueOrThrow({ where: { id: beforeSave.id } });
        expect(JSON.parse(saved.chain)).toEqual([
            { id: 'c1', label: `根因：${marker}` },
            { id: 'c2', label: `后果：${marker}` },
        ]);
        expect(saved.version).toBe(2);
    } finally {
        await scenario.db.cenTrace.deleteMany({ where: { userId: scenario.user.id, errorItemId: item.id } });
    }
});
