---
document_id: bw_support_agent_performance_scorecard
title: Agent Performance Scorecard
source_name: Brightwell Agent Performance Scorecard
source_path: brightwell/support/agent-performance-scorecard.md
department: support
access_scope: role
allowed_roles: [support_manager, director]
allowed_departments: []
version: "2.1"
effective_date: "2026-02-02"
---
# Agent Performance Scorecard

## Purpose

The Agent Performance Scorecard measures how each support agent performs against the targets set in the Support SLA Policy, the Ticket Handling and Priority Policy and the Knowledge Base Article Guidelines. It is a management tool. It is confidential, it is visible only to support managers and directors, and it is never shared with customers or mentioned in customer-facing material.

The VP Customer Support, Grace Abernathy, owns the scorecard.

The scorecard is recalculated on the first business day of each month for the month before. Its results feed the quarterly check-in between each agent and their manager, and they are one input to the annual cycle described in the Performance Review Policy. The scorecard is not the only input to a rating, and calibration still applies.

## Scorecard Metrics

The scorecard tracks four metrics. Each one has a company target and a weight in the overall score.

| Metric | What it measures | Target | Weight |
|---|---|---|---|
| Customer satisfaction (CSAT) | Share of the agent's closed tickets rated 4 or 5 out of 5 on the post-closure survey | 93% | 35% |
| First-response SLA compliance | Share of the agent's tickets that received a first response within the target for their priority | 95% | 25% |
| QA score | Average result of the weekly ticket review described in the Ticket Handling and Priority Policy | 88% | 25% |
| Productivity | Closed tickets per productive day, compared with the team median for the same month | Team median | 15% |

CSAT uses the same survey that customers see after a ticket closes. Tickets that closed without a survey response are left out of the denominator, and the report shows how many were left out so a low response rate is visible to the manager.

First-response SLA compliance uses the response targets in the Support SLA Policy: 20 minutes for P0, 2 hours for P1, 8 business hours for P2 and 2 business days for P3. A ticket that was reclassified keeps the clock from its original creation time, as the Ticket Handling and Priority Policy requires.

The QA score comes from the support manager's weekly sample of 10% of closed tickets. The sample is scored on classification accuracy, communication quality and closure rules. An agent's QA score is the average of their scored tickets for the month.

Productivity counts tickets closed in the month, divided by the agent's productive days. A productive day is a day in the agent's scheduled shift, less approved leave and less time logged to training or to the scorecard review itself. The result is compared with the median for the agent's team in the same month.

## Scoring Rules

Each metric is scored from 0 to 100 against its target.

- CSAT, first-response compliance and QA score: 100 when the metric meets its target. Below target, the metric loses 5 points for each percentage point it is short, with a floor of 0.
- Productivity: 100 when the agent is at or above the team median. Below the median, it loses 2 points for each percentage point under, with a floor of 0.

The overall score is the weighted average of the four metric scores, using the weights in the table above.

One gate applies on top of the weighted average. If any P0 ticket received its first response more than 20 minutes after creation, the agent's overall score for the month is capped at 70, whatever the weighted average says. The cap exists because a P0 is a production outage for all users and the response target is short on purpose. The cap is recorded on the report with the ticket code, so the agent can see exactly why their score is capped.

## Rating Bands

The overall score maps to four bands.

- 90 and above: exceeds. The agent is eligible for the top rating in the annual review.
- 75 to 89: meets.
- 60 to 74: needs development. The support manager writes an improvement plan, and the plan is reviewed after 60 days.
- Below 60: at risk. The agent has a review with the VP Customer Support. If the score stays below 60 for two consecutive months, the agent moves into a Performance Improvement Plan under the Performance Review Policy. A plan lasts 60 days with a checkpoint at 30 days.

Bands are checked across the team every quarter. The support manager compares the scores with the calibration outcomes to catch drift in how the scoring is applied.

## Reporting and Use

Each support manager receives the monthly scorecard for their own team. A team-level summary, with no individual names, goes to the VP Customer Support and to operations leadership.

Individual scorecards are discussed in the quarterly check-in with the agent.

The scorecard is not used for a disciplinary decision on its own. A score below 60 for two consecutive months is what starts the formal process.

Manual adjustments to a score need a note on the report that says what changed and why.

## Data Sources

CSAT comes from the post-closure survey in Helm, the Brightwell support portal. First-response and productivity figures come from Helm ticket timestamps. The clock rules are the ones in the Support SLA Policy: business hours apply to P2 and P3 tickets, and P0 and P1 tickets run around the clock.

The QA score comes from the review forms kept with each sampled ticket. Knowledge base contributions come from the knowledge base editor, which records each article an agent published or substantially updated.

Scorecard data is kept for two years. The monthly reports are also part of the evidence for the SOC 2 Type II audit, which samples support controls during its August and September audit window.

## Related Policies

The Support SLA Policy sets the response and resolution targets that the scorecard measures. The Ticket Handling and Priority Policy sets the ticket rules and the weekly QA sample. The Knowledge Base Article Guidelines define the knowledge base contribution counted in the monthly review.

The Customer Complaint Escalation Path is separate. Complaints are not scored as tickets. An agent who logs more than three complaints at ESC-2 or higher in a quarter has their CSAT figures reviewed by the support manager before the next check-in.

The Performance Review Policy governs how the scorecard feeds the annual review and how the calibration process works.
