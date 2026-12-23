"""Per draft: how long the base copy took, how many upserts Vectorize refused (40041) and the most tries one step needed.

  npx wrangler workflows instances describe useful-brain-ingestion-staging <id> --json > <file>
  python3 copy-refusals.py <file>...
"""
import json, sys
from datetime import datetime

at = lambda s: datetime.fromisoformat(s.replace("Z", "+00:00"))
print("draft        start (UTC)          copy_s refused most_tries")
rows = []
for path in sys.argv[1:]:
    text = open(path).read()
    steps = [s for s in json.loads(text[text.index("{"):])["steps"] if s.get("name", "").startswith("copy-chunks-")]
    tries = [s.get("attempts") or [] for s in steps]
    refused = sum("40041" in ((a.get("error") or {}).get("message") or "") for t in tries for a in t)
    start, end = min(s["start"] for s in steps), max(s["end"] for s in steps)
    rows.append((start[:19], path.split("/")[-1][:10], (at(end) - at(start)).total_seconds(), refused, max(map(len, tries))))
for start, name, took, refused, most in sorted(rows):
    print(f"{name}   {start}  {took:6.0f} {refused:7} {most:10}")
