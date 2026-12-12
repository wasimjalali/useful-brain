---
document_id: bw_operations_business_continuity_policy
title: Business Continuity Policy
source_name: Brightwell Business Continuity Policy
source_path: brightwell/operations/business-continuity-policy.md
department: operations
access_scope: department
allowed_roles: []
allowed_departments: [operations, engineering, executive]
version: "2.1"
effective_date: "2026-04-01"
---
# Business Continuity Policy

## Purpose and Ownership

This policy explains how Brightwell Software, Inc. keeps serving customers and running its offices when something outside a normal incident goes wrong. Examples include a building that cannot be used, a hosting region that is lost, a critical vendor that fails, or a natural event that affects several teams at once.

Operations owns this policy. Engineering runs the technical recovery, and the executive team makes the declaration decisions. The COO chairs the crisis team and is the first owner for questions about this policy.

This policy sets the recovery targets, the disruption levels and the response structure. It is not the incident process. A single failed service, a bad deploy or a security event is handled under the Incident Severity and Escalation Matrix. This policy applies when the disruption threatens the business itself, or when the recovery steps in the Disaster Recovery Runbook need to start.

## Recovery Targets

Brightwell Hub, the core operations platform, has the following targets:

| Measure | Target | Meaning |
|---|---|---|
| Recovery time objective (RTO) | 4 hours | The longest time Hub may be unavailable to customers after a disaster is declared |
| Recovery point objective (RPO) | 15 minutes | The most recent data that may be lost, measured back from the moment of declaration |

Hub runs in the `us-central` region, with `us-east` as the failover region for US and Canadian customers. EU customer data is hosted in `eu-west` in Dublin and stays in the EU at all times, including during recovery. The Disaster Recovery Runbook describes how each failover is run.

## Disruption Levels

Disruptions are sorted into four levels. The level decides who responds and who is told.

- **D1, contained.** One team, one internal system or one office function is affected, and customers are not affected. The owning team handles it under the normal incident process.
- **D2, office or partial impact.** One office cannot be used, or a customer-facing feature is degraded across a hosting region for several hours. The COO is told within one hour, and the Head of Facilities closes the office if needed.
- **D3, service at risk.** A Hub hosting region is unavailable to customers, or two or more offices cannot be used at the same time. The crisis team is convened by the COO, and the executive team is told the same day.
- **D4, business-wide.** Customers cannot be served across more than one region, or the company cannot operate from any of its offices. The crisis team runs the full response. The COO or the CTO declares the disaster, and the CEO is informed at once.

A disruption moves up a level when the level's conditions are met, not when someone is worried about it. Every declaration is logged in the incident channel against the relevant INC-##### record, with the time it was made and the reason for it.

## Declaration and Authority

Only the COO or the CTO can declare a disaster for Hub. If both are unreachable for 30 minutes, the VP Engineering may declare it. The Disaster Recovery Runbook also allows a provisional declaration by the on-call lead when none of these three can be reached. Anyone can raise a D3 or D4 concern to the COO and the CTO directly.

The declaration starts the recovery clock for the RTO and RPO. Until the declaration is posted, no failover actions are taken. The triage steps that come before a declaration are set out in the Disaster Recovery Runbook.

## Response Structure

Each level has a named response.

1. **D1:** the owning team lead runs the response under the incident process.
2. **D2:** the Head of Facilities runs the office response. The engineering lead runs any technical recovery with the CTO.
3. **D3:** the COO chairs the crisis team. The CTO leads technical recovery. The Head of Facilities and the VP Customer Support join for office and customer matters.
4. **D4:** the COO chairs the crisis team and meets with the executive team twice a day until the disruption is stood down. The CEO gives final direction on customer and public communications.

## Office Continuity

Each office has a continuity plan. The plan names the alternate way of working, the people who must be on site for facilities and IT hardware, and the equipment that must be recovered first.

When an office cannot be used, the Head of Facilities declares it closed, and staff work from home under the Hybrid and Remote Work Policy. If the closure runs longer than 10 business days, the crisis team moves the critical on-site roles to the nearest other office. Planned closures, such as public holidays, are listed in the 2027 Office Closure Calendar and do not count as a disruption.

Office continuity plans are reviewed once a year and after any D2, D3 or D4 event.

## Vendor and Data Continuity

Critical vendors are the vendors whose failure would stop customers from being served. They are listed on the vendor dependency list, which is reviewed each year as part of the vendor review in the Purchasing and Vendor Policy. Each critical vendor has a written failover plan, and those plans are tested in the continuity exercises.

Customer data continuity depends on the Hub backup schedule, the failover region and the data restoration checks in the Disaster Recovery Runbook. Backup and restore records are kept under the System Log Retention Policy.

## Communications

Customers are told through the status page at `status.brightwell.example` and by email for any event that affects service. Staff are told through email, the company messaging channel and phone calls from the emergency contact list.

Public statements about a disaster are approved by the CEO.

## Exercises and Review

Continuity exercises are run twice a year, in April and October, and each one produces a written report for the COO and the CTO. Findings are tracked under the Change Management Policy.

This policy is reviewed each January, together with the Disaster Recovery Runbook and the vendor dependency list.

## Costs and Insurance

Business continuity insurance covers business interruption and asset protection. Costs of a D2, D3 or D4 response are tracked against the incident record and reported to the CFO.

## Related Policies

- Disaster Recovery Runbook: the step-by-step failover for Hub.
- Incident Severity and Escalation Matrix: the process for incidents that stay below a disaster.
- Scheduled Maintenance Policy: how planned work is paused during a disaster.
- Purchasing and Vendor Policy: the vendor review that keeps the critical vendor list current.
