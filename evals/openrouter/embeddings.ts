import { loadEmbeddings, loadOurVectors, loadPassages } from "./cases";
import { CallFailed, oneFirst, type Client } from "./client";
import { count, dollars, orFailure, percentile, seconds, table, verdict, type Step } from "./report";
import { BARS, DIMENSIONS, EMBEDDERS, type Embedder } from "./shortlist";

/** Texts a call. The app sends 8 when it indexes. */
export const BATCH = 32;
const SIDE_BY_SIDE = 4;
/** What the model reads, and what the search hands to the re-ranker's list. */
const TOP = 8;
const CANDIDATES = 24;

/** The first 1,024 numbers of a vector, scaled to length 1, so the product of two is their cosine. */
export function fitted(vector: unknown): number[] {
  if (!Array.isArray(vector) || vector.length < DIMENSIONS || !vector.every((value) => Number.isFinite(value))) throw new CallFailed("BROKEN_REPLY", null);
  const cut = (vector as number[]).slice(0, DIMENSIONS);
  const length = Math.hypot(...cut);
  if (length === 0) throw new CallFailed("BROKEN_REPLY", null);
  return cut.map((value) => value / length);
}
export function cosine(left: number[], right: number[]): number {
  let total = 0;
  for (let index = 0; index < left.length; index += 1) total += left[index] * right[index];
  return total;
}

/** The vectors of a reply, in the order of the texts. */
export function vectorsOf(data: unknown, expected: number): number[][] {
  const items = (Array.isArray(data) ? data : []) as Array<{ index?: number; embedding?: unknown }>;
  if (items.length !== expected) throw new CallFailed("BROKEN_REPLY", null);
  const vectors: number[][] = [];
  items.forEach(({ index, embedding }, place) => (vectors[index ?? place] = fitted(embedding)));
  if (Object.keys(vectors).length !== expected) throw new CallFailed("BROKEN_REPLY", null);
  return vectors;
}

/** One call for some texts, as the app makes it. */
export const embed = (client: Client, model: Embedder, kind: "question" | "passage", texts: string[]) =>
  orFailure(
    client
      .json({
        candidate: model,
        path: "/embeddings",
        body: {
          input: kind === "question" && model.question ? texts.map(model.question) : texts,
          encoding_format: "float",
          ...(model.inputTypes ? { input_type: model.inputTypes[kind] } : {}),
        },
      })
      .then(({ value, ...rest }) => ({ ...rest, vectors: vectorsOf(value.data, texts.length) })),
  );

export const embeddingsStep: Step = async ({ client, log, keep }) => {
  const passages = loadPassages();
  const keys = Object.keys(passages);
  const { questions, readable } = loadEmbeddings();
  const ours = Object.entries(loadOurVectors()).map(([key, vector]) => [key, fitted(vector)] as const);

  const batches = Array.from({ length: Math.ceil(keys.length / BATCH) }, (_, index) => keys.slice(index * BATCH, (index + 1) * BATCH));
  const jobs = EMBEDDERS.flatMap((model) => [
    ...batches.map((batch) => ({ model, batch, question: null })),
    // One at a time, as a search asks.
    ...questions.map((question) => ({ model, batch: null, question })),
  ]);
  const { done, stopped } = await oneFirst(jobs, EMBEDDERS.length * SIDE_BY_SIDE, ({ model }) => model.name, async ({ model, batch, question }) => {
    const reply = question ? await embed(client, model, "question", [question.query]) : await embed(client, model, "passage", batch.map((key) => passages[key].content));
    return { model: model.name, batch, question, reply, refused: "refused" in reply && reply.refused };
  });
  log(`embeddings: ${done.length} of ${jobs.length} calls done`);

  const results = EMBEDDERS.map((model) => {
    const calls = done.filter((call) => call.model === model.name);
    const byKey = new Map<string, number[]>();
    const ranks: Array<{ id: string; language: "en" | "de"; rank: number }> = [];
    const times: number[] = [];
    let usd = 0;
    for (const { batch, question, reply } of calls) {
      if (!("vectors" in reply)) continue;
      usd += reply.usd ?? 0;
      if (question) times.push(reply.ms);
      batch?.forEach((key, index) => byKey.set(key, reply.vectors[index]));
    }
    const isWhole = byKey.size === keys.length;
    for (const { question, reply } of calls) {
      if (!isWhole || !question || !("vectors" in reply)) continue;
      const may = new Set(readable[question.principal]);
      const order = keys
        .filter((key) => may.has(passages[key].documentId))
        .map((key) => ({ key, score: cosine(reply.vectors[0], byKey.get(key)!) }))
        .sort((left, right) => right.score - left.score);
      ranks.push({ id: question.id, language: question.language, rank: order.findIndex(({ key }) => question.right.includes(key)) + 1 });
    }
    const same = model.id === "baai/bge-m3" ? ours.flatMap(([key, vector]) => (byKey.has(key) ? [cosine(vector, byKey.get(key)!)] : [])) : [];
    return { model, ranks, times, usd, same, failures: calls.flatMap(({ reply }) => ("failed" in reply ? [reply.failed] : [])), whole: isWhole && ranks.length === questions.length };
  });

  // Without the vectors: they're large and can be made again for a cent.
  keep(results.map(({ model, ranks, times, usd, same, failures }) => ({ model: model.name, ranks, times, usd, sameAsOurs: same, failures })));
  const inTop = (ranks: (typeof results)[number]["ranks"], top: number, language?: string) => count(ranks, (item) => item.rank <= top && (!language || item.language === language));
  const beat = results.find(({ model, whole }) => model.id === "baai/bge-m3" && whole);
  const germans = count(questions, ({ language }) => language === "de");
  const rows = results.map(({ model, ranks, times, usd, same, failures, whole }) => {
    const failed = failures.length;
    if (!whole) return [model.name, "-", "-", "-", "-", "-", "-", "-", "-", dollars(usd), failed, "missed: not every text has a vector"];
    const p95 = percentile(times, 0.95);
    const lowest = same.length > 0 ? Math.min(...same) : null;
    const isOurs = lowest !== null;
    const bars: Array<[string, boolean]> = isOurs
      ? [["same as our vectors", same.length === ours.length && lowest >= BARS.embeddings.sameModelCosine]]
      : [
          ["clear gain", beat !== undefined && inTop(ranks, TOP) >= inTop(beat.ranks, TOP) + BARS.embeddings.moreTop8],
          ["not worse in a language", beat !== undefined && (["en", "de"] as const).every((language) => inTop(ranks, TOP, language) >= inTop(beat.ranks, TOP, language))],
        ];
    return [
      model.name, inTop(ranks, 1), inTop(ranks, TOP), inTop(ranks, CANDIDATES), inTop(ranks, TOP, "en"), inTop(ranks, TOP, "de"),
      lowest === null ? "-" : `${lowest.toFixed(5)} (middle ${percentile(same, 0.5)!.toFixed(5)})`, seconds(percentile(times, 0.5)), seconds(p95), dollars(usd), failed,
      verdict([...bars, ["p95", p95 !== null && p95 <= BARS.embeddings.p95Ms], ["failed calls", failed === 0]]),
    ];
  });
  return {
    lines: table(
      ["Embeddings", `First (of ${questions.length})`, "Top 8", "Top 24", `Top 8 English (of ${questions.length - germans})`, `Top 8 German (of ${germans})`, `Lowest cosine with ours (${ours.length} texts)`, "p50", "p95", "All texts", "Failed calls", "Bar"],
      rows,
    ),
    stopped: stopped?.message ?? null,
  };
};
