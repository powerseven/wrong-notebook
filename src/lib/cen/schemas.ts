/** CEN API 的请求校验（zod），前后端共用；避免 any 进入服务层。 */
import { z } from "zod";
import { CEN_TAG_SET, MAX_CEN_CHAIN_LABEL_LENGTH, MAX_CEN_CHAIN_NODES, MAX_CEN_TAG_LABEL_LENGTH } from "./types";

const cenSetSchema = z.string().trim().regex(/^[a-z0-9-]{1,40}$/).default(CEN_TAG_SET);
const idSchema = z.string().trim().min(1).max(200);
export const cenRelationKindSchema = z.enum(["root-cause", "prerequisite"]);

export const cenChainNodeSchema = z.object({
    id: z.string().trim().regex(/^c\d{1,3}$/),
    label: z.string().trim().min(1).max(MAX_CEN_CHAIN_LABEL_LENGTH),
    /** 旧备份/手工数据可以没有；有值时必须指向本人的 CEN 标签 */
    tagId: idSchema.optional(),
});

export const createCenTagSchema = z.object({
    name: z.string().trim().min(1).max(MAX_CEN_TAG_LABEL_LENGTH),
    subject: z.string().trim().min(1).max(100).default("cen"),
    cenSet: cenSetSchema.optional(),
});

export const updateCenTagSchema = z.object({
    name: z.string().trim().min(1).max(MAX_CEN_TAG_LABEL_LENGTH),
});

export type CreateCenTagInput = z.infer<typeof createCenTagSchema>;
export type UpdateCenTagInput = z.infer<typeof updateCenTagSchema>;

export const createCenTraceSchema = z.object({
    errorItemId: idSchema,
    cenSet: cenSetSchema.optional(),
    chain: z.array(cenChainNodeSchema).max(MAX_CEN_CHAIN_NODES).default([]),
});

export const updateCenTraceSchema = z.object({
    version: z.number().int().min(1),
    chain: z.array(cenChainNodeSchema).max(MAX_CEN_CHAIN_NODES),
});

export type CreateCenTraceInput = z.infer<typeof createCenTraceSchema>;
export type UpdateCenTraceInput = z.infer<typeof updateCenTraceSchema>;
export type CreateCenRelationInput = z.infer<typeof createCenRelationSchema>;

export const createCenRelationSchema = z.object({
    fromTagId: idSchema.optional(),
    toTagId: idSchema.optional(),
    /** 提供标签名时，服务层按需创建 tagSet='cen' 的知识点 */
    fromLabel: z.string().trim().min(1).max(MAX_CEN_TAG_LABEL_LENGTH).optional(),
    toLabel: z.string().trim().min(1).max(MAX_CEN_TAG_LABEL_LENGTH).optional(),
    /** CEN 标签的 subject 分类，默认 cen */
    subject: z.string().trim().min(1).max(100).default("cen"),
    cenSet: cenSetSchema.optional(),
    kind: cenRelationKindSchema,
}).refine(
    (data) => Boolean(data.fromTagId || data.fromLabel) && Boolean(data.toTagId || data.toLabel),
    { message: "需要 from/to 的标签 ID 或标签名" },
);
