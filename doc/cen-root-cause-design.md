# CEN 根因追寻体系（首个纵向切片）设计说明

> 本文是 fork 自有功能的边界说明。上游错题本的知识点树、AI 提示词、exam/practice 业务逻辑均不改动；
> 所有新逻辑位于 `src/lib/cen/**`、`src/app/cen/**`、`src/app/api/cen/**`、`src/__tests__/**/*cen*`。
> 上游文件仅接受 i18n 文案与备份版本号的最小增量（见第 4 节）。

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

1. 读取 `event.input.mistakeAnalysis`，用确定性规则解析成 `[{ id, label, tagId? }]`（中文/英文标签、编号或列表符号；无网络、无 AI）。
2. 有内容时写入 `CenTrace`（已有链路一律跳过，重复题事件不会覆盖人工编辑；空内容同样不覆盖）。
3. 仅在首次建链且开启 `materializeGraph`（默认开启）时，把节点按名字幂等物化为 `tagSet='cen'` 标签，
   把 `tagId` 写回链节点，并把相邻节点连成 `root-cause` 边（复用 `relations.ts` 的事务内函数）。
4. 解析函数 `parseRootCauseChain` 为纯函数，单测覆盖。

### 1.4 用户备注写法（多节点链）

错因分析备注不必写成清单。解析器按**换行**与 `。；！？` 断句，并在逗号后的因果/顺序词处再切一刀，
因此下面这段真实中文叙述会产生 4 个节点：

```text
这次我第一步把公式记错了，导致后面符号写反；其次单位换算也没做，因此结果偏大。
```

识别的写法包括：

- 显式标签（`根因：`、`原因：`、`原因 1 ...`、`Root cause:`），冒号后的内容成为节点，标签前缀会被剥掉；`原因` 的冒号可以省略。
- 列表/编号（`1.`、`1、`、`（1）`、`（一）`、`①`、`-`）。
- 顺序与因果连接词（`首先`、`其次`、`最后`、`第一步`、`导致`、`后果`、`所以`、`因此`）——连接词文本保留，便于看出因果方向。
- **没有任何标签的散文同样保留为节点**，一句一个，不再被丢弃或截断到同一行。超过 20 个节点时按顺序取前 20 个；
  单句超过 200 字时在句末边界或 199 字处加 `…`，不会砍在句子中间。

节点可进一步在 `/cen/[id]` 页面用「绑定知识点」选择器关联已有 CEN 标签，或就地新建并绑定；
保存链路时 `tagId` 与 `chain` 一起按 `version` 乐观锁写回。标签改名/删除不会改写节点文本，
删除标签会清掉对应关系与链上的 `tagId`，但保留人工编辑过的文字。

注册点：`src/instrumentation.ts` 的 Node.js 启动分支中调用 `registerCenQuestionSaveHook()`（见该文件 CEN 注释行）。
这样无需修改 `src/lib/question/question-save.ts`。测试直接调用注册函数，不依赖 instrumentation 启动。

## 2. 前端与 API

- `/cen`：按用户列出链路，可跳转到详情与关系图。
- `/cen/[id]`：编辑根因链（增删、改名、重排），保存时带上 version。
- `/cen/graph`：把 `CenRelation` 按 kind 组装为嵌套列表树（无额外图表依赖），支持选择根节点与 kind；环由遍历函数安全跳过。页面底部新增 `CenTagManager`（`src/app/cen/tag-manager.tsx`）：调用 `/api/cen/tags` 列出本人 `tagSet='cen'` 标签及使用次数，支持本地名称搜索、创建、改名与二次确认删除，并提供手动刷新；关系创建/删除后派发 `CEN_TAGS_CHANGED_EVENT`，列表随即重取使用次数。删除改走标签服务层，与上游共用 `deleteCenRelationsForTags` 在同一事务内清关系，再解绑链路节点的 `tagId`（保留文字），因此 CEN 原生路由与上游标签路由的清理行为一致。
- API：`/api/cen/traces`（GET/POST）、`/api/cen/traces/[id]`（GET/PUT/DELETE）、`/api/cen/relations`（GET/POST）、`/api/cen/relations/[id]`（DELETE）、`/api/cen/tags`（GET/POST）、`/api/cen/tags/[id]`（PATCH/DELETE）。
  全部经 `withUser`，所有查询带 `userId`（关系创建时按需创建 `tagSet='cen'` 的 KnowledgeTag）。
  标签 GET 附带 `count` / `relationCount` / `traceCount`（关系与链路引用次数）；POST 重名时幂等返回原标签；PATCH/DELETE 仅限本人 CEN 标签。
  写链路时节点 `tagId` 必须指向链路所有者本人的 CEN 标签，否则返回 400。

导航：采用 `src/lib/app-navigation.ts` 中 `NAV_ITEMS` 的**单行新增**（`{ key: "cen", href: "/cen", ... }`）。
`APP_SHELL_EXTENSION` 插槽虽可不动上游文件，但需要构建期环境变量才能在普通 dev/build 生效；
一行数组新增对 rebase 更友好、风险更低，故不采用插槽方案。`zh.ts` / `en.ts` 同步新增 `nav.cen` 与 `cen.*` 文案。

### 2.1 统计概览与错题入口

本次只新增读取与展示，不改 Prisma 模型、迁移或 `BACKUP_VERSION`：

- `GET /api/cen/stats` 经 `withUser` 鉴权；`src/lib/cen/stats.ts` 通过 `src/lib/cen/access.ts` 的可读错题集合统计链路，
  通过已生效共享错题本所有者集合统计关系，因此只读共享成员也能看到自己有权访问的数据。
  链路总数用 `count`、关系数用 `groupBy` 得到精确值；聚合与最近链路只取最近 500 条（`MAX_CEN_STATS_TRACES`），
  学科榜与标签榜各 10 项、最近链路 5 条、摘要 120 字，响应有上限且不提供全量导出。
- 纯函数 `aggregateCenStats` 完成全部合并与排序（单测覆盖）；服务端 loader 只取数并解析链路 JSON。
  标签频次按链节点 `tagId` 累加，只展示能查到名字的 `tagSet='cen'` 标签；学科取可读错题的 `subject.name`，
  无错题本的旧题不计入学科榜但仍计入总数。
- `/cen` 顶部新增 `CenOverview` 卡片：总数、节点数、两类关系数、学科榜、高频根因榜、最近链路，
  并提供「查看链路」（`#cen-trace-list` 锚点）与「关系图」（`/cen/graph`）入口。
- 错题详情页只做两行增量：引入并在右侧栏渲染 `src/app/cen/error-item-cen-panel.tsx`。
  已有链路显示根因摘要与 `/cen/[id]` 链接；没有链路时用现有 `POST /api/cen/traces` 新建空链，
  只读共享成员不显示创建按钮。其余错题逻辑不变。

## 3. 备份同步

按 `AGENTS.md`「导入导出同步」执行：首个切片把 `BACKUP_VERSION` 由 31 升到 32（新增 CEN 数组）；
本次链节点新增可选 `tagId`，属于备份负载结构变化，**再升到 33**。即使链以 JSON 字符串存储、旧版导入端
会因 zod 不识别该字段而自动忽略，仍按规范升版并在导出/导入注释和测试中同步。旧备份（version ≤ 32）没有
`tagId` 时按纯文本节点导入；导入时 `tagId` 跟随 customTags 的 ID 映射重映射，映射不到则去掉绑定保留文本。

- `src/lib/backup/format.ts`：新增 `BackupCenTrace` / `BackupCenRelation` 类型、顶层可选数组、导入侧类型和 `parseBackupFile` 顶层数量/结构校验；版本号 33。CEN 数据版本常量独立放在 `src/lib/cen/backup-types.ts`，不占用上游版本位。
- `src/app/api/export/route.ts`：按用户导出 `cenTraces` / `cenRelations`（与个人备份的错题归属一致；共享错题本里别人录入的题不导出其 CEN 链路）。
- `src/app/api/import/route.ts`：在事务前用 `prepareCenBackupForImport` 清洗 CEN 数组（非法链 JSON 与超限字段直接丢弃）；`tagId` 为可选字段，旧版备份缺省时按纯文本节点导入。
- `src/lib/backup/import-writer/{types,index}.ts`：**最小增量**——统计字段、上下文传入，事务内调用 fork 自有 `importCenBackup`；
  该函数用 `errorItemIdMap` / `tagIdMap` / `systemTagIdMap` 把旧 ID 换成新 ID，重复导入按唯一键 upsert。
  没有这些增量就无法在现有事务内拿到 ID 映射；除此之外不改动任何 upstream 写入器。
- `src/app/api/export/route.ts`：CEN 导出注释同步到版本 33（`chain` 文本本身就带可选 `tagId`，无需改序列化代码）。
- `src/__tests__/integration/data-backup.test.ts`：版本号断言改为 33，并在真实 SQLite 往返测试中验证 CEN 行、`tagId` 重映射与旧版无绑定节点兼容。

旧版备份（version < 32）缺 `cenTraces` / `cenRelations` 时视为空数组；导入不会因此失败。

## 4. Rebase 安全

上游文件只接受以下最小增量（rebase 时优先逐个重放，可用 `git diff` 按文件核对）：

| 文件 | 改动（基于 455c43a7 的行号） | 原因 |
| --- | --- | --- |
| `prisma/schema.prisma` | 末尾追加 `CenTrace`（670 行起）、`CenRelation`（686 行起） | 不改既有模型；冲突时保留上游其余部分并重新追加 |
| `src/instrumentation.ts` | 7–9 行：注释 + 动态 import + 注册 | 题目保存钩子的唯一启动入口 |
| `src/lib/app-navigation.ts` | 2 行补 `GitBranch` 图标、34 行 `NAV_ITEMS` 新增 1 项 | 页面入口 |
| `src/lib/i18n/zh.ts`、`en.ts` | 首个切片各加 `nav.cen` 与 `cen.*`；本次新增 `chainHint`、`nodeTag`、`tagUnbound`、`tagCreate`、`tagCreatePlaceholder`、`tagCreateFailed`（中英同 key） | 多节点备注说明与标签选择器文案 |
| `src/lib/backup/format.ts` | 28 行版本 33；414/548 行注释标注 `tagId` | AGENTS.md 强制同步 |
| `src/app/api/export/route.ts` | 235 行 CEN 导出注释升级到版本 33 | AGENTS.md 强制同步 |
| `src/app/api/import/route.ts` | 83 行清洗注释补充 `tagId` 可选说明 | AGENTS.md 强制同步 |
| `src/lib/backup/import-writer/types.ts`、`index.ts` | types 31–32、116–117 行；index 18、53–64 行 | 在既有事务内取得 ID 映射并统计 |
| `src/__tests__/integration/data-backup.test.ts` | 三处版本断言 33、CEN 往返的 `tagId` 重映射与旧版无绑定节点 | AGENTS.md 强制同步 |
| `src/__tests__/unit/app-navigation.test.ts` | 91–93、107 行：导航项数量与 key 更新 | 上游断言随新增导航项更新 |
| `src/app/error-items/[id]/page.tsx` | 8 行引入 `CenErrorItemPanel`、353 行右侧栏一行渲染 | 错题详情的 CEN 入口；唯一上游页面改动 |
| `src/lib/i18n/zh.ts`、`en.ts` | 本次再新增 17 个 `cen.*` 统计/入口 key（中英同 key，244–260 行） | 概览与错题入口文案 |
| `src/lib/i18n/zh.ts`、`en.ts` | 本次新增 19 个 `cen.tagManager*` key（中英同 key，`cen` 段末尾），刷新按钮复用 `cen.refresh` | 知识点管理 UI 文案 |
| `README.md`、`README.en.md` | 「主要功能」末尾新增简短 CEN 小节（中英各一段 + 备注写法示例） | 让 fork 功能可被用户发现；不改备份与数据结构 |

`doc/wiki` 未改：CEN 详细设计仍只放在 fork 自有文档 `doc/cen-root-cause-design.md`，避免额外上游文件冲突。

`prisma/migrations/` 新增独立迁移目录，不修改任何既有迁移；上游新增迁移按其时间戳排在其后即可。
除上述文件外，不编辑 `src/lib/tags/**`、ErrorItem/KnowledgeTag/Subject 模型、AI 提示词、exam/practice 业务代码。

## 5. 验证

- `npm run test:unit`：中文散文解析、关系遍历、统计纯聚合（含榜单上限与摘要截断）与标签 key 一致性单测。
- `npm run test:integration`：保存钩子（真实 SQLite 事务，含标签物化与不覆盖保证）、API 标签 CRUD/绑定、备份往返（含 `tagId` 重映射）、统计接口聚合与共享范围。
- `npm run lint`、`npx tsc --noEmit`：零警告、类型检查。
- `npm run test:e2e`：`e2e/cen.spec.ts`（登录 → 建链路 → 绑定知识点 → 编辑 → 概览 → 关系图；错题详情入口创建链路并跳转；知识点管理搜索/改名/二次确认删除并校验关系清理）。
