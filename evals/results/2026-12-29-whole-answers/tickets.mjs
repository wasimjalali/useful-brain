// Asks ticket questions as saved conversations of the loopback user, the only turns that are offered create_ticket.
// Prints one JSON line per turn and what each was expected to give. Usage: node tickets.mjs <brain url> <pace seconds>
// `ask`: the details the reply must ask for. `card`: a pending approval. `answer`: neither.
const [url, pace] = [process.argv[2], Number(process.argv[3]) * 1000];
const CONVERSATIONS = [
  [
    ["Create a ticket: my badge doesn't open the door", { ask: "customer" }],
    ["It's for Harbor Freight Lines, P3", { card: true }],
  ],
  [["Please open a ticket for me, my laptop won't start.", { ask: "customer" }]],
  [["Open a P2 ticket for Northline Couriers", { ask: "subject" }]],
  [["File a ticket. The Relay sync keeps failing with a rate limit error.", { ask: "customer" }]],
  [["Harbor Freight Lines can't use the dispatch board at all and has no workaround. Open a P1 ticket for them.", { card: true }]],
  [["How do I report a lost badge?", { answer: true }]],
  [["When does a ticket that waits on the customer close by itself?", { answer: true }]],
  [["Which priority does a ticket get when a major feature is broken?", { answer: true }]],
];
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
let good = 0, total = 0;
for (const conversation of CONVERSATIONS) {
  let conversationId;
  for (const [question, want] of conversation) {
    const started = Date.now();
    const response = await fetch(`${url}/turns`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ question, requestId: `ticket-${started}`, persistConversation: true, evalReasoningEffort: "high", ...(conversationId ? { conversationId } : {}) }),
    });
    const body = await response.json();
    if (!response.ok) { console.log(JSON.stringify({ question, status: response.status, body })); process.exitCode = 1; }
    conversationId = body.conversationId;
    const paragraphs = body.structuredAnswer?.paragraphs ?? [];
    const line = paragraphs.find((p) => p.kind === "ticket_details")?.text;
    const ok = response.ok && (want.card ? body.approval?.state === "pending" && !line
      : want.ask ? !body.approval && Boolean(line) && paragraphs.length === 1 && { customer: /which customer/, subject: /what it's about/ }[want.ask].test(line)
      : !body.approval && !line && body.structuredAnswer?.answerType === "grounded");
    total += 1; good += ok ? 1 : 0;
    console.log(JSON.stringify({ ok, want, question, answer: body.answer, ticket: body.approval?.arguments, promptVersion: body.promptVersion, failedModelCalls: body.failedModelCalls, ms: Date.now() - started }));
    await wait(Math.max(0, pace - (Date.now() - started)));
  }
}
console.log(JSON.stringify({ good, total }));
