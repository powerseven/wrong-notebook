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
