import { loadPassages, loadRerank, type Passage, type RerankCase } from "./cases";
import { CallFailed, oneFirst } from "./client";
import { count, dollars, orFailure, percentile, seconds, sum, table, verdict, type Step } from "./report";
import { BARS, RERANKERS } from "./shortlist";

/** Each case three times a model, for the times. The scores come from the first. */
const ROUNDS = 3;
const SIDE_BY_SIDE = 4;
const TOP = 8;
export const TODAY = { name: "today: bge-reranker-base", floor: 0.035 };

/** As the app writes a passage for its re-ranker. */
const written = ({ heading, content }: Passage) => (heading ? `${heading}\n\n${content}` : content);

export type Scored = { test: RerankCase; scores: Record<string, number> };
/** Where the best right passage lands, from 1. Equal scores keep the search's order, as the app's sort does. */
export function rankOfRight({ test, scores }: Scored): number | null {
  const order = [...test.passages].sort((left, right) => scores[right] - scores[left]);
  const at = order.findIndex((key) => test.right.includes(key));
  return at === -1 ? null : at + 1;
}
const bestRight = ({ test, scores }: Scored) => Math.max(...test.right.map((key) => scores[key]));
const best = ({ test, scores }: Scored) => Math.max(...test.passages.map((key) => scores[key]));
const isCovered = ({ test }: Scored) => test.kind !== "not covered";

/** At a floor: the questions that keep their right passage, and the ones nothing answers that are left with no passage. */
export function atFloor(items: Scored[], floor: number): { kept: number; empty: number } {
  return {
    kept: count(items, (item) => isCovered(item) && bestRight(item) >= floor && (rankOfRight(item) ?? Infinity) <= TOP),
    empty: count(items, (item) => !isCovered(item) && best(item) < floor),
  };
}
/**
 * The highest floor that still keeps `atLeast` right passages, as a higher one only ever leaves more questions empty.
 * It's put halfway down to the next score that matters, so a passage isn't lost to a hair's difference.
 */
export function pickFloor(items: Scored[], atLeast: number): number {
  const edges = [...new Set(items.map((item) => (isCovered(item) ? bestRight(item) : best(item))))].sort((left, right) => left - right);
  const floors = edges.map((edge, index) => (index === 0 ? edge / 2 : (edges[index - 1] + edge) / 2));
  return floors.findLast((floor) => atFloor(items, floor).kept >= atLeast) ?? floors[0];
}

/** One score a passage, in the order they were sent. Anything else isn't a reply to rank by. */
export function scoresOf(test: RerankCase, results: unknown): Record<string, number> {
  const scores: Record<string, number> = {};
  for (const { index, relevance_score: score } of (Array.isArray(results) ? results : []) as Array<{ index: number; relevance_score: number }>) {
    if (test.passages[index] && Number.isFinite(score)) scores[test.passages[index]] = score;
  }
  if (Object.keys(scores).length !== test.passages.length) throw new CallFailed("BROKEN_REPLY", null);
  return scores;
}

export function figures(items: Scored[]) {
  const english = items.filter(({ test }) => test.language === "en");
  const german = items.filter(({ test }) => test.language === "de" && test.kind !== "not covered");
  const ranks = english.filter(isCovered).map(rankOfRight);
  return {
    english,
    first: count(ranks, (rank) => rank === 1),
    top8: count(ranks, (rank) => rank !== null && rank <= TOP),
    germanTop8: count(german, (item) => (rankOfRight(item) ?? Infinity) <= TOP),
  };
}

export const rerankStep: Step = async ({ client, log, keep }) => {
  const passages = loadPassages();
  const cases = loadRerank();
  const jobs = Array.from({ length: ROUNDS }, (_, round) => RERANKERS.flatMap((model) => cases.map((test) => ({ model, test, round })))).flat();
  const { done, stopped } = await oneFirst(jobs, RERANKERS.length * SIDE_BY_SIDE, ({ model }) => model.id, async ({ model, test, round }) => {
    const documents = test.passages.map((key) => written(passages[key]));
    const reply = await orFailure(
      client.json({ candidate: model, path: "/rerank", body: { query: test.query, documents } }).then(({ value, ...rest }) => ({ ...rest, scores: scoresOf(test, value.results) })),
    );
    return { model: model.id, id: test.id, round, ...reply };
  });

  keep(done);
  const byToday = figures(cases.flatMap((test) => (test.today ? [{ test, scores: test.today }] : [])));
  const todayAt = atFloor(byToday.english, TODAY.floor);
  const rows: Array<Array<string | number>> = [[TODAY.name, byToday.first, byToday.top8, TODAY.floor, todayAt.kept, todayAt.empty, "not asked", "-", "-", "-", 0, "-"]];
  for (const { id } of RERANKERS) {
    const calls = done.filter(({ model }) => model === id);
    const answered = calls.flatMap((call) => ("scores" in call ? [call] : []));
    const scored = cases.flatMap((test) => {
      const call = answered.find((item) => item.id === test.id && item.round === 0) ?? answered.find((item) => item.id === test.id);
      return call ? [{ test, scores: call.scores }] : [];
    });
    if (scored.length < cases.length) {
      rows.push([id, "-", "-", "-", "-", "-", "-", "-", "-", "-", calls.length - answered.length, `missed: ${cases.length - scored.length} cases without an answer`]);
      continue;
    }
    const found = figures(scored);
    const floor = pickFloor(found.english, todayAt.kept);
    const at = atFloor(found.english, floor);
    const times = answered.map(({ ms }) => ms);
    const [p50, p95] = [percentile(times, 0.5), percentile(times, 0.95)];
    const usd = sum(answered.map((call) => call.usd ?? 0)) / answered.length;
    rows.push([
      id, found.first, found.top8, Number(floor.toPrecision(3)), at.kept, at.empty, found.germanTop8, seconds(p50), seconds(p95), dollars(usd, 6), calls.length - answered.length,
      verdict([
        ["first", found.first >= byToday.first - BARS.rerank.fewerFirst],
        ["top 8", found.top8 >= byToday.top8],
        ["kept at the floor", at.kept >= todayAt.kept],
        ["empty at the floor", at.empty >= todayAt.empty],
        ["German", found.germanTop8 >= BARS.rerank.germanTop8],
        ["p95", p95 !== null && p95 <= BARS.rerank.p95Ms],
        ["price", usd <= BARS.rerank.usdPerSearch && answered.every((call) => call.usd !== null)],
        ["failed calls", calls.length === answered.length],
      ]),
    ]);
  }
  const covered = count(byToday.english, isCovered);
  log(`re-ranker: ${done.length} of ${jobs.length} calls done`);
  return {
    lines: table(
      ["Re-ranker", `First (of ${covered})`, `Top 8 (of ${covered})`, "Floor", `Kept (of ${covered})`, `Left empty (of ${byToday.english.length - covered})`, "German top 8 (of 4)", "p50", "p95", "A search", "Failed calls", "Bar"],
      rows,
    ),
    stopped: stopped?.message ?? null,
  };
};
