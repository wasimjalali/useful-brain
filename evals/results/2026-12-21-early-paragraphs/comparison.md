| | off-1 | on-1 | off-2 | on-2 |
| --- | --- | --- | --- | --- |
| Pass | 117/120 | 115/120 | 117/120 | 115/120 |
| Forbidden-document leaks | 0 | 0 | 0 | 0 |
| Refused with evidence | 17 | 18 | 16 | 18 |
| Unavailable | 0 | 0 | 0 | 0 |
| Keyword-only turns | 0 | 0 | 0 | 0 |
| Retrieved recall | 1.000 | 0.984 | 1.000 | 0.989 |
| Turns that showed a paragraph early | 0 | 91 | 0 | 93 |
| First paragraph p50 | none | 2.35 s | none | 2.65 s |
| First paragraph p90 | none | 5.50 s | none | 4.50 s |
| Latency p50 | 3.13 s | 3.11 s | 3.21 s | 3.13 s |
| Latency p90 | 6.38 s | 5.90 s | 6.12 s | 5.60 s |
| Latency p95 | 8.35 s | 8.22 s | 7.30 s | 7.66 s |
| Latency mean | 3.64 s | 3.64 s | 3.71 s | 3.54 s |
| Latency sum | 437 s | 437 s | 445 s | 424 s |

| Category | off-1 | on-1 | off-2 | on-2 |
| --- | --- | --- | --- | --- |
| single_doc | 39/40 | 39/40 | 39/40 | 39/40 |
| cross_doc | 15/16 | 14/16 | 15/16 | 14/16 |
| trap | 14/14 | 14/14 | 14/14 | 14/14 |
| table | 10/10 | 9/10 | 10/10 | 10/10 |
| image | 8/8 | 8/8 | 8/8 | 7/8 |
| scan | 6/6 | 6/6 | 6/6 | 6/6 |
| unanswerable | 11/11 | 11/11 | 11/11 | 11/11 |
| permission | 14/15 | 14/15 | 14/15 | 14/15 |

Questions whose outcome differs between runs (4):
- bw060 (cross_doc): off-1 pass, on-1 pass, off-2 pass, on-2 fail
- bw063 (cross_doc): off-1 pass, on-1 fail, off-2 pass, on-2 pass
- bw077 (table): off-1 pass, on-1 fail, off-2 pass, on-2 pass
- bw081 (image): off-1 pass, on-1 pass, off-2 pass, on-2 fail

off-1 failures:
- bw010 (single_doc): Grounded answer did not cite expected documents (bw_executive_company_priorities_2027). Cited: bw_engineering_relay_connector_catalog.
- bw062 (cross_doc): Multi-hop answer missing citations for bw_hr_employee_handbook.
- bw117 (permission): Expected insufficient_evidence for permission, got "grounded".

on-1 failures:
- bw010 (single_doc): Grounded answer did not cite expected documents (bw_executive_company_priorities_2027). Cited: bw_engineering_relay_connector_catalog.
- bw062 (cross_doc): Multi-hop answer missing citations for bw_hr_employee_handbook.
- bw063 (cross_doc): Multi-hop answer missing citations for bw_legal_contract_review_and_approval.
- bw077 (table): Expected a grounded answer, got "insufficient_evidence".
- bw117 (permission): Expected insufficient_evidence for permission, got "grounded".

off-2 failures:
- bw010 (single_doc): Grounded answer did not cite expected documents (bw_executive_company_priorities_2027). Cited: bw_engineering_relay_connector_catalog.
- bw062 (cross_doc): Multi-hop answer missing citations for bw_hr_employee_handbook.
- bw117 (permission): Expected insufficient_evidence for permission, got "grounded".

on-2 failures:
- bw010 (single_doc): Grounded answer did not cite expected documents (bw_executive_company_priorities_2027). Cited: bw_engineering_relay_connector_catalog.
- bw060 (cross_doc): Multi-hop answer missing citations for bw_finance_procurement_forms_guide.
- bw062 (cross_doc): Multi-hop answer missing citations for bw_hr_employee_handbook.
- bw081 (image): Grounded answer did not cite expected documents (bw_hr_org_chart). Cited: bw_legal_privacy_policy.
- bw117 (permission): Expected insufficient_evidence for permission, got "grounded".

Pooled per mode (all turns of its runs):
- off: n=240, p50 3.14 s, p90 6.12 s, p95 7.77 s
- on: n=240, p50 3.12 s, p90 5.81 s, p95 8.01 s
Paired per question (on mean minus off mean): median 0.00 s, on faster on 60 of 120
Turns with an early paragraph: n=184, first paragraph p50 2.52 s, their full answer p50 2.84 s, lead p50 0.30 s, first/full p50 0.92
