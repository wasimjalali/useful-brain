---
document_id: bw_engineering_software_development_lifecycle
title: Software Development Lifecycle
source_name: Brightwell Software Development Lifecycle
source_path: brightwell/engineering/software-development-lifecycle.md
department: engineering
access_scope: department
allowed_roles: []
allowed_departments: [engineering]
version: "4.0"
effective_date: "2026-03-09"
---
# Software Development Lifecycle

## Purpose and Scope

This policy describes how Brightwell software is planned, built, reviewed, tested and released. It applies to Brightwell Hub, Relay, Lantern and Insight, and to internal tools. It covers the work before deployment. The Code Deployment Policy covers how code reaches production, and the Change Management Policy covers the change process around it.

Engineering owns this policy. Each team's engineering manager runs it for that team. The document is shared within engineering only, because it includes internal quality targets and review rules.

## Planning and Sprints

Work is planned in **two-week sprints**. Every piece of work has a ticket in the tracker with a size estimate. Work that is too large for a sprint is split before it is planned. Sprint planning is on the first day of the sprint, and each sprint ends with a review and a retrospective.

Features follow the product roadmap. The roadmap is set in **quarterly planning**, and the CTO signs it off. Bugs and incidents are triaged into sprints by the engineering manager. Work that is not in the tracker is not started during a sprint, except for incidents and emergency changes.

The roadmap is confidential under the IP and Confidentiality Policy and is not shared outside engineering without the CTO's approval.

## Development and Code Review

Code is merged to the main branch from short-lived feature branches. Each change is a pull request with a description, a link to its ticket, tests for the changed code and a changelog entry where the change is user-visible.

Every change needs approval from **one engineer**. A change that touches authentication, billing or data export needs **two** approvals, one of them from the security group. No pull request is merged with unresolved review comments.

Reviewers check correctness, test quality, security against the checklist in the Security and Vulnerability Policy, and performance. The target is a first review within one business day. A review that has waited more than two business days is escalated to the engineering manager.

## Testing

New code must have at least **80% test coverage**. The CI pipeline enforces this and blocks a merge that falls below it. Every pull request runs unit tests and integration tests. Public APIs also run the contract tests in the API and Integration Standards.

Authentication, billing and data export have integration tests in addition to unit tests. Changes to hot code paths run performance tests, and the engineering manager reviews the results.

A test that fails intermittently is treated as a bug. It must be fixed or quarantined within one sprint, and every quarantined test is tracked on the team's board.

## Releases

Brightwell Hub ships **minor releases every 8 weeks**. Patch releases ship as needed to fix security problems and serious bugs. Each release has a named release owner, a release notes entry and a rollback plan. Releases follow the change windows in the Change Management Policy and the canary stages in the Code Deployment Policy.

Relay and Lantern ship on their own schedules, agreed in quarterly planning. Relay 5 is planned for Q1 2027. The Hub release history for 2026 is in the Brightwell Hub Release Notes 2026.

A release that rolls back is reviewed within 5 business days. The findings go into the next sprint's planning.

## Quality Metrics

The engineering manager reviews these measures each month:

- Rollback rate. The target is under 5%.
- Canary failure rate. The target is under 5%.
- Number of SEV-2 and higher incidents.
- Open bugs by severity.
- Time to fix for P0 and P1 bugs. Engineering's fix targets follow the Support SLA Policy's resolution targets: 4 hours for P0 and 1 business day for P1.

Metrics go into the monthly engineering report to the CTO and into the SOC 2 audit evidence. A team with two SEV-2 incidents in one quarter gets a process review led by the CTO.

## Related Policies

- Code Deployment Policy: deployment mechanics and approvals.
- Change Management Policy: windows, the freeze and the Change Advisory Board.
- Incident Severity and Escalation Matrix: incidents and postmortems.
- Security and Vulnerability Policy: the security checks in review and the patch schedule.
- API and Integration Standards: rules for API work.
- IP and Confidentiality Policy: ownership and confidentiality of the code.
- System Log Retention Policy: how development and operational logs are kept.
