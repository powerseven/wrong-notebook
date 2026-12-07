/** CEN 备份数据的纯类型与上限；由上游 format.ts 引入，避免在那里写 fork 自有字段定义。 */

/** CEN 扩展自身版本，独立于上游 BACKUP_VERSION */
export const CEN_BACKUP_VERSION = 1;
export const MAX_BACKUP_CEN_TRACES = 5000;
export const MAX_BACKUP_CEN_RELATIONS = 20000;
/** 单条链 JSON 文本上限，与 20 个节点 × 200 字留有余量 */
export const MAX_BACKUP_CEN_CHAIN_LENGTH = 10000;

/** 备份文件中的 CEN 链路；chain 为 JSON 文本（version 33 起节点可含可选 tagId），日期为 ISO 字符串或 Date */
export interface BackupCenTrace {
    id: string;
    userId: string;
    errorItemId: string;
    cenSet: string;
    chain: string;
    version: number;
    createdAt: string | Date;
    updatedAt: string | Date;
}

/** 备份文件中的 CEN 关系 */
export interface BackupCenRelation {
    id: string;
    userId: string;
    cenSet: string;
    fromTagId: string;
    toTagId: string;
    kind: string;
    createdAt: string | Date;
}

/** 导入侧的 CEN 行：解析后日期为字符串 */
export type ImportedBackupCenTrace = Omit<BackupCenTrace, "createdAt" | "updatedAt"> & {
    createdAt: string;
    updatedAt: string;
};
export type ImportedBackupCenRelation = Omit<BackupCenRelation, "createdAt"> & { createdAt: string };
