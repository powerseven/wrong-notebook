import { CenRelationGraph } from "../relation-graph";
import { CenTagManager } from "../tag-manager";

/** CEN 关系图路由：关系图 + 知识点自助管理 */
export default function CenGraphPage() {
    return (
        <>
            <CenRelationGraph />
            <div className="mx-auto max-w-5xl px-4 pb-6 md:px-8 md:pb-8">
                <CenTagManager />
            </div>
        </>
    );
}
