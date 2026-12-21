import { Meter } from "@/ui/meter";
import type { EvalCategoryView } from "@/lib/contracts/admin-insights-view";

const rate = (c: EvalCategoryView) => (c.total ? (c.passed / c.total) * 100 : 0);

/** Each category's score, the weakest first. */
export function CategoryBars({ categories }: { categories: EvalCategoryView[] }) {
  return (
    <ul className="m-0 flex list-none flex-col gap-3.5 p-0">
      {[...categories].sort((a, b) => rate(a) - rate(b)).map((c) => (
        <li className="grid grid-cols-[--spacing(25)_minmax(0,1fr)_--spacing(12)] items-center gap-x-3 text-sm leading-4" key={c.id}>
          <span className="text-foreground">{c.name}</span>
          <Meter className="h-1" percent={rate(c)} />
          <span
            className={`text-right font-mono text-2xs ${c.passed === c.total ? "text-foreground-3" : "text-foreground"}`}
          >{`${c.passed}/${c.total}`}</span>
        </li>
      ))}
    </ul>
  );
}
