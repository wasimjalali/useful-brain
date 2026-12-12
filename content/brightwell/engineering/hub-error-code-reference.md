---
document_id: bw_engineering_hub_error_code_reference
title: Hub Error Code Reference
source_name: Brightwell Hub Error Code Reference
source_path: brightwell/engineering/hub-error-code-reference.md
department: engineering
access_scope: department
allowed_roles: []
allowed_departments: [engineering, support]
version: "4.0"
effective_date: "2026-10-01"
---
# Hub Error Code Reference

## How to Read This Reference

Brightwell Hub, Relay, Lantern and Insight report errors with codes in the format `E` followed by four digits. The first digit after the `E` sets the error family, so the family tells you which team owns the code and where to start:

| Family | Covers | Owner |
|---|---|---|
| E1xxx | Authentication and sessions, including sign-in, MFA, tokens and tenant isolation | Platform engineering |
| E4xxx | Relay sync and connectors | Relay engineering |
| E7xxx | Billing, subscriptions and entitlements | Finance and Platform engineering |
| E9xxx | Platform and infrastructure, including regions, storage and the message broker | Platform engineering |

Each code entry has the same parts: the code, a short summary, the impact, the wording the customer sees, the likely causes, the first checks to run and the escalation path. Engineering owns the entries. Support owns the customer wording. Finance owns the explanations for the E7xxx billing codes.

Error impact is shown as one of four levels: Critical, High, Medium or Low. Impact describes what the customer experiences. It does not set the incident severity. A Critical error that affects one customer may be a P1 ticket and not a SEV-1 incident. A group of High errors across many customers may be a SEV-2. The incident is set by the on-call engineer under the Incident Severity and Escalation Matrix, and the ticket priority is set under the Ticket Handling and Priority Policy.

The impact levels are:

- **Critical:** blocks sign-in, access to data, or core workflows for the customer.
- **High:** degrades a key feature or affects a significant part of a customer's users.
- **Medium:** affects a non-critical feature or a single user, with a workaround.
- **Low:** informational. The customer may see a message, but nothing is blocked.

## Rules for Adding a Code

A code must be added to this reference before the feature that raises it ships. A new code needs agreement from engineering, Support and Finance, and the CTO has the final decision on adding, removing or changing the impact of a code after a production incident. Support must not give customers any error code that is not listed here.

Codes are never reused. A retired code keeps its entry, marked as retired, so that old support tickets can still be read.

## Quick Index

The table lists every code in this reference with its family and its impact level. Each entry below has the full details.

| Code | Summary | Impact |
|---|---|---|
| E1004 | Session expired | Low |
| E1017 | Refresh token reused | High |
| E1026 | Identity provider assertion outside clock window | High |
| E1033 | MFA challenge timed out | Medium |
| E1041 | Tenant mismatch | Critical |
| E1058 | Client credentials rejected | High |
| E1062 | Access token expired | Low |
| E4102 | Source unreachable | High |
| E4118 | Source credentials rejected | High |
| E4215 | Replication slot lost, resync required | High |
| E4226 | Source schema changed, mapping needs review | Medium |
| E4302 | Source rate limit reached | Low |
| E4417 | Message broker TLS handshake failed | Critical |
| E4433 | Hub write rate limited | Medium |
| E4580 | Stream lag above threshold | Medium |
| E7001 | Entitlement missing for product | High |
| E7052 | Seat limit reached | Medium |
| E7118 | Subscription suspended | Critical |
| E7210 | Payment method declined on renewal | High |
| E7304 | Connector not included in plan | Medium |
| E9001 | Service unavailable in region | Critical |
| E9112 | Regional failover in progress | High |
| E9204 | Maintenance window in progress | Low |
| E9340 | Message broker unavailable | Critical |
| E9518 | Object storage write failed | High |

## Reading an Error in the Logs

When a customer sends an error code, the first step is to find the request in the logs using the request ID that comes with every API response. The request ID shows the service, the time and the user or client. Access logs are kept for one year, and the application log for the same request is kept for 30 days under the System Log Retention Policy, so look for the request quickly after an error is reported.

The security log is different. It is kept for 6 years and holds the authentication events and admin actions that E1xxx errors depend on. Support engineers can read security logs only for the customer they are working on, and every read is recorded. Do not copy log lines into a ticket if they contain personal data. Quote the request ID, the time and the code instead.

## Authentication and Session Errors (E1xxx)

Authentication and session errors block customers from signing in or keep them from reaching their data. They come from the identity provider integration, the token lifecycle, tenant isolation and the checks on signed assertions. Any Critical E1xxx error is worth checking straight away, because it can be a sign of an attack as well as a fault.

### E1004: Session expired

- **Impact:** Low. The user is signed out and must sign in again.
- **Customer message:** "Your session has expired. Please sign in again."
- **Causes:** the session passed its idle timeout, which is set by the customer's admin, or the browser cleared its session cookie.
- **First checks:** confirm the customer's idle-timeout setting. If many users report it at once, check for a deployment in the last hour.
- **Escalation:** only if many users in one tenant report it in the same hour, which can indicate a misconfigured timeout.

### E1017: Refresh token reused

- **Impact:** High. The session is closed and the user must sign in again.
- **Customer message:** "Your session has been invalidated. Please sign in again."
- **Causes:** a refresh token was presented after it had already been used. Refresh tokens are single-use, so a second use is either a retry bug in a client or a token that was copied.
- **First checks:** find the time the token was first used and the user or client that used it. Check whether the second use came from a different IP address or user agent. Compare the client's retry behaviour with the release notes for the client.
- **Escalation:** one user reporting this once is usually a client bug, handled as a P2 ticket. More than 20 distinct users within an hour should be raised as an incident; the on-call engineer sets its severity under the Incident Severity and Escalation Matrix. The CISO's team is told in both cases.

### E1026: Identity provider assertion outside clock window

- **Impact:** High. The customer cannot sign in through its identity provider.
- **Customer message:** "Sign-in failed. Unable to verify your identity."
- **Causes:** the identity provider signs each assertion with a timestamp. Brightwell accepts an assertion only when its timestamp is within a 60-second window of the server time. A clock that is out of sync on either side causes this error.
- **First checks:** compare the timestamp in the assertion with the time on the Brightwell authentication server. Check the NTP status on both sides, and ask the customer's IT team to check the identity provider's clock.
- **Escalation:** if the Brightwell clock is wrong, it is a Platform engineering incident. If the customer's clock is wrong, Support asks the customer's IT team to fix it.

### E1033: MFA challenge timed out

- **Impact:** Medium. The user must start the sign-in again.
- **Customer message:** "The verification code took too long. Please try again."
- **Causes:** the user did not enter the code within the challenge window, or a push approval was not accepted in time.
- **First checks:** confirm the user's MFA method is working. If the same user has many timeouts in a day, check whether they are using a device with a wrong clock.
- **Escalation:** not normally escalated. A pattern across many users in one tenant goes to Support as a P2 ticket.

### E1041: Tenant mismatch

- **Impact:** Critical. The request is refused because the user is not a member of the tenant they asked for.
- **Customer message:** "You do not have access to this workspace."
- **Causes:** a user has a link to a workspace they were removed from, a client sends the wrong tenant identifier, or a request has been changed in transit.
- **First checks:** check the user's membership history and the tenant identifier the client sent. Check the request's source.
- **Escalation:** any E1041 that is not explained by a membership change is escalated to the CISO's team the same day. A pattern across tenants should be raised as an incident; the on-call engineer sets its severity under the Incident Severity and Escalation Matrix.

### E1058: Client credentials rejected

- **Impact:** High. An integration cannot get a token.
- **Customer message:** "The client credentials are not valid."
- **Causes:** the client secret is wrong, has been rotated without the integration being updated, or belongs to a client that has been disabled.
- **First checks:** ask the customer whether the secret was rotated recently. Check the client record's status in the admin console.
- **Escalation:** Support helps the customer issue a new secret. The secret is never sent in a ticket or chat.

### E1062: Access token expired

- **Impact:** Low. The client asks for a new token and carries on.
- **Customer message:** Not shown to end users. Returned in the API response for the client to handle.
- **Causes:** the access token passed its 60-minute lifetime. Clients that refresh before expiry never see this error.
- **First checks:** check whether the client refreshes tokens before they expire. A client that waits for this error is misbehaving under the API and Integration Standards.
- **Escalation:** Support tells the customer's developers to refresh tokens early.

## Relay Sync and Connector Errors (E4xxx)

E4xxx errors come from Relay syncs and connectors. They are most often caused by the customer's source system, its credentials or its network. Support uses the Relay Sync Troubleshooting Runbook for the first checks on any E4xxx error, and this reference gives the meaning and the escalation path.

### E4102: Source unreachable

- **Impact:** High. The sync cannot start or run.
- **Customer message:** "Relay could not connect to your data source. Check that it is online and that the connection is allowed."
- **Causes:** the source host is down, the network path is blocked by a firewall or the source's IP allowlist is out of date.
- **First checks:** test the connection from the Relay connection page. Ask the customer whether a network change was made recently.
- **Escalation:** if several sources in one region fail together, treat it as a platform problem and escalate to Platform engineering.

### E4118: Source credentials rejected

- **Impact:** High. The sync stops until new credentials are provided.
- **Customer message:** "Relay could not sign in to your data source. Update the connection credentials."
- **Causes:** the password was changed, the account was disabled, or the key used by the connector has expired.
- **First checks:** confirm with the customer that the account is still active and has the permissions listed in the connector's documentation.
- **Escalation:** Support asks the customer to update the credentials in the connection settings. Credentials are never sent to Brightwell in a ticket.

### E4215: Replication slot lost, resync required

- **Impact:** High. The connector has lost its position in the source's change log and must start again.
- **Customer message:** "Relay lost its place in your database change log. A full resynchronisation is needed, and your data will be temporarily duplicated in the destination."
- **Causes:** the source failed over to a replica that did not keep the replication slot, or the change log was cleared before Relay read it.
- **First checks:** check the source's failover history with the customer's DBA. Check whether the slot still exists on the current primary.
- **Escalation:** a full resynchronisation is scheduled with the customer. The duplicate rows are removed by the destination's upsert keys, and the Relay Connector Catalog describes the expected behaviour.

### E4226: Source schema changed, mapping needs review

- **Impact:** Medium. Sync continues, but a new or renamed field is not mapped.
- **Customer message:** "A field in your data source has changed. Review the mapping before the next sync."
- **Causes:** a column was added, renamed or removed in the source.
- **First checks:** compare the source schema with the saved mapping. Check whether the customer has a mapping override that now points at a missing column.
- **Escalation:** Support updates the mapping with the customer. Engineering is involved only if the connector itself does not handle the change.

### E4302: Source rate limit reached

- **Impact:** Low. Relay waits and retries.
- **Customer message:** "Your data source is limiting requests. Relay will retry automatically."
- **Causes:** the source's API rate limit was reached, usually because another system shares the same API key.
- **First checks:** check the schedule. A customer that runs many syncs at the same time can reduce the number of concurrent syncs.
- **Escalation:** Support advises the customer on the sync schedule. Relay stops retrying after 5 attempts and then records E4302 as a failed sync.

### E4417: Message broker TLS handshake failed

- **Impact:** Critical. Relay cannot deliver sync events to Hub, and syncs stop for every customer that uses that broker.
- **Customer message:** "Relay is temporarily unable to deliver updates. We are working on it. Follow the status page for updates."
- **Causes:** the broker's TLS certificate has expired or is no longer trusted. This was the cause of the September 2026 Relay outage, described in the Postmortem: INC-20931 Relay Sync Outage.
- **First checks:** check the broker certificate's expiry date on every broker node. Check the renewal job's last run and its credentials.
- **Escalation:** always a SEV-1 or SEV-2 incident under the Incident Severity and Escalation Matrix. The on-call engineer for Platform engineering is paged at once.

### E4433: Hub write rate limited

- **Impact:** Medium. Relay slows its batch size and continues.
- **Customer message:** Not shown to end users. Shown in the connector status as "slowed".
- **Causes:** the Hub API's rate limit for the customer's key has been reached, which is 600 requests a minute per API key, with bursts of 100.
- **First checks:** check how many destination jobs share the same key.
- **Escalation:** Support can ask the customer to use a separate key for each destination. Records are not dropped by this error.

### E4580: Stream lag above threshold

- **Impact:** Medium. Data is delayed but not lost.
- **Customer message:** "Your event stream is behind. Updates will arrive later than usual."
- **Causes:** the stream has more events than the connector can read in time, or the destination is slow.
- **First checks:** check the destination's write latency and error count on the connector health dashboard.
- **Escalation:** if the destination is the cause, Support contacts the customer's destination owner. A lag that lasts for hours across many customers is an incident.

## Billing and Entitlement Errors (E7xxx)

E7xxx errors tell a customer that a feature is not included in their plan, that a limit has been reached or that billing has stopped access. The customer wording is agreed with Finance. Support explains the billing rule and points to the Customer Invoicing and Payment Terms for the details. Support does not promise credits or waivers in response to these errors. Those go through the approval rules in the Customer Refund Policy.

### E7001: Entitlement missing for product

- **Impact:** High. The customer cannot use a product they have ordered.
- **Customer message:** "Your account does not include this product. Contact your account manager to add it."
- **Causes:** the order was not provisioned, the product was added to the account without a plan, or the trial ended.
- **First checks:** check the subscription record for the product and its start date.
- **Escalation:** Support raises a P2 ticket to the Deal Desk if the order was signed but the entitlement is missing.

### E7052: Seat limit reached

- **Impact:** Medium. New users cannot be added until seats are added or others are removed.
- **Customer message:** "You have used all of your seats. Remove a user or add seats to continue."
- **Causes:** the account has reached its seat count for the plan.
- **First checks:** confirm the seat count on the subscription against the number of active users.
- **Escalation:** adding seats is a sales conversation under the Proposal and Quote Process. Support does not add seats directly.

### E7118: Subscription suspended

- **Impact:** Critical. Access to the product is suspended for all users in the account.
- **Customer message:** "Access to your account is suspended because of an outstanding invoice. Contact billing to resolve it."
- **Causes:** the account is overdue under the Customer Invoicing and Payment Terms, and the notice period has passed.
- **First checks:** check the account's invoice status and the date of the last notice.
- **Escalation:** the account is referred to billing. A suspension is lifted once the invoice is paid or a payment plan is agreed by Finance.

### E7210: Payment method declined on renewal

- **Impact:** High. The renewal did not complete.
- **Customer message:** "Your payment method was declined. Update your payment details to keep your subscription active."
- **Causes:** the card expired, the card was declined by the bank, or the account has no current payment method.
- **First checks:** check the payment provider's decline reason. Do not look at full card numbers.
- **Escalation:** the customer updates their payment method in the billing portal. Support does not take card details.

### E7304: Connector not included in plan

- **Impact:** Medium. A connector cannot be turned on for the account.
- **Customer message:** "This connector is not included in your plan. Ask your account manager about upgrading."
- **Causes:** the connector is available only on a higher plan or in the Enterprise tier, or it is in Preview and not yet offered to the account.
- **First checks:** compare the connector's state in the Relay Connector Catalog with the customer's plan.
- **Escalation:** Sales handles the upgrade. Support explains the difference between the plan tiers and does not promise a connector that the plan excludes.

## Platform and Infrastructure Errors (E9xxx)

E9xxx errors come from the platform itself. They are rarely caused by the customer. When an E9xxx error appears for many customers, the on-call engineer checks the Platform Architecture Overview first to see whether a region or a shared service is affected.

### E9001: Service unavailable in region

- **Impact:** Critical. The product cannot be used in the region.
- **Customer message:** "Brightwell is temporarily unavailable in your region. Follow the status page for updates."
- **Causes:** a regional outage, a failed deployment or a shared service that the region depends on is down.
- **First checks:** check the region's health on the status dashboard and the last deployment in the region.
- **Escalation:** SEV-1 or SEV-2 under the Incident Severity and Escalation Matrix. Customer updates go to the status page under the Status Page Guidelines.

### E9112: Regional failover in progress

- **Impact:** High. Requests may be slower or fail for a short time while traffic moves.
- **Customer message:** "Brightwell is moving your account to a backup region. Some requests may fail for a few minutes."
- **Causes:** the primary region failed or was taken out of service, and traffic is moving to the failover region. For US and Canadian customers, the failover is us-central to us-east.
- **First checks:** confirm the failover is planned or part of a disaster declaration. Check the procedure in the Disaster Recovery Runbook.
- **Escalation:** the COO or the CTO is informed. A failover declared as a disaster follows the Disaster Recovery Runbook procedure DR-07.

### E9204: Maintenance window in progress

- **Impact:** Low. Some features are paused.
- **Customer message:** "Scheduled maintenance is in progress. Some features may be paused until it finishes."
- **Causes:** planned maintenance is running. Scheduled maintenance runs on Sundays from 03:00 to 05:00 UTC, and a maintenance record (`MNT-####`) is open for it.
- **First checks:** confirm the maintenance record and its end time.
- **Escalation:** none, unless the maintenance runs past its end time. Then the on-call engineer is paged.

### E9340: Message broker unavailable

- **Impact:** Critical. Event delivery between services is stopped.
- **Customer message:** "Updates are temporarily delayed. Follow the status page for updates."
- **Causes:** the broker has failed, is overloaded or cannot be reached. A broker certificate problem shows as E4417 for Relay customers.
- **First checks:** check the broker's health and its certificate. Check whether the failure is limited to one node.
- **Escalation:** SEV-1 or SEV-2. The on-call engineer for Platform engineering is paged at once.

### E9518: Object storage write failed

- **Impact:** High. Files uploaded by the customer are not saved.
- **Customer message:** "We could not save your file. Try again in a few minutes."
- **Causes:** the storage service is slow or unavailable in the region, or the customer's storage quota is full.
- **First checks:** check the storage health for the region and the customer's quota.
- **Escalation:** storage failures across many customers are a SEV-2. A single customer over quota is a Support matter.

## Support Procedures

Support checks the customer's account first, then the code. For E1xxx errors, check the account's security settings and the membership history. For E4xxx errors, follow the Relay Sync Troubleshooting Runbook. For E7xxx errors, check the subscription and the invoice status before explaining anything to the customer. For E9xxx errors, check the status page before replying to the ticket.

Support must not describe the internal cause of a code to a customer. The customer message in each entry is the only wording to use. When the wording does not fit, ask the Support lead to raise it with engineering.

Errors that involve personal data, such as a tenant mismatch or a suspected account takeover, are reported to `security@brightwell.example`. Breach notification follows the Data Processing Addendum Handbook.

## Related Documents

- Incident Severity and Escalation Matrix: incident severity and response.
- Ticket Handling and Priority Policy: ticket priorities for support work.
- Relay Connector Catalog: the connectors and their states.
- Relay Sync Troubleshooting Runbook: the steps for E4xxx problems.
- Platform Architecture Overview: regions, shared services and data residency.
- Disaster Recovery Runbook: procedures for failover and recovery.
- Status Page Guidelines: how customer-facing status messages are written.
- Security and Vulnerability Policy: how security-related errors are handled.
