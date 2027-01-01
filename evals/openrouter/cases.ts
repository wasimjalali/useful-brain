/** The frozen cases, as build-cases.ts and pictures/make_pictures.py wrote them. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";

export type Passage = { documentId: string; heading: string; content: string };
export type RerankCase = {
  id: string;
  kind: "covered" | "look-alikes" | "not covered";
  language: "en" | "de";
  query: string;
  /** The 20 passages today's search sent to the re-ranker, in its order, as keys of the passages. */
  passages: string[];
  /** Any of these answers the question. Empty when nothing does. */
  right: string[];
  /** bge-reranker-base's recorded scores. Null where today's re-ranker was never asked. */
  today: Record<string, number> | null;
};
export type EmbeddingCases = {
  /** The documents each person may read: a search never looks in others. */
  readable: Record<string, string[]>;
  questions: Array<{ id: string; language: "en" | "de"; query: string; principal: string; right: string[] }>;
};
export type AnswerCase = {
  id: string;
  /** No document answers it, so the only right answer is the refusal. */
  refuses: boolean;
  question: string;
  /** Each fact in its accepted spellings. All are needed. */
  facts: string[][];
  /** The model's own first search in the stored run. */
  search: string;
  evidence: Array<{ key: string; label: string; source: string; section: string; text: string; score: number }>;
  /** The two stored runs on Workers AI: the draft the model wrote, how long each call took and whether a cache held the passages. */
  today: Array<{ text: string; answerMs: number; searchCallMs: number; jsonMs: number | null; cached: boolean }>;
};
export type Picture = {
  name: string;
  file: string;
  /** Drawn for this eval, or one of Brightwell's own. */
  made: boolean;
  kind: string;
  lines: string[];
  rows: string[][];
  /** Who reports to whom. */
  links: Array<[string, string]>;
  /** Fields of a form with nothing in them, by their label. */
  blanks: string[];
  /** Boxes to tick, by their label, and whether they are. */
  boxes: Array<[string, boolean]>;
};

const read = (...name: string[]) => readFileSync(path.join(__dirname, ...name));
const json = <T>(...name: string[]) => JSON.parse(read(...name).toString("utf8")) as T;

export const loadPassages = () => JSON.parse(gunzipSync(read("cases", "passages.json.gz")).toString("utf8")) as Record<string, Passage>;
export const loadRerank = () => json<RerankCase[]>("cases", "rerank.json");
export const loadEmbeddings = () => json<EmbeddingCases>("cases", "embeddings.json");
export const loadAnswers = () => json<AnswerCase[]>("cases", "answers.json");
export const loadPictures = () => json<Picture[]>("pictures", "truth.json");
/** 50 passages' vectors as our own index holds them (Workers AI's bge-m3), as base64 of 1,024 little-endian floats. */
export const loadOurVectors = () =>
  Object.fromEntries(
    Object.entries(json<Record<string, string>>("cases", "ours-bge-m3.json")).map(([key, value]) => {
      const bytes = Buffer.from(value, "base64");
      return [key, Array.from({ length: bytes.length / 4 }, (_, index) => bytes.readFloatLE(index * 4))];
    }),
  );
