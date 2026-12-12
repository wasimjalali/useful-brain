---
document_id: bw_support_status_page_guidelines
title: Status Page Guidelines
source_name: Brightwell Status Page Guidelines
source_path: brightwell/support/status-page-guidelines.md
department: support
access_scope: department
allowed_roles: []
allowed_departments: [support, engineering]
version: "1.2"
effective_date: "2026-04-20"
---
# Status Page Guidelines

## Purpose

The Brightwell status page at `status.brightwell.example` tells customers, in one place, when Hub, Relay, Lantern or Insight is affected by an incident or by planned maintenance. These guidelines cover who posts, when they post, how notices are written and how an incident is closed on the page.

The status page is the official public record of service health. A customer who checks it should find the current state within a minute, without needing to open a ticket.

## Who Posts

Notices on the status page are posted by the support duty lead. The support duty lead is the person on the support queue for the office that is open at the time. The incident commander, named under the Incident Severity and Escalation Matrix, approves the wording of each incident notice before it goes live. For a SEV-1, the incident commander must approve the first notice before it is posted, and the approval is noted in the incident channel.

Engineers do not post to the status page directly. They give the incident commander the facts, and the commander passes them to the support duty lead. This keeps the wording the same across every notice.

Maintenance notices are posted by the operations team, and the support duty lead checks them against the customer list before they go out.

## Incident Notices and Update Rhythm

An incident notice has to be posted when a SEV-1 or SEV-2 incident is declared. The rhythm is fixed.

- **SEV-1** (outage for all or most customers): the status page is updated every 30 minutes until the incident is resolved. The first notice goes out as soon as the incident commander approves it, and the incident is responded to within 10 minutes of being declared.
- **SEV-2** (a major feature is down for many customers): the status page is updated every hour until the incident is resolved.
- **SEV-3 and SEV-4**: these do not have a fixed status page rhythm in this guide. The incident commander decides whether a notice is needed, and records the decision in the incident record.

A notice is updated when the facts change, even if the scheduled time has not come round. An update that says nothing new is still posted at the scheduled time, so customers know the team is still working on it.

## Notice Structure

Every incident notice has five parts. Each part is one or two short sentences.

1. **What is affected.** Name the product, such as Relay, and the feature, such as scheduled syncs.
2. **What customers see.** Describe the symptom in customer terms, not internal terms.
3. **What we are doing.** Say the team is investigating, or describe the fix in progress.
4. **Next update.** Give the time of the next update, in UTC.
5. **Incident reference.** Show the public reference for the incident in the format `INC-#####`.

Notices avoid speculation. They do not name a cause until the cause is confirmed, and they do not name individual engineers. They do not promise a restoration time unless the incident commander has approved that promise.

## Templates

Support uses three templates. The duty lead fills in the blanks and does not change the structure.

**Investigating template.** "We are investigating reports that [feature] in [product] is [symptom]. Affected customers may [customer impact]. Our next update will be at [time UTC]. Reference: [INC-#####]."

**Identified template.** "We have identified the cause of [symptom] in [product] and are applying a fix. Affected customers may [customer impact]. Our next update will be at [time UTC]. Reference: [INC-#####]."

**Resolved template.** "The issue with [feature] in [product] is resolved. Service is back to normal for all customers. We will publish a summary within five business days. Reference: [INC-#####]."

## Planned Maintenance

Planned maintenance happens in the scheduled maintenance window, Sunday from 03:00 to 05:00 UTC. Customer-affecting planned maintenance is announced at least 7 days ahead, by a status page notice and by email to the account contacts. The notice gives the date, the window, the product affected and the expected customer impact.

Each planned maintenance has a record in the format `MNT-####`, and the record is linked from the status page notice. The notice is closed when the work is finished and the service has been checked, with a short note saying whether anything went differently from the plan.

Emergency maintenance is announced as early as possible, and at least 2 hours ahead where that is possible. An emergency notice follows the investigating template, with a line that says the work is unplanned.

Change windows for software releases are a separate schedule, and they are set in the Change Management Policy. A release that is not customer-affecting does not need a status page notice.

## Closing an Incident

An incident is closed on the status page when the service is back to normal and the incident commander has confirmed it. The closing notice uses the resolved template. The duty lead then checks that no related notice is still open.

For a SEV-1 or SEV-2, the postmortem is published within 5 business days of the incident being closed. The status page notice links to the postmortem once it is published. Customers who were affected by a SEV-1 or SEV-2 receive a short summary by email at the same time.

## Mistakes and Corrections

If a notice is wrong, the duty lead corrects it on the page at once and adds a line that says what changed. Wrong information is never deleted quietly. A correction that is not visible on the page is not a correction, so the page keeps both the original text and the update.

If a notice was posted for the wrong product or the wrong region, the duty lead tells the incident commander, who decides whether an email to affected customers is needed.

## Related Policies

The Incident Severity and Escalation Matrix sets the severity levels and the response times that drive the status page rhythm. The Scheduled Maintenance Policy covers the maintenance window and the notice periods in more detail. The Change Management Policy sets the release change windows. The Support SLA Policy sets the response targets that customers see in their tickets, and the Support Channels and Hours policy explains where customers can ask for more detail. The Business Continuity Policy covers the crisis team that takes over during a disruption that goes beyond one incident.
