# Brightwell corpus sources

Everything here builds `content/brightwell/`, the Brightwell evaluation corpus. Nothing here is uploaded or ingested: the fact sheet would answer every question.

- `fact-sheet.md`: the source of truth. Every document is written from it.
- `documents.json`: the plan. Each document's id, title, format and access metadata.
- `text/<department>/<slug>.md`: the text documents, written by Haiku 5.5 agents (one per department) from the fact sheet. Some become PDF or DOCX at build time.
- `facts-added/<department>.md`: details each writer invented beyond the fact sheet, kept for conflict checks.
- `rendered-text/<id>.txt`: generated. The exact text inside every non-markdown file, the ground truth for tests and OCR accuracy.

Build (deterministic, no model, byte-stable; uses macOS fonts):

```
python3 -m venv /tmp/bw && /tmp/bw/bin/pip install -r scripts/corpus/requirements.txt
/tmp/bw/bin/python scripts/corpus/build_brightwell.py
```

The images, scans and spreadsheets (org chart, closure calendar, headcount, budget, price list, on-call schedule, whiteboard, vendor exception, lease summary) come from `scripts/corpus/rendered_data.py`. Their facts appear in no text document; `src/lib/eval/brightwell-corpus.test.ts` enforces that.
