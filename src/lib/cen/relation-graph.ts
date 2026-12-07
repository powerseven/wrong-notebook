/**
 * CEN 关系遍历：把 from → to 的边组装成嵌套列表树，不依赖前端图表库。
 * 有向环是用户输入造成的正常脏数据，遍历时跳过回边而不是抛错或死循环。
 */
import type { CenRelationKind } from "./types";

export interface CenRelationEdge {
    fromTagId: string;
    toTagId: string;
    kind: CenRelationKind;
}

export interface CenGraphNode {
    tagId: string;
    children: CenGraphNode[];
}

const MAX_GRAPH_DEPTH = 30;

function adjacencyFor(edges: CenRelationEdge[], kind: CenRelationKind): Map<string, Set<string>> {
    const adjacency = new Map<string, Set<string>>();
    for (const edge of edges) {
        if (edge.kind !== kind || edge.fromTagId === edge.toTagId) continue;
        const children = adjacency.get(edge.fromTagId) ?? new Set<string>();
        children.add(edge.toTagId);
        adjacency.set(edge.fromTagId, children);
    }
    return adjacency;
}

/** 无指定根节点时取「从未作为 to 出现」的节点；全是环时退回第一条边的起点 */
export function findCenGraphRoots(edges: CenRelationEdge[], kind: CenRelationKind, allTagIds: string[] = []): string[] {
    const scoped = edges.filter((edge) => edge.kind === kind && edge.fromTagId !== edge.toTagId);
    const targets = new Set(scoped.map((edge) => edge.toTagId));
    const ids = new Set<string>([...allTagIds, ...scoped.flatMap((edge) => [edge.fromTagId, edge.toTagId])]);
    const roots = [...ids].filter((id) => !targets.has(id));
    if (roots.length > 0) return roots;
    return scoped.length > 0 ? [scoped[0].fromTagId] : [];
}

/** 组装树；同一个节点被多条路径指向时会在树中重复出现，路径上的环被跳过 */
export function buildCenRelationTree(
    edges: CenRelationEdge[],
    kind: CenRelationKind,
    rootTagId?: string,
    allTagIds: string[] = [],
): CenGraphNode[] {
    const adjacency = adjacencyFor(edges, kind);
    const roots = rootTagId ? [rootTagId] : findCenGraphRoots(edges, kind, allTagIds);

    const build = (tagId: string, path: Set<string>, depth: number): CenGraphNode => {
        const children: CenGraphNode[] = [];
        if (depth < MAX_GRAPH_DEPTH && !path.has(tagId)) {
            const nextPath = new Set(path).add(tagId);
            for (const childId of adjacency.get(tagId) ?? []) {
                if (nextPath.has(childId)) continue;
                children.push(build(childId, nextPath, depth + 1));
            }
        }
        return { tagId, children };
    };

    return roots.map((rootId) => build(rootId, new Set<string>(), 0));
}

/** 按环中节点排序去重后返回有向环，供界面提示脏数据 */
export function findCenRelationCycles(edges: CenRelationEdge[], kind: CenRelationKind): string[][] {
    const adjacency = adjacencyFor(edges, kind);
    const cycles: string[][] = [];
    const seen = new Set<string>();

    const visit = (tagId: string, path: string[], visiting: Set<string>): void => {
        if (visiting.has(tagId)) {
            const start = path.indexOf(tagId);
            const cycle = path.slice(start);
            const key = [...cycle].sort().join("|");
            if (!seen.has(key)) {
                seen.add(key);
                cycles.push(cycle);
            }
            return;
        }
        if (path.length >= MAX_GRAPH_DEPTH) return;
        const nextVisiting = new Set(visiting).add(tagId);
        for (const childId of adjacency.get(tagId) ?? []) {
            visit(childId, [...path, tagId], nextVisiting);
        }
    };

    for (const start of adjacency.keys()) visit(start, [], new Set<string>());
    return cycles;
}
