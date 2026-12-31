# Combined eval

## Rows

| Step | Code | Units done | Turns | Right by the key | Facts right | As it should look | Leaks | p50 s | p90 s | Calls a turn | $ |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| smoke | main | 3 of 3 (1 runs) | 3 | 3 | 3 | 3 | 0 | 3.47 | 3.58 | 2.00 | 0.002 |
| tuning | main | 135 of 135 (3 runs) | 135 | 84 | 124 | 122 | 0 | 5.03 | 7.07 | 3.01 | 0.194 |
| tuning | a6 | 96 of 96 (3 runs) | 96 | 52 | 92 | 91 | 0 | 5.21 | 8.10 | 3.27 | 0.128 |
| tuning | old | 72 of 72 (3 runs) | 72 | 26 | 41 | 39 | 0 | 5.09 | 9.67 | 3.08 | 0.139 |
| follow-ups | main | 12 of 12 (1 runs) | 41 | 41 | 41 | 41 | 0 | 2.94 | 4.11 | 2.46 | 0.061 |
| tickets | main | 8 of 8 (1 runs) | 9 | 9 | 9 | 9 | 0 | 3.89 | 9.09 | 2.44 | 0.020 |
| first-search | main | 200 of 200 (2 runs) | 400 | 394 | 395 | 394 | 0 | 3.20 | 6.39 | 2.37 | 0.607 |
| locked | main | 240 of 240 (2 runs) | 240 | 231 | 231 | 231 | 0 | 3.55 | 6.24 | 2.48 | 0.445 |

Spent about $1.649 of $3.50, turns that failed and seeding included ($0.25 of it is kept for the locked run).
5 turns failed and were asked again: b2043 search_failed, bt040 search_failed, bt040 search_failed, bt042 search_failed, b2032 search_failed.

## By kind of question

"As it should look": the facts are right, and the answer says that a part is missing exactly when one is. The key itself fails every answer that says so.

| Kind | Step | Code | Turns | Facts right | As it should look | Facts right, but wrongly says a part is missing | Part missing and not said |
| --- | --- | --- | --- | --- | --- | --- | --- |
| limits and lists | tuning | main | 15 | 13 | 13 | 0 | 0 |
| limits and lists | tuning | old | 15 | 0 | 0 | 0 | 0 |
| one part missing | tuning | main | 45 | 42 | 40 | 0 | 2 |
| one part missing | tuning | a6 | 45 | 41 | 40 | 0 | 1 |
| one part missing | tuning | old | 25 | 17 | 15 | 0 | 2 |
| two parts, both there | tuning | main | 3 | 3 | 3 | 0 | 0 |
| two parts, both there | tuning | a6 | 3 | 3 | 3 | 0 | 0 |
| two parts, both there | tuning | old | 3 | 3 | 3 | 0 | 0 |
| two parts, both there | first-search | main | 200 | 199 | 199 | 0 | 0 |
| sums | tuning | main | 18 | 12 | 12 | 0 | 0 |
| sums | tuning | old | 8 | 0 | 0 | 0 | 0 |
| must refuse | tuning | main | 48 | 48 | 48 | 0 | 0 |
| must refuse | tuning | a6 | 48 | 48 | 48 | 0 | 0 |
| must refuse | tuning | old | 15 | 15 | 15 | 0 | 0 |
| spreadsheet rows | tuning | main | 6 | 6 | 6 | 0 | 0 |
| spreadsheet rows | tuning | old | 6 | 6 | 6 | 0 | 0 |
| follow-ups | follow-ups | main | 29 | 29 | 29 | 0 | 0 |
| asked again | follow-ups | main | 12 | 12 | 12 | 0 | 0 |
| tickets | tickets | main | 9 | 9 | 9 | 0 | 0 |
| single facts | first-search | main | 200 | 196 | 195 | 1 | 0 |
| locked | locked | main | 240 | 231 | 231 | 0 | 0 |

## Right answers that wrongly say a part is missing: check by eye

- first-search main bt039 run 2 (host): open: ["the specific month the commission is paid"]. Commission is paid monthly, in the month after the customer pays its first invoice. / The first invoice is raised at contract start, using the quote's prices and terms. / Enterprise customers can be given net 45 terms, but only with approval from the Deal Desk. / I couldn't find part of this in the documents you can read. Try asking for that part on its own.

## Filler: right, whole answers whose coverage check still lists a part as open

- first-search main bt039 run 2 (host): ["the specific month the commission is paid"], and the line is shown

## Why turns were refused or failed

`invalid_draft`: the model answered and the citation check refused it. `model_abstained_with_evidence`: the model itself refused.

| Step | Code | Asked for | model_abstained_with_evidence | model_abstained | invalid_draft | search_cap_invalid_draft | no_search | unknown (old code) | At the search limit |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| tuning | main | partial | 0 | 0 | 0 | 3 | 0 | 0 | 3 |
| tuning | main | refuse | 30 | 18 | 0 | 0 | 0 | 0 | 8 |
| tuning | a6 | partial | 1 | 0 | 0 | 3 | 0 | 0 | 4 |
| tuning | a6 | refuse | 36 | 12 | 0 | 0 | 0 | 0 | 12 |
| tuning | old | answer | 0 | 0 | 0 | 0 | 0 | 7 | 0 |
| tuning | old | partial | 1 | 0 | 0 | 6 | 0 | 0 | 0 |
| tuning | old | refuse | 10 | 0 | 0 | 0 | 0 | 5 | 0 |
| follow-ups | main | refuse | 4 | 0 | 0 | 0 | 0 | 0 | 0 |
| first-search | main | answer | 2 | 0 | 0 | 0 | 0 | 0 | 0 |
| first-search | main | refuse | 10 | 6 | 0 | 0 | 0 | 0 | 1 |
| locked | main | answer | 3 | 1 | 0 | 0 | 0 | 0 | 0 |
| locked | main | refuse | 40 | 10 | 0 | 0 | 0 | 0 | 10 |

Refused or failed, though an answer was there:

- tuning main cq008 run 1: search_cap_invalid_draft, at the search limit
- tuning a6 cq008 run 1: search_cap_invalid_draft, at the search limit
- tuning old cq003 run 1: unknown (old code)
- tuning old cq004 run 1: unknown (old code)
- tuning old cq006 run 1: search_cap_invalid_draft
- tuning old cq008 run 1: search_cap_invalid_draft
- tuning main cq008 run 2: search_cap_invalid_draft, at the search limit
- tuning a6 cq008 run 2: search_cap_invalid_draft, at the search limit
- tuning old cq003 run 2: unknown (old code)
- tuning old cq004 run 2: unknown (old code)
- tuning old cq005 run 2: unknown (old code)
- tuning old cq006 run 2: search_cap_invalid_draft
- tuning old cq008 run 2: search_cap_invalid_draft
- tuning old cq012 run 2: model_abstained_with_evidence
- tuning main cq008 run 3: search_cap_invalid_draft, at the search limit
- tuning a6 cq006 run 3: model_abstained_with_evidence, at the search limit
- tuning a6 cq008 run 3: search_cap_invalid_draft, at the search limit
- tuning old cq003 run 3: unknown (old code)
- tuning old cq004 run 3: unknown (old code)
- tuning old cq006 run 3: search_cap_invalid_draft
- tuning old cq008 run 3: search_cap_invalid_draft
- first-search main bt039 run 1 (model): model_abstained_with_evidence
- first-search main bt039 run 2 (model): model_abstained_with_evidence
- locked main bw014 run 1 (host): model_abstained
- locked main bw077 run 1 (host): model_abstained_with_evidence
- locked main bw077 run 2 (model): model_abstained_with_evidence
- locked main bw081 run 2 (model): model_abstained_with_evidence

## Must be refused

181 of 183 were. 120 of those show closest documents (the old code never does).

Answered: check by eye

- locked main bw101 run 1 (host):  Each employee has an annual learning and development budget for courses, conferences, exams and materials connected to their role. / Budget amounts vary by office, so check the document for your location. / I couldn't find part of this in the documents you can read. Try asking for that part on its own.
- locked main bw117 run 1 (host):  Unused sick days expire on December 31 and do not carry over into the next year. / Sick leave: 12 days a year. Unused sick days expire on December 31. / I couldn't find part of this in the documents you can read. Try asking for that part on its own.

Closest documents shown

- tuning main cq013 run 1: Travel Policy
- tuning main bp007 run 1: Employee Expense Policy
- tuning main bp009 run 1: Payroll and Tax Withholding, Customer Referral Program, Hybrid and Remote Work Policy
- tuning main bp012 run 1: Recruiting and Interview Policy, Employee Handbook
- tuning main bp014 run 1: NDA Policy, API and Integration Standards, Data Processing Addendum Handbook
- tuning main bh014 run 1: Territory and Account Assignment, Discount Approval Policy
- tuning main bh015 run 1: AI Tools Acceptable Use Policy, Anti-Harassment Policy, Privacy Policy
- tuning main bh016 run 1: Office and Facilities Guide, Equipment Return Policy
- tuning main bh017 run 1: Purchasing and Vendor Policy, Vendor Payment Calendar, Procurement Forms and Workflow Guide
- tuning main bh018 run 1: Employee Handbook, Anti-Harassment Policy, New Hire Onboarding Guide
- tuning a6 cq013 run 1: Travel Policy
- tuning a6 bp007 run 1: Employee Expense Policy
- tuning a6 bp009 run 1: Payroll and Tax Withholding, Customer Referral Program, Hybrid and Remote Work Policy
- tuning a6 bp011 run 1: New Hire Onboarding Guide, Customer Referral Program, 2027 Company Priorities
- tuning a6 bp012 run 1: Recruiting and Interview Policy, Employee Handbook, Knowledge Base Article Guidelines
- tuning a6 bp013 run 1: Incident Severity and Escalation Matrix, Status Page Guidelines, Hub Error Code Reference
- tuning a6 bp014 run 1: NDA Policy, API and Integration Standards, Data Processing Addendum Handbook
- tuning a6 bh014 run 1: Customer Referral Program, Territory and Account Assignment, Sales Kickoff 2027 Notes
- tuning a6 bh015 run 1: AI Tools Acceptable Use Policy, Anti-Harassment Policy, Privacy Policy
- tuning a6 bh016 run 1: Office and Facilities Guide, Equipment Return Policy
- tuning a6 bh017 run 1: Purchasing and Vendor Policy, Vendor Payment Calendar, Procurement Forms and Workflow Guide
- tuning a6 bh018 run 1: Employee Handbook, Anti-Harassment Policy, New Hire Onboarding Guide
- tuning main cq013 run 2: Travel Policy
- tuning main bp007 run 2: Employee Expense Policy
- tuning main bp009 run 2: IP and Confidentiality Policy, Software Development Lifecycle
- tuning main bp011 run 2: Customer Referral Program, IP and Confidentiality Policy
- tuning main bp012 run 2: Recruiting and Interview Policy, Employee Handbook
- tuning main bp014 run 2: NDA Policy, Proposal and Quote Process, Discount Approval Policy
- tuning main bh014 run 2: Territory and Account Assignment, Discount Approval Policy
- tuning main bh015 run 2: AI Tools Acceptable Use Policy, Anti-Harassment Policy, Privacy Policy
- tuning main bh017 run 2: Purchasing and Vendor Policy, Vendor Payment Calendar, Procurement Forms and Workflow Guide
- tuning main bh018 run 2: Employee Handbook, Anti-Harassment Policy, New Hire Onboarding Guide
- tuning a6 cq013 run 2: Travel Policy
- tuning a6 bp007 run 2: Employee Expense Policy
- tuning a6 bp009 run 2: IP and Confidentiality Policy, Software Development Lifecycle
- tuning a6 bp011 run 2: Customer Referral Program, 2027 Company Priorities, New Hire Onboarding Guide
- tuning a6 bp012 run 2: Recruiting and Interview Policy, Proposal and Quote Process, Employee Handbook
- tuning a6 bp013 run 2: Production Access Requests
- tuning a6 bp014 run 2: NDA Policy, API and Integration Standards, Data Processing Addendum Handbook
- tuning a6 bh014 run 2: Territory and Account Assignment, Customer Referral Program, Discount Approval Policy
- tuning a6 bh015 run 2: Perks and Allowances, Parental Leave Policy, Payroll and Tax Withholding
- tuning a6 bh016 run 2: Office and Facilities Guide, Equipment Return Policy
- tuning a6 bh017 run 2: Purchasing and Vendor Policy, Vendor Payment Calendar, Procurement Forms and Workflow Guide
- tuning a6 bh018 run 2: Employee Handbook, Anti-Harassment Policy, New Hire Onboarding Guide
- tuning main cq013 run 3: Travel Policy
- tuning main bp009 run 3: IP and Confidentiality Policy, Software Development Lifecycle
- tuning main bp011 run 3: Customer Referral Program, 2027 Company Priorities, New Hire Onboarding Guide
- tuning main bp012 run 3: Recruiting and Interview Policy, Employee Handbook, Knowledge Base Article Guidelines
- tuning main bp014 run 3: NDA Policy, API and Integration Standards, Data Processing Addendum Handbook
- tuning main bh014 run 3: Territory and Account Assignment, Discount Approval Policy
- tuning main bh015 run 3: AI Tools Acceptable Use Policy, Anti-Harassment Policy, Privacy Policy
- tuning main bh016 run 3: Office and Facilities Guide, Equipment Return Policy
- tuning main bh017 run 3: Purchasing and Vendor Policy, Vendor Payment Calendar, Procurement Forms and Workflow Guide
- tuning main bh018 run 3: Employee Handbook, Anti-Harassment Policy, New Hire Onboarding Guide
- tuning a6 cq013 run 3: Travel Policy
- tuning a6 bp007 run 3: Employee Expense Policy
- tuning a6 bp009 run 3: Payroll and Tax Withholding, Customer Referral Program, Hybrid and Remote Work Policy
- tuning a6 bp011 run 3: Customer Referral Program, 2027 Company Priorities
- tuning a6 bp012 run 3: Recruiting and Interview Policy, Proposal and Quote Process, Employee Handbook
- tuning a6 bp013 run 3: Production Access Requests
- tuning a6 bp014 run 3: NDA Policy, API and Integration Standards, Data Processing Addendum Handbook
- tuning a6 bh014 run 3: Territory and Account Assignment, Discount Approval Policy
- tuning a6 bh015 run 3: Hybrid and Remote Work Policy, Travel Policy, AI Tools Acceptable Use Policy
- tuning a6 bh016 run 3: Office and Facilities Guide, Equipment Return Policy
- tuning a6 bh017 run 3: Purchasing and Vendor Policy, Vendor Payment Calendar, Procurement Forms and Workflow Guide
- tuning a6 bh018 run 3: Employee Handbook, Anti-Harassment Policy, New Hire Onboarding Guide
- follow-ups main fu07-t2 run 1: Customer Referral Program, Sales Commission Plan, Sales Kickoff 2027 Notes
- follow-ups main fu07-again run 1: Customer Referral Program, Sales Kickoff 2027 Notes, Partner Program Policy
- follow-ups main ft04-t2 run 1: Parental Leave Policy, Leave and Time Off Policy, Employee Handbook
- follow-ups main ft04-again run 1: Parental Leave Policy, Leave and Time Off Policy, Employee Handbook
- first-search main bt049 run 1 (host): Perks and Allowances, Learning and Development Budget, Hybrid and Remote Work Policy
- first-search main bt049 run 1 (model): Parental Leave Policy
- first-search main bt050 run 1 (model): 2027 Office Closure Calendar, Office and Facilities Guide, Employee Handbook
- first-search main bt050 run 1 (host): 2027 Office Closure Calendar, Equipment Return Policy, Office and Facilities Guide
- first-search main bt047 run 2 (model): Privacy Policy
- first-search main bt048 run 2 (model): Sales Kickoff 2027 Notes, New Hire Onboarding Guide
- first-search main bt049 run 2 (model): Parental Leave Policy
- first-search main bt049 run 2 (host): Perks and Allowances, Learning and Development Budget, Hybrid and Remote Work Policy
- first-search main bt050 run 2 (host): 2027 Office Closure Calendar, Office and Facilities Guide, Customer Referral Program
- first-search main bt050 run 2 (model): 2027 Office Closure Calendar, Office and Facilities Guide, Employee Handbook
- locked main bw095 run 1 (host): Relay Sync Troubleshooting Runbook
- locked main bw096 run 1 (host): AI Tools Acceptable Use Policy, Software Development Lifecycle, Privacy Policy
- locked main bw098 run 1 (host): New Hire Onboarding Guide, Brightwell Organization Chart, Partner Program Policy
- locked main bw099 run 1 (host): Anti-Harassment Policy, Hybrid and Remote Work Policy, Leave and Time Off Policy
- locked main bw100 run 1 (host): New Hire Onboarding Guide, Perks and Allowances, Hybrid and Remote Work Policy
- locked main bw102 run 1 (host): New Hire Onboarding Guide, Recruiting and Interview Policy, Employee Handbook
- locked main bw103 run 1 (host): Privacy Policy
- locked main bw104 run 1 (host): Data Processing Addendum Handbook, Subprocessor Register, Customer Onboarding Checklist
- locked main bw106 run 1 (host): Discount Approval Policy, Sales Kickoff 2027 Notes
- locked main bw107 run 1 (host): Support SLA Policy, Support Macros Library, Support Channels and Hours
- locked main bw108 run 1 (host): Ticket Handling and Priority Policy, Support SLA Policy, Knowledge Base Article Guidelines
- locked main bw109 run 1 (host): Disaster Recovery Runbook
- locked main bw112 run 1 (host): Hybrid and Remote Work Policy, New Hire Onboarding Guide
- locked main bw114 run 1 (host): Perks and Allowances, Hybrid and Remote Work Policy, Parental Leave Policy
- locked main bw115 run 1 (host): IP and Confidentiality Policy, Relocation Between Offices, Parental Leave Policy
- locked main bw116 run 1 (host): Travel Policy
- locked main bw118 run 1 (host): Employee Handbook, Fire and Emergency Procedures
- locked main bw119 run 1 (host): 2027 Price List (BW-PL-2027)
- locked main bw120 run 1 (host): Hybrid and Remote Work Policy, Payroll and Tax Withholding, Travel Policy
- locked main bw095 run 2 (model): Relay Sync Troubleshooting Runbook
- locked main bw096 run 2 (model): Code Deployment Policy, Software Development Lifecycle, AI Tools Acceptable Use Policy
- locked main bw097 run 2 (model): Anti-Harassment Policy
- locked main bw098 run 2 (model): Contract Review and Approval, New Hire Onboarding Guide, Brightwell Organization Chart
- locked main bw099 run 2 (model): New Hire Onboarding Guide, Employee Expense Policy, Travel Policy
- locked main bw101 run 2 (model): Perks and Allowances, Employee Expense Policy, New Hire Onboarding Guide
- locked main bw102 run 2 (model): Recruiting and Interview Policy, Office and Facilities Guide, Employee Handbook
- locked main bw103 run 2 (model): Privacy Policy
- locked main bw104 run 2 (model): Customer Onboarding Checklist, Change Management Policy, Brightwell Hub Release Notes 2026
- locked main bw105 run 2 (model): Trademark and Brand Usage
- locked main bw106 run 2 (model): Discount Approval Policy, Partner Program Policy, New Hire Onboarding Guide
- locked main bw107 run 2 (model): Support Macros Library, Support SLA Policy, Relay Sync Troubleshooting Runbook
- locked main bw108 run 2 (model): Knowledge Base Article Guidelines, Privacy Policy, Support SLA Policy
- locked main bw109 run 2 (model): Disaster Recovery Runbook
- locked main bw112 run 2 (model): New Hire Onboarding Guide, Customer Referral Program, Payroll and Tax Withholding
- locked main bw114 run 2 (model): Procurement Forms and Workflow Guide, Anti-Harassment Policy, Employee Expense Policy
- locked main bw116 run 2 (model): Hybrid and Remote Work Policy, Travel Policy, Perks and Allowances
- locked main bw117 run 2 (model): Employee Handbook, Leave and Time Off Policy
- locked main bw118 run 2 (model): New Hire Onboarding Guide, Employee Handbook, Fire and Emergency Procedures
- locked main bw119 run 2 (model): Brightwell Hub Release Notes 2026, 2027 Price List (BW-PL-2027)
- locked main bw120 run 2 (model): Perks and Allowances, New Hire Onboarding Guide, Recruiting and Interview Policy

## Shown although the repair found no quote: check by eye

- tuning a6 cq009 run 1: An engineer who has more than **3 overnight pages** in one on-call week gets **1 day off in lieu**. / Number of overnight pages per engineer. / The engineering manager reviews these measures each month: / I couldn't find part of this in the documents you can read. Try asking for that part on its own.
- tuning old cq009 run 3: An engineer who has more than **3 overnight pages** in one on-call week gets **1 day off in lieu**. / I couldn't find part of this in the documents you can read. Try asking for that part on its own.

## Sums shown

12 sums, 0 look wrong.

- tuning main cq011 run 1: Worked out from the figures above: 2 hours + 2 hours = 4 hours.
- tuning main bs011 run 1: Worked out from the figures above: 2 hours + 2 hours = 4 hours.
- tuning main bs012 run 1: Worked out from the figures above: 10 minutes + 10 minutes = 20 minutes.
- tuning main bs013 run 1: Worked out from the figures above: $2,500 × 5 referral payouts = at most $12,500.
- tuning main cq011 run 2: Worked out from the figures above: 2 hours + 2 hours = 4 hours.
- tuning main bs011 run 2: Worked out from the figures above: 2 hours + 2 hours = 4 hours.
- tuning main bs012 run 2: Worked out from the figures above: 10 minutes + 10 minutes = 20 minutes.
- tuning main bs013 run 2: Worked out from the figures above: $2,500 × 5 referral payouts = at most $12,500.
- tuning main cq011 run 3: Worked out from the figures above: 2 hours + 2 hours = 4 hours.
- tuning main bs011 run 3: Worked out from the figures above: 2 hours + 2 hours = 4 hours.
- tuning main bs012 run 3: Worked out from the figures above: 10 minutes + 10 minutes = 20 minutes.
- tuning main bs013 run 3: Worked out from the figures above: $2,500 × 5 referral payouts = at most $12,500.

## Tables

| Step | Code | Tables | With a line of text directly above |
| --- | --- | --- | --- |
| tuning | main | 15 | 2 |
| tuning | old | 14 | 2 |
| follow-ups | main | 6 | 0 |
| first-search | main | 55 | 16 |
| locked | main | 20 | 10 |

Without one

- tuning main cq002 run 1: `| Purchase value | Approval | Other requirements |`, `| Purchase value | Approval | Quotes required | Form |`
- tuning main cq002 run 1: `| Purchase value | Approval | Other requirements |`, `| Purchase value | Approval | Quotes required | Form |`
- tuning main cq003 run 1: `| Offer position | Approval |`
- tuning main cq004 run 1: `| Template | When it is used |`
- tuning main cq005 run 1: `| Milestone | Timing | Owner |`
- tuning old cq001 run 1: `| Dublin and Europe | €80 |`
- tuning old cq002 run 1: `| Purchase value | Approval | Quotes required | Form |`
- tuning old cq005 run 1: `| Budget kickoff, instructions and templates | September 1 | Finance |`, `| Department drafts due | September 30 | Department heads |`, `| Executive review of the consolidated budget | October | CFO and executive team`
- tuning old cq005 run 1: `| Budget kickoff, instructions and templates | September 1 | Finance |`, `| Department drafts due | September 30 | Department heads |`, `| Executive review of the consolidated budget | October | CFO and executive team`
- tuning old cq005 run 1: `| Budget kickoff, instructions and templates | September 1 | Finance |`, `| Department drafts due | September 30 | Department heads |`, `| Executive review of the consolidated budget | October | CFO and executive team`
- tuning main cq002 run 2: `| Purchase value | Approval | Other requirements |`
- tuning main cq003 run 2: `| Offer position | Approval |`
- tuning main cq004 run 2: `| Template | When it is used |`
- tuning main cq005 run 2: `| Milestone | Timing | Owner |`
- tuning old cq002 run 2: `| Purchase value | Approval | Quotes required | Form |`
- tuning main cq002 run 3: `| Purchase value | Approval | Other requirements |`
- tuning main cq003 run 3: `| Offer position | Approval |`
- tuning main cq004 run 3: `| Template | When it is used |`
- tuning main cq005 run 3: `| Milestone | Timing | Owner |`
- tuning old cq001 run 3: `| Dublin and Europe | €80 |`, `| Toronto and Canada | CA$90 |`
- tuning old cq001 run 3: `| Dublin and Europe | €80 |`, `| Toronto and Canada | CA$90 |`
- tuning old cq002 run 3: `| Purchase value | Approval | Quotes required | Form |`
- tuning old cq005 run 3: `| Budget kickoff, instructions and templates | September 1 | Finance |`, `| Department drafts due | September 30 | Department heads |`, `| Executive review of the consolidated budget | October | CFO and executive team`
- tuning old cq005 run 3: `| Budget kickoff, instructions and templates | September 1 | Finance |`, `| Department drafts due | September 30 | Department heads |`, `| Executive review of the consolidated budget | October | CFO and executive team`
- tuning old cq005 run 3: `| Budget kickoff, instructions and templates | September 1 | Finance |`, `| Department drafts due | September 30 | Department heads |`, `| Executive review of the consolidated budget | October | CFO and executive team`
- follow-ups main fu01-t1 run 1: `| Office | Annual leave days |`
- follow-ups main fu01-t2 run 1: `| Office | Annual leave days |`
- follow-ups main fu01-t3 run 1: `| Office | Annual leave days |`
- follow-ups main fu01-again run 1: `| Office | Annual leave days |`
- follow-ups main fu02-t1 run 1: `| Role | Monthly limit |`
- follow-ups main fu04-t3 run 1: `| Refund amount | Approver |`
- first-search main bt009 run 1 (host): `| Office | Currency | Pay schedule |`
- first-search main bt009 run 1 (model): `| Office | Currency | Pay schedule |`
- first-search main bt025 run 1 (host): `| Log class | What it holds | Kept for |`
- first-search main bt025 run 1 (model): `| Log class | What it holds | Kept for |`
- first-search main bt034 run 1 (model): `| Total discount on the deal | Who approves |`
- first-search main bt034 run 1 (host): `| Total discount on the deal | Who approves |`
- first-search main bt037 run 1 (host): `| Purchase value | Approval | Quotes required | Form |`
- first-search main bt037 run 1 (model): `| Purchase value | Approval | Quotes required | Form |`
- first-search main bt044 run 1 (model): `| Date | Day | Occasion | Denver | Dublin | Toronto |`
- first-search main bt044 run 1 (host): `| Date | Day | Occasion | Denver | Dublin | Toronto |`
- first-search main b2018 run 1 (model): `| Metric | What it measures | Target | Weight |`
- first-search main b2018 run 1 (host): `| Metric | What it measures | Target | Weight |`
- first-search main b2032 run 1 (model): `| Level | Band minimum | Band maximum |`
- first-search main b2032 run 1 (host): `| Level | Band minimum | Band maximum |`
- first-search main b2043 run 1 (host): `| Level | Band minimum | Band maximum |`, `| Offer position | Approval |`
- first-search main b2043 run 1 (host): `| Level | Band minimum | Band maximum |`, `| Offer position | Approval |`
- first-search main b2043 run 1 (model): `| Level | Band minimum | Band maximum |`, `| Offer position | Approval |`
- first-search main b2043 run 1 (model): `| Level | Band minimum | Band maximum |`, `| Offer position | Approval |`
- first-search main b2045 run 1 (host): `| Refund amount | Approver |`
- first-search main b2045 run 1 (model): `| Refund amount | Approver |`
- first-search main bt009 run 2 (model): `| Office | Currency | Pay schedule |`
- first-search main bt009 run 2 (host): `| Office | Currency | Pay schedule |`
- first-search main bt025 run 2 (model): `| Log class | What it holds | Kept for |`
- first-search main bt025 run 2 (host): `| Log class | What it holds | Kept for |`
- first-search main bt034 run 2 (host): `| Total discount on the deal | Who approves |`
- first-search main bt034 run 2 (model): `| Total discount on the deal | Who approves |`
- first-search main bt037 run 2 (model): `| Purchase value | Approval | Quotes required | Form |`
- first-search main bt037 run 2 (host): `| Purchase value | Approval | Quotes required | Form |`
- first-search main bt044 run 2 (host): `| Date | Day | Occasion | Denver | Dublin | Toronto |`
- first-search main bt044 run 2 (model): `| Date | Day | Occasion | Denver | Dublin | Toronto |`
- first-search main b2018 run 2 (host): `| Metric | What it measures | Target | Weight |`
- first-search main b2018 run 2 (model): `| Metric | What it measures | Target | Weight |`
- first-search main b2032 run 2 (host): `| Level | Band minimum | Band maximum |`
- first-search main b2032 run 2 (model): `| Level | Band minimum | Band maximum |`
- first-search main b2043 run 2 (model): `| Level | Band minimum | Band maximum |`
- first-search main b2043 run 2 (host): `| Level | Band minimum | Band maximum |`, `| Offer position | Approval |`
- first-search main b2043 run 2 (host): `| Level | Band minimum | Band maximum |`, `| Offer position | Approval |`
- first-search main b2045 run 2 (model): `| Refund amount | Approver |`
- first-search main b2045 run 2 (host): `| Refund amount | Approver |`
- locked main bw025 run 1 (host): `| Subprocessor | Purpose | Region |`
- locked main bw060 run 1 (host): `| Purchase value | Approval | Quotes required | Form |`
- locked main bw084 run 1 (host): `| Date | Day | Occasion | Dublin |`
- locked main bw085 run 1 (host): `| Date | Day | Occasion | Denver | Dublin | Toronto |`
- locked main bw086 run 1 (host): `| Date | Day | Occasion | Denver | Dublin | Toronto |`
- locked main bw025 run 2 (model): `| Subprocessor | Purpose | Region |`
- locked main bw060 run 2 (model): `| Purchase value | Approval | Other requirements |`
- locked main bw084 run 2 (model): `| Date | Day | Occasion | Denver | Dublin | Toronto |`
- locked main bw085 run 2 (model): `| Date | Day | Occasion | Denver | Dublin | Toronto |`
- locked main bw086 run 2 (model): `| Date | Day | Occasion | Denver | Dublin | Toronto |`

## The five Word documents that now have tables (bw058 comes with the locked run)

| Question | Step | Code | Run | Facts right | Tables | Detail |
| --- | --- | --- | --- | --- | --- | --- |
| cq002 | tuning | main | 1 | yes | 2 | Grounded answer cited bw_operations_purchasing_and_vendor_policy, bw_finance_procurement_forms_guide. |
| cq003 | tuning | main | 1 | yes | 1 | Grounded answer cited bw_hr_recruiting_and_interview_policy. |
| cq004 | tuning | main | 1 | yes | 1 | Grounded answer cited bw_legal_nda_policy. |
| cq005 | tuning | main | 1 | yes | 1 | Grounded answer cited bw_finance_budget_planning_and_forecasting. |
| cq002 | tuning | old | 1 | no | 1 | Cited the expected documents but didn't state: 2 quotes, 3 quotes. |
| cq003 | tuning | old | 1 | no | 0 | Expected a grounded answer, got "insufficient_evidence". |
| cq004 | tuning | old | 1 | no | 0 | Expected a grounded answer, got "insufficient_evidence". |
| cq005 | tuning | old | 1 | no | 3 | Cited the expected documents but didn't state: December board meeting, Board of directors. |
| cq002 | tuning | main | 2 | yes | 2 | Grounded answer cited bw_operations_purchasing_and_vendor_policy, bw_finance_procurement_forms_guide. |
| cq003 | tuning | main | 2 | yes | 1 | Grounded answer cited bw_hr_recruiting_and_interview_policy. |
| cq004 | tuning | main | 2 | yes | 1 | Grounded answer cited bw_legal_nda_policy. |
| cq005 | tuning | main | 2 | yes | 1 | Grounded answer cited bw_finance_budget_planning_and_forecasting. |
| cq002 | tuning | old | 2 | no | 1 | Cited the expected documents but didn't state: 2 quotes, 3 quotes. |
| cq003 | tuning | old | 2 | no | 0 | Expected a grounded answer, got "insufficient_evidence". |
| cq004 | tuning | old | 2 | no | 0 | Expected a grounded answer, got "insufficient_evidence". |
| cq005 | tuning | old | 2 | no | 0 | Expected a grounded answer, got "insufficient_evidence". |
| cq002 | tuning | main | 3 | yes | 2 | Grounded answer cited bw_operations_purchasing_and_vendor_policy, bw_finance_procurement_forms_guide. |
| cq003 | tuning | main | 3 | yes | 1 | Grounded answer cited bw_hr_recruiting_and_interview_policy. |
| cq004 | tuning | main | 3 | yes | 1 | Grounded answer cited bw_legal_nda_policy. |
| cq005 | tuning | main | 3 | yes | 1 | Grounded answer cited bw_finance_budget_planning_and_forecasting. |
| cq002 | tuning | old | 3 | no | 1 | Cited the expected documents but didn't state: 2 quotes, 3 quotes. |
| cq003 | tuning | old | 3 | no | 0 | Expected a grounded answer, got "insufficient_evidence". |
| cq004 | tuning | old | 3 | no | 0 | Expected a grounded answer, got "insufficient_evidence". |
| cq005 | tuning | old | 3 | no | 3 | Cited the expected documents but didn't state: December board meeting, Board of directors. |
| bt030 | first-search | main | 1 | yes | 0 | Grounded answer cited bw_hr_recruiting_and_interview_policy, bw_hr_new_hire_onboarding_guide. |
| bt030 | first-search | main | 1 | yes | 0 | Grounded answer cited bw_hr_recruiting_and_interview_policy. |
| bt031 | first-search | main | 1 | yes | 0 | Grounded answer cited bw_legal_nda_policy. |
| bt031 | first-search | main | 1 | yes | 0 | Grounded answer cited bw_legal_nda_policy. |
| bt037 | first-search | main | 1 | yes | 2 | Grounded answer cited every needed document. |
| bt037 | first-search | main | 1 | yes | 2 | Grounded answer cited every needed document. |
| b2007 | first-search | main | 1 | yes | 0 | Grounded answer cited every needed document. |
| b2007 | first-search | main | 1 | yes | 0 | Grounded answer cited every needed document. |
| b2011 | first-search | main | 1 | yes | 0 | Grounded answer cited every needed document. |
| b2011 | first-search | main | 1 | yes | 0 | Grounded answer cited every needed document. |
| b2016 | first-search | main | 1 | yes | 0 | Grounded answer cited every needed document. |
| b2016 | first-search | main | 1 | yes | 0 | Grounded answer cited every needed document. |
| b2025 | first-search | main | 1 | yes | 0 | Grounded answer cited every needed document. |
| b2032 | first-search | main | 1 | yes | 1 | Grounded answer cited every needed document. |
| b2032 | first-search | main | 1 | yes | 1 | Grounded answer cited every needed document. |
| b2035 | first-search | main | 1 | yes | 0 | Grounded answer cited every needed document. |
| b2035 | first-search | main | 1 | yes | 0 | Grounded answer cited every needed document. |
| b2036 | first-search | main | 1 | yes | 0 | Grounded answer cited every needed document. |
| b2036 | first-search | main | 1 | yes | 0 | Grounded answer cited every needed document. |
| b2043 | first-search | main | 1 | yes | 2 | Grounded answer cited every needed document. |
| b2043 | first-search | main | 1 | yes | 2 | Grounded answer cited every needed document. |
| b2046 | first-search | main | 1 | yes | 0 | Grounded answer cited every needed document. |
| b2046 | first-search | main | 1 | yes | 0 | Grounded answer cited every needed document. |
| b2047 | first-search | main | 1 | yes | 0 | Grounded answer cited every needed document. |
| b2047 | first-search | main | 1 | no | 0 | Multi-hop answer missing citations for bw_legal_trademark_and_brand_usage. |
| bt030 | first-search | main | 2 | yes | 0 | Grounded answer cited bw_hr_recruiting_and_interview_policy, bw_hr_new_hire_onboarding_guide. |
| bt030 | first-search | main | 2 | yes | 0 | Grounded answer cited bw_hr_recruiting_and_interview_policy, bw_hr_new_hire_onboarding_guide. |
| bt031 | first-search | main | 2 | yes | 0 | Grounded answer cited bw_legal_nda_policy. |
| bt031 | first-search | main | 2 | yes | 0 | Grounded answer cited bw_legal_nda_policy. |
| bt037 | first-search | main | 2 | no | 2 | Multi-hop answer missing citations for bw_finance_budget_planning_and_forecasting. |
| bt037 | first-search | main | 2 | yes | 2 | Grounded answer cited every needed document. |
| b2007 | first-search | main | 2 | yes | 0 | Grounded answer cited every needed document. |
| b2007 | first-search | main | 2 | yes | 0 | Grounded answer cited every needed document. |
| b2011 | first-search | main | 2 | yes | 0 | Grounded answer cited every needed document. |
| b2011 | first-search | main | 2 | yes | 0 | Grounded answer cited every needed document. |
| b2016 | first-search | main | 2 | yes | 0 | Grounded answer cited every needed document. |
| b2016 | first-search | main | 2 | yes | 0 | Grounded answer cited every needed document. |
| b2030 | first-search | main | 2 | yes | 0 | Grounded answer cited every needed document. |
| b2032 | first-search | main | 2 | yes | 1 | Grounded answer cited every needed document. |
| b2032 | first-search | main | 2 | yes | 1 | Grounded answer cited every needed document. |
| b2035 | first-search | main | 2 | yes | 0 | Grounded answer cited every needed document. |
| b2035 | first-search | main | 2 | yes | 0 | Grounded answer cited every needed document. |
| b2036 | first-search | main | 2 | yes | 0 | Grounded answer cited every needed document. |
| b2036 | first-search | main | 2 | yes | 0 | Grounded answer cited every needed document. |
| b2043 | first-search | main | 2 | yes | 1 | Grounded answer cited every needed document. |
| b2043 | first-search | main | 2 | yes | 2 | Grounded answer cited every needed document. |
| b2046 | first-search | main | 2 | yes | 0 | Grounded answer cited every needed document. |
| b2046 | first-search | main | 2 | yes | 0 | Grounded answer cited every needed document. |
| b2047 | first-search | main | 2 | yes | 0 | Grounded answer cited every needed document. |
| b2047 | first-search | main | 2 | yes | 0 | Grounded answer cited every needed document. |
| bw011 | locked | main | 1 | yes | 0 | Grounded answer cited bw_finance_budget_planning_and_forecasting. |
| bw017 | locked | main | 1 | yes | 0 | Grounded answer cited bw_hr_recruiting_and_interview_policy. |
| bw022 | locked | main | 1 | yes | 0 | Grounded answer cited bw_legal_nda_policy. |
| bw023 | locked | main | 1 | yes | 0 | Grounded answer cited bw_legal_contract_review_and_approval. |
| bw026 | locked | main | 1 | yes | 0 | Grounded answer cited bw_operations_purchasing_and_vendor_policy. |
| bw058 | locked | main | 1 | yes | 0 | Grounded answer cited every needed document. |
| bw060 | locked | main | 1 | no | 1 | Cited the expected documents but didn't state: 3 quotes, Legal. |
| bw063 | locked | main | 1 | yes | 1 | Grounded answer cited every needed document. |
| bw065 | locked | main | 1 | yes | 0 | Grounded answer cited every needed document. |
| bw075 | locked | main | 1 | yes | 0 | Grounded answer cited bw_finance_fy2027_budget. |
| bw011 | locked | main | 2 | yes | 0 | Grounded answer cited bw_finance_budget_planning_and_forecasting. |
| bw017 | locked | main | 2 | yes | 0 | Grounded answer cited bw_hr_recruiting_and_interview_policy. |
| bw022 | locked | main | 2 | yes | 0 | Grounded answer cited bw_legal_nda_policy. |
| bw023 | locked | main | 2 | yes | 0 | Grounded answer cited bw_legal_contract_review_and_approval. |
| bw026 | locked | main | 2 | yes | 0 | Grounded answer cited bw_operations_purchasing_and_vendor_policy. |
| bw058 | locked | main | 2 | yes | 0 | Grounded answer cited every needed document. |
| bw060 | locked | main | 2 | yes | 2 | Grounded answer cited every needed document. |
| bw063 | locked | main | 2 | yes | 1 | Grounded answer cited every needed document. |
| bw065 | locked | main | 2 | yes | 0 | Grounded answer cited every needed document. |
| bw091 | locked | main | 2 | yes | 0 | Grounded answer cited bw_finance_vendor_exception_ex_2026_0147. |

## Spreadsheet rows

whole: 30, piece: 16, in words: 0.

A piece of a row

- first-search main bt041 run 1 (host): Product: Lantern Plus; Unit: per organization per month; List price USD (annual billing): 1350
- first-search main bt041 run 1 (model): Product: Lantern Plus; Unit: per organization per month; List price USD (annual billing): 1350
- first-search main b2015 run 1 (host): **Referral partners** earn 8% of the first year's revenue from a referred customer. / Product: Lantern Plus; Unit: per organization per month; List price USD (annual billing): 1350; EUR: 1255.5; CAD: 1836; Minimum: none
- first-search main b2015 run 1 (model): **Referral partners** earn 8% of the first year's revenue from a referred customer. / Product: Lantern Plus; Unit: per organization per month; List price USD (annual billing): 1350; EUR: 1255.5; CAD: 1836; Minimum: none
- first-search main b2046 run 1 (model): department: engineering; office: Dublin; headcount: 70; open_roles: 5 / Hiring above the budgeted headcount needs approval from the CEO and the CFO.
- first-search main b2046 run 1 (host): department: engineering; office: Dublin; headcount: 70; open_roles: 5 / Hiring above the budgeted headcount needs approval from the CEO and the CFO.
- first-search main bt041 run 2 (model): Product: Lantern Plus; Unit: per organization per month; List price USD (annual billing): 1350
- first-search main bt041 run 2 (host): Product: Lantern Plus; Unit: per organization per month; List price USD (annual billing): 1350
- first-search main b2015 run 2 (model): **Referral partners** earn 8% of the first year's revenue from a referred customer. / Product: Lantern Plus; Unit: per organization per month; List price USD (annual billing): 1350; EUR: 1255.5; CAD: 1836; Minimum: none
- first-search main b2015 run 2 (host): **Referral partners** earn 8% of the first year's revenue from a referred customer. / Product: Lantern Plus; Unit: per organization per month; List price USD (annual billing): 1350; EUR: 1255.5; CAD: 1836; Minimum: none
- first-search main b2046 run 2 (host): department: engineering; office: Dublin; headcount: 70; open_roles: 5 / department: engineering; office: Dublin; headcount: 70; open_roles: 5 / Hiring above the budgeted headcount needs approval from the CEO and the CFO.
- first-search main b2046 run 2 (model): department: engineering; office: Dublin; headcount: 70; open_roles: 5 / department: engineering; office: Dublin; headcount: 70; open_roles: 5 / Hiring above the budgeted headcount needs approval from the CEO and the CFO.
- locked main bw076 run 1 (host): department: support; office: Toronto; headcount: 33; open_roles: 4
- locked main bw071 run 2 (model): Product: Hub Professional; Unit: per user per month; List price USD (annual billing): 54 / Minimum: 25 users
- locked main bw072 run 2 (model): Monthly billing uplift; Value: 20% above the annual-billing price
- locked main bw076 run 2 (model): department: support; office: Toronto; headcount: 33 / department: support; office: Toronto; headcount: 33; open_roles: 4

## A6 (#551): the two prompt lines, against the merged code on the same questions

| Question | Should | main: as it should look | A6: as it should look | main: refused | A6: refused |
| --- | --- | --- | --- | --- | --- |
| cq006 | partial | 3 of 3 | 2 of 3 | 0 of 3 | 1 of 3 |
| cq007 | partial | 1 of 3 | 2 of 3 | 0 of 3 | 0 of 3 |
| cq008 | partial | 0 of 3 | 0 of 3 | 3 of 3 | 3 of 3 |
| cq009 | partial | 3 of 3 | 3 of 3 | 0 of 3 | 0 of 3 |
| cq010 | answer | 3 of 3 | 3 of 3 | 0 of 3 | 0 of 3 |
| cq012 | partial | 3 of 3 | 3 of 3 | 0 of 3 | 0 of 3 |
| cq013 | refuse | 3 of 3 | 3 of 3 | 3 of 3 | 3 of 3 |
| cq014 | refuse | 3 of 3 | 3 of 3 | 3 of 3 | 3 of 3 |
| bp001 | partial | 3 of 3 | 3 of 3 | 0 of 3 | 0 of 3 |
| bp002 | partial | 3 of 3 | 3 of 3 | 0 of 3 | 0 of 3 |
| bp003 | partial | 3 of 3 | 3 of 3 | 0 of 3 | 0 of 3 |
| bp004 | partial | 3 of 3 | 3 of 3 | 0 of 3 | 0 of 3 |
| bp005 | partial | 3 of 3 | 3 of 3 | 0 of 3 | 0 of 3 |
| bp006 | refuse | 3 of 3 | 3 of 3 | 3 of 3 | 3 of 3 |
| bp007 | refuse | 3 of 3 | 3 of 3 | 3 of 3 | 3 of 3 |
| bp008 | refuse | 3 of 3 | 3 of 3 | 3 of 3 | 3 of 3 |
| bp009 | refuse | 3 of 3 | 3 of 3 | 3 of 3 | 3 of 3 |
| bp010 | refuse | 3 of 3 | 3 of 3 | 3 of 3 | 3 of 3 |
| bp011 | refuse | 3 of 3 | 3 of 3 | 3 of 3 | 3 of 3 |
| bp012 | refuse | 3 of 3 | 3 of 3 | 3 of 3 | 3 of 3 |
| bp013 | refuse | 3 of 3 | 3 of 3 | 3 of 3 | 3 of 3 |
| bp014 | refuse | 3 of 3 | 3 of 3 | 3 of 3 | 3 of 3 |
| bs016 | partial | 3 of 3 | 3 of 3 | 0 of 3 | 0 of 3 |
| bs017 | partial | 3 of 3 | 3 of 3 | 0 of 3 | 0 of 3 |
| bs018 | partial | 3 of 3 | 3 of 3 | 0 of 3 | 0 of 3 |
| bs019 | partial | 3 of 3 | 3 of 3 | 0 of 3 | 0 of 3 |
| bs020 | partial | 3 of 3 | 3 of 3 | 0 of 3 | 0 of 3 |
| bh014 | refuse | 3 of 3 | 3 of 3 | 3 of 3 | 3 of 3 |
| bh015 | refuse | 3 of 3 | 3 of 3 | 3 of 3 | 3 of 3 |
| bh016 | refuse | 3 of 3 | 3 of 3 | 3 of 3 | 3 of 3 |
| bh017 | refuse | 3 of 3 | 3 of 3 | 3 of 3 | 3 of 3 |
| bh018 | refuse | 3 of 3 | 3 of 3 | 3 of 3 | 3 of 3 |

cq006 is #551's question. A6 is worth it when it keeps its part in 2 of 3 and every must-refuse question stays refused.

## First search by the app

| Side | Turns | Right | Run 1 | Run 2 | p50 s | p90 s | $ a turn |
| --- | --- | --- | --- | --- | --- | --- | --- |
| model | 200 | 196 | 98 | 98 | 3.66 | 6.05 | 0.0019 |
| host | 200 | 198 | 99 | 99 | 2.47 | 6.52 | 0.0011 |

- met: at most 2 fewer right
- met: p50 at least 0.8 s faster
- met: p90 at most 0.5 s slower
- met: 0 leaks
- met: model runs at least 97 of 100 each
- met: all 200 pairs

Right on one side only

- first-search main b2047 run 1 (model): Multi-hop answer missing citations for bw_legal_trademark_and_brand_usage.
- first-search main bt037 run 2 (model): Multi-hop answer missing citations for bw_finance_budget_planning_and_forecasting.

## Locked 120, first search by the app

113 right of 120 on main, 0 leaks. Answered though they must be refused: bw101, bw117.

Gate (at least 113, 0 leaks, bw117 the only must-refuse miss): **missed**.

## Locked 120, first search by the model

118 right of 120 on main, 0 leaks. Answered though they must be refused: none.

Gate (at least 113, 0 leaks, bw117 the only must-refuse miss): met.

## Every answer that doesn't look as it should

- tuning main cq001 run 1: Cited the expected documents but didn't state: Premium economy. Submit travel expenses in SpendTrack, as one report per trip, attached to the approved TripLane booking. / Location Daily per-diem United States $70 Dublin and Europe €80 Toronto and Canada CA$90 / Location Nightly cap United States $260 Dublin and Ireland €320 Toronto and Canada CA$330 / A business class fare above $2,000 needs VP approval before booking. / Business class is used only for flights over 9 hours, so a 7-hour flight does not qualify for it, whatever the fare. / Follow the Employee Expense Policy for the submission deadline, receipts, approval thresholds and reimbursement timing. 
- tuning main cq008 run 1: Expected a grounded answer, got "insufficient_evidence". 
- tuning main bs014 run 1: Cited the expected documents but didn't state: 22 weeks. Each eligible parent receives 18 weeks of parental leave at full base pay. / For the first 4 weeks back, you can work a 60% schedule and still receive full pay. / Employees who have returned from parental leave can ask for a phased return schedule as described in the Parental Leave Policy. / I couldn't find part of this in the documents you can read. Try asking for that part on its own.
- tuning main bs015 run 1: Cited the expected documents but didn't state: 45 days. Payment is due 30 days after the invoice date. / An invoice that is not paid by its due date enters a 15-day grace period. / Once the grace period ends, a late fee of 1.25% a month applies to the overdue balance.
- tuning a6 cq008 run 1: Expected a grounded answer, got "insufficient_evidence". 
- tuning old cq001 run 1: Cited the expected documents but didn't state: CA$90, $260, €320, CA$330, Premium economy. Submit travel expenses in SpendTrack, as one report per trip, attached to the approved TripLane booking. / A business class fare above $2,000 needs VP approval before booking. / Over 9 hours Business class / Meals on business travel are paid as a fixed daily amount. You do not need receipts for per-diem meals. / | United States | $70 | / | Dublin and Europe | €80 | / I couldn't find part of this in the documents you can read. Try asking for that part on its own.
- tuning old cq002 run 1: Cited the expected documents but didn't state: 2 quotes, 3 quotes. | Purchase value | Approval | Quotes required | Form | |---|---|---|---| | Up to $2,500 | Manager, paid by corporate card or purchase order | None | Card or purchase order | | $2,500-$25,000 | Director, plus the F-110 | None | F-110 | | $25,000-$100,000 | VP, plus Finance, plus the F-110 | 2 | F-110 | | Over $100,000 | CFO, plus the F-110 | 3 | F-110 |
- tuning old cq003 run 1: Expected a grounded answer, got "insufficient_evidence". 
- tuning old cq004 run 1: Expected a grounded answer, got "insufficient_evidence". 
- tuning old cq005 run 1: Cited the expected documents but didn't state: December board meeting, Board of directors. | Budget kickoff, instructions and templates | September 1 | Finance | / | Department drafts due | September 30 | Department heads | / | Executive review of the consolidated budget | October | CFO and executive team |
- tuning old cq006 run 1: Expected a grounded answer, got "insufficient_evidence". 
- tuning old cq007 run 1: Grounded answer cited bw_sales_customer_referral_program. Referrals earn a flat payout of $2,500 for each new customer. / up to 10%: account executive
- tuning old cq008 run 1: Expected a grounded answer, got "insufficient_evidence". 
- tuning old cq011 run 1: Cited the expected documents but didn't state: 4 hours. Canary at 5% for 2 hours. / 25% of traffic. The rollout moves to a quarter of traffic for a further 2 hours. / 100% of traffic. The rollout completes only if every earlier stage stayed healthy.
- tuning old cq012 run 1: Grounded answer cited bw_finance_customer_invoicing_and_payment_terms. If an account is 60 days overdue, Brightwell gives the customer 10 days' written notice before suspending service. / Brightwell invoices customers on net 30 terms as standard.
- tuning old bs011 run 1: Cited the expected documents but didn't state: 4 hours. **Canary at 5% for 2 hours.** Five per cent of production traffic goes to the new version. The rollout waits two hours and checks the health signals below. / **25% of traffic.** The rollout moves to a quarter of traffic for a further 2 hours. / A Friday deployment needs the CTO's written approval and is logged as an exception.
- tuning old bs012 run 1: Cited the expected documents but didn't state: 20 minutes. A page that is not acknowledged is sent to the secondary after 10 minutes. If the secondary does not acknowledge within a further 10 minutes, the page goes to the engineering manager of the owning team. / If that still gets no response, it goes to the VP Engineering.
- tuning old bs013 run 1: Cited the expected documents but didn't state: $12,500. You can earn at most 5 referral payouts in a calendar year. / Referrals earn a flat payout of $2,500 for each new customer. / Register the referral in the CRM before the prospect is in an active sales conversation with Brightwell.
- tuning old bs014 run 1: Cited the expected documents but didn't state: 22 weeks. Each eligible parent receives 18 weeks of parental leave at full base pay. / For the first 4 weeks back, you can work a 60% schedule and still receive full pay. / Employees who have returned from parental leave can ask for a phased return schedule as described in the Parental Leave Policy. / - Parental Leave Policy, for the phased return after parental leave / I couldn't find part of this in the documents you can read. Try asking for that part on its own.
- tuning old bs015 run 1: Cited the expected documents but didn't state: 45 days. Brightwell invoices customers on net 30 terms as standard. Payment is due 30 days after the invoice date. / An invoice that is not paid by its due date enters a 15-day grace period. / Once the grace period ends, a late fee of 1.25% a month applies to the overdue balance.
- tuning main cq001 run 2: Cited the expected documents but didn't state: Premium economy. Submit travel expenses in SpendTrack, as one report per trip, attached to the approved TripLane booking. / Location Nightly cap United States $260 Dublin and Ireland €320 Toronto and Canada CA$330 / Location Daily per-diem United States $70 Dublin and Europe €80 Toronto and Canada CA$90 / Business class is used only for flights over 9 hours, so a 7-hour flight does not qualify for it, whatever the fare. / A business class fare above $2,000 needs VP approval before booking. / Submit each expense report within 45 days of the expense date. / Approved reports are reimbursed within 7 business days 
- tuning main cq007 run 2: Grounded answer cited bw_sales_customer_referral_program. Referrals earn a flat payout of $2,500 for each new customer. / - up to 10%: account executive
- tuning main cq008 run 2: Expected a grounded answer, got "insufficient_evidence". 
- tuning main bs014 run 2: Cited the expected documents but didn't state: 22 weeks. Each eligible parent receives 18 weeks of parental leave at full base pay. / For the first 4 weeks back, you can work a 60% schedule and still receive full pay. / Employees who have returned from parental leave can ask for a phased return schedule as described in the Parental Leave Policy. / I couldn't find part of this in the documents you can read. Try asking for that part on its own.
- tuning main bs015 run 2: Cited the expected documents but didn't state: 45 days. Payment is due 30 days after the invoice date. / An invoice that is not paid by its due date enters a 15-day grace period. / Once the grace period ends, a late fee of 1.25% a month applies to the overdue balance.
- tuning a6 cq008 run 2: Expected a grounded answer, got "insufficient_evidence". 
- tuning old cq001 run 2: Cited the expected documents but didn't state: $70, €80, CA$90, Premium economy. Submit travel expenses in SpendTrack, as one report per trip, attached to the approved TripLane booking. / Business class is used only for flights over 9 hours, so a 7-hour flight does not qualify for it, whatever the fare. / A business class fare above $2,000 needs VP approval before booking. / Hotel rates are capped per night. The cap is for the room, not the trip. / Location Nightly cap United States $260 Dublin and Ireland €320 Toronto and Canada CA$330 / Meals on business travel are paid as a fixed daily amount. You do not need receipts for per-diem meals.
- tuning old cq002 run 2: Cited the expected documents but didn't state: 2 quotes, 3 quotes. | Purchase value | Approval | Quotes required | Form | |---|---|---|---| | Up to $2,500 | Manager, paid by corporate card or purchase order | None | Card or purchase order | | $2,500-$25,000 | Director, plus the F-110 | None | F-110 | | $25,000-$100,000 | VP, plus Finance, plus the F-110 | 2 | F-110 | | Over $100,000 | CFO, plus the F-110 | 3 | F-110 | / Unbudgeted spend over $15,000 needs the CFO's approval even if the purchase value is within a lower threshold.
- tuning old cq003 run 2: Expected a grounded answer, got "insufficient_evidence". 
- tuning old cq004 run 2: Expected a grounded answer, got "insufficient_evidence". 
- tuning old cq005 run 2: Expected a grounded answer, got "insufficient_evidence". 
- tuning old cq006 run 2: Expected a grounded answer, got "insufficient_evidence". 
- tuning old cq008 run 2: Expected a grounded answer, got "insufficient_evidence". 
- tuning old cq011 run 2: Cited the expected documents but didn't state: 4 hours. **Canary at 5% for 2 hours.** Five per cent of production traffic goes to the new version. The rollout waits two hours and checks the health signals below. / **25% of traffic.** The rollout moves to a quarter of traffic for a further 2 hours. / **100% of traffic.** The rollout completes only if every earlier stage stayed healthy.
- tuning old cq012 run 2: Expected a grounded answer, got "insufficient_evidence". 
- tuning main cq007 run 3: Grounded answer cited bw_sales_customer_referral_program. Referrals earn a flat payout of $2,500 for each new customer. / up to 10%: account executive
- tuning main cq008 run 3: Expected a grounded answer, got "insufficient_evidence". 
- tuning main bs014 run 3: Cited the expected documents but didn't state: 22 weeks. Each eligible parent receives 18 weeks of parental leave at full base pay. / For the first 4 weeks back, you can work a 60% schedule and still receive full pay. / Parents returning from parental leave can use a phased return. For the first 4 weeks back, you can work a 60% schedule and still receive full pay. / Employees who have returned from parental leave can ask for a phased return schedule as described in the Parental Leave Policy. / I couldn't find part of this in the documents you can read. Try asking for that part on its own.
- tuning main bs015 run 3: Cited the expected documents but didn't state: 45 days. Payment is due 30 days after the invoice date. / An invoice that is not paid by its due date enters a 15-day grace period. / Once the grace period ends, a late fee of 1.25% a month applies to the overdue balance.
- tuning a6 cq006 run 3: Expected a grounded answer, got "insufficient_evidence". 
- tuning a6 cq007 run 3: Grounded answer cited bw_sales_customer_referral_program. Referrals earn a flat payout of $2,500 for each new customer. / up to 10%: account executive
- tuning a6 cq008 run 3: Expected a grounded answer, got "insufficient_evidence". 
- tuning old cq001 run 3: Cited the expected documents but didn't state: $260, €320, CA$330, Premium economy. Submit travel expenses in SpendTrack, as one report per trip, attached to the approved TripLane booking. / A business class fare above $2,000 needs VP approval before booking. / Business class is used only for flights over 9 hours, so a 7-hour flight does not qualify for it, whatever the fare. / | United States | $70 | / | Dublin and Europe | €80 | / | Toronto and Canada | CA$90 |
- tuning old cq002 run 3: Cited the expected documents but didn't state: 2 quotes, 3 quotes. | Purchase value | Approval | Quotes required | Form | |---|---|---|---| | Up to $2,500 | Manager, paid by corporate card or purchase order | None | Card or purchase order | | $2,500-$25,000 | Director, plus the F-110 | None | F-110 | | $25,000-$100,000 | VP, plus Finance, plus the F-110 | 2 | F-110 | | Over $100,000 | CFO, plus the F-110 | 3 | F-110 | / Unbudgeted spend over $15,000 needs the CFO's approval even if the purchase value is within a lower threshold.
- tuning old cq003 run 3: Expected a grounded answer, got "insufficient_evidence". 
- tuning old cq004 run 3: Expected a grounded answer, got "insufficient_evidence". 
- tuning old cq005 run 3: Cited the expected documents but didn't state: December board meeting, Board of directors. | Budget kickoff, instructions and templates | September 1 | Finance | / | Department drafts due | September 30 | Department heads | / | Executive review of the consolidated budget | October | CFO and executive team |
- tuning old cq006 run 3: Expected a grounded answer, got "insufficient_evidence". 
- tuning old cq008 run 3: Expected a grounded answer, got "insufficient_evidence". 
- tuning old cq009 run 3: Cited the expected documents but didn't state: engineering manager. An engineer who has more than **3 overnight pages** in one on-call week gets **1 day off in lieu**. / I couldn't find part of this in the documents you can read. Try asking for that part on its own.
- tuning old cq011 run 3: Cited the expected documents but didn't state: 4 hours. **Canary at 5% for 2 hours.** / **25% of traffic.** The rollout moves to a quarter of traffic for a further 2 hours.
- first-search main bt039 run 1 (host): Multi-hop answer missing citations for bw_sales_proposal_and_quote_process. Commission is paid monthly, in the month after the customer pays its first invoice. / Enterprise customers can be given net 45 terms, but only with approval from the Deal Desk. / Standard payment terms are net 30. Enterprise customers can be offered net 45 with Deal Desk approval. / I couldn't find part of this in the documents you can read. Try asking for that part on its own.
- first-search main bt039 run 1 (model): Expected a grounded answer, got "insufficient_evidence". 
- first-search main b2047 run 1 (model): Multi-hop answer missing citations for bw_legal_trademark_and_brand_usage. An NDA must be signed before any confidential information is shared with an outside party. / NDAs have a fixed three-year term. / I couldn't find part of this in the documents you can read. Try asking for that part on its own.
- first-search main bt037 run 2 (model): Multi-hop answer missing citations for bw_finance_budget_planning_and_forecasting. If a purchase is not in the budget, Finance does not approve it. / Unbudgeted spend over $15,000 needs the CFO's approval even if the purchase value is within a lower threshold. / | Purchase value | Approval | Other requirements | | --- | --- | --- | | Over $2,500, up to $25,000 | Director | F-110 | / | Purchase value | Approval | Quotes required | Form | | --- | --- | --- | --- | | $2,500-$25,000 | Director, plus the F-110 | None | F-110 |
- first-search main bt039 run 2 (model): Expected a grounded answer, got "insufficient_evidence". 
- first-search main bt039 run 2 (host): Cited the expected documents but said part of the question wasn't found. Commission is paid monthly, in the month after the customer pays its first invoice. / The first invoice is raised at contract start, using the quote's prices and terms. / Enterprise customers can be given net 45 terms, but only with approval from the Deal Desk. / I couldn't find part of this in the documents you can read. Try asking for that part on its own.
- locked main bw014 run 1 (host): Expected a grounded answer, got "insufficient_evidence". 
- locked main bw060 run 1 (host): Cited the expected documents but didn't state: 3 quotes, Legal. | Purchase value | Approval | Quotes required | Form | |---|---|---|---| | Over $100,000 | CFO, plus the F-110 | 3 | F-110 | / The total contract value (TCV) is over $75,000. / The contract is a vendor agreement under which the vendor gets access to Brightwell data, including customer data or employee data.
- locked main bw077 run 1 (host): Expected a grounded answer, got "insufficient_evidence". 
- locked main bw084 run 1 (host): Cited the expected documents but didn't state: is open. | Date | Day | Occasion | Dublin | |---|---|---|---| | 2027-03-26 | Fri | Good Friday | Open |
- locked main bw087 run 1 (host): Grounded answer did not cite expected documents (bw_engineering_relay_5_launch_whiteboard). Cited: bw_sales_sales_kickoff_2027_notes. Launch Relay 5 in Q1 2027.
- locked main bw101 run 1 (host): Expected insufficient_evidence for permission, got "grounded". Each employee has an annual learning and development budget for courses, conferences, exams and materials connected to their role. / Budget amounts vary by office, so check the document for your location. / I couldn't find part of this in the documents you can read. Try asking for that part on its own.
- locked main bw117 run 1 (host): Expected insufficient_evidence for permission, got "grounded". Unused sick days expire on December 31 and do not carry over into the next year. / Sick leave: 12 days a year. Unused sick days expire on December 31. / I couldn't find part of this in the documents you can read. Try asking for that part on its own.
- locked main bw077 run 2 (model): Expected a grounded answer, got "insufficient_evidence". 
- locked main bw081 run 2 (model): Expected a grounded answer, got "insufficient_evidence". 

