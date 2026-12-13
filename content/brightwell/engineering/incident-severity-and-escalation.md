---
document_id: bw_engineering_incident_severity_and_escalation
title: Incident Severity and Escalation Matrix
source_name: Brightwell Incident Severity and Escalation Matrix
source_path: brightwell/engineering/incident-severity-and-escalation.md
department: engineering
access_scope: department
allowed_roles: []
allowed_departments: [engineering, support, operations]
version: "2.0"
effective_date: "2026-04-01"
---
# Incident Severity and Escalation Matrix

## Overview

This matrix sets how Brightwell responds to technical incidents: outages, data loss, security events and serious degradation in Brightwell Hub, Relay, Lantern and Insight. Engineering owns it. Support and Operations read it because they are on the response teams.

Incident severities run from SEV-1 to SEV-4. They are not the same as the other scales used at Brightwell:

- **Ticket priorities (P0 to P3)** are set by Support under the Ticket Handling and Priority Policy. A P0 ticket can open an incident, but the incident severity is decided by the on-call engineer using this matrix.
- **Complaint levels (ESC-1 to ESC-4)** are set under the Customer Complaint Escalation Path.

Incidents are recorded with a code in the format `INC-#####`. The code is used in every update, in the status page and in the postmortem.

## SEV-1: Critical Incident

A SEV-1 is an outage that affects all or most customers, confirmed data loss, or a confirmed security breach with impact.

- **Response:** the on-call engineer responds within **10 minutes**, at any hour.
- **Incident commander:** one is named at once. The commander runs the response and owns the timeline.
- **Notifications:** the CTO and the CISO are notified within **30 minutes** of the declaration.
- **Customer updates:** the status page is updated every **30 minutes** until the incident is resolved.
- **Postmortem:** required within **5 business days**.

## SEV-2: Major Incident

A SEV-2 is a major feature that is down for many customers, with no workaround. A suspected security incident that is still under investigation is also a SEV-2.

- **Response:** the on-call engineer responds within **30 minutes**.
- **Incident commander:** named when the incident is declared at SEV-2 or above.
- **Notifications:** the CTO is told. The CISO is told for any security-related SEV-2.
- **Customer updates:** the status page is updated **hourly**.
- **Postmortem:** required within **5 business days**, the same as a SEV-1.

A SEV-2 that is still open after 4 hours is reviewed by the VP Engineering, who decides whether it needs the SEV-1 process.

## SEV-3: Minor Incident

A SEV-3 is a partial feature problem, slow performance for a subset of users, or a data problem that has a workaround.

- **Response:** within **4 business hours**.
- **Ownership:** the on-call engineer owns it. No commander is named.
- **Customer updates:** a status page note only if customers can see the problem.
- **Postmortem:** not required. The fix is recorded as a change (`CHG-####`).

A SEV-3 that affects a customer whose complaint is at ESC-3 or above is reviewed with the VP Customer Support, so the customer response is coordinated.

## SEV-4: Cosmetic or Minor Issue

A SEV-4 is a cosmetic defect, a minor bug with a workaround, or an internal problem with no customer impact.

- **Response:** the work is scheduled into the next sprint under the Software Development Lifecycle.
- **Ownership:** the bug tracker entry is the record. No commander and no customer notice.
- **Counting:** SEV-4 issues do not count as incidents in the monthly incident report but do count in the bug metrics.

## Choosing the Severity

The on-call engineer chooses the severity. When in doubt, they choose the higher severity and downgrade later if the facts allow. The CTO can change the severity of an incident at any time and records the change on the incident record.

## Roles

- **On-call engineer:** responds first, sets the initial severity and opens the incident record.
- **Incident commander:** runs the response for SEV-1 and SEV-2 and can call in engineers from any team. The commander role rotates through the On-Call Rotation Policy.
- **CTO (Daniel Okafor):** escalation owner for SEV-1 and SEV-2, and decides any reclassification.
- **CISO (Hannah Brandt):** escalation owner for security incidents, and leads the response under the Security and Vulnerability Policy.
- **VP Engineering (Ravi Menon):** the final step of the escalation chain when the CTO and the CISO cannot be reached.
- **VP Customer Support:** coordinates customer communication for incidents that affect named customers.

## Communication Rules

All incident messages quote the `INC-#####` code, the severity, the impact and the time of the next update. Internal updates go to the incident channel. Only the incident commander, or a communication owner the commander names, posts customer-facing updates. Support agents send customers to the status page and do not give their own estimates.

Status page wording follows the Status Page Guidelines. Customer-facing messages never include internal error codes unless the Hub Error Code Reference lists them for customers.

## Postmortems

A postmortem covers the timeline, the impact, the root cause, what went well, what went badly and the action items. Each action item has an owner and a due date. Postmortems for SEV-1 and SEV-2 incidents are summarized company-wide, with the technical detail kept internal.

Action items are tracked to closure as changes under the Change Management Policy. An incident with the same root cause twice in six months is escalated to the CTO.

## Related Policies

- Change Management Policy: emergency changes that fix an incident.
- On-Call Rotation Policy: paging, response times and the escalation chain.
- Security and Vulnerability Policy: security incidents and the CISO's role.
- Support SLA Policy and Ticket Handling and Priority Policy: ticket priorities and their response targets.
- Status Page Guidelines: how status page updates are written.
- Business Continuity Policy: what happens when an incident becomes a disruption to the business.
