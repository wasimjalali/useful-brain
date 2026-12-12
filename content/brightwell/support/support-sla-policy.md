---
document_id: bw_support_support_sla_policy
title: Support SLA Policy
source_name: Brightwell Support SLA Policy
source_path: brightwell/support/support-sla-policy.md
department: support
access_scope: public
allowed_roles: []
allowed_departments: []
version: "3.3"
effective_date: "2026-03-16"
---
# Support SLA Policy

## Overview

This policy sets the service level agreement (SLA) targets for customer support at Brightwell. It covers how quickly support responds to a ticket and how quickly the ticket is resolved. The SLA applies to Hub, Relay, Lantern and Insight customers on paid plans.

The priority levels in this policy, P0 to P3, are ticket priorities. They are set by the Ticket Handling and Priority Policy from the customer's impact. They are a different thing from incident severities, SEV-1 to SEV-4, which engineering sets in the Incident Severity and Escalation Matrix for system incidents. A P0 ticket and a SEV-1 incident often happen together, and each follows its own clock.

The VP Customer Support, Grace Abernathy, owns this policy. The targets are reviewed each quarter.

## Response and Resolution Targets

| Priority | First response | Resolution |
|---|---|---|
| P0 | 20 minutes | 4 hours |
| P1 | 2 hours | 1 business day |
| P2 | 8 business hours | 5 business days |
| P3 | 2 business days | Next release |

First response means a reply from a support agent, not an automatic acknowledgement. Resolution means the customer has confirmed the issue is resolved, or, for P0 and P1, that the fix has been deployed and the customer has been told.

The clock stops while the support team is waiting on information that only the customer can give. It starts again when the customer replies. Ticket status is set to waiting on customer while the clock is stopped, and the Ticket Handling and Priority Policy explains when that status can be used.

Business hours are defined in the Support Channels and Hours policy. P0 and P1 targets run around the clock. P2 and P3 targets run in business hours only.

## P0 Tickets

A P0 ticket is a production outage for all users, with no workaround. A P0 has a first response target of 20 minutes and a resolution target of 4 hours, around the clock.

When a P0 is opened, it is assigned to the on-call support engineer within 15 minutes, and the support manager is copied automatically. The ticket also opens a SEV-1 or SEV-2 incident when the outage meets the severity definitions in the Incident Severity and Escalation Matrix. Engineering sets the severity. The support clock and the incident response run in parallel, and neither waits for the other.

A P0 that misses its first response target is escalated to the support manager at once. The customer is told about the delay and given a new committed time for the next reply.

## P1 Tickets

A P1 ticket is a major feature broken with no workaround. A P1 has a first response target of 2 hours and a resolution target of 1 business day, around the clock. A P1 that misses its response target is escalated to the support manager in the same way as a P0.

## P2 Tickets

A P2 ticket is a partial impact, or a feature that works through a workaround. A P2 has a first response target of 8 business hours and a resolution target of 5 business days. P2 tickets run in business hours.

A P2 can be reclassified as a P1 when the impact grows. The reclassification is recorded on the ticket, and the clock is kept from the original creation time.

## P3 Tickets

A P3 ticket is a question, a how-to request or a cosmetic issue. A P3 has a first response target of 2 business days and a resolution target of the next release. A P3 that turns out to be a bug is reclassified as P2 and handled under the engineering bug process in the Software Development Lifecycle.

Support agents cannot close a P2 or P3 ticket without the customer's confirmation. The only exception is a ticket where the customer has not replied after three follow-ups over 10 business days. Such a ticket is closed as closed-no-response and the reason is recorded.

## SLA Credits

SLA credits are available to every customer on a paid plan who misses a response target. A missed P0 or P1 response target earns a credit of 5% of the monthly fee, for each missed target. Credits are capped at 25% of the monthly fee in any one month.

Customers must request a credit within 30 days of the missed target. The support manager approves each credit. The agent who worked the ticket does not approve their own credit.

Missed resolution targets do not earn a credit under this table. A customer who asks for more than the table gives is handled as a goodwill request under the Customer Complaint Escalation Path. Goodwill is not a refund and does not change the Customer Refund Policy.

## Reporting

SLA performance is measured each week and reported each month. The monthly report goes to the VP Customer Support and to operations leadership. It shows first response and resolution results for each priority, by region.

Any month in which P0 or P1 first response targets are missed on a regular basis is reviewed by the support manager and the VP Customer Support together, and the review notes go into the monthly report.

SLA data feeds the Agent Performance Scorecard. The monthly SLA reports are also evidence for the SOC 2 Type II audit, which covers support controls during its August and September window.

## Related Policies

The Ticket Handling and Priority Policy explains how tickets are classified and assigned. The Support Channels and Hours policy sets the channels, the staffed hours and the business hours that the clocks use. The Incident Severity and Escalation Matrix covers the engineering response that runs alongside a P0 or P1. The Customer Complaint Escalation Path covers complaints, which have their own response times and are logged with ESC levels. The Data Subject Request Process runs on a separate 30-day window that does not change with ticket priority.
