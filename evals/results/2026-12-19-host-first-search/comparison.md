| | model-1 | host-1 | model-2 | host-2 |
| --- | --- | --- | --- | --- |
| Pass | 116/120 | 114/120 | 114/120 | 113/120 |
| Forbidden-document leaks | 0 | 0 | 0 | 0 |
| Refused with evidence | 18 | 21 | 16 | 22 |
| Unavailable | 0 | 0 | 0 | 0 |
| Keyword-only turns | 0 | 0 | 0 | 0 |
| Retrieved recall | 0.989 | 0.968 | 0.979 | 0.957 |
| Latency p50 | 4.47 s | 2.85 s | 3.27 s | 2.54 s |
| Latency p90 | 9.59 s | 6.72 s | 6.64 s | 5.75 s |
| Latency p95 | 14.38 s | 8.16 s | 10.47 s | 6.20 s |
| Latency mean | 5.57 s | 3.45 s | 4.10 s | 2.94 s |
| Latency sum | 668 s | 414 s | 492 s | 353 s |

| Category | model-1 | host-1 | model-2 | host-2 |
| --- | --- | --- | --- | --- |
| single_doc | 39/40 | 39/40 | 39/40 | 39/40 |
| cross_doc | 15/16 | 14/16 | 14/16 | 14/16 |
| trap | 14/14 | 14/14 | 14/14 | 14/14 |
| table | 9/10 | 8/10 | 9/10 | 8/10 |
| image | 8/8 | 7/8 | 7/8 | 6/8 |
| scan | 6/6 | 6/6 | 6/6 | 6/6 |
| unanswerable | 11/11 | 11/11 | 11/11 | 11/11 |
| permission | 14/15 | 15/15 | 14/15 | 15/15 |

Questions whose outcome differs between runs (7):
- bw060 (cross_doc): model-1 pass, host-1 pass, model-2 fail, host-2 pass
- bw063 (cross_doc): model-1 pass, host-1 fail, model-2 pass, host-2 fail
- bw076 (table): model-1 pass, host-1 fail, model-2 pass, host-2 fail
- bw081 (image): model-1 pass, host-1 pass, model-2 fail, host-2 pass
- bw083 (image): model-1 pass, host-1 fail, model-2 pass, host-2 fail
- bw087 (image): model-1 pass, host-1 pass, model-2 pass, host-2 fail
- bw117 (permission): model-1 fail, host-1 pass, model-2 fail, host-2 pass

model-1 failures:
- bw010 (single_doc): Grounded answer did not cite expected documents (bw_executive_company_priorities_2027). Cited: bw_engineering_relay_connector_catalog.
- bw062 (cross_doc): Multi-hop answer missing citations for bw_hr_employee_handbook.
- bw077 (table): Expected a grounded answer, got "insufficient_evidence".
- bw117 (permission): Expected insufficient_evidence for permission, got "grounded".

host-1 failures:
- bw010 (single_doc): Grounded answer did not cite expected documents (bw_executive_company_priorities_2027). Cited: bw_engineering_relay_connector_catalog.
- bw062 (cross_doc): Multi-hop answer missing citations for bw_hr_employee_handbook.
- bw063 (cross_doc): Multi-hop answer missing citations for bw_legal_contract_review_and_approval.
- bw076 (table): Expected a grounded answer, got "insufficient_evidence".
- bw077 (table): Expected a grounded answer, got "insufficient_evidence".
- bw083 (image): Expected a grounded answer, got "insufficient_evidence".

model-2 failures:
- bw010 (single_doc): Grounded answer did not cite expected documents (bw_executive_company_priorities_2027). Cited: bw_engineering_relay_connector_catalog.
- bw060 (cross_doc): Multi-hop answer missing citations for bw_finance_procurement_forms_guide.
- bw062 (cross_doc): Multi-hop answer missing citations for bw_hr_employee_handbook.
- bw077 (table): Expected a grounded answer, got "insufficient_evidence".
- bw081 (image): Grounded answer did not cite expected documents (bw_hr_org_chart). Cited: bw_legal_privacy_policy.
- bw117 (permission): Expected insufficient_evidence for permission, got "grounded".

host-2 failures:
- bw010 (single_doc): Grounded answer did not cite expected documents (bw_executive_company_priorities_2027). Cited: bw_engineering_relay_connector_catalog.
- bw062 (cross_doc): Multi-hop answer missing citations for bw_hr_employee_handbook.
- bw063 (cross_doc): Multi-hop answer missing citations for bw_legal_contract_review_and_approval.
- bw076 (table): Expected a grounded answer, got "insufficient_evidence".
- bw077 (table): Expected a grounded answer, got "insufficient_evidence".
- bw083 (image): Expected a grounded answer, got "insufficient_evidence".
- bw087 (image): Grounded answer did not cite expected documents (bw_engineering_relay_5_launch_whiteboard). Cited: bw_sales_sales_kickoff_2027_notes.

Pooled per mode (all turns of its runs):
- model: n=240, p50 3.73 s, p90 8.87 s, p95 11.33 s
- host: n=240, p50 2.75 s, p90 6.20 s, p95 7.17 s
Paired per question (host mean minus model mean): median -1.14 s, host faster on 98 of 120
