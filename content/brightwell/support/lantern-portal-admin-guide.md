---
document_id: bw_support_lantern_portal_admin_guide
title: Lantern Portal Administration Guide
source_name: Brightwell Lantern Portal Administration Guide
source_path: brightwell/support/lantern-portal-admin-guide.md
department: support
access_scope: public
allowed_roles: []
allowed_departments: []
version: "2.5"
effective_date: "2026-03-30"
---
# Lantern Portal Administration Guide

## Purpose and Audience

Brightwell Lantern is the customer-facing portal that companies give their own customers. A manufacturer, for example, can use Lantern to let its customers submit service requests, check the status of an order and download their records. The company that runs the portal is the Lantern customer. The people who use it are that customer's own end users.

This guide is for the administrators who set up and run a Lantern portal on the customer's side. It is also used by Brightwell support engineers who work on a Lantern portal with a customer, and by customer success managers who hand a new portal over at go-live.

The guide covers the portal roles, setup, single sign-on, branding and notifications, the audit log, data residency and export, and the first checks to make when an end user cannot get in. Brightwell's own staff access to a customer's portal follows the production access rules, and is not covered here.

## What You Need Before You Start

A portal is set up by a person with the Owner role. Before you begin, you need:

- The customer's hosting region, which is chosen at setup and cannot be moved later. Customers in the United States and Canada are set up in us-central, with us-east as failover. Customers who serve EU end users are set up in eu-west, and their portal data stays in the EU.
- The names and email addresses of the first administrators, who will become Owner and Administrator accounts.
- The customer's single sign-on details, if they want end users to sign in through their own identity provider.
- A logo file and the brand colours the customer wants to use.
- The go-live date from the onboarding plan.

For a new portal, the implementation engineer and the customer success manager run the setup together, using the Customer Onboarding Checklist. The checklist sets the 6-week go-live target for a standard implementation.

## Portal Roles

Every person who signs in to the Lantern admin area has one of four roles. Each role can do everything the role below it can do, plus more.

**Owner** is the top role. An Owner can change any setting, manage every user, configure single sign-on, change branding, export the audit log and delete the portal. Every portal has at least one Owner. The last Owner cannot be removed or demoted, and ownership is transferred by adding a new Owner first.

**Administrator** runs the portal day to day. An Administrator can invite and remove Members and Viewers, change notification settings, edit the branding within the limits set by the Owner and read the audit log for the last 90 days. An Administrator cannot change single sign-on, change session settings, export the full audit log or change another Administrator or an Owner.

**Member** works in the portal. A Member can view and respond to end-user requests, update customer records, use the reporting tools and send notifications to end users. A Member cannot manage users, change settings or see the audit log.

**Viewer** can see the portal's data and run reports, but cannot make changes. A Viewer is the default role for an invitation that does not name a role. This is a deliberate choice. It means that a user who is invited by mistake gets read-only access until an Owner or Administrator raises the role.

Roles are set per user in the Users page. If a user is given two roles, the higher one applies, so an Administrator who also holds the Viewer role works as an Administrator.

End users, meaning the customer's own customers, do not have an admin role. They sign in to the end-user view only, and they see only their own requests and records.

## Setting Up the Portal

The Owner creates the portal in the admin area. The setup asks for the portal name, the hosting region and the first administrators. The portal name is shown to end users, so use the name the customer wants its customers to see.

Next, the Owner sets the default language and the time zone. End users see dates and times in their own time zone where the sign-in profile has one, and in the portal's default time zone otherwise.

Then the Owner adds the first Administrator accounts. Each invitation is sent by email and expires after 7 days. An expired invitation can be sent again by any Administrator.

Before go-live, the Owner should test the sign-in path with a test account from each role. The test accounts should be removed from the production user list before the portal opens to end users.

## Single Sign-On

Single sign-on lets end users and administrators sign in with the customer's own identity provider. It is configured by an Owner in the Security page. The Owner enters the identity provider's metadata, maps the attributes Lantern needs and tests a sign-in before saving.

Once single sign-on is on, the Owner can require it for administrators. Brightwell requires multi-factor authentication for every administrator account, and Lantern will not let an administrator account stay active without it. Where the customer's identity provider already enforces multi-factor authentication, Lantern accepts that check, and the Owner confirms this during setup.

If single sign-on fails for everyone at once, check the identity provider's certificate first. An expired signing certificate is the most common cause. The Owner can sign in with a local administrator account while the certificate is renewed. Keep at least one local Owner account for this purpose, and store its password in the customer's own secret store.

## Sessions and Timeouts

Session settings are set by an Owner. The default idle timeout for administrators is 30 minutes. An administrator who is idle for longer than that is signed out, and any unsaved changes are kept as a draft for 10 minutes after sign-out. The Owner can change the idle timeout between 15 and 120 minutes.

End-user sessions have a default idle timeout of 60 minutes. The Owner can change that value within the same 15 to 120 minute range.

Sign-in failures are counted per account. After five failed sign-in attempts in 15 minutes, the account is locked for 15 minutes. An Owner can unlock an account early from the Users page, and the unlock is written to the audit log.

## Branding, Notifications and Locale

The Owner and the Administrators can change the portal's branding. They can upload a logo, choose the primary and accent colours and add a short welcome message for end users. The welcome message is shown on the sign-in page and should not carry any personal data.

Brightwell product names appear in the portal only where the customer has chosen to show them. Lantern should not be described as Hub or Relay in end-user text unless the customer's contract allows it. The Trademark and Brand Usage policy sets the rules for product names.

Notifications are sent from a sender address that Lantern sets up for the portal. The customer can choose a reply-to address, and replies to notifications are routed to the customer's own team, not to Brightwell. Administrators can choose which events send a notification to end users, such as a request being received, a request being updated or a request being closed. Each event can be turned on or off separately.

Message templates can be edited by an Administrator. A template can include the end user's name, the request reference and the portal link. It cannot include the end user's password, session tokens or the administrator's contact details unless the administrator adds them by hand.

## Requests and Records

End users submit requests through the portal. A request has a reference number in the form the customer chooses, a status, a type and an owner in the customer's team. The customer sets the request types and the statuses in the admin area. Lantern provides a default set, which can be renamed but not removed.

Members assign each request to a person on the customer's team. The assigned person owns the request until it is closed. Ownership changes are written to the audit log.

End users can see their own requests and the notes on them that the customer has chosen to share. Internal notes are never shown in the end-user view. A Member marks a note as internal when writing it, and the Owner can check the default setting for notes in the Security page.

Records are the customer's own data about its customers. Records are imported by an Administrator from a file, or they are added by a Member. Each record has a last-changed time and a last-changed user. Those two fields are kept with the record for the life of the record.

## Audit Log

Lantern keeps an audit log of every sign-in, every failed sign-in, every administrator action and every change to a setting. Each entry has a time in UTC, the user, the action and the record or setting changed.

Administrators can read the audit log for the last 90 days. An Owner can export the full audit log as a CSV file at any time. The export includes every entry Lantern holds, and each export is itself written to the log.

The audit log follows the Brightwell retention rules for security logs. Authentication events, administrator actions and audit trails are kept for 6 years. Access logs are kept for 1 year. The Data Retention Policy sets the rules for how these logs are handled when a contract ends.

## Data Residency and Export

The region chosen at setup decides where portal data is stored. US and Canadian portals are stored in us-central, with us-east as failover. EU portals are stored in eu-west, and their data stays in the EU. A portal's region cannot be changed after go-live. If a customer needs a different region, the customer must set up a new portal and move the data across through a migration project.

Customers can export their portal data at any time from the Data page. The export is a set of CSV and JSON files, and it covers records, requests and the audit log.

After a customer cancels, the customer can export their data for 30 days. Their data is deleted 60 days after the contract ends. The first 30 of those days are the export window, so the export is always complete before deletion begins.

End-user requests for access, correction, export or deletion are handled under the Data Subject Request Process. The customer's administrator verifies the end user first, and the request then goes to Brightwell's privacy team if it needs Brightwell's help.

## Common Sign-In Problems

Most sign-in problems fall into five groups. Check them in this order.

1. **The account is locked.** Five failed attempts in 15 minutes lock the account for 15 minutes. Wait for the lock to expire, or ask an Owner to unlock it from the Users page.
2. **The invitation has expired.** An invitation is valid for 7 days. An Administrator sends a new invitation.
3. **Single sign-on is failing.** Look at the identity provider's signing certificate and its expiry date. If the certificate has expired, the customer's identity team must renew it and upload the new metadata.
4. **The user's role has changed.** A user who could sign in yesterday may now see a different portal, because the role was changed or the user was removed. Check the Users page and the audit log.
5. **The browser is blocking the page.** Private browsing modes and some browser extensions block the sign-in page from loading. Ask the user to try a standard browser window.

Authentication and session errors from Lantern carry codes in the E1xxx range. When you raise a ticket for one of these, copy the code and the time of the error into the ticket.

## Requests, Statuses and Request Types

The customer decides what its end users can ask for. Each request type has its own name, its own form fields and its own default owner. An Owner or Administrator creates a request type from the Request Types page, and each type needs at least one required field, so that the first message from an end user is never empty.

Every request moves through a status path. The default statuses are Received, In review, Waiting for end user, Resolved and Closed. An Administrator can rename them and add up to three statuses of the customer's own. The statuses Received and Closed cannot be removed, because the portal uses them to count open and finished requests in the reports.

When a Member changes a status to Waiting for end user, the end user is notified and the request stays in that status until the end user replies or the request is closed by a Member. A request that is still waiting after 14 days is shown in a separate list on the Requests page so that a Member can follow it up. The 14-day list is a view only and does not close the request.

Requests can be linked to a record. A record might be a customer account, a machine or a contract, depending on what the customer keeps in Lantern. A linked request shows the record's last-changed time, so that a Member can see whether the record changed after the request was opened.

Attachments are accepted up to 10 MB per file, and up to 5 files per request. A file that is rejected for size or type shows a plain message to the end user with the allowed limits. Attachments are kept with the request for as long as the request is kept, and they are removed when the customer's data is deleted.

## Importing Records

An Administrator imports records from a file on the Data page. The file must be in CSV format, with a header row. Each row becomes one record. The import tool accepts up to 50,000 rows per file. A larger file must be split, and the split files are imported one at a time.

The first column of the file must be the record reference, which is the customer's own unique identifier for the record. A second import with the same reference updates the existing record and does not create a duplicate. A row with a blank reference is rejected.

Before the import runs, the tool checks the file and shows a preview. The preview lists the number of new records, the number of updates and the number of rows with errors. The Administrator can download the error list and fix the rows before running the import again. An import is only saved when the Administrator confirms the preview.

The usual errors are these:

| Error | Cause | Fix |
|---|---|---|
| Missing reference | The first column is empty on that row | Add the customer's record reference |
| Unknown field | The header does not match a field on the record type | Rename the header or add the field to the record type |
| Date not recognised | The date is not in ISO format | Change the date to the form YYYY-MM-DD |
| Duplicate header | The same header appears twice | Remove the second header |

Every import is written to the audit log with the file name, the user, the counts and the time. Imports are never run automatically from a schedule in the first version of the portal, so a Member cannot start an import without an Administrator's confirmation.

## Notification Events

Notifications are sent for a fixed list of events. The Owner or an Administrator can turn each one on or off in the Notifications page.

- A new request is received. The end user gets a receipt with the request reference.
- A request moves to Waiting for end user. The end user is asked for more information.
- A request is resolved. The end user gets a summary and a link to reply.
- A request is closed. The end user is told the request is closed and how to reopen it.
- A record linked to the end user's request changes. The end user is told which field changed.

Each event can use a template, and the template can be edited by an Administrator. The event list cannot be extended by an Administrator. New event types are added in a new version of the portal, and the release notes say so.

## Common Notification Problems

When an end user says they did not get a notification, check these in order.

1. **The event is turned off.** The Notifications page shows each event with its on or off state. An event that was turned off for testing is still off.
2. **The address is wrong.** The end user's address is shown on their profile. A typing error is the most common reason for a message that never arrives.
3. **The message went to a spam folder.** Ask the end user to look in the spam or junk folder and to add the portal's sender address to their safe list.
4. **The customer's mail system blocked the sender.** This is the customer's own mail policy. The customer's IT team can allow the sender address.

Notification failures are not written to the audit log, because they are delivery events and not administrator actions. The Administrator can see the last 7 days of delivery results on the Notifications page, which shows whether each message was accepted by the receiving mail system.

## Changing Owners and Administrators

An Owner can hand over the portal to a new Owner. The steps are fixed. The new Owner is added first with the Owner role and confirms their sign-in. The previous Owner then changes their own role to Administrator, or removes their account. Lantern does not allow the last Owner to be removed, so the handover is always done in this order.

When an Administrator leaves the customer, an Owner removes their account on the same day. The account's open requests stay with the customer's team, and the owner field on each request is reassigned by a Member. Lantern keeps the removed account's name on past audit log entries, so that the history of changes is still readable.

## Going Live

Before the portal opens to end users, the Owner and the customer success manager go through these checks together.

- Every Owner and Administrator account has been tested, and the test accounts have been removed.
- Single sign-on has been tested with a real end user from the customer's identity provider, if the customer uses it.
- The request types, statuses and default owners have been set and checked by the customer.
- Records have been imported and checked against the preview, and the error list is empty.
- The notification events have been turned on as the customer chose, and one test message has been received.
- The welcome message and the branding have been approved by the customer's own marketing or communications owner.
- The end-user help link points to the customer's own help page, not to a Brightwell page.

The go-live date is the date in the onboarding plan. Once the portal opens, the customer success manager runs the 30-day success check described in the Customer Onboarding Checklist.

## Escalating a Portal Problem

Portal problems are raised as Helm tickets, with a `SUP-######` code. The ticket's priority follows the Ticket Handling and Priority Policy. A portal that no end user can reach is a P0. A portal where one feature is broken for everyone is a P1, and a portal where one user has a problem with a workaround is a P2.

The Support SLA Policy sets the response and resolution times for each priority. A P0 is acknowledged within 20 minutes, and a P1 within 2 hours. These targets run even when a portal problem is also an engineering incident. The support engineer keeps the customer informed while engineering works.

If a Lantern problem affects many customers at once, tell the support duty lead straight away. A portal outage that affects several customers in the same region is treated as an incident under the Incident Severity and Escalation Matrix.

## Monthly Checks for Owners

An Owner should run these checks each month, and write the result on the portal's review record.

- Every Owner and Administrator account is still needed, and no former employee has an active account.
- Multi-factor authentication is still in force for every administrator.
- The single sign-on certificate has at least 60 days before it expires.
- The branding and the welcome message still match what the customer wants end users to see.
- The notification settings still match the customer's process.
- The audit log has been checked for failed sign-ins and for administrator changes that nobody expected.

## Retiring a Portal

A portal is retired when the customer cancels or moves to a different tool. The Owner tells the customer success manager, who confirms the cancellation date in writing. From that date, the customer has 30 days to export their data. The portal is then disabled for end users, and the data is deleted 60 days after the contract end.

A retired portal's audit log is kept under the security log rule, even after the portal data is deleted. The customer is told this in the cancellation confirmation.

## Related Policies

The Customer Onboarding Checklist covers the setup and go-live for a new portal. The Support Channels and Hours policy explains where portal users and administrators can get help, and when. The Ticket Handling and Priority Policy sets the priorities used for portal tickets. The Support SLA Policy sets the response targets. The Data Subject Request Process covers privacy requests from end users. The Data Retention Policy sets how long portal data, records and audit logs are kept. The Trademark and Brand Usage policy governs how product names appear in the portal. The Status Page Guidelines cover the notices that customers see during a portal outage.
