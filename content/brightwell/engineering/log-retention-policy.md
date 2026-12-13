---
document_id: bw_engineering_log_retention_policy
title: System Log Retention Policy
source_name: Brightwell System Log Retention Policy
source_path: brightwell/engineering/log-retention-policy.md
department: engineering
access_scope: department
allowed_roles: []
allowed_departments: [engineering]
version: "2.0"
effective_date: "2026-01-15"
---
# System Log Retention Policy

## Purpose and Scope

This policy sets how long Brightwell keeps system logs. It covers application logs, access logs, debug logs and security logs from Brightwell Hub, Relay, Lantern and Insight, and from internal systems. Engineering owns the policy, and questions go to the CTO's office.

The Data Retention Policy covers business records such as contracts, invoices, HR records and customer data. It is owned by Legal. Where a record and its log are both kept, the longer period applies to the record and the log keeps the period for its own tier.

Logs that contain personal data, such as an email address in a log line, are subject to the Privacy Policy while they exist. Data subject requests do not return raw log lines.

## Retention Schedule

Logs are kept in four classes.

| Log class | What it holds | Kept for |
|---|---|---|
| Application logs | Service and job output from production and staging | 30 days |
| Debug logs | Verbose output used for troubleshooting | 7 days |
| Access logs | Requests to Brightwell services | 1 year |
| Security logs | Authentication events, admin actions, audit trails | 6 years |

Development environments keep their logs for 30 days. Logs are deleted by the retention job when they reach the end of their period. The job runs every day and records each deletion.

Security logs are kept for longer because they support investigations, customer questions and the SOC 2 evidence. Brightwell's 6-year period for security logs is a separate rule from the periods for business records in the Data Retention Policy.

## What Counts as a Security Log

Security logs are:

- Authentication events, both successful and failed.
- Admin actions and permission changes.
- Data export events.
- Creation and revocation of API keys.
- Break-glass access events under the Production Access Requests guide.
- Incident records, which include the `INC-#####` timeline.

When a log could be security-related, engineering classifies it as a security log. Keeping an extra log costs little, and a missing audit trail is expensive. Each log source is classified when it is set up, the classification is reviewed each year, and the classification list is approved by the CISO. Changes to the list are logged as changes.

## Access to Logs

Access is role-based. Engineers, Support engineers working a customer incident and the on-call rotation can read application and access logs. Security logs are limited to the CISO's team, the CTO and engineering managers. A Support engineer can read security logs only for the customer they are working on, and each read is recorded.

Logs must not be copied to personal devices. Any bulk export of security logs needs the CISO's approval. Access is granted through the access request process in the Security and Vulnerability Policy, reviewed each quarter and removed when a role changes or a person leaves. Every read of a security log is itself logged.

## Deletion and Backups

The retention job removes application logs older than 30 days, debug logs older than 7 days, access logs older than 1 year and security logs older than 6 years. Each deletion run is recorded.

Backups that hold logs expire on the backup schedule, so a log can remain in a backup for up to **30 days** after it is removed from production. This delay is accepted and written down. Security logs are backed up on the same schedule as the rest of production data, and they are never excluded from backups. Backup recovery targets are in the Business Continuity Policy.

Each month the engineering manager checks that the deletions ran. The check is recorded and kept as SOC 2 evidence.

## Legal Holds

When Legal issues a litigation hold, the logs it covers are exempt from deletion until the hold is lifted. The hold is recorded with its HLD code and the logs it covers. The retention job skips held logs and logs the skip.

## Related Policies

- Data Retention Policy: periods for business records, including customer data.
- Privacy Policy: personal data found in logs.
- Incident Severity and Escalation Matrix: incident records, which feed the security log class.
- Security and Vulnerability Policy: log access controls and the access request process.
- Business Continuity Policy: backup and recovery targets.
- Production Access Requests: break-glass access that is logged as a security event.
