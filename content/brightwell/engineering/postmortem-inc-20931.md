---
document_id: bw_engineering_postmortem_inc_20931
title: Postmortem: INC-20931 Relay Sync Outage
source_name: Brightwell Postmortem: INC-20931 Relay Sync Outage
source_path: brightwell/engineering/postmortem-inc-20931.md
department: engineering
access_scope: department
allowed_roles: []
allowed_departments: [engineering, support]
version: "1.0"
effective_date: "2026-09-29"
---
# Postmortem: INC-20931 Relay Sync Outage

## Summary

On **September 22, 2026**, Brightwell Relay syncs stalled for **3 hours 12 minutes**. The incident was declared as a **SEV-2** under the Incident Severity and Escalation Matrix. A total of **184 customers** had at least one sync stalled during the window. The root cause was an expired TLS certificate on a message-queue broker. The certificate was not renewed because a scheduled rotation was missed.

No customer data was lost. Syncs that were stalled resumed from their saved position once the certificate was replaced, and no duplicate records were found in the checks run afterwards.

This postmortem is published within 5 business days of the incident, as the rule for SEV-2 incidents requires.

## Impact

- **Product:** Brightwell Relay. Hub and Lantern were not affected directly, but Hub views that depend on Relay data were slower to refresh during the window.
- **Duration:** 3 hours 12 minutes from the first failed sync to the last sync that recovered.
- **Customers:** 184 customers had at least one stalled sync. Most had a single sync job affected, and a small number had several.
- **Support:** Support received a high volume of tickets in the first hour. Most were P2 questions about data freshness. Three customers raised P1 tickets because their downstream reports were blocked.

The status page was updated hourly at SEV-2 level, as the matrix requires, and the final update confirmed recovery.

## Timeline

All times are UTC on September 22, 2026.

| Time | Event |
|---|---|
| 05:58 | Message-queue broker certificate reaches its expiry time. Broker begins refusing new TLS connections. |
| 06:03 | Relay sync workers begin to log repeated handshake failures. Completed syncs stop. No alert fires, because the workers retry on their own. |
| 06:41 | The sync dashboard shows a sharp drop in completed jobs. The on-call engineer for the Relay sync team is paged. |
| 06:49 | On-call engineer acknowledges the page within the 10-minute target and begins triage. |
| 07:05 | The engineer sees the handshake errors and links them to the broker certificate. The incident `INC-20931` is opened as SEV-2. |
| 07:12 | Incident commander named. Status page first update posted. |
| 07:30 | Team confirms the certificate expired. Rotation records show the renewal was scheduled but not run. |
| 07:44 | New certificate is issued and deployed to the first broker node under the canary rules. |
| 08:20 | Certificate is deployed to all broker nodes. Syncs begin to reconnect. |
| 09:15 | Last stalled sync recovers. The stall window closes at 3 hours 12 minutes from 06:03. |
| 09:40 | Backlog of queued sync jobs clears. |
| 10:04 | Incident is resolved. Final status page update posted. |

The gap between the first handshake failure and the page was 38 minutes. That gap is one of the main findings below.

## Root Cause

The broker certificate had a fixed expiry. A renewal job was scheduled to run 30 days before expiry, but the job's credentials had been changed during an unrelated change the previous month, and the job failed silently. Nothing checked whether renewal had happened, so the failure was not noticed until the certificate expired.

When the certificate expired, Relay sync workers could not connect to the broker. They retried, but they did not raise an alert, because the alert only fired on job failures and not on repeated connection retries.

## What Went Well

- The on-call engineer acknowledged within the target and linked the handshake errors to the certificate within 15 minutes of the page.
- The incident commander was named early, and status page updates went out on the required schedule.
- The team used the canary approach for the certificate rollout, so the first broker node was checked before the others were changed.
- Stalled syncs resumed from their saved positions, which avoided a full re-sync for any customer.

## What Went Poorly

- The renewal job failed silently for about 30 days before expiry.
- The sync workers retried for about 38 minutes before anyone was paged. No alert covered repeated connection failures.
- The team did not have a runbook step that checked certificate expiry across all brokers in one place.

## Action Items

| # | Action | Owner | Due |
|---|---|---|---|
| 1 | Add an alert that fires when a broker certificate is within 14 days of expiry and the renewal job has not completed | Platform engineering lead | October 16, 2026 |
| 2 | Make the renewal job fail loudly, with a page to the owning team, when its credentials are invalid | Relay engineering manager | October 16, 2026 |
| 3 | Add an alert for sustained handshake failures between sync workers and any broker | Relay engineering manager | October 23, 2026 |
| 4 | Move certificate renewals for all broker nodes to one inventory, reviewed each month | Platform engineering lead | November 13, 2026 |
| 5 | Review the change checklist so any change to job credentials also checks the jobs that use them | VP Engineering | November 13, 2026 |
| 6 | Add the broker certificate check to the Relay Sync Troubleshooting Runbook | Support engineering lead | October 30, 2026 |

Each action is tracked as a change under the Change Management Policy. Progress is reviewed at the weekly engineering meeting until all six are closed.

## Follow-Up

The CTO reviewed this postmortem and approved the action items. The incident record, the timeline and the change records are kept under the System Log Retention Policy, and the security-related parts are kept for 6 years because the incident involved an authentication-related control.
