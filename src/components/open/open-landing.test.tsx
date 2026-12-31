import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";

import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { BRIGHTWELL_LOCKED_FILE, loadBrightwellQuestions } from "@/lib/eval/brightwell-questions";
import { FULL_CHECK } from "@/lib/eval/full-check";
import {
  OPEN_BOOK_HREF,
  OPEN_BOOK_LABEL,
  OPEN_BUILD_HREF,
  OPEN_GITHUB_HREF,
  OPEN_GITHUB_LABEL,
} from "@/lib/open-site";

import { BRIGHTWELL_SCORE } from "./brightwell-score";
import { OpenLanding } from "./open-landing";

/** A lossy WebP's pixel size, from its VP8 frame header. */
function webpSize(path: string) {
  const file = readFileSync(path);
  expect(file.toString("latin1", 8, 16), path).toBe("WEBPVP8 ");
  return { width: file.readUInt16LE(26) & 0x3fff, height: file.readUInt16LE(28) & 0x3fff };
}

describe("OpenLanding", () => {
  it("leads with the live demo, beside the booking and source links", () => {
    render(<OpenLanding />);
    const main = within(screen.getByRole("main"));
    const [first] = main.getAllByRole("link");
    expect(first).toHaveAccessibleName("Try the demo");
    expect(first).toHaveAttribute("href", "/chat");
    expect(main.getByRole("link", { name: OPEN_GITHUB_LABEL })).toHaveAttribute("href", OPEN_GITHUB_HREF);
    for (const link of screen.getAllByRole("link", { name: OPEN_BOOK_LABEL })) {
      expect(link).toHaveAttribute("href", OPEN_BOOK_HREF);
    }
    const header = within(screen.getByRole("banner"));
    expect(header.getByRole("link", { name: OPEN_BOOK_LABEL })).toBeInTheDocument();
    expect(header.getByRole("link", { name: "by Useful Build" })).toHaveAttribute("href", OPEN_BUILD_HREF);
  });

  it("shows the score its source records", () => {
    render(<OpenLanding />);
    const { passed, questions, measuredOn, source } = BRIGHTWELL_SCORE;
    expect(screen.getByRole("heading", { name: new RegExp(`^${passed} of ${questions}`) })).toBeInTheDocument();
    const inWords = (day: string, options: Intl.DateTimeFormatOptions) =>
      new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC", ...options });
    expect(measuredOn).toBe(inWords(FULL_CHECK.measuredOn, { year: "numeric" }));
    expect(
      screen.getByText(
        new RegExp(`Measured on ${measuredOn}\\. We corrected the answer key on ${inWords(FULL_CHECK.keyChangedOn, {})},`),
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Read the full result" })).toHaveAttribute(
      "href",
      `${OPEN_GITHUB_HREF}/blob/main/${source}`,
    );
    expect(readFileSync(source, "utf8")).toContain(`${passed} of ${questions} is the current score`);
  });

  it("says every miss was a refusal of a question it could answer, as the locked run recorded", () => {
    render(<OpenLanding />);
    const { passed, questions } = BRIGHTWELL_SCORE;
    const misses = loadBrightwellQuestions(BRIGHTWELL_LOCKED_FILE).questions.filter(({ questionId }) =>
      FULL_CHECK.failedIds.includes(questionId),
    );
    expect(misses).toHaveLength(questions - passed);
    const run = path.join("evals/results", FULL_CHECK.results, "live-summary.json.gz");
    const { results } = JSON.parse(gunzipSync(readFileSync(run)).toString("utf8")) as {
      results: { questionId: string; answerType: string }[];
    };
    const refused = new Set(
      results.filter(({ answerType }) => answerType === "insufficient_evidence").map(({ questionId }) => questionId),
    );
    expect(misses.filter(({ category }) => category === "unanswerable" || category === "permission")).toEqual([]);
    expect(misses.filter(({ questionId }) => !refused.has(questionId))).toEqual([]);
    expect(
      screen.getByText(/Some can't be answered from the documents the person asking may read, and there the only right answer is to say so\./),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        `In this run it answered none of those. In its ${questions - passed} misses, it said it couldn't answer when the documents had the answer.`,
      ),
    ).toBeInTheDocument();
  });

  it("gives every screenshot both themes, a phone crop and its real size, so nothing shifts", () => {
    const { container } = render(<OpenLanding />);
    const images = [...container.querySelectorAll("picture > *")];
    expect(images.length).toBeGreaterThan(0);
    for (const image of images) {
      const src = image.getAttribute("src") ?? image.getAttribute("srcset")!;
      expect(existsSync(`public${src}`), src).toBe(true);
      const { width, height } = webpSize(`public${src}`);
      expect([width, height], src).toEqual([
        2 * Number(image.getAttribute("width")),
        2 * Number(image.getAttribute("height")),
      ]);
    }
    const names = images.map((image) => image.getAttribute("src") ?? image.getAttribute("srcset")!);
    for (const light of names.filter((name) => name.endsWith("-light.webp"))) {
      expect(names).toContain(light.replace("-light", "-dark"));
    }
  });
});
