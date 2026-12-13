---
document_id: bw_engineering_on_call_rotation
title: On-Call Rotation Policy
source_name: Brightwell On-Call Rotation Policy
source_path: brightwell/engineering/on-call-rotation.md
department: engineering
access_scope: public
allowed_roles: []
allowed_departments: []
version: "2.0"
effective_date: "2026-01-12"
---
# On-Call Rotation Policy

## Purpose and Scope

The on-call rotation covers Brightwell's production services outside working hours. On-call engineers respond to SEV-1 and SEV-2 incidents under the Incident Severity and Escalation Matrix, and to P0 and P1 tickets under the Ticket Handling and Priority Policy. Engineering owns the rotation. This policy is public because Support and Operations work with the rotation every day.

The on-call calendar is published in the engineering calendar, so anyone in the company can see who is on call for a given service at a given time. The weekly schedule itself is not repeated in this policy.

## Rotation Structure

Each product team runs its own rotation. Every team has a **primary** and a **secondary** on-call engineer for each week. The primary takes the first page. The secondary takes over when the primary does not acknowledge a page, or when the primary is already working an incident.

The rotation is weekly. The handoff is on **Monday at 10:00 local time** for the team's office. The outgoing engineer briefs the incoming engineer on open incidents, known issues and any changes that are in progress. The handoff is written in the on-call log so that the next engineer can read it without asking.

## Paging and Acknowledgement

On-call engineers must acknowledge a page within **10 minutes**. A page that is not acknowledged is sent to the secondary after 10 minutes. If the secondary does not acknowledge within a further 10 minutes, the page goes to the engineering manager of the owning team. If that still gets no response, it goes to the VP Engineering.

Each on-call engineer must be able to reach a laptop with production access within 30 minutes of a page. An engineer who will be out of reach for a shift must swap with a colleague in the on-call calendar before the shift starts.

## Responding to Incidents

When a page is about a possible incident, the on-call engineer decides the severity using the Incident Severity and Escalation Matrix and opens an `INC-#####` record. For SEV-1 and SEV-2 incidents, the on-call engineer hands command to an incident commander as soon as one is named. The commander role rotates through the on-call engineering managers and directors.

Anyone on call can ask for help from the owning team at any time. Asking for help does not count against the engineer.

## Compensation

On-call engineers receive a stipend of **$400 a week** (€370 in Dublin, CA$540 in Toronto) for each week they are on call, primary or secondary, paid with the normal payroll.

An engineer who has more than **3 overnight pages** in one on-call week gets **1 day off in lieu**. The day is taken within the following month, arranged with the engineering manager. Time spent on an incident outside working hours is recorded on the incident record so the day off can be checked against it.

## Eligibility and Training

Engineers join a rotation after completing the on-call training, which covers incident response, incident communication and the escalation matrix. A new engineer shadows a primary for one week before taking a shift on their own, and their first shift is supervised by an experienced on-call engineer.

The training is refreshed every year. Engineers who work on authentication or billing also complete the extra security module described in the Security and Vulnerability Policy.

## Swaps and Leave

Shift swaps are made in the on-call calendar and need approval from the engineering manager. A swap must keep the rule that no engineer is primary in two weeks in a row. Annual leave is booked under the Leave and Time Off Policy, and an engineer on leave during their shift must arrange cover before the shift.

## Metrics and Review

The engineering manager reviews these measures each month:

- Time from page to acknowledgement. The target is 95% of pages acknowledged within 10 minutes.
- Number of incidents per week, by severity.
- Number of overnight pages per engineer.
- Stipend spend against the engineering budget.

Missed pages are discussed at the weekly engineering meeting. An engineer with repeated missed pages can be moved off the rotation until their manager is satisfied with their readiness.

## Records

The on-call log and the calendar are kept for three years, under the operational records rule in the System Log Retention Policy.

## Related Policies

- Incident Severity and Escalation Matrix: severity levels, response targets and the incident commander role.
- Ticket Handling and Priority Policy: how P0 and P1 tickets reach the rotation.
- Security and Vulnerability Policy: the access and security rules that on-call engineers follow.
- Leave and Time Off Policy: how leave is approved.
- System Log Retention Policy: how the on-call log is kept.
