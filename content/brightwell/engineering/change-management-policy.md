---
document_id: bw_engineering_change_management_policy
title: Change Management Policy
source_name: Brightwell Change Management Policy
source_path: brightwell/engineering/change-management-policy.md
department: engineering
access_scope: public
allowed_roles: []
allowed_departments: []
version: "3.0"
effective_date: "2026-01-05"
---
# Change Management Policy

## Purpose and Scope

This policy governs every change to Brightwell's production environment. That includes code deployments, configuration changes, infrastructure changes and customer-facing changes such as feature rollouts and customer go-lives. Engineering owns the policy. It is public to the company because every department plans work around the change windows.

Every change has a record in the change system with a code in the format `CHG-####`. A change without a code is not valid and must not run in production. The Code Deployment Policy covers the technical rules for deploying code. This policy covers the process, the windows and the approvals.

## Change Types

There are three change types.

| Type | What it covers | Who approves |
|---|---|---|
| Standard | Pre-approved, routine work with no customer impact, such as a dependency patch that passes all tests | The owning engineering manager |
| Normal | Planned changes with customer impact, such as a new Hub feature or a Relay connector upgrade | Change Advisory Board |
| Emergency | A fix for a SEV-1 or SEV-2 incident, or a critical security patch | On-call engineering director, ratified by the CAB chair |

A change is normal unless it meets the standard criteria. When someone is unsure, they classify it as normal and the CAB decides.

## Change Windows

Normal changes run in the change window: **Wednesday and Thursday, 15:00 to 18:00 UTC**. Standard changes can run Monday to Thursday under the Code Deployment Policy, without waiting for the window. Emergency changes can run at any time.

Planned downtime is not a change window item. It follows the Scheduled Maintenance Policy, which uses Sunday 03:00 to 05:00 UTC and requires 7 days' notice to customers when the work affects them.

## Change Freeze

No production change runs during the annual freeze, from **December 15 to January 4**. The freeze also covers the **5 business days before each quarter end**. During a freeze, only emergency changes can run, and each one needs the approvals in the Emergency Changes section below.

The change pipeline checks the freeze calendar before it deploys. A change that falls in a freeze is rejected unless it carries an emergency approval. Teams plan their year so that feature work lands before December 15.

## Change Advisory Board

The Change Advisory Board (CAB) reviews every normal change. It meets on **Mondays at 16:00 UTC**. Each normal change is presented with its risk assessment, its rollback plan and its owner. The CAB approves the change, sends it back for more information or rejects it.

The CAB is chaired by the CTO's delegate, who is named in the CAB calendar. Members include an engineering manager, a representative from Support, a representative from Operations and a representative from Information Security. The chair decides when the CAB needs an extra session. Standard changes do not go to the CAB.

## Emergency Changes

An emergency change is approved first and documented after. The on-call engineering director approves the emergency and the change is deployed under the Code Deployment Policy's emergency rules. The CAB chair ratifies the change within **2 business days**. If the CAB chair does not ratify it, the change is reviewed at the next CAB meeting and the outcome is recorded.

A good example is the Hub 9.2.2 fix in July 2026. A scheduling-calendar timezone bug needed a fix outside the normal window. The on-call engineering director approved it as **CHG-5812**, it shipped in Hub 9.2.2, and the CAB chair ratified it within two business days. The record shows the emergency approval, the ratification and the outcome.

Emergency changes still go through the deployment pipeline. Skipping the pipeline is not an emergency option.

## Change Requests

A change request includes:

- A description of the change and the reason for it.
- The change type and the target window.
- A risk assessment, including the customers and services affected.
- A rollback plan that can be carried out within the Code Deployment Policy's rollback target.
- The name of the owner who will run the change and watch it.

A change that fails or has to be rolled back is recorded with its outcome. The owning team reviews the failure within **5 business days**, and the review is filed on the change record.

## Change Records

Each change record holds its `CHG-####` code, its type, its window, its approvals, its outcome and any linked incident (`INC-#####`). Records are kept for three years. The April and October SOC 2 audit windows use change records as evidence, so incomplete records cause audit findings.

Engineering prepares a monthly change report with counts by type, the exception rate and the failure rate. The report goes to the CTO and is reviewed at the weekly engineering meeting. A failure rate above **5%** in a month triggers a process review.

The change system is the only record of planned work. A change that is discussed in chat but never logged is treated as not planned, and the CTO is told about any unplanned production work.

## Targets

Across all production changes, the change failure rate should stay under **12%**, and the time to restore service after a failed change should stay under **1 hour**. Both targets are reported in the monthly change report.

## Related Policies

- Code Deployment Policy: the technical rules for deployments inside these windows.
- Scheduled Maintenance Policy: downtime work that runs in its own window.
- Incident Severity and Escalation Matrix: the severities that allow an emergency change.
- Security and Vulnerability Policy: the patch schedule that emergency security changes implement.
- Business Continuity Policy: what happens when a change causes an incident that affects availability.
- Software Development Lifecycle: the release process that feeds normal changes.
