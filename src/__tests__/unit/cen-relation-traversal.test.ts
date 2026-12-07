import { describe, expect, it } from "vitest";
import { buildCenRelationTree, findCenGraphRoots, findCenRelationCycles } from "@/lib/cen/relation-graph";
import type { CenRelationEdge } from "@/lib/cen/relation-graph";

const edges: CenRelationEdge[] = [
    { fromTagId: "a", toTagId: "b", kind: "prerequisite" },
    { fromTagId: "b", toTagId: "c", kind: "prerequisite" },
    { fromTagId: "x", toTagId: "y", kind: "root-cause" },
    { fromTagId: "a", toTagId: "c", kind: "root-cause" },
];

describe("CEN 关系遍历", () => {
    it("按 kind 过滤并从无入边节点生成树", () => {
        expect(findCenGraphRoots(edges, "prerequisite")).toEqual(["a"]);
        expect(findCenGraphRoots(edges, "root-cause")).toEqual(["x", "a"]);
        expect(buildCenRelationTree(edges, "prerequisite", "a")).toEqual([
            { tagId: "a", children: [{ tagId: "b", children: [{ tagId: "c", children: [] }] }] },
        ]);
    });

    it("指定根节点时仍能遍历其子孙", () => {
        expect(buildCenRelationTree(edges, "prerequisite", "b")).toEqual([
            { tagId: "b", children: [{ tagId: "c", children: [] }] },
        ]);
    });

    it("把孤立标签作为根节点保留", () => {
        expect(findCenGraphRoots(edges, "prerequisite", ["isolated"])).toContain("isolated");
    });

    it("检测到环且树遍历跳过回边不死循环", () => {
        const cyclic: CenRelationEdge[] = [
            { fromTagId: "a", toTagId: "b", kind: "root-cause" },
            { fromTagId: "b", toTagId: "c", kind: "root-cause" },
            { fromTagId: "c", toTagId: "a", kind: "root-cause" },
        ];
        expect(findCenRelationCycles(cyclic, "root-cause")).toEqual([["a", "b", "c"]]);
        const tree = buildCenRelationTree(cyclic, "root-cause", "a");
        expect(tree[0].children[0].children[0].children).toEqual([]);
        expect(findCenRelationCycles(edges, "root-cause")).toEqual([]);
    });
});
