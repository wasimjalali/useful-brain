// The dictation accuracy set: 50 questions a colleague might ask Brightwell's knowledge base (the synthetic corpus in
// content/brightwell). `speak` is what a voice model reads, every number and code as a person says it; `reference` is
// what the composer should end up holding; `entities` are the exact strings in `reference` that must come back whole.

export type Kind = "code" | "section" | "id" | "figure" | "title" | "plain";
export interface Phrase {
  id: string;
  kind: Kind;
  speak: string;
  reference: string;
  entities: readonly string[];
}

const SETS: Record<Kind, readonly (readonly [speak: string, reference: string, entities: readonly string[]])[]> = {
  // Error codes, incidents, severities and priorities.
  code: [
    ["What does E R R four three zero two mean?", "What does ERR-4302 mean?", ["ERR-4302"]],
    ["How do I fix E R R seven seven zero two in the Hub?", "How do I fix ERR-7702 in the Hub?", ["ERR-7702"]],
    ["What caused I N C two zero nine three one?", "What caused INC-20931?", ["INC-20931"]],
    ["Who writes the postmortem for a sev one?", "Who writes the postmortem for a SEV-1?", ["SEV-1"]],
    ["How fast do we respond to a sev two?", "How fast do we respond to a SEV-2?", ["SEV-2"]],
    ["When is a P zero ticket late?", "When is a P0 ticket late?", ["P0"]],
    ["What's the difference between P one and P two?", "What's the difference between P1 and P2?", ["P1", "P2"]],
    ["Who gets an E S C three complaint?", "Who gets an ESC-3 complaint?", ["ESC-3"]],
    ["Is exception E X dash two zero two six dash zero one four seven still open?", "Is exception EX-2026-0147 still open?", ["EX-2026-0147"]],
    ["Where is price list B W dash P L dash two zero two seven?", "Where is price list BW-PL-2027?", ["BW-PL-2027"]],
  ],
  // Section and clause numbers.
  section: [
    ["What does section seven point three say about logs?", "What does section 7.3 say about logs?", ["section 7.3"]],
    ["Read me clause six point four c.", "Read me clause 6.4(c).", ["6.4(c)"]],
    ["Does section seven point three b cover contractors?", "Does section 7.3(b) cover contractors?", ["7.3(b)"]],
    ["What changed in section twelve point one?", "What changed in section 12.1?", ["12.1"]],
    ["Is paragraph four point two still in force?", "Is paragraph 4.2 still in force?", ["4.2"]],
    ["What's in appendix two point one of the runbook?", "What's in appendix 2.1 of the runbook?", ["2.1"]],
    ["Who approves changes under section three point four point one?", "Who approves changes under section 3.4.1?", ["3.4.1"]],
    ["Compare section five point two and section five point three.", "Compare section 5.2 and section 5.3.", ["section 5.2", "section 5.3"]],
  ],
  // Tickets, invoices and requests.
  id: [
    ["What's the status of ticket four eight two one three?", "What's the status of ticket 48213?", ["48213"]],
    ["Who owns ticket number seven seven zero one nine?", "Who owns ticket number 77019?", ["77019"]],
    ["Was invoice three zero five eight six paid?", "Was invoice 30586 paid?", ["30586"]],
    ["Open request nine one two three four.", "Open request 91234.", ["91234"]],
    ["Is case one zero four four two a duplicate?", "Is case 10442 a duplicate?", ["10442"]],
    ["What did we answer on ticket five six seven zero eight?", "What did we answer on ticket 56708?", ["56708"]],
    ["Escalate ticket eight four four seven five to finance.", "Escalate ticket 84475 to finance.", ["84475"]],
  ],
  // Percentages and money.
  figure: [
    ["Do we promise ninety nine point nine percent uptime?", "Do we promise 99.9% uptime?", ["99.9%"]],
    ["Who approves a discount over fifteen percent?", "Who approves a discount over 15%?", ["15%"]],
    ["Can I expense a five hundred dollar chair?", "Can I expense a $500 chair?", ["$500"]],
    ["Who signs off two thousand five hundred dollars?", "Who signs off $2,500?", ["$2,500"]],
    ["What's the limit above ten thousand dollars?", "What's the limit above $10,000?", ["$10,000"]],
    ["Is lunch capped at twenty five dollars?", "Is lunch capped at $25?", ["$25"]],
    ["Does a one point five million dollar deal need the board?", "Does a $1.5 million deal need the board?", ["$1.5 million"]],
    ["What commission do I get at one hundred and twenty percent?", "What commission do I get at 120%?", ["120%"]],
  ],
  // The names of documents, products and offices.
  title: [
    ["Summarise the Subprocessor Register.", "Summarise the Subprocessor Register.", ["Subprocessor Register"]],
    ["What's new in the Brightwell Hub release notes?", "What's new in the Brightwell Hub release notes?", ["Brightwell Hub"]],
    ["Where is the N D A policy?", "Where is the NDA policy?", ["NDA policy"]],
    ["What does the support S L A policy promise?", "What does the support SLA policy promise?", ["SLA policy"]],
    ["Open the Relay Sync troubleshooting runbook.", "Open the Relay Sync troubleshooting runbook.", ["Relay Sync"]],
    ["Who can use the Lantern portal?", "Who can use the Lantern portal?", ["Lantern"]],
    ["What does the Data Processing Addendum say about deletion?", "What does the Data Processing Addendum say about deletion?", ["Data Processing Addendum"]],
    ["When does the lease for the Toronto office end?", "When does the lease for the Toronto office end?", ["Toronto"]],
    ["Which A P I standards apply to a new connector?", "Which API standards apply to a new connector?", ["API"]],
  ],
  // Plain questions, whose numbers stay words.
  plain: [
    ["How much parental leave do I get, and when am I eligible?", "How much parental leave do I get, and when am I eligible?", ["parental leave"]],
    ["Can I work from another country for two weeks?", "Can I work from another country for two weeks?", ["two weeks"]],
    ["Who do I call when production is down at night?", "Who do I call when production is down at night?", ["production"]],
    ["How long do we keep system logs?", "How long do we keep system logs?", ["system logs"]],
    ["What happens to my laptop when I leave?", "What happens to my laptop when I leave?", ["laptop"]],
    ["Do contractors get a corporate card?", "Do contractors get a corporate card?", ["corporate card"]],
    ["Which one of the five offices closes first?", "Which one of the five offices closes first?", ["five offices"]],
    ["How do I report a data breach?", "How do I report a data breach?", ["data breach"]],
  ],
};

export const PHRASES: readonly Phrase[] = (Object.keys(SETS) as Kind[]).flatMap((kind) =>
  SETS[kind].map(([speak, reference, entities], i) => ({ id: `${kind}-${i + 1}`, kind, speak, reference, entities })),
);
