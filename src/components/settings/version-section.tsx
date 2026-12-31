import { Controls, Picture } from "@/components/settings/section-parts";
import type { AdminSettings } from "@/lib/contracts/settings-view";
import { modelDisplayName } from "@/lib/labels";
import { SOFTWARE_VERSION } from "@/lib/version";

const SEARCH: Record<AdminSettings["answers"]["search"], string> = {
  hybrid: "Words and meaning together",
  keyword: "Words only",
};

/** How an answer is made here, over the facts to give whoever helps with this install. */
export function VersionSection({ answers }: { answers: AdminSettings["answers"] }) {
  return (
    <>
      <Picture>
        <ol className="ub-set-steps" role="list">
          <li className="ub-set-card">A question</li>
          <li className="ub-set-card">
            Finds up to <b>{answers.passages}</b> passages
            <small>only from documents they can read</small>
          </li>
          <li className="ub-set-card">An answer with sources</li>
        </ol>
      </Picture>
      <Controls>
        <dl className="ub-set-facts">
          <dt>Answers written by</dt>
          <dd>{modelDisplayName(answers.model)}</dd>
          <dt>Search</dt>
          <dd>{SEARCH[answers.search]}</dd>
          <dt>Version</dt>
          <dd>{SOFTWARE_VERSION}</dd>
        </dl>
      </Controls>
    </>
  );
}
