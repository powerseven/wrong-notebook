-- CEN 根因追寻体系：独立于上游错题本知识点树的两张 fork 自有表，
-- 只保存字符串 ID，不与 User / ErrorItem / KnowledgeTag 建外键，避免改动上游模型。
CREATE TABLE "CenTrace" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "errorItemId" TEXT NOT NULL,
    "cenSet" TEXT NOT NULL DEFAULT 'cen',
    "chain" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

CREATE TABLE "CenRelation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "cenSet" TEXT NOT NULL DEFAULT 'cen',
    "fromTagId" TEXT NOT NULL,
    "toTagId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX "CenTrace_userId_errorItemId_cenSet_key" ON "CenTrace"("userId", "errorItemId", "cenSet");
CREATE INDEX "CenTrace_userId_createdAt_idx" ON "CenTrace"("userId", "createdAt");
CREATE INDEX "CenTrace_cenSet_idx" ON "CenTrace"("cenSet");

CREATE UNIQUE INDEX "CenRelation_userId_cenSet_fromTagId_toTagId_kind_key" ON "CenRelation"("userId", "cenSet", "fromTagId", "toTagId", "kind");
CREATE INDEX "CenRelation_userId_cenSet_kind_idx" ON "CenRelation"("userId", "cenSet", "kind");
CREATE INDEX "CenRelation_userId_toTagId_idx" ON "CenRelation"("userId", "toTagId");
