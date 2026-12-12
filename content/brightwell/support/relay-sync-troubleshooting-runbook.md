---
document_id: bw_support_relay_sync_troubleshooting_runbook
title: Relay Sync Troubleshooting Runbook
source_name: Brightwell Relay Sync Troubleshooting Runbook
source_path: brightwell/support/relay-sync-troubleshooting-runbook.md
department: support
access_scope: department
allowed_roles: []
allowed_departments: [support, engineering]
version: "3.1"
effective_date: "2026-04-27"
---
# Relay Sync Troubleshooting Runbook

## Scope and Purpose

This runbook covers customer reports that a Brightwell Relay sync has stopped moving data, or is moving it far more slowly than the customer expects. Relay is the data integration product, with about 70 connectors and a current major version of 4. A sync copies records from a customer's source system to a destination on a schedule, and it records a checkpoint each time a batch is committed.

The runbook is written for support engineers who are working P1 and P2 tickets. It gives a fixed diagnostic path, from confirming the symptom to deciding whether the problem needs a customer action, a support action, a throughput change or an escalation to engineering.

The runbook does not cover building new syncs, setting up a connector from scratch, changing a source or destination schema, or writing custom transformation code. Those topics belong to the connector setup documentation and the Relay developer reference. If the customer uses custom transformation code, some checks below need an engineering review of that code, and the ticket is transferred to engineering at the point the runbook says so.

## Before You Start

You need four things before you begin.

1. Access to the Helm portal, with the ticket open. The ticket must have a `SUP-######` code, a priority, and a clear description of what the customer is seeing.
2. Read-only access to the customer's Relay tenant dashboard, including the Syncs tab and the Pipeline State panel.
3. Read-only access to the Relay connector logs in the support console. You do not need write access to run this runbook.
4. The first timestamp at which the customer saw the stall, written in 24-hour UTC.

A ticket for a stalled sync needs a P1 or P2 priority. A stall that is blocking all of a customer's syncs, or that is affecting many customers, may be a P0. If the ticket is a P3 question about how a sync works, this runbook does not apply, and the agent should answer from the knowledge base instead.

Do not change any customer configuration without a reference to the ticket. This covers sync parameters, connector credentials, schedules, checkpoint overrides and access rules. Every configuration change is recorded in the ticket with the time, the reason, your name and the approval status before it is submitted. The only exception is pausing or resuming a sync, which does not change configuration. A pause or resume needs the `SUP-######` ticket number in a comment on the ticket thread, and it needs the customer's permission.

## Step 1: Confirm the Symptom

Start by asking the customer exactly what they see. A stalled sync is different from a slow sync, and they need different responses.

A stalled sync has moved no data for longer than its configured batch window. The default batch window for a Relay sync is 15 minutes, and the customer's own sync settings show the window the sync uses. A stalled sync can also be one the customer can see has new source data that never arrived in the destination.

A slow sync is still moving. Its checkpoint advances, but more slowly than the customer expected. A slow sync needs the throughput section in Step 7, not the stall path.

Ask the customer when they last saw data arrive in the destination. Ask them to give the date and time in 24-hour UTC. Where you have access, check the destination directly to confirm the most recent record. Then open the tenant dashboard and compare the sync's last reported activity time with the customer's observation.

- If the dashboard's last activity matches the customer's observation, the sync is stalled. Continue to Step 2.
- If the dashboard shows activity after the customer's report, the sync is running and slow. Go to Step 7.
- If the dashboard and the customer disagree on what the destination holds, check the destination query first, because a filter or a view in the destination can hide new rows.

Record the confirmed symptom, the observed times and the method of confirmation in the ticket before you move on.

## Step 2: Check the Status Page and Known Incidents

Before you dig into one customer's sync, check the status page at `status.brightwell.example` and the open incident list. A stall that affects one customer usually has a cause on that customer's side. A stall that affects many customers on the same region usually has a Brightwell cause.

Look at three things. Is there an open incident for Relay? Is there an open incident for the region the customer's tenant is hosted in? Was there a scheduled maintenance in the last 24 hours?

If the customer's tenant is in us-central or us-east, check the US and Canada notices. If it is in eu-west, check the EU notices. An EU customer's data stays in the EU, so an EU stall is checked against eu-west first.

If there is an open incident that matches the symptom, do not start a separate diagnosis. Tell the customer the incident reference and the time of the next update, link them to the status page, and add a note to the ticket that the sync is covered by the incident. Resume this runbook from Step 3 only when the incident is closed, or when the incident commander asks support to check a specific customer.

If there is no open incident but several tickets report the same stall in the last hour, tell the support duty lead straight away. Several customers stalled at once is a signal that the incident process should start, and it is the duty lead's call to raise it with the incident commander.

## Step 3: Read the Sync State

Open the customer's tenant dashboard, go to the Syncs tab, select the stalled sync by name or ID, and open the Pipeline State panel. Record the status exactly as shown. There are four states.

- **Running**: the sync is active and expecting work. A running sync that has stopped moving is usually waiting on a source or destination response, so check the logs in Step 5 and Step 6.
- **Paused**: the sync has been stopped. Either the customer paused it, or an automatic guard paused it after repeated source errors or after the destination became unreachable.
- **Failed**: the sync stopped because of an error. The error text is in the state panel.
- **Waiting**: the sync is scheduled and has not yet started its next batch. A sync in Waiting for longer than two batch windows is treated as stalled.

For a paused sync, read the pause reason. A manual pause shows the time and the name of the person who paused it. Contact the customer at once to confirm that the pause was intended. Do not resume a manual pause unless the customer gives explicit permission in the ticket. An automatic pause is treated as a fault, and you move to Step 5 or Step 6 depending on the reason shown.

For a failed sync, copy the full error text into the ticket thread without trimming it. The error field is the most useful part of the diagnosis. If the dashboard truncates the error, open the tenant's API response for the sync, and attach the complete response to the ticket. Do not try to fix the cause yet. Your job at this step is to capture the error exactly.

For a waiting sync, record the scheduled start time and the time the last batch was committed. If the scheduled start passed more than two batch windows ago, go to Step 4.

## Reading the Sync Logs

The Relay connector logs are the most detailed record of what a sync did, and they are read-only in the support console. Each log line has a time in UTC, the sync name, the batch number, the stage and a result. The stages run in order: read from source, shape the rows, validate against the destination, write to destination and commit checkpoint.

A healthy sync shows each batch passing through all five stages within the batch window. The line that matters most is the commit line. A batch that reached the write stage but never logged a commit has not moved the checkpoint, and the next batch will not start until the commit is recorded.

Logs are kept for 30 days in the application log, and debug-level detail is kept for 7 days. Ask the customer to tell you the time of the stall as soon as possible, because debug detail for a stall that began more than 7 days ago is gone. Access logs are kept for a year and can show whether the customer's own systems called the Relay API around the same time.

Read the logs in time order, not in the order the dashboard shows them. The dashboard groups lines by sync, and a retry storm on one stage can look like the whole sync has failed when the first failure was earlier, in a different stage. Copy the first failing line and the three lines before it into the ticket. Those four lines usually point to the real cause.

Do not paste whole log exports into the ticket. Customer data sometimes appears in log lines, such as record values in a validation message. Copy the lines you need, remove any customer personal data, and note in the ticket that you have done so. The Data Subject Request Process covers any request that asks for that data.

## Step 4: Check the Checkpoint

The checkpoint is the record that marks how far the sync has got. It is either a source record ID or a source timestamp, depending on the connector. It moves forward each time a batch is committed to the destination.

Open the checkpoint panel in the Syncs tab. Record three things: the checkpoint value, the time it was last moved and the time of the most recent source record the sync has seen. Then compare them.

- If the checkpoint has not moved and the source has newer records, the sync is failing to read or to commit. Go to Step 5 or Step 6.
- If the checkpoint moved recently and the source is up to date, the sync is working, and the customer's concern is about the destination. Check the destination for the last committed batch and compare its row count with the checkpoint's expected count.
- If the checkpoint has moved backwards, stop and escalate to engineering at once. A checkpoint moving backwards can cause duplicate records downstream, and it must be looked at by engineering before anything else changes.

Do not edit a checkpoint. A checkpoint override is a configuration change, and it needs engineering approval and a ticket reference. Support does not make checkpoint changes.

## Step 5: Connector Authentication Failures

Many stalls come from a connector that can no longer sign in to the source or the destination. The error codes for Relay sync problems are in the E4xxx range. A failed sign-in shows up in the logs as an authentication error, and the sync usually moves to Failed or stays in Running with no progress.

Look for these causes in order.

1. **Expired credentials.** Most connectors use a password, a key or a token that the customer issued. A token that has expired needs the customer to issue a new one. Support does not create or rotate credentials on the customer's behalf.
2. **Revoked access.** The customer may have removed the service account, changed its role or turned off an API scope. The source system's own audit log usually shows this. Ask the customer to check it.
3. **Expired certificate.** Where a connector uses a certificate, check the certificate's expiry date. A certificate that expired at the time the stall began is a strong match. Tell the customer which certificate and which date.
4. **Multi-factor prompts.** A source that asks for a second factor each time will fail in a background sync. The customer's administrator needs to set up a service account that the sync can use.

When the cause is a credential or access problem on the customer side, write the finding in the ticket, give the customer the exact steps, and set the ticket to waiting on customer. Do not change the credential in Brightwell's tenant yourself. Credential changes are configuration changes, so they need a ticket reference, and the customer must make them.

When the sign-in works but the logs show repeated retries, record the retry count and the interval. Repeated retries that happen after a successful sign-in are a source-side rate limit, and they belong to Step 7.

## Step 6: Destination and Schema Problems

The destination is the second common cause of a stall. A destination that rejects a batch will hold the sync in place until the batch is accepted, and the logs show the rejection.

Check three things in the destination logs.

- **Schema mismatch.** A destination column that has been renamed, removed or changed to a new type will reject the batch. The error text names the column. Compare the source field and the destination field and write both in the ticket. Changing a destination schema is the customer's decision, and support does not change it.
- **Unique key conflicts.** A batch that tries to insert a row with a key that already exists is rejected. This often follows a manual change in the destination, such as a backfill. Ask the customer whether anyone loaded data by hand in the last 48 hours.
- **Destination unreachable.** A destination that cannot be reached holds the sync. Check the destination's own status page, and ask the customer whether a firewall, DNS or network rule changed near the time the stall began.

Clock skew can also cause silent stalls, especially where the destination uses signed tokens with a short validity window. If the customer's destination clock is more than 10 seconds away from Brightwell's reference time, note the offset in the ticket before you escalate. Do not change the customer's system time. Ask their infrastructure team to correct it, and record their confirmation in the ticket.

When a destination problem is confirmed, tell the customer what needs to change on their side. If the fix is a schema or key change in their destination, the ticket moves to waiting on customer.

## Step 7: Slow Syncs, Source Limits and Throughput

A slow sync is not a stall. It moves, but below the rate the customer expects. There are three usual causes.

First, the source has a rate limit. Many source systems limit how many requests a client can make in a minute. When the sync hits that limit, the logs show a pause followed by a retry. The fix is to reduce the sync's request rate or to move the sync to a window when the source is quieter. The customer's source limit is set by the source provider, not by Brightwell, so the customer must confirm it. Brightwell's own API limit of 600 requests a minute per key is a different limit and does not apply to Relay's connections to the source.

Second, the batch size is too small or too large. A small batch means many round trips. A very large batch can run into the destination's own size limit, and that causes rejections. The current batch size is shown in the sync settings.

Third, backpressure. When the destination is slow to accept rows, the sync slows down to match it. The logs show a backpressure count. A high count points to the destination, not to Relay.

Throughput changes are configuration changes. Any change to batch size, request rate or schedule needs a ticket reference, a written reason and the customer's approval before it is submitted. Support can propose a change in the ticket. The customer or their administrator makes the change, or support makes it with the customer's written approval recorded on the ticket.

Record the before and after figures for every change. Wait for one full batch window after a change before you judge the result. Do not change more than one setting at a time, because you will not be able to tell which one helped.

## Step 8: Region and Data Residency

Each Relay tenant lives in a hosting region. Customers in the United States and Canada are hosted in us-central, with us-east as failover. Customers in the EU are hosted in eu-west, in Dublin, and their data stays in the EU.

Check the tenant's region before you contact the customer about a stall. A problem that appears only in the EU often has a regional cause, and a problem that is limited to one region points to that region's status.

Support does not move a tenant between regions and does not start a failover. Regional failover is run by engineering under the Disaster Recovery Runbook. A disaster is declared by the COO or the CTO, and if both cannot be reached for 30 minutes the VP Engineering makes the call. If you think a region is failing for many customers, that is a question for the support duty lead and the incident process, not for a single ticket.

## Step 9: Escalating to Engineering

Escalate to engineering when any of these is true.

- The checkpoint moved backwards, as described in Step 4.
- The error text is not one of the causes described in Steps 5 to 7.
- The customer's tenant is healthy on every check, but the stall continues after the customer has made every change asked for.
- The sync uses custom transformation or validation code, and the stall is inside that code.
- Several customers in the same region show the same stall within one hour.

To escalate, transfer the ticket to the engineering queue with a handover note. The note should state the customer, the tenant region, the sync name, the sync state, the checkpoint values and times, the full error text, the steps already taken and the customer's impact. Set the ticket to waiting on engineering. The support clock keeps running while engineering works, and the agent keeps the customer updated.

Severity is set by engineering under the Incident Severity and Escalation Matrix. If engineering declares a SEV-1, which is an outage for all or most customers, the response target is 10 minutes and the incident commander takes over the status page updates. If engineering declares a SEV-2, which is a major feature down for many customers, the response target is 30 minutes and updates are hourly. The support duty lead keeps the customer-facing side coordinated during the incident.

For a P0 that is also a production incident, the ticket keeps its 20-minute first response target, and the agent acknowledges the customer while engineering works.

## Step 10: Communicating With the Customer

Tell the customer what you have found, what you are doing next and when they will hear from you. Do not wait until you have a full answer before you send an update. For a P1, send an update at every change in status. For a P2, an update is due every 2 business days, and it is sent within the same time frame set by the Ticket Handling and Priority Policy.

Avoid guessing a cause in writing until it is confirmed. Give the customer the facts that are known, the next step and the time of the next update.

If the customer asks for compensation for the stall, treat it as a goodwill request under the Customer Complaint Escalation Path. Do not promise a credit in the ticket. A missed P0 or P1 response target can earn an SLA credit under the Support SLA Policy, and the support manager approves it.

## Step 11: Closing the Ticket

A sync is resolved when it is moving again at the rate the customer expects and the customer has confirmed it. Ask the customer to watch the destination for one full batch window before they confirm. Do not close on the strength of the dashboard alone.

When the ticket closes, record the cause, the steps taken, the configuration changes made with their ticket references, and any open follow-up. If engineering found a defect, link the engineering tracker item to the ticket.

If the stall came from an incident, the postmortem is published within 5 business days for a SEV-1 or SEV-2, and the ticket links to it once it is published. Customers affected by a SEV-1 or SEV-2 receive the summary by email at the same time.

## Escalation Quick Reference

| What you see | First action | Where it goes next |
|---|---|---|
| Stall, many customers, same region | Check status page, tell duty lead | Incident process |
| Sync Paused, manual | Confirm with customer | Resume only on written permission |
| Sync Paused, automatic | Read the pause reason | Step 5 or Step 6 |
| Sync Failed with an E4xxx error | Copy the full error text | Step 5 or Step 6 |
| Credential expired or access revoked | Give the customer exact steps | Waiting on customer |
| Schema mismatch in destination | Write both field names in the ticket | Waiting on customer |
| Checkpoint moved backwards | Stop and escalate | Engineering at once |
| Slow sync, source rate limit | Confirm the source limit | Step 7, with customer approval |
| Stall after all changes | Hand over with full notes | Engineering queue |

## Checklist for Every Stall

- The ticket has a `SUP-######` code, a priority and the first timestamp in UTC.
- The status page and open incidents were checked before diagnosis began.
- The sync state, the pause reason or the error text was copied in full.
- The checkpoint values and their times were recorded.
- Every configuration change has a ticket reference, a reason and an approval.
- The customer knows the next step and the time of the next update.
- If the ticket went to engineering, the handover note is complete.

## Related Policies

The Support SLA Policy sets the first response and resolution targets for each priority, and the SLA credit rules. The Ticket Handling and Priority Policy governs how tickets are classified, assigned and updated. The Incident Severity and Escalation Matrix sets the engineering severity levels and response times used in Step 9. The Status Page Guidelines govern the notices customers see during an incident. The Disaster Recovery Runbook covers regional failover, which support does not run. The Change Management Policy governs any change that goes through engineering. The Data Retention Policy governs the logs this runbook reads. The Customer Complaint Escalation Path handles compensation requests that go beyond the SLA table.
