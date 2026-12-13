---
document_id: bw_support_ticket_priority_policy
title: Ticket Handling and Priority Policy
source_name: Brightwell Ticket Handling and Priority Policy
source_path: brightwell/support/ticket-priority-policy.md
department: support
access_scope: public
allowed_roles: []
allowed_departments: []
version: "2.2"
effective_date: "2026-02-09"
---
# Ticket Handling and Priority Policy

## Ticket Lifecycle

Every customer request that needs work becomes a ticket in Helm, the Brightwell support portal. Tickets come in from email, chat, the Helm portal and, for Hub Enterprise customers, phone. Each ticket gets a code in the format `SUP-######`, and the code stays with the ticket from start to close.

The lifecycle has five stages: triage, assignment, work, customer confirmation and closure. Triage must happen inside the first response target in the Support SLA Policy. At triage, the agent sets the ticket's priority (P0 to P3), its product area (Hub, Relay, Lantern or Insight) and its type (question, bug, request or incident).

If a priority is wrong, the support manager corrects it within one business day of finding the error. The SLA clock keeps running from the original creation time, not from the time of the correction.

## Priority Definitions

- **P0** is a production outage for all users, with no workaround.
- **P1** is a major feature broken with no workaround.
- **P2** is partial impact: a feature is degraded for some users, or a workaround exists. A security or data question that needs investigation is also a P2.
- **P3** is a question, a how-to, a feature request or a cosmetic issue.

Priority follows the customer's impact. The customer's tone and the size of the contract do not set the priority. Enterprise customers, meaning those with an annual value above $100,000, get an automatic review of any P2 within one business day, so that a P2 that should be a P1 is caught early.

When an agent is unsure, they assign the higher priority, and the support manager reclassifies if needed. A ticket that is set too high costs a little more effort. A ticket that is set too low can cost a customer a day of outage.

## Assignment and Ownership

A P0 is assigned to the on-call support engineer within 15 minutes. A P1 is assigned in the same way. The support manager is copied on every P0 and P1 automatically.

A P2 is assigned to the next available agent with the right product specialty. A P3 is assigned by the queue rotation.

The assigned agent owns the ticket from start to finish. The owner does the work, keeps the customer informed and closes the ticket. Each change of owner is logged on the ticket. A ticket may change owner no more than twice without the support manager reviewing why.

A ticket that needs engineering is transferred with a handover note that states the problem, the steps already taken and the customer's impact. The support clock keeps running while engineering works. The engineering work follows the bug process in the Software Development Lifecycle.

## Status Rules

A ticket has six statuses: new, in progress, waiting on customer, waiting on engineering, resolved and closed.

- **Waiting on customer** pauses the SLA clock. It is used only when the agent has asked the customer a question that blocks progress.
- **Waiting on engineering** does not pause the clock.
- A ticket that stays in waiting on customer for 7 days is closed automatically. The customer gets a notice before closure.
- A **resolved** ticket is closed once the customer confirms, or after 5 business days with no objection.

A customer can reopen a closed ticket within 7 days of closure. The reopened ticket keeps its original code and its original SLA position, so the reopen does not reset the clock.

## Communication Standards

The first response on any ticket includes the ticket code, the priority, the next step, the expected time of that step and a named owner. Messages are written in plain language with no internal jargon.

Updates are sent on a fixed schedule. A P0 gets an update at every status change and at least one update every 4 hours until it is resolved. A P1 gets an update at every status change. A P2 gets an update every 2 business days. A P3 gets an update every 5 business days.

Customers who ask for a manager are routed to the Customer Complaint Escalation Path. The ticket stays open, and the complaint is logged separately at ESC-1.

## Bugs and Feature Requests

A bug found in a ticket is logged in the engineering tracker with a link back to the ticket. The priority of the bug follows the ticket priority:

- A P0 or P1 ticket opens a SEV-1 or SEV-2 incident under the Incident Severity and Escalation Matrix.
- A P2 bug becomes an engineering bug with a target fix in the next release or the one after.
- A P3 bug is triaged in the next sprint.

A feature request is logged as a request, not a bug. Product reviews requests each quarter. A bug fix is not the same as a resolved ticket. The ticket resolves only when the customer confirms that the fix works.

## Quality and Audit

Each week the support manager samples 10% of closed tickets and scores each one against this policy. The check covers classification accuracy, the quality of communication and the closure rules. The results feed the QA score in the Agent Performance Scorecard.

Ticket data is kept under the Data Retention Policy as a customer relationship record, for seven years. The SOC 2 Type II audit tests the ticket handling controls, and the audit window runs in August and September.

Ticket volume and classification trends are reported to the VP Customer Support each month. They also feed the support staffing plan that goes into the annual budget.

## Related Policies

The Support SLA Policy sets the response and resolution targets for each priority. The Support Channels and Hours policy sets the channels and staffed hours that the tickets arrive through. The Incident Severity and Escalation Matrix covers the engineering response to incidents. The Customer Complaint Escalation Path covers complaints, and the Data Subject Request Process covers privacy requests. The Knowledge Base Article Guidelines govern any knowledge base article linked in a ticket.
