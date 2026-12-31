import { FULL_CHECK_DAY, KEY_CHANGED_DAY } from "@/app/(app)/admin/evals/mappers";
import { EVAL_CATEGORY_LABEL, FULL_CHECK } from "@/lib/eval/full-check";
import { modelDisplayName } from "@/lib/labels";
import { HEADLINE, Panel, PANEL_TITLE } from "@/ui/panel";

import { CategoryBars } from "./category-bars";

const SCORE = `${FULL_CHECK.passed} of ${FULL_CHECK.questions} test questions right`;

const CATEGORIES = FULL_CHECK.categories.map(({ id, passed, total }) => ({ id, name: EVAL_CATEGORY_LABEL[id], passed, total }));

/**
 * The last run of the whole question set, which only the repo can do: it asks as 15 people. It's the page's answer
 * (`lead`) until someone runs the evals here, then the reference under their run.
 */
export function FullCheck({ lead = false }: { lead?: boolean }) {
  return (
    <Panel className="gap-5 py-5" label="Full check">
      <div className="@container">
        <div className="grid grid-cols-1 items-start gap-x-12 gap-y-6 @min-[688px]:grid-cols-2">
          <div className="flex min-w-0 flex-col">
            {lead ? null : <h2 className={PANEL_TITLE}>Full check</h2>}
            <p className={lead ? "m-0 text-xs leading-4 text-muted-foreground" : "mt-0.5 mb-0 text-sm leading-5 text-foreground-3"}>
              {`${lead ? "Full check · " : ""}${FULL_CHECK_DAY} · ${modelDisplayName(FULL_CHECK.model)}`}
            </p>
            {lead ? (
              <h2 className={`${HEADLINE} mt-1.5`}>{SCORE}</h2>
            ) : (
              <p className="mt-3 mb-0 text-sm leading-5 font-medium text-foreground">{SCORE}</p>
            )}
            <p className="mt-1.5 mb-0 max-w-prose text-sm leading-5 text-foreground-3">
              {`Right means the answer stated the facts and cited a document for each, or said there isn't enough evidence when there isn't. The questions were asked as ${FULL_CHECK.people} people with different access, and no one was shown a document they can't read. The answer key changed on ${KEY_CHANGED_DAY}, so scores from before that don't compare.`}
            </p>
          </div>
          <section aria-label="Full check by kind of question">
            <CategoryBars categories={CATEGORIES} />
          </section>
        </div>
      </div>
    </Panel>
  );
}
