---
document_id: bw_engineering_code_deployment_policy
title: Code Deployment Policy
source_name: Brightwell Code Deployment Policy
source_path: brightwell/engineering/code-deployment-policy.md
department: engineering
access_scope: role
allowed_roles: [manager, director]
allowed_departments: []
version: "3.0"
effective_date: "2026-02-02"
---
# Code Deployment Policy

## Purpose and Audience

This policy sets how code reaches production at Brightwell. It is written for engineering managers and directors, who approve deployments, and for engineers who run them. The CTO owns the policy. The Change Management Policy covers the change process around it: windows, freezes and the Change Advisory Board. Every deployment is recorded against a `CHG-####` change code.

Questions about deployments go to the engineering manager of the owning team.

## Deployment Pipeline

All production deployments run through the CI/CD pipeline. No one deploys to production by hand. The pipeline builds from the main branch, runs the full test suite, runs dependency scans and produces a signed build artifact with a build number.

Each deployment needs approval from the engineering manager of the owning team. The approval is recorded in the pipeline and cannot be added after the deployment has started. A deployment that touches authentication, billing or data export also needs the second approval from a reviewer in the security group.

The pipeline enforces the rules in this policy. It blocks a normal change outside its change window, it blocks any change during the annual freeze without an emergency approval, and it blocks a deployment that fails the coverage or scan gates.

## Deployment Days

Standard deployments run **Monday to Thursday only**. There are no Friday deployments. A Friday deployment needs the CTO's written approval and is logged as an exception. Normal changes follow the windows in the Change Management Policy, which are Wednesday and Thursday from 15:00 to 18:00 UTC.

Deployments are not started within two hours of the end of a working day for the owning team, so that the people watching the canary are available for the whole rollout.

## Canary Rollout

Every production rollout uses a canary. The stages are:

1. **CI and staging.** The build passes the pipeline and runs in staging for the standard smoke tests.
2. **Canary at 5% for 2 hours.** Five per cent of production traffic goes to the new version. The rollout waits two hours and checks the health signals below.
3. **25% of traffic.** The rollout moves to a quarter of traffic for a further 2 hours.
4. **100% of traffic.** The rollout completes only if every earlier stage stayed healthy.

The health signals are the error rate, p95 latency and request throughput, each compared with the baseline from the previous version.

## Rollback

A rollback is triggered automatically if the error rate rises by more than **1 percentage point** above the baseline at any stage. A manual rollback can be started by the deploying engineer or the on-call engineer at any time.

Every deployment keeps the previous artifact, so a rollback does not need a rebuild. The rollback target is under **1 hour** from the decision to roll back to the moment traffic is back on the previous version. A rollback is logged on the change record with the reason and the time it took.

Database migrations must be backward compatible with the version running before them, so that a rollback does not require a schema change. A migration that is not backward compatible is rejected at review.

## Emergency Deployments

An emergency deployment is a fix for a SEV-1 or SEV-2 incident, or a critical security fix. Emergency deployments can run outside the deployment days and windows. They still go through the pipeline, still need approvals, and still run the canary stages. The on-call engineering director approves the emergency and the CAB chair ratifies it, as set out in the Change Management Policy.

Each emergency deployment has a retrospective filed within **5 business days**. Three emergency deployments from one team in a month trigger a review of that team's testing and review practice by the CTO.

## Metrics and Reviews

Engineering managers review the deployment dashboard every week. It shows deployments by team, canary failures, rollbacks and time to restore. The change failure rate should be under **12%**, and the time to restore under **1 hour**.

Each rollback gets a review within 5 business days. The findings feed back into the Software Development Lifecycle's review process.

## Records and Access

Pipeline logs, approvals and rollback records are kept for three years and form part of the evidence for the April and October SOC 2 audits. Access to deploy is granted through the Production Access Requests process.

Anyone who deploys without the required approvals, or who tries to go around the pipeline, is referred to the review process in the Security and Vulnerability Policy.

## Related Policies

- Change Management Policy: change types, windows, the freeze and the CAB.
- Software Development Lifecycle: the testing and review rules the pipeline enforces.
- Incident Severity and Escalation Matrix: the severities that allow an emergency deployment.
- Security and Vulnerability Policy: the patch schedule for security fixes.
- On-Call Rotation Policy: who is on call and can approve an emergency deployment.
