---
document_id: bw_engineering_production_access_requests
title: Production Access Requests
source_name: Brightwell Production Access Requests
source_path: brightwell/engineering/production-access-requests.md
department: engineering
access_scope: public
allowed_roles: []
allowed_departments: []
version: "1.0"
effective_date: "2026-03-16"
---
# Production Access Requests

## Purpose

This guide explains how an engineer gets access to Brightwell production systems, who approves it, how emergency access works and how access is checked over time. It applies to every production system for Hub, Relay, Lantern and Insight, including databases, admin consoles, logs and deployment tools.

The rules come from the Security and Vulnerability Policy. This guide is the step-by-step process for requesting access.

## Who Can Ask

Any employee or approved contractor who needs production access for their job can ask for it. The request must name the system, the level of access and the reason. Access is never granted to a whole group. Each person has an individual request.

## How to Request Access

1. Open a request in the IT portal and choose "Production access".
2. Name the system, the access level (read, change or admin) and the period needed. Standard access can be granted for up to 12 months.
3. Give a one-line business reason. A reason such as "on-call for Relay sync" is enough. A reason such as "to look around" is not.
4. The request goes to your manager for approval.
5. After your manager approves, the system owner approves. The system owner is named on the system's entry in the IT portal.
6. IT grants the access. The grant is recorded with the approvers and the date.

Both approvals are required. A request approved by only one of them is not granted, and IT does not make exceptions.

## Access Levels

| Level | What it allows | Extra requirement |
|---|---|---|
| Read | Viewing production data and logs through approved tools | Manager and system owner approval |
| Change | Making changes through the deployment pipeline or admin tools | Manager and system owner approval, and on-call training |
| Admin | Full control of a system's configuration | Manager and system owner approval, and CISO's team review |

Every privileged account uses multi-factor authentication, and every privileged session is logged as a security event.

## Break-Glass Access

Break-glass access is for an urgent production problem where the normal approval path would delay a fix that matters to customers, such as a SEV-1 incident. It is time-boxed to **8 hours**. It is granted by the on-call engineering director, and the grant is recorded on the incident record (`INC-#####`).

Break-glass access ends automatically after 8 hours. Any work done under it is reviewed by the CISO's team within the next 5 business days. A break-glass grant used for something other than the incident is treated as a security incident.

## Access Reviews

Managers review their team's production access **every quarter**. Each person's access is checked against their current role. Access that is no longer needed is removed, and the removal is recorded. The CISO's team checks that the reviews were completed.

Access is also removed when a person changes role or leaves the company. Termination and offboarding are covered in the Termination and Offboarding Policy.

## Logging

Every production access grant, use and removal is written to the security log. Security logs are kept for 6 years under the System Log Retention Policy. Admin and break-glass sessions are recorded in full. Support engineers who read security logs for a customer are logged in the same way.

## Common Questions

**Can I share an account with a colleague?** No. Shared accounts are not allowed. Each person needs their own request.

**How do I extend access?** Submit a new request for the new period before the old access expires. Access that lapses is removed automatically.

**What if I need access during an incident outside working hours?** The on-call engineer raises a break-glass request through the on-call channel. The on-call engineering director approves it, and the request is then recorded on the incident.

## Related Policies

- Security and Vulnerability Policy: the access control rules this guide applies.
- System Log Retention Policy: how access and security logs are kept.
- Incident Severity and Escalation Matrix: when break-glass access is appropriate.
- On-Call Rotation Policy: how on-call engineers are trained for production work.
- Termination and Offboarding Policy: access removal when someone leaves.
