---
document_id: bw_operations_disaster_recovery_runbook
title: Disaster Recovery Runbook
source_name: Brightwell Disaster Recovery Runbook
source_path: brightwell/operations/disaster-recovery-runbook.md
department: operations
access_scope: department
allowed_roles: []
allowed_departments: [operations, engineering, executive]
version: "3.4"
effective_date: "2026-02-16"
---
# Disaster Recovery Runbook

## Purpose and Scope

This runbook is the step-by-step procedure for recovering Brightwell Hub after a disaster. It covers the decision to declare, the failover from the primary hosting region to the standby region, the checks that follow, the messages to customers and staff, the stand-down and the post-event review.

The runbook applies to Hub and to the Hub database. Brightwell Relay, Brightwell Lantern and internal systems follow the Incident Severity and Escalation Matrix unless the CTO adds them to a declared disaster. The Business Continuity Policy sets the recovery targets and the disruption levels. This runbook is how those targets are met.

Once a disaster is declared, this runbook is the only authority for recovery actions. Anyone who needs to step away from it must get written approval first, as explained in the section on deviations.

## Recovery Targets

| Measure | Target | How it is measured |
|---|---|---|
| Recovery time objective (RTO) | 4 hours | From the declaration message to the moment writes are lifted in the new primary (DR-10) |
| Recovery point objective (RPO) | 15 minutes | The window of data that may be lost, counted back from the declaration time |

Data restoration and integrity checks run after the RTO clock stops. They are covered in the section Data Restoration and Integrity, and they do not change the RTO result.

## Who Does What

The roles below are named by title. The people who hold them are listed in the on-call rotation system, which operations keeps current.

- **Declaring authority:** the COO or the CTO. If both are unreachable for 30 minutes, the VP Engineering may declare.
- **Incident commander:** the person who declared the disaster, until they transfer command in writing.
- **Failover coordinator:** the platform team lead. Runs the phases of DR-03 to DR-10 and tracks time against each phase budget.
- **Database team:** runs the standby checks, the promotion and the integrity checks.
- **Data integration team:** stops and checkpoints Relay sync jobs.
- **Platform team:** runs the write freeze, the traffic repoint and the monitoring.
- **Support team:** prepares customer data loss reports and answers customer contacts.
- **Communications:** drafts status page and email text from the approved templates.
- **Disaster Recovery Coordinator:** schedules the post-event review and the quarterly tests, and keeps the test log.

## Declaring a Disaster

### What counts as a disaster

A disaster is a failure of a hosting region that stops Hub from serving customers for longer than 15 minutes, or that makes it likely the RTO of 4 hours will be missed. Examples include:

- the primary database is unavailable in every read replica of a region;
- the primary region cannot reach the customer load balancers for more than 15 minutes;
- authentication is down across every region at once;
- an upstream provider outage takes out the primary region and Brightwell cannot repair it in place.

A failure that stays inside one component, one service tier or one customer account is a severe incident, not a disaster. It is handled under the Incident Severity and Escalation Matrix. For example, a database failover caused by a network partition in one region is an incident. A failover caused by losing every primary and replica connection at once is a disaster.

### Triage window

Once an infrastructure alert is reported to the on-call team, the incident commander has 30 minutes to decide whether the event is a disaster. No failover action is allowed during that window, even if the team suspects a disaster.

During the triage window the incident commander confirms five things, in this order:

1. Whether customer traffic is actually impaired in the primary region, using session logs and load balancer patterns.
2. Whether the failure can be repaired in place and service restored within 30 minutes, by asking the database, networking or upstream provider team.
3. Whether the standby region is ready to take traffic, using the last successful promotion test and the standby's health status.
4. What the likely root cause is, from the available logs.
5. Whether a simpler explanation fits the symptoms better than a regional failure.

At the 30-minute mark, one of two things happens. If service can be restored in place within the incident targets, no disaster is declared and the incident goes on under the normal process. If restoration in the primary region has not begun, or is not credibly on track to finish within the next two hours, the event is declared a disaster.

### The declaration message

The declaring authority posts a declaration message in the incident channel. It must include:

- the exact time of declaration, to the minute, in UTC;
- the specific infrastructure failures observed;
- the customer impact confirmed at the moment of declaration, not projected;
- the action being taken now (failover, in-place recovery or a short investigation extension);
- the RTO target of 4 hours.

The declaration message is the official start time. All recovery clocks start from it. No failover step starts before it is posted, and every team refers back to it.

### Declaration authority

Only the COO or the CTO can declare. If both cannot be reached within 30 minutes of a direct request, the VP Engineering can declare. If none of the three can be reached, the on-call lead may make a provisional declaration. The provisional declaration must be sent in writing to all three within 30 minutes, and it stays in force until one of them confirms or rescinds it in the incident channel.

## Command and Transfer

The incident commander keeps command until they transfer it. A transfer is made by posting a transfer message in the incident channel that names the incoming commander. The incoming commander confirms receipt in the channel within 60 seconds.

Command can be transferred to the incident commander already managing the response, the VP Engineering, or any engineering director.

If the declaring authority becomes unreachable after declaring, command does not pass automatically to the next name on a list. The person running the response keeps command until the declaring authority returns or until a transfer is made. If nobody in the chain can be reached, the most senior person available on the on-call team takes interim command, and tells the COO and the CTO by email, text and phone that interim command has started and why. Interim command stays in place until it is formally handed back or transferred. It does not expire on its own.

## Failover Procedure Index

The procedure is split into numbered steps, each with an owner and an exit condition. The steps must be run in order.

| Step | Name | Owner | Exit condition |
|---|---|---|---|
| DR-01 | Declaration message | Declaring authority | Message posted with the exact time |
| DR-02 | Triage checks | Incident commander | Five triage questions answered in the channel |
| DR-03 | Write freeze | Platform team lead | Writes return a 403 and reads succeed |
| DR-04 | Pipeline quiesce | Data integration team | All Relay sync jobs stopped or checkpointed |
| DR-05 | Standby readiness | Database team | Replication lag under 60 seconds and logs complete for 30 minutes |
| DR-06 | Pre-failover snapshot | Database team | Snapshot timestamp recorded |
| DR-07 | Database failover, `us-central` to `us-east` | Database team | Standby open for reads and writes, health suite passed |
| DR-08 | Traffic repoint | Platform team | 95% of customer traffic served from the new primary |
| DR-09 | Verification smoke test | Engineering and platform teams | All smoke checks pass on two runs each |
| DR-10 | Write freeze lift | Incident commander | Test write read back successfully |
| DR-11 | Recovery point calculation | Database team | Actual RPO recorded |
| DR-12 | Integrity reconciliation | Database team | Second integrity pass finds no new issues |
| DR-13 | Customer data loss reports | Support team | Reports reviewed for accuracy |
| DR-14 | Stand-down and review | Incident commander | Stand-down order posted |

## The Failover Sequence (DR-03 to DR-10)

The failover runs in six phases, with no parallel work between them. Each phase has a time budget, and the failover coordinator posts the start and end time of every phase in the incident channel. Every phase has a decision point where the incident commander may abort and recover in place. Those decision points are described below each phase.

| Phase | Procedure | Budget | Abort possible |
|---|---|---|---|
| 1 | Write freeze (DR-03) | 10 minutes | Yes, within 5 minutes |
| 2 | Pipeline quiesce (DR-04) | 15 minutes | Yes, within 8 minutes |
| 3 | Database promotion (DR-05 to DR-07) | 30 minutes | Only before promotion starts |
| 4 | Traffic repoint (DR-08) | 30 minutes | No |
| 5 | Verification (DR-09) | 45 minutes | No, must pass first |
| 6 | Write freeze lift (DR-10) | 5 minutes | No |

The budgets add up to 135 minutes. With the 30-minute triage window in front of them, a failover that runs to its budgets finishes well inside the 4-hour RTO. The failover coordinator must tell the incident commander as soon as any phase passes its budget, with a revised estimate of the total time.

The abort decision for the whole sequence must be made within 15 minutes of the declaration. After that, the decision is not reopened unless conditions change sharply, because aborting halfway means walking back every change already made.

### Phase 1: Write freeze (DR-03)

The incident commander orders the write freeze. The platform team switches on the write freeze feature flag, which blocks create, update and delete operations at the application layer in every product module. Reads stay open. The flag is pushed to every production instance through the normal feature flag pipeline.

To confirm the freeze, the platform team sends a test write from staging. The expected result is HTTP status 403 with the error message `writes_frozen`. They then run a known read query and check it returns at normal latency. The completion post includes the exact time the freeze became active.

Customers see an error on any write during this phase. Retries fail until the freeze is lifted. Reads keep working.

If the primary region shows real signs of recovery during this phase, the incident commander may lift the freeze and abort. That decision must be made within 5 minutes of the freeze going live. If it is not made, the freeze stays on and the sequence moves to phase 2.

### Phase 2: Pipeline quiesce (DR-04)

The data integration team stops every Relay sync job and pauses the scheduler so that no new job starts. Jobs that can be paused safely are paused. Jobs that cannot be paused mid-step are terminated, and the team records which job was ended, at what stage, and which checkpoint is available to resume from.

The team waits up to 10 minutes for running database queries from sync jobs to finish. Any query still running after 10 minutes is ended by the database engine.

When all jobs are stopped, the team posts the time and the list of any forcibly ended jobs. It also records the last good checkpoint for each job from the pipeline metadata. Those checkpoints are the restart points for data integrity checks later.

The abort decision in this phase must be made within 8 minutes. If the primary database has recovered and the commander judges in-place recovery to be safer, the team restarts the scheduler and lifts the write freeze in reverse order.

### Phase 3: Database promotion (DR-05 to DR-07)

Promotion is the highest-risk step. It cannot be aborted once it starts.

**DR-05, standby readiness.** The database team confirms the standby holds complete transaction logs for the last 30 minutes, and that replication lag is below 60 seconds. If the standby cannot reach the same transaction point as the primary, the team stops and tells the incident commander before going further.

**DR-06, snapshot.** The team takes a snapshot of the standby at its current position and records the timestamp. This snapshot is used later for the pre-failover comparison and is kept for the reconciliation.

**DR-07, database failover from `us-central` to `us-east`.** The team stops the standby from accepting replication, rebuilds indexes, applies pending transaction logs and opens the database for reads and writes. Promotion takes 15 to 25 minutes, depending on the size of the log backlog, the number of indexes to rebuild and the speed of the standby hardware.

The team posts status every 5 minutes during promotion. When promotion is done, the health suite runs for about five minutes. It checks connection pooling, runs a sample read against every production table, runs a consistency scan, and confirms that a test transaction can commit.

When the suite passes, the database team posts the timestamp of the oldest transaction visible on the new primary. This is the real recovery point achieved. The team also lists any indexes that need a later rebuild, and any tables where rows were repaired automatically during promotion.

If promotion fails partway, for example on a hardware fault in the standby, the incident commander is told at once. The team then decides whether the standby can be recovered or whether the old primary must be used again. That choice is made by the incident commander and recorded in the incident channel.

### Phase 4: Traffic repoint (DR-08)

Once promotion is confirmed, the platform team updates the DNS record customers resolve for Hub and the load balancer routing so that new requests go to the `us-east` region. In-flight requests are allowed to finish on the old primary. The platform team sets a graceful drain with a 10-minute maximum. Any connection still open after 10 minutes is ended.

The platform team posts the percentage of traffic now served by the new primary every 5 minutes until 90% has moved. The step completes when 95% of traffic is served from the new region and the load is stable. The team also checks that dashboards are receiving metrics, logs and performance data from the new primary.

There is no abort point in this phase. Once repointing starts, the old primary is no longer the production system.

### Phase 5: Verification (DR-09)

Verification is an application-level smoke test, separate from the database health suite. The engineering and platform teams run the canary smoke suite:

1. create a test customer account with a temporary licence;
2. upload a small test dataset;
3. run a test Relay integration job;
4. query the integrated test data;
5. generate a test report and check that it renders.

Each test runs twice in a row, to catch failures that only happen on the first attempt.

The team then samples live data from several large customer accounts, checks that records are present and that queries return the expected results. They confirm that sign-in works, audit logging is recording events, billing queries return correct results, and role-based access control is enforced. They also test the Lantern customer portal, to confirm portal users can sign in and see their data.

Verification must pass before phase 6. A failed test is reported with its exact timestamp. A test that passes only on retry is listed as a finding, not as a clean pass.

### Phase 6: Write freeze lift (DR-10)

The incident commander orders the lift. The platform team turns off the write freeze flag. The team then creates a test record and reads it back, to confirm that writes reach the new primary and can be read.

The RTO clock stops when this check passes. The incident commander posts a summary: the time from declaration to write lift, whether the 4-hour RTO was met, and the next milestone, which is data verification.

### What is left broken on purpose

The old primary stays online but is not clean. It is not serving traffic, its transaction state is unknown, and it may hold transactions that were committed locally and never replicated. It is not cleaned up or investigated during the incident. Recovery of the old primary happens in the days after stand-down.

If the old primary becomes stable and the team wants to return to it, the team runs a second full failover in the opposite direction. There is no rollback.

## Regional Notes

| Region | Role | Rule in this runbook |
|---|---|---|
| `us-central` | Primary for US and Canadian customers | The source of the DR-07 failover |
| `us-east` | Failover target for US and Canadian customers | The target of the DR-07 failover |
| `eu-west` | Dublin, EU customers | EU customer data never leaves the EU, including during recovery |

No step in this runbook may move EU customer data outside `eu-west`. This version of the runbook does not name a failover target for `eu-west`. The CTO must name one, and record it in the Platform Architecture Overview, before the next continuity exercise that covers the EU. Until then, an EU disaster is declared under the same rules, and the CTO and the Data Protection Officer approve each recovery step in writing.

## Data Restoration and Integrity

Data restoration begins after write lift. It is not part of the RTO clock, but it must finish before customers are told the incident is over. Its purpose is to find out exactly what data was lost, check that what remains is consistent, and make sure customer reports are accurate.

### Recovery point calculation (DR-11)

The database team restores the most recent backup taken in the primary region before declaration into a temporary isolated instance. This instance is used for comparison only and is never connected to production.

The team compares the backup with the new primary and lists every transaction on the new primary that is not in the backup. That list shows which transactions were replayed from logs during promotion. From it the team finds the earliest user-facing write known to be lost. Everything committed before that timestamp is expected to be present. Everything after it is unknown.

The team posts the actual RPO to the incident channel and to support. The target is 15 minutes. If the achieved RPO is longer, the incident commander must say so in the all-clear.

### Integrity reconciliation (DR-12)

The database team runs the integrity check on the new primary. It checks:

- that every foreign key points at a live parent row;
- that no child rows are orphaned from a deleted parent;
- that indexes match the data and their statistics are accurate;
- that enumerations, numeric ranges and required strings are valid.

Some flagged rows will be partial writes from transactions that were cut off by the failover. For each flagged row, the team decides one of three things: delete it as corrupt, leave it as a known artefact of data loss, or investigate further. Each decision needs a written reason and an estimate of its effect on reports and analytics.

After the decisions are applied, the team runs a second integrity pass. The second pass must find no new issues. The final report to the incident commander contains:

- the count of rows deleted as corrupt;
- the count of inconsistencies left in place as expected loss;
- the count of tables where issues were found;
- a statement on whether data integrity is good enough for normal queries to run without errors.

### Corruption threshold

If reconciliation finds corruption affecting more than 5% of the data in any single customer account, or if the records lost in one account exceed 5% of that account's stored records, the incident stays declared. The team then looks at other recovery methods rather than accepting the loss. The threshold is applied per account, so one badly affected account can keep the incident open even when total loss across customers is small.

Other recovery methods include restoring an older backup, replaying transaction logs from the old primary if it can be read, or restoring from customer exports. Any of these needs the CTO's and the VP Engineering's written approval. The incident commander must tell all stakeholders about the new timeline and the extra data loss before the restore starts. After an older backup is restored, the old primary stays offline until at least one week of monitoring confirms the cause of the failover is fixed.

### Customer data loss reports (DR-13)

The support team and the product analytics team work out the scope of loss for each customer. They compare row counts for each customer between the pre-failover snapshot from DR-06 and the new primary. They also check API request logs for calls that returned a success response but whose database writes were lost before commit.

Each customer gets a data loss report with:

- the count of records lost, by data type;
- the features or modules affected;
- the exact time window of the loss, for example "records created between 14:32 and 14:58 UTC";
- the customer actions that were lost, for example "three upload jobs that started at 14:40 UTC were not committed".

Support checks each report for accuracy before anything is sent. Customers are never told about loss as a percentage. They get the exact count and time window, so they can check it against their own records. Large customers may also get a call from their account manager.

### All-clear

No all-clear is issued until reconciliation is complete and the database team and the support team both confirm customers can query their data without errors. The VP Engineering posts the all-clear in the incident channel, with:

- the actual RPO achieved;
- the number of affected customers;
- the total records lost across customers;
- the time window affected;
- a summary of the loss for each affected customer.

## Communications

### Status page and email

Communications draft their first status page post from the standard template as soon as the declaration is made. It goes live within 15 minutes of declaration at `status.brightwell.example`. It names the outage in plain language, says disaster recovery is running, gives the 4-hour target and sets the status to Degraded Service. It does not speculate about root cause.

During failover the status page is updated every 30 minutes. Each update names the current phase, its target time, the actual time elapsed and the revised estimate. If a phase runs over, the update says so.

Once write lift is confirmed, the status changes to Monitoring Recovery. Support sends an email to every customer contact on file, using the incident notice template in Helm, saying that service has been restored on the standby region and that a full update will follow within 2 hours. Enterprise customers with a dedicated integration also get the notice in their channel.

### Internal updates

The incident commander posts an update to the company incident channel every 30 minutes during failover, using the same phase format as the status page. The COO, the CFO, the CEO and the CTO are tagged in every major update.

### Stand-down

The incident commander issues the stand-down order only when all of these are true at the same time:

- the failover is complete and writes are lifted;
- reconciliation is finished and its findings are written up;
- the all-clear has gone out, with no caveats left open;
- at least 30 minutes have passed since the all-clear with no new issues.

A new issue reported during that 30-minute buffer resets the clock. If issues keep appearing every 20 minutes for several cycles, the incident commander escalates to the CTO, and the incident stays open. The stand-down order is posted as `INCIDENT STAND-DOWN` in the incident channel.

Before stand-down, a hand-off document is written. It covers the timeline, the actual duration of each phase against its budget, the actual RPO, the number of affected customers and records, any deviations from this runbook and the lessons the team noted. It is filed in the incident archive section of the company wiki.

## Deviations From This Runbook

A deviation is any action that does not follow this runbook's order or steps. Deviations need written authority from the declaring authority or the current commander. Each one is posted in the incident channel with the time, the reason, and the name of the person who approved it. The same precision applies to the reason as to the declaration itself.

## Post-Event Review

The Disaster Recovery Coordinator schedules a blameless post-event review within 48 hours of stand-down. Attendees are the operations, engineering and support leads, the COO and the CTO.

The review covers the timeline, each decision point and whether a different choice was possible, actual performance against the RTO and RPO, every deviation and its reason, and any step that was slower or less clear than it should be. If a phase ran over budget, the review must say whether the budget should go up, whether the procedure should be made faster, or whether the incident was unlike anything the runbook covers.

The Coordinator writes the review report within one week of the meeting. It includes a timeline with each phase's actual duration against its target, the actual RTO and RPO, findings on the runbook and specific recommendations. The report goes to the full leadership team and to the company wiki. Every recommendation must be either built into this runbook or formally rejected by leadership with reasons, within 30 days.

## Exercises and Testing

Continuity exercises are run twice a year, in April and October. The Disaster Recovery Coordinator plans each exercise and runs it against this runbook from start to finish, including the declaration, the full failover, the verification suite and the reconciliation.

Exercises do not restore customer data. The standby is reset to a snapshot taken 30 minutes before the test start, to simulate the RPO and to check how accurately the team can detect data loss. Each exercise ends with a failover back to the primary region.

The Coordinator keeps a log of each exercise. It records the date and time, the total duration, whether each phase met its budget, whether the 4-hour RTO was achievable, any failures or deviations, and an assessment of team readiness. If an exercise shows the RTO cannot be met with the current setup, the findings go to the VP Engineering and the CTO within one week. The team then either adds capacity or lowers the RTO with written reasons.

## Related Policies

- Business Continuity Policy: sets the RTO, the RPO, the disruption levels and the crisis team.
- Incident Severity and Escalation Matrix: handles any event that does not reach disaster status.
- Scheduled Maintenance Policy: pauses planned maintenance during a declared disaster.
- Platform Architecture Overview: describes the regions and standby setup used by this runbook.
- Production Access Requests: covers the break-glass access that the recovery team may need.
- Change Management Policy: tracks remediation from exercises and reviews.
