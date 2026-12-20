import { Meter } from "@/ui/meter";
import type { EvalCategoryView } from "@/lib/contracts/admin-insights-view";

export function CategoryBars({ categories }: { categories: EvalCategoryView[] }) {
  return (
    <ul className="m-0 flex list-none flex-col gap-3.5 p-0">
      {categories.map((c) => (
        <li className="grid grid-cols-[100px_minmax(0,1fr)_46px] items-center gap-x-3 text-[12.5px] leading-4" key={c.id}>
          <span className="text-foreground">{c.name}</span>
          <Meter className="h-1" percent={c.total ? (c.passed / c.total) * 100 : 0} />
          <span
            className={`text-right font-mono text-[11px] ${c.passed === c.total ? "text-foreground-3" : "text-foreground"}`}
          >{`${c.passed}/${c.total}`}</span>
        </li>
      ))}
    </ul>
  );
}
