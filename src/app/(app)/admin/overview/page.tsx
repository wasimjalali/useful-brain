import { OverviewView } from "@/components/admin/overview/overview-view";
import { loadShellData } from "@/app/shell-data";
import { PageProblem } from "@/components/auth/page-problem";
import { PageHeader } from "@/ui/page-header";
import { brainFetch, brainJson } from "@/lib/cf/brain-client";
import type { CardState, SystemRowView } from "@/lib/contracts/admin-insights-view";
import type {
  EvalRunsResponse,
  HealthResponse,
  OverviewResponse,
} from "@/lib/contracts/admin-metrics";

import { ReadAgain } from "@/components/admin/overview/read-again";
import { PeriodControl } from "@/components/admin/overview/period-control";
import { ADMIN_RANGE_DAYS, parseAdminRange, type AdminRange } from "@/lib/contracts/admin-metrics";
import type { DriveConnectorResponse } from "@/lib/contracts/drive-connector";
import type { GithubConnectorResponse } from "@/lib/contracts/github-connector";
import type { ToFixSummaryResponse } from "@/lib/contracts/to-fix";
import { toPublicAppError } from "@/lib/rag/app-errors";

import { connectorRows, datedDraft, type ConnectorRead } from "./connector-rows";
import {
  mapEvalsSummary,
  mapHealth,
  mapKpis,
  mapToFixSummary,
  rangeSubtitle,
} from "./mappers";
import { mapRecentAnswers, mapStatus } from "./status-mapper";
import { mapTokenUsage } from "./token-usage-mapper";
import { ScrollPane } from "@/ui/scroll-pane";

export const dynamic = "force-dynamic";

/** A card's data, mapped; a failed read or a mapping that throws fails that card alone. */
async function card<T, V>(
  load: Promise<T>,
  map: (data: T) => V,
): Promise<CardState<V>> {
  try {
    return { ok: true, data: map(await load) };
  } catch (error) {
    console.error(
      "overview_card_failed",
      error instanceof Error ? error.name : "unknown",
    );
    return { ok: false };
  }
}

async function readConnector<T>(path: string): Promise<ConnectorRead<T>> {
  try {
    const response = await brainFetch(path);
    // The demo has no such route.
    if (response.status === 404) return null;
    if (response.ok) return (await response.json()) as T;
    console.error("overview_connector_failed", response.status);
  } catch (error) {
    console.error("overview_connector_failed", error instanceof Error ? error.name : "unknown");
  }
  return "failed";
}

/** Every check on the System line: Brain's own, then the connectors as Settings has them. */
async function readSystem(): Promise<SystemRowView[]> {
  const [health, drive, github] = await Promise.all([
    brainJson<HealthResponse>("/admin/health"),
    readConnector<DriveConnectorResponse>("/admin/connectors/drive"),
    readConnector<GithubConnectorResponse>("/admin/connectors/github"),
  ]);
  const rows = mapHealth(health);
  return [...datedDraft(rows, drive, health.checkedAt), ...connectorRows({ drive, github }, rows, health.checkedAt)];
}

export default async function OverviewPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string | string[] }>;
}) {
  // An unknown range reads as the default rather than failing the page.
  const { range: rangeParam } = await searchParams;
  const range: AdminRange = parseAdminRange(typeof rangeParam === "string" ? rangeParam : null) ?? "7d";
  const overviewRead = brainJson<OverviewResponse>(`/admin/overview?range=${range}`);
  const [signedOut, kpis, subtitle, answers, toFix, system, evals, tokens] = await Promise.all(
    [
      overviewRead.then(() => false, (error: unknown) => toPublicAppError(error).code === "AUTH_REQUIRED"),
      card(overviewRead, mapKpis),
      card(overviewRead, (o) => rangeSubtitle(o.daily, o.range)),
      card(overviewRead, (o) => mapRecentAnswers(o)),
      card(brainJson<ToFixSummaryResponse>("/admin/to-fix/summary"), mapToFixSummary),
      card(readSystem(), (rows) => rows),
      // Evals ask about our made-up company's documents, so a company's own install has none. Only they wait for that.
      loadShellData().then(({ workspace }) =>
        workspace.sample ? card(brainJson<EvalRunsResponse>("/admin/evals/runs"), (r) => mapEvalsSummary(r.runs)) : null,
      ),
      card(overviewRead, (o) => mapTokenUsage(o.tokenUsage, o.questionsToday)),
    ],
  );
  return (
    <ScrollPane className="flex-1">
      <PageHeader
        actions={<PeriodControl range={range} />}
        subtitle={subtitle.ok ? subtitle.data : `Last ${ADMIN_RANGE_DAYS[range]} days`}
        title="Overview"
      />
      {system.ok && system.data.some((row) => row.moving) ? <ReadAgain /> : null}
      <div className="px-12 pt-6 pb-10">
        {signedOut ? (
          <PageProblem message="Couldn't load Overview." signedOut />
        ) : (
          <OverviewView
            evals={evals}
            kpis={kpis}
            status={mapStatus(system, answers, evals, toFix)}
            system={system}
            tokens={tokens}
            toFix={toFix}
          />
        )}
      </div>
    </ScrollPane>
  );
}
