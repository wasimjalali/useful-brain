"""Lists every addition current `main` makes on the tuning sets once per question, quote and passage, with the runs it
came from and the label given by hand below. Fails when an addition has no label. From the repo root:
  python3 evals/results/2026-12-29-coverage-additions/make-labels.py verify/main.jsonl
"""
import json, re, sys
from pathlib import Path

HERE = Path(__file__).parent
# question id, start of the quote, whether the draft already had it -> label and why. Read against the documents.
LABELS = [
    ("b2015", "Product: Lantern Plus", "right", "The asked list price. The draft has only the partner's share."),
    ("b2019", "Brightwell answers a request within 30 days. A complex", "repeat", "The 60 days again, from the Privacy Policy."),
    ("b2019", "Brightwell answers a request within 30 days. A request that is complex", "repeat", "The 60 days again, from the addendum handbook."),
    ("b2019", "Brightwell answers a request within 30 days.", "repeat", "Its words are in the two additions above it."),
    ("b2025", "The CFO approves settlements over", "right", "Who approves a settlement: the draft names only the General Counsel."),
    ("b2041", "The on-call engineering director approves", "right", "Who approves and who ratifies, both missing from the draft."),
    ("b2047", "Public information does not need an NDA", "right", "The press-release half of the NDA question. True and on topic, though the asked answer is yes."),
    ("b2049", "A relocation lump sum is repaid in full", "repeat", "The 12 months again, from the offboarding policy."),
    ("bh001", "Renewal quotes start 120 days", "repeat", "The same renewal rule, from the Deal Desk Playbook."),
    ("bh001", "| 20% to 25% | VP Sales |", {"base-whole-1": "right", "*": "repeat"}, "Right where the draft had no approver, else the same row from the Deal Desk Playbook."),
    ("bh001", "- up to 10%: account executive", "repeat", "The same approval levels, from the onboarding guide."),
    ("bh002", "If the customer asks for compensation", "right", "Names the process, which the draft misses."),
    ("bh002", "The Customer Complaint Escalation Path handles", "repeat", "The process the addition above it already names."),
    ("bh003", "Brightwell answers a request within 30 days.", "repeat", "The 30 days again, from the Privacy Policy."),
    ("bh004", "The closure is handled under", "right", "Names the policy, which the draft misses."),
    ("bh005", "Where a vendor has told Brightwell", "right", "Names the process, which the draft misses."),
    ("bh005", "Accounts payable then calls the vendor back", "right", "What that process does, from the guide that owns it."),
    ("bh006", "Contractor expenses follow", "right", "Names the policy, which the draft misses."),
    ("bp003", "United States $260", "right", "The asked hotel cap."),
    ("bp004", "Employees who work from home also receive", "repeat", "The $40 again, from the perks document."),
    ("bt010", "Bereavement leave: 5 days", "repeat", "The 2 days again, from the handbook."),
    ("bt025", "Security logs, including authentication", "repeat", "The 6 years again, from the architecture overview."),
    ("bt025", "Security logs are kept for 6 years under", "repeat", "The 6 years again, from the access requests document."),
    ("bt030", "If the new hire was referred", "repeat", "The 90 days again, from the onboarding guide."),
    ("bt034", "A discount above 25% needs the CFO", "repeat", "The CFO again, from the Deal Desk Playbook."),
    ("bt036", "| E4417 | Message broker TLS", "repeat", "The impact level again, from the index table of the same document."),
    ("bt037", "Over $25,000, up to $100,000", "wrong section", "The row for a bigger purchase than the $20,000 asked about. Grounding refuses it, so nobody sees it."),
    ("bt037", "Over $2,500, up to $25,000", "repeat", "The Director and F-110 again. Grounding refuses it, so nobody sees it."),
    ("bt037", "| $2,500-$25,000 | Director", "repeat", "The Director and F-110 again, from the guide the key asks for."),
    ("other", "The notice period in Denver is 3 weeks.", "wrong section", "The rule for resigning, not for a dismissal."),
]

rows = [json.loads(line) for line in open(sys.argv[1])]
found = {}
for row in rows:
    if row["set"] == "locked" or not row["additions"]:
        continue
    passages = {label: (document, section) for label, document, section, *_ in row["evidence"]}
    # An addition ends in its label. A quoted table band holds blank lines, so split on the label and not on the blank line.
    for quote, label in re.findall(r"(.*?) (\[\d+\])(?:\n\n|$)", row["additions"], re.S):
        run = row["run"].split("/")[-1]
        options = [entry for entry in LABELS if entry[0] == row["id"] and quote.startswith(entry[1])]
        if not options:
            sys.exit(f"no label: {row['id']} {quote!r}")
        _, _, name, why = max(options, key=lambda entry: len(entry[1]))
        name = name.get(run, name["*"]) if isinstance(name, dict) else name
        document, section = passages[label]
        key = (row["id"], quote, document, section, name)
        entry = found.setdefault(key, {"id": row["id"], "question": row["question"], "quote": quote, "document": document,
                                       "section": section, "label": name, "why": why, "shown": False, "runs": []})
        entry["shown"] |= row["final"] != row["before"]
        entry["runs"].append(run)
labels = sorted(found.values(), key=lambda entry: (entry["id"], entry["quote"]))
(HERE / "labels.json").write_text(json.dumps(labels, indent=1, ensure_ascii=False) + "\n")
for name in ["right", "wrong process", "wrong section", "repeat"]:
    group = [entry for entry in labels if entry["label"] == name]
    print(f"{name}: {len(group)} different, {sum(len(entry['runs']) for entry in group)} times")
