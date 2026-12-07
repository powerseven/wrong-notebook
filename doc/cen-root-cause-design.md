# CEN 根因追寻体系（首个纵向切片）设计说明

> 本文是 fork 自有功能的边界说明。上游错题本的知识点树、AI 提示词、exam/practice 业务逻辑均不改动；
> 所有新逻辑位于 `src/lib/cen/**`、`src/app/cen/**`、`src/app/api/cen/**`、`src/__tests__/**/*cen*`。

## 1. 数据边界

### 1.1 与上游知识点树的关系

CEN（Cause–Effect Network）的「知识点」复用上游 `KnowledgeTag` 表，但**只写入 `tagSet = 'cen'` 的行**，
且 `parentId = null`、`isSystem = false`、`userId = 当前用户`：

- 上游内置树使用 `tagSet = 'default'`（或导入的教材体系值）；按 `(tagSet, name)` 精确匹配，不会把 `cen` 标签当成知识点候选。
- CEN 标签不进入 `src/lib/tags/**` 的种子、识别与推荐流程；CEN API 直接用 Prisma 创建/读取，只按 `userId + tagSet` 过滤。
- 关系图只引用 CEN 标签 ID，不修改 KnowledgeTag 模型本身，也不改动 ErrorItem.tags 多对多关系。
- `subject` 字段在 CEN 标签中仅用于分类（默认 `cen`，可由创建关系时显式指定），不代表上游学科树节点。

### 1.2 新增模型

| 模型 | 关键字段 | 约束 |
| --- | --- | --- |
| `CenTrace` | `userId`、`errorItemId`、`cenSet`（默认 `cen`）、`chain`（JSON 文本）、`version` | `@@unique([userId, errorItemId, cenSet])`，按用户+时间建索引 |
| `CenRelation` | `userId`、`cenSet`、`fromTagId`、`toTagId`、`kind` | `@@unique([userId, cenSet, fromTagId, toTagId, kind])`，按用户+体系+kind 建索引 |

**不建 Prisma relation**：一旦声明 `user User @relation(...)` / `errorItem ErrorItem @relation(...)`，就必须同时修改
`User` 与 `ErrorItem` 模型（添加反向关系字段），这属于上游模型改动，且会在每次上游 rebase 时冲突。
因此只保存字符串 ID，并在服务层按 `userId` 强制过滤；上游错题或标签不存在时，CEN 行仍保留（与
`ExternalAccount`、`ExamQuestion.bankQuestionId` 的既有做法一致）。

关系方向固定为 **from → to**：

- `kind = 'prerequisite'`：`from` 是前置知识，`to` 是依赖它的知识点；图中从前置节点指向后继节点。
- `kind = 'root-cause'`：`from` 是根因知识点，`to` 是受影响/暴露问题的知识点。
- API 拒绝自环；遍历时遇到环只跳过回边，不报错。

`version` 是链路内容的单调递增修订号，创建为 1，每次更新 +1；`PUT /api/cen/traces/[id]` 要求客户端带上
当前 `version`，不一致返回 409，避免两个标签页互相覆盖。

### 1.3 捕获链路

`src/lib/cen/save-hook.ts` 通过上游 `registerQuestionSaveHook` 注册（见 `doc/FORK_EXTENSION_POINTS.md`「题目保存钩子」）。
钩子在错题写入的**同一事务**内运行，只做本地数据库写入：

1. 读取 `event.input.mistakeAnalysis`，用确定性规则解析成 `[{ id, label }]`（中文/英文标签、编号或列表符号；无网络、无 AI）。
2. 有内容时用 `upsert` 写入 `CenTrace`（重复题事件指向原题 ID，因此会更新原题的链路；空内容不覆盖已有链路）。
3. 解析函数 `parseRootCauseChain` 为纯函数，单测覆盖。

注册点：`src/instrumentation.ts` 的 Node.js 启动分支中调用 `registerCenQuestionSaveHook()`（见该文件 CEN 注释行）。
这样无需修改 `src/lib/question/question-save.ts`。测试直接调用注册函数，不依赖 instrumentation 启动。

## 2. 前端与 API

- `/cen`：按用户列出链路，可跳转到详情与关系图。
- `/cen/[id]`：编辑根因链（增删、改名、重排），保存时带上 version。
- `/cen/graph`：把 `CenRelation` 按 kind 组装为嵌套列表树（无额外图表依赖），支持选择根节点与 kind；环由遍历函数安全跳过。
- API：`/api/cen/traces`（GET/POST）、`/api/cen/traces/[id]`（GET/PUT/DELETE）、`/api/cen/relations`（GET/POST）、`/api/cen/relations/[id]`（DELETE）。
  全部经 `withUser`，所有查询带 `userId`（关系创建时按需创建 `tagSet='cen'` 的KnowledgeTag）。

导航：采用 `src/lib/app-navigation.ts` 中 `NAV_ITEMS` 的**单行新增**（`{ key: "cen", href: "/cen", ... }`）。
`APP_SHELL_EXTENSION` 插槽虽可不动上游文件，但需要构建期环境变量才能在普通 dev/build 生效；
一行数组新增对 rebase 更友好、风险更低，故不采用插槽方案。`zh.ts` / `en.ts` 同步新增 `nav.cen` 与 `cen.*` 文案。

## 3. 备份同步

按 `AGENTS.md`「导入导出同步」执行，`BACKUP_VERSION` 由 31 升到 32：

- `src/lib/backup/format.ts`：新增 `BackupCenTrace` / `BackupCenRelation` 类型、顶层可选数组、导入侧类型和 `parseBackupFile` 顶层数量/结构校验；CEN 数据版本常量独立放在 `src/lib/cen/backup-types.ts`，不占用上游版本位。
- `src/app/api/export/route.ts`：按用户导出 `cenTraces` / `cenRelations`（与个人备份的错题归属一致；共享错题本里别人录入的题不导出其 CEN 链路）。
- `src/app/api/import/route.ts`：在事务前用 `prepareCenBackupForImport` 清洗 CEN 数组（非法链 JSON 与超限字段直接丢弃）。
- `src/lib/backup/import-writer/{types,index}.ts`：**最小增量**——统计字段、上下文传入，事务内调用 fork 自有 `importCenBackup`；
  该函数用 `errorItemIdMap` / `tagIdMap` / `systemTagIdMap` 把旧 ID 换成新 ID，重复导入按唯一键 upsert。
  没有这些增量就无法在现有事务内拿到 ID 映射；除此之外不改动任何 upstream 写入器。
- `src/__tests__/integration/data-backup.test.ts`：版本号断言改为 32，并在原有真实 SQLite 往返测试中验证 CEN 行与 ID 重映射。

旧版备份（version < 32）缺 `cenTraces` / `cenRelations` 时视为空数组；导入不会因此失败。

## 4. Rebase 安全

上游文件只接受以下最小增量（rebase 时优先逐个重放，可用 `git diff` 按文件核对）：

| 文件 | 改动（基于 455c43a7 的行号） | 原因 |
| --- | --- | --- |
| `prisma/schema.prisma` | 末尾追加 `CenTrace`（670 行起）、`CenRelation`（686 行起） | 不改既有模型；冲突时保留上游其余部分并重新追加 |
| `src/instrumentation.ts` | 7–9 行：注释 + 动态 import + 注册 | 题目保存钩子的唯一启动入口 |
| `src/lib/app-navigation.ts` | 2 行补 `GitBranch` 图标、34 行 `NAV_ITEMS` 新增 1 项 | 页面入口 |
| `src/lib/i18n/zh.ts`、`en.ts` | 各在 185 行加 `nav.cen`、189 行起加 `cen` 文案节 | 中英 key 必须一致 |
| `src/lib/backup/format.ts` | 3、28、348、415、549、582、618 行等：版本 32、CEN 类型与校验 | AGENTS.md 强制同步 |
| `src/app/api/export/route.ts` | 35、90–91、236–265、313–314 行：导出两表与计数 | AGENTS.md 强制同步 |
| `src/app/api/import/route.ts` | 15、83 行：导入前清洗 CEN 数组 | AGENTS.md 强制同步 |
| `src/lib/backup/import-writer/types.ts`、`index.ts` | types 31–32、116–117 行；index 18、53–64 行 | 在既有事务内取得 ID 映射并统计 |
| `src/__tests__/integration/data-backup.test.ts` | 94–100、129–130、286–288、330–377、1241 行：版本断言 + CEN 往返/旧版兼容 | AGENTS.md 强制同步 |
| `src/__tests__/unit/app-navigation.test.ts` | 91–93、107 行：导航项数量与 key 更新 | 上游断言随新增导航项更新 |

`README.md` / `README.en.md` / `doc/wiki` 未改：本次是 fork 私有功能，设计说明只放在 fork 自有文档 `doc/cen-root-cause-design.md`，避免额外上游文件冲突。

`prisma/migrations/` 新增独立迁移目录，不修改任何既有迁移；上游新增迁移按其时间戳排在其后即可。
除上述文件外，不编辑 `src/lib/tags/**`、ErrorItem/KnowledgeTag/Subject 模型、AI 提示词、exam/practice 业务代码。

## 5. 验证

- `npm run test:unit`：链路解析与关系遍历单测。
- `npm run test:integration`：保存钩子（真实 SQLite 事务）、备份往返。
- `npm run lint`、`npx tsc --noEmit`：零警告、类型检查。
- `npm run test:e2e`：`e2e/cen.spec.ts`（登录 → 建链路 → 编辑 → 关系图）。
