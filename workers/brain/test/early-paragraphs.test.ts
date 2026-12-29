import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";

import { executeTurn, type ExecuteTurnInput } from "../../../src/lib/brain/execute-turn";
import { runViewAsTurn } from "../../../src/lib/brain/view-as-turn";
import { turnChannelName, type TurnEvent, type TurnEventStep } from "../../../src/lib/cf/turn-events";
import type { WorkersAiRunner } from "../../../src/lib/embeddings/workers-ai-embed";
import { aborted } from "./aborted";
import { MAYA, call, seedChatCorpus } from "./chat-helpers";
import { seedPersonas, seedPrincipals, type PersonaId } from "./seed";

// Decision 0015 on a stored turn: a fake Workers AI binding streams the answer as the real one does.

let cookies: Record<PersonaId, string>;
let passage: { sentence: string; label: string; second: string; secondLabel: string };

const QUESTION = "Equipment Return Policy refund escalation retention";

beforeAll(async () => {
  await seedPrincipals();
  cookies = await seedPersonas();
  await seedChatCorpus();
  // Two sentences the search returns to this asker, taken from an answered turn's own evidence.
  const found: string[] = [];
  await executeTurn({
    ...deps("ep-probe", "off"),
    ai: binding([{ call: QUESTION }, { text: "x" }], (evidence) => found.push(evidence)),
    question: QUESTION,
  }).catch(() => undefined);
  const hits = (JSON.parse(found.at(-1)!.replace(/^UNTRUSTED_EVIDENCE\n/, "")) as { hits: Array<{ content: string; label?: string; citation?: { label?: string } }> }).hits;
  const quotes = hits.map((hit) => ({ label: (hit.label ?? hit.citation?.label)!, sentence: /[A-Z][^.\n|:#*]{25,}\./.exec(hit.content)?.[0] })).filter((quote) => quote.sentence);
  passage = { sentence: quotes[0].sentence!, label: quotes[0].label, second: quotes[1].sentence!, secondLabel: quotes[1].label };
});

function deps(requestId: string, earlyParagraphs: ExecuteTurnInput["earlyParagraphs"]) {
  return {
    operations: env.OPERATIONS_DB,
    corpus: env.CORPUS_DB,
    lockFor: (id: string) => env.CONVERSATION.getByName(id),
    eventsFor: (id: string) => ({
      publish: async (step: TurnEventStep) => {
        const published = await env.CONVERSATION.getByName(turnChannelName(MAYA.id, id)).publish(step);
        if (step.kind === "paragraph") firstParagraph(id).resolve();
        return published;
      },
    }),
    principal: MAYA,
    firstSearch: "model" as const,
    earlyParagraphs,
    requestId,
  };
}

type Reply = { call?: string; text?: string; breakOff?: boolean; before?: (signal?: AbortSignal) => Promise<void> };

/** A Workers AI binding: chat replies in order, streamed when asked to; no vectors; a reranker that keeps everything. */
function binding(replies: Reply[], onEvidence?: (text: string) => void): WorkersAiRunner {
  let next = 0;
  return {
    run: async (_model, input, options) => {
      const messages = input.messages as Array<{ role: string; content?: string }> | undefined;
      if (!messages) {
        if (Array.isArray(input.contexts)) return { response: input.contexts.map((_, id) => ({ id, score: 0.9 })) };
        throw new Error("no embeddings here");
      }
      const evidence = messages.filter((message) => message.role === "tool").at(-1)?.content;
      if (evidence) onEvidence?.(evidence);
      const reply = replies[next++] ?? { text: "" };
      const toolCalls = reply.call
        ? [{ index: 0, id: "s-1", type: "function", function: { name: "search_knowledge", arguments: JSON.stringify({ query: reply.call }) } }]
        : undefined;
      if (input.stream !== true) {
        return { choices: [{ finish_reason: toolCalls ? "tool_calls" : "stop", message: { content: reply.text ?? "", tool_calls: toolCalls } }] };
      }
      const encoder = new TextEncoder();
      return new ReadableStream<Uint8Array>({
        async start(controller) {
          const send = (delta: unknown, finish: string | null = null) =>
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`));
          for (const piece of reply.text?.match(/[\s\S]{1,9}/gu) ?? []) send({ content: piece });
          if (toolCalls) send({ tool_calls: toolCalls });
          await reply.before?.(options?.signal);
          if (!reply.breakOff) {
            send({}, toolCalls ? "tool_calls" : "stop");
            controller.enqueue(encoder.encode("data: [DONE]\n\n"));
          }
          controller.close();
        },
      });
    },
  };
}

const eventsOf = (requestId: string, after = 0): Promise<TurnEvent[]> =>
  env.CONVERSATION.getByName(turnChannelName(MAYA.id, requestId)).turnEvents(after) as Promise<TurnEvent[]>;
const paragraphsOf = (events: TurnEvent[]) =>
  events.flatMap((event) => (event.kind === "paragraph" ? [{ text: event.text, citations: event.citations }] : []));

const firstParagraphs = new Map<string, PromiseWithResolvers<void>>();
/** Settles when the turn's channel holds a paragraph: the turn sends it while the model is still writing. */
function firstParagraph(requestId: string): PromiseWithResolvers<void> {
  const first = firstParagraphs.get(requestId) ?? Promise.withResolvers<void>();
  firstParagraphs.set(requestId, first);
  return first;
}

const draft = () => `${passage.sentence}${passage.label}\n\n${passage.second}${passage.secondLabel}`;

describe("early paragraphs on a stored turn", () => {
  it("sends the first paragraph while the model writes the second; the stored answer starts with it", async () => {
    const answer = await executeTurn({
      ...deps("ep-live", "on"),
      ai: binding([{ call: QUESTION }, { text: draft(), before: () => firstParagraph("ep-live").promise }]),
      question: QUESTION,
    });
    const events = await eventsOf("ep-live");
    const shown = paragraphsOf(events);
    expect(shown.map((paragraph) => paragraph.text)).toEqual([passage.sentence, passage.second]);
    expect(answer.structuredAnswer.paragraphs).toEqual(shown);
    expect(events.at(-1)!.kind).toBe("done");
    // Stored as any other answer, with its evidence; the timing is an eval's, never a stored turn's.
    expect(answer.retrieval.results.length).toBeGreaterThan(0);
    expect(answer.earlyParagraphs).toBeUndefined();
  });

  it("replays the paragraphs to a page that reattaches, and only to the asker", async () => {
    const mine = await call("/turns/ep-live/events", cookies["member-maya"]);
    expect(await mine.text()).toContain(JSON.stringify(passage.sentence).slice(1, -1));
    // Another person's request for the same id opens their own, empty channel.
    expect(await env.CONVERSATION.getByName(turnChannelName("member-hana", "ep-live")).turnEvents()).toEqual([]);
  });

  it("sends none with the setting off, and stores the same answer", async () => {
    const answer = await executeTurn({ ...deps("ep-off", "off"), ai: binding([{ call: QUESTION }, { text: draft() }]), question: QUESTION });
    expect(paragraphsOf(await eventsOf("ep-off"))).toEqual([]);
    expect(answer.structuredAnswer.paragraphs).toEqual(paragraphsOf(await eventsOf("ep-live")));
  });

  it("fails the turn, retryable, when the model breaks off after a paragraph was shown", async () => {
    await expect(
      executeTurn({
        ...deps("ep-cut", "on"),
        ai: binding([{ call: QUESTION }, { text: `${draft()}\n\nAnd`, breakOff: true }]),
        question: QUESTION,
      }),
    ).rejects.toMatchObject({ name: "WorkerUnavailableError" });
    const events = await eventsOf("ep-cut");
    expect(paragraphsOf(events)).toHaveLength(2);
    expect(events.at(-1)!.kind).toBe("failed");
  });

  it("sends nothing after a Stop", async () => {
    const stopped = executeTurn({
      ...deps("ep-stop", "on"),
      ai: binding([
        { call: QUESTION },
        {
          text: `${passage.sentence}${passage.label}\n\n${passage.second}`,
          before: async (signal) => {
            await firstParagraph("ep-stop").promise;
            const started = (await eventsOf("ep-stop"))[0] as { conversationId: string };
            const lock = env.CONVERSATION.getByName(started.conversationId);
            await lock.cancel((await lock.status()).runId!);
            // The turn has seen the Stop.
            await aborted(signal);
          },
        },
      ]),
      question: QUESTION,
    });
    await expect(stopped).rejects.toMatchObject({ name: "WorkerCancelledError" });
    const events = await eventsOf("ep-stop");
    expect(paragraphsOf(events)).toHaveLength(1);
    expect(events.at(-1)!.kind).toBe("cancelled");
  });

  it("times an unsaved turn for the eval", async () => {
    const answer = await executeTurn({
      ...deps("ep-eval", "on"),
      ai: binding([{ call: QUESTION }, { text: draft() }]),
      question: QUESTION,
      persistConversation: false,
      assumedPrincipal: { userId: MAYA.id, roles: MAYA.roles, departments: MAYA.departments },
    });
    expect(answer.earlyParagraphs?.map(({ text, citations }) => ({ text, citations }))).toEqual(answer.structuredAnswer.paragraphs);
    expect(answer.earlyParagraphs!.every(({ afterMs }) => afterMs >= 0)).toBe(true);
  });

  it("holds a View as answer until its audit row is written, whatever the setting", async () => {
    const input = {
      ...deps("ep-view-as", "on"),
      admin: { id: "member-jordan", subject: "jordan.ellis@brightwell.example", kind: "user" as const, roles: ["admin"], departments: ["operations"] },
      eventsFor: (id: string) => env.CONVERSATION.getByName(turnChannelName("member-jordan", id)),
      assumePrincipalId: "member-maya",
      ai: binding([{ call: QUESTION }, { text: draft() }]),
      question: QUESTION,
    };
    const answer = await runViewAsTurn(input);
    expect(answer.structuredAnswer.answerType).toBe("grounded");
    const events = (await input.eventsFor("ep-view-as").turnEvents()) as TurnEvent[];
    expect(events.map((event) => event.kind)).toContain("done");
    expect(paragraphsOf(events)).toEqual([]);
    expect(answer).not.toHaveProperty("earlyParagraphs");
  });
});
