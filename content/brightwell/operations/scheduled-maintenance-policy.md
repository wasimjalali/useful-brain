---
document_id: bw_operations_scheduled_maintenance_policy
title: Scheduled Maintenance Policy
source_name: Brightwell Scheduled Maintenance Policy
source_path: brightwell/operations/scheduled-maintenance-policy.md
department: operations
access_scope: department
allowed_roles: []
allowed_departments: [operations, engineering]
version: "1.3"
effective_date: "2026-03-16"
---
# Scheduled Maintenance Policy

## Purpose

This policy sets the rules for planned maintenance on Brightwell Hub, Brightwell Relay, Brightwell Lantern and the supporting infrastructure. It covers work that needs downtime, or that could affect customers, and that cannot run inside a normal change window.

Operations owns this policy. Engineering carries out the work. Code and configuration changes are governed by the Change Management Policy, which uses its own change windows. This policy covers the separate maintenance window, the notice customers receive and the approval for emergency work.

Every planned maintenance event has a code in the form `MNT-####`. Any change record that goes with it uses a `CHG-####` code.

## The Maintenance Window

The standard maintenance window is **Sundays, 03:00 to 05:00 UTC**. All planned downtime maintenance runs in this window, and no other.

Work that is not downtime maintenance, such as a configuration change or a code release, follows the change windows in the Change Management Policy. Those windows are separate from this one. The two policies cross-reference each other, but neither one replaces the other.

Maintenance cannot be booked outside the window without the COO's approval. Requests for an out-of-window slot must state why the work cannot wait for the next Sunday and what the customer impact would be.

Maintenance that is due on a Sunday that falls on a public holiday in any office country still runs in the window, unless the COO moves it. The Engineering team posts the proposed Sunday on the maintenance calendar at least 14 days in advance.

## Notice to Customers

### Planned maintenance

Planned maintenance that affects customers gets **7 days' notice**. The notice is posted on the status page at `status.brightwell.example` and sent by email to the customer contacts on file. It states:

- the maintenance code, `MNT-####`;
- the date and start time in UTC;
- the expected duration;
- the expected customer impact, such as read-only access or a short outage.

Maintenance that affects one customer's data directly, such as moving that customer's data to a new storage cluster, also needs a note from the customer's account owner at least 5 business days ahead.

If the pre-checks for a planned window fail, the work is cancelled or moved. The status page is updated as soon as the decision is made, and the customer is told the new date. A move goes to the next Sunday window unless the COO approves an earlier one.

### Emergency maintenance

Emergency maintenance is work needed to protect the service. Examples are an imminent hardware failure, a security patch that cannot wait for the next Sunday, or recovery work during an incident.

Emergency maintenance needs approval from the COO. If the COO cannot be reached, the CTO approves it. It is logged with a `CHG-####` code and marked as an emergency.

Customers are told as soon as the work is approved, and at least 2 hours before it starts where that is possible. The status page is updated within 1 hour of approval, and affected customers receive an email with the expected impact and duration.

## Approval Summary

| Maintenance type | Window | Approval | Customer notice |
|---|---|---|---|
| Planned, downtime | Sunday 03:00-05:00 UTC | Engineering lead, then the COO for any change to the window | 7 days, status page and email |
| Planned, customer data | Sunday window | Engineering lead, plus the account owner | 7 days, plus account owner note 5 business days ahead |
| Emergency | Any time | COO, or the CTO if the COO is unavailable | As soon as approved, at least 2 hours where possible |
| Rolling update, no downtime | Change windows (Change Management Policy) | Under the Change Management Policy | None needed beyond the normal release notes |

## Maintenance Types

Planned maintenance falls into three types.

- **Infrastructure:** hardware, network and cloud service work with no effect on data. Examples include a network switch replacement or a load balancer firmware update.
- **Database:** index rebuilds, archive moves and version upgrades. These can cause brief read-only periods. Database work is queued by the database team, and the queue for the month is set on the last Friday of the previous month.
- **Environment:** staging and other non-production work, which does not need a window and can run at any time, plus production-adjacent work such as logging and monitoring changes, which runs in the Sunday window.

Work that can be done without downtime, such as a rolling update, belongs in the change windows instead of this one.

## Emergency Review

An emergency maintenance that runs longer than 2 hours is reviewed by the COO. A post-maintenance review is filed in the change system within 5 business days of the work finishing. The review states the cause, the actual duration, the customer impact and any follow-up actions.

If three emergency maintenances happen in one quarter, the COO and the CTO review the infrastructure backlog. The aim of that review is to find the work that is causing emergencies, so it can be planned instead.

## Maintenance That Causes an Incident

If planned maintenance causes an incident, the incident is handled under the Incident Severity and Escalation Matrix. The maintenance record is linked to the incident record `INC-#####`. The Engineering lead owns the follow-up for any maintenance that causes an incident.

## Records and Reporting

Each maintenance event is recorded in the change system with its `MNT-####` code, the window, the notice sent, the outcome and the post-maintenance review if one was needed. Records are kept for three years in line with the System Log Retention Policy.

Each month the operations team sends the COO a maintenance report. It lists the count of events, total downtime, and any incidents that the maintenance caused. The maintenance calendar is published each quarter. The status page shows upcoming maintenance 7 days ahead, in line with the notice rule above.

The April and October SOC 2 audit windows include the maintenance records and the proof of notice.

## Relationship to Other Policies

- Change Management Policy: governs code and configuration changes, which use their own change windows.
- Business Continuity Policy: the COO can pause all planned maintenance once a disaster is declared.
- Incident Severity and Escalation Matrix: governs any incident caused by maintenance.
- Disaster Recovery Runbook: sets out what happens to maintenance during a failover.
- On-Call Rotation Policy: sets out who is on call during the Sunday window.
