---
document_id: bw_engineering_relay_connector_catalog
title: Relay Connector Catalog
source_name: Brightwell Relay Connector Catalog
source_path: brightwell/engineering/relay-connector-catalog.md
department: engineering
access_scope: department
allowed_roles: []
allowed_departments: [engineering, support, sales]
version: "6.1"
effective_date: "2026-11-02"
---
# Relay Connector Catalog

## About This Catalog

This catalog describes the connectors that ship with Brightwell Relay, the data integration product. Relay has about 70 connectors. Each one moves data from a source system into Relay, from Relay into a destination, or both. The catalog covers how connectors are versioned and certified, how each family of connectors behaves, how they are monitored and how they are supported.

The catalog is for engineering, Support and Sales. Support and Sales use it to answer customer questions about what a connector can and cannot do. Engineers use it to decide how to build and change connectors. Customers see a shorter version in the Relay connector marketplace, and the marketplace entry is the public statement. If the two ever disagree, this catalog is correct and the marketplace entry is corrected.

Relay is on major version 4. Connectors are built on the Relay connector SDK, and the SDK version a connector uses is shown on its marketplace entry. Relay 5 is planned for Q1 2027. Connectors that are built for Relay 4 keep working on Relay 4 while Relay 5 is being prepared, and the plan for moving them is covered in the connector release notes.

## How Connectors Are Versioned

Every connector has its own version number, separate from the version of Relay. A connector can be updated without waiting for a Relay release, and a Relay release can ship without changing any connector.

Connector versions follow semantic versioning:

- **Major** versions include breaking changes to the source schema or to the destination contract. Moving to a new major version can change which fields a customer sees, so it must be tested in staging first.
- **Minor** versions add features in a way that stays compatible with earlier versions in the same major line.
- **Patch** versions fix bugs and improve performance without changing behaviour that a customer relies on.

Each connector update has a changelog entry in the connector release notes. The entry lists every behaviour change, every schema change and every issue that was fixed. Customers who use a connector receive an email when a new version is available, so they have time to test before they upgrade.

The connector SDK keeps backward compatibility inside a major version. A connector built on SDK v3 keeps working after any v3 patch release, even when internal SDK code has been refactored. A new SDK major version, such as v4, is announced in the engineering blog and to connector maintainers with enough notice for them to plan. Every connector must move to the new SDK major to keep receiving support in that ecosystem.

## Certification States

Every connector has one of three certification states. The state decides what the connector can be used for, what support it gets and whether it can be sold.

| State | Production use | Support | Sales |
|---|---|---|---|
| Certified | Yes | Full SLA under the Support SLA Policy | Eligible for enterprise sale and listed as recommended |
| Preview | Only for evaluation or non-critical use | Best effort, not covered by the standard SLA | Not listed in sales materials |
| Community | Available to deploy, with no warranty | Limited coordination only | Not listed in sales materials |

### Certified

A connector becomes Certified after it passes two checks. The first is a security review by the Information Security team, led under the CISO. The review covers how the connector authenticates, how it stores credentials, how data is encrypted, who can access what and whether the code has known vulnerabilities. A connector must not leak credentials, must store them in the approved secrets manager and must validate all input.

The second is a load test. The connector must run at the throughput it is marketed for, sustained for at least one hour, with monitoring and alerts switched on. A connector marketed at 1,000 events per second must be tested at that rate for at least one hour before it can be labelled Certified.

Certified connectors get priority fixes and security patches. A security patch is released within 24 hours of the vulnerability being confirmed, and customers are told when it is available.

### Preview

A Preview connector is still in development. It works in most environments, but its behaviour can change between releases and it can meet edge cases that the team has not seen before. A customer can use a Preview connector to evaluate Relay or for a proof of concept, where data loss would be an inconvenience and not a problem. Preview connectors are not listed in the recommended catalog or in sales materials.

A connector usually stays in Preview for **two to four months** before it is promoted. During that time, the team collects telemetry and feedback to find missing schema mappings, gaps in retry logic, timeout cases and configuration mistakes that customers are likely to make.

### Community

Community connectors are maintained by partners or by outside open-source maintainers. They ship with Relay and can be deployed, but they carry no warranty and no service-level agreement. A maintainer can stop updating a Community connector or archive it without notice to customers.

Support tickets about Community connectors are triaged at a lower priority. Engineering is not expected to fix a Community connector bug for a customer. Support escalates to the maintainer through the channel listed on the connector's readme and can share limited information to help the customer. Before a Community connector is recommended to a customer, the support engineer checks the readme, the documentation and the community forum for the connector's current maintenance state and how many customers use it.

## Promotion and Deprecation

A connector moves from Preview to Certified when the security review, the load test and the telemetry review are all complete. The promotion is recorded as a change under the Change Management Policy.

A Certified or Preview connector can be scheduled for sunset. When that happens, engineering publishes a deprecation notice on the Relay status page, emails every customer who uses the connector and adds the notice to the connector release notes. The notice names the last patch version that will be supported and the recommended replacement.

Existing integrations keep working after a deprecation notice. New integrations cannot select a deprecated connector in the user interface. Support for a deprecated Certified connector continues for a fixed period after its final patch release. After that period, support may be limited or escalated, and customers are expected to move to the replacement.

## Version Pinning

Customers with complex integrations can pin a connector to a specific version in the connector settings. A pinned connector keeps receiving security patches, but it does not receive feature updates or breaking changes.

Pinning is common for large integrations where testing a new version takes significant work. It is not a permanent answer. Every version reaches an end-of-life date, after which it stops receiving security patches. Support should remind customers who pin a version to plan the upgrade, and should give them the end-of-life date for the version they are on.

## Connector Families

Connectors fall into four families. The family sets the sync pattern, the monitoring and the most common support questions.

- **Database connectors** read from relational databases and move rows into Relay.
- **Application connectors** read from and write to SaaS and business applications, such as CRMs, ticketing systems and billing systems.
- **File, object store and streaming connectors** read from and write to files, object storage and event streams.
- **Warehouse and destination connectors** write Relay data into analytical stores and into Hub.

## Database Connectors

Database connectors are the most common family, and they account for a large share of support tickets. The main design choice is between change data capture (CDC) and polling.

### CDC and Polling

**CDC connectors** read the database's transaction log directly. They see inserts, updates and deletes as they happen, with very little load on the database, and they keep transaction boundaries, so a multi-row change arrives in one piece. CDC is the preferred pattern when the database supports it.

**Polling connectors** run a query on a schedule and look for rows where a timestamp or an increasing ID has moved on since the last run. They are simpler to set up and work with databases that do not expose a log. The costs are higher latency, measured in minutes or hours, and more load on the source as tables grow. Polling connectors cannot see hard deletes unless the source keeps a delete marker.

### Example: PostgreSQL CDC

The PostgreSQL CDC connector uses logical replication to stream changes from the write-ahead log. Before it can be used, the source must have logical replication turned on, which means the `wal_level` setting is `logical`, and the connector's database user must have replication privileges.

On its first run, the connector creates a replication slot for itself. If the source fails over to a replica, the slot can be lost when the slot is not marked as permanent. A connector that loses its slot has also lost its position in the log, so it must restart from the beginning, and the destination receives duplicate rows. Production deployments must agree the replication failover procedure with the DBA team before go-live, and the customer's runbook must say how to recover a lost slot.

### Example: MySQL Binlog

The MySQL binlog connector reads the binary log in row format. It needs the binary log enabled in row format and the binlog retention set long enough to cover the longest expected outage. If the retention is shorter than the outage, the connector cannot resume from its saved position and needs a full resynchronisation, which runs as a separate job and is limited by the customer's agreed window.

### Example: SQL Server Polling

The SQL Server polling connector runs a query against a table on a schedule. It uses a rowversion or a timestamp column as the high-water mark. The minimum poll interval is 5 minutes for a single table. Tables with more than a few hundred million rows should use CDC if the database supports it, because a polling query on that size of table adds load that the database owners often do not accept.

### Database Connector Checklist

Before a database connector goes to production, the support engineer and the customer confirm the following:

1. The source user has only the privileges the connector needs.
2. The connector's source type matches the database version, and the version is on the supported list.
3. The sync schedule fits the customer's window for database load.
4. A failover test has been run, or the customer has agreed to run it.
5. The alerts for lag and for connection failures are routed to the customer's contact.

## Application Connectors

Application connectors call the APIs of SaaS products. They are the family where rate limits and API changes cause most of the problems.

### Rate Limits and Pagination

Most application APIs limit how many requests a client can make in a period. Relay connectors read each source's documented limit and slow down before they reach it. When a source returns a rate-limit response, the connector waits for the time it asks for and retries. A connector never retries more than **5 times** for a single request, and the failure is recorded as a sync error after the fifth retry.

Pagination is handled by the connector. Where the source paginates with a cursor, the connector stores the last cursor it used, so an interrupted sync resumes at that cursor and does not start again.

### Changes to Source APIs

Application vendors change their APIs. When a vendor announces a change, the connector team reads the notice, tests the connector against the change in a sandbox and releases a new connector version before the old API is turned off. A connector that depends on a retired API is marked as affected in the connector health dashboard, and its customers are emailed.

### Field Mapping

Application connectors map source fields to Relay fields in a mapping file that ships with the connector. Customers can override a mapping in the connector settings. Support must check the override before a ticket is closed, because an override is the most common cause of missing or wrong data after an upgrade.

### Application Connector Examples

| Connector | State | Typical use | Notes |
|---|---|---|---|
| CRM accounts and contacts | Certified | Customer master data for Hub | Uses cursor pagination and delta queries |
| Helpdesk tickets | Certified | Ticket history for reporting | Rate limit is reduced for free-tier sources |
| Billing invoices | Certified | Invoice status for finance reporting | Reads invoice status changes, not full history |
| Project tracker | Preview | Work item sync for planning | Custom fields are read in Preview only |
| Survey responses | Community | Customer feedback | Maintained by a partner |

## File, Object Store and Streaming Connectors

### Object Storage

Object storage connectors read files from buckets. They list objects in a prefix, compare each object's last-modified time and content hash with the record Relay holds and read only the new or changed files. Relay never reads a file that is still being written. A connector waits for a file to be stable for 5 minutes before reading it, unless the customer has set a different delay in the connector settings.

Files larger than 2 GB are read in ranges, so an interrupted read resumes from the last complete range instead of starting over.

### SFTP and Shared Drives

SFTP connectors poll a directory for new files. Each file is moved to an archive folder after it is read, which keeps the source directory clean and makes reprocessing easy. The customer chooses whether to keep or delete the originals, and the connector never deletes a file it has not read successfully.

### Event Streams

Stream connectors read from event streams in order, within each partition. Relay commits its position only after the record has been written to the destination, so a failure causes a re-read, not a gap. Because of this, destinations must accept duplicates. The stream connector stamps each record with its partition and offset, so a duplicate can be found and dropped by the destination.

Stream connectors have a lag alert, which fires when the connector falls more than 15 minutes behind the head of the stream for 10 minutes in a row.

## Warehouse and Destination Connectors

Destination connectors write Relay data into analytical stores and into Hub. Each destination has a write mode.

- **Append** adds every record. It is used for event data.
- **Upsert** writes each record by key, replacing the existing row. It is used for master data.
- **Replace** rewrites a whole table in one step. It is used for small reference tables only and is never used on a table with more than 10 million rows.

Destinations report their write latency and their error count to the connector health dashboard. A destination that fails more than 1% of its writes over 30 minutes is flagged for review.

Hub destinations write through the Hub API, under the rate limits in the API and Integration Standards. A Hub destination that hits the rate limit slows its batch size, and it does not drop records.

## Sync Modes and Scheduling

Every sync runs in one of three modes.

- **Incremental** syncs read only what has changed since the last successful run. This is the default for every connector that supports it.
- **Full** syncs read the whole source. They are used for the first sync, after a schema change or when a customer asks for a rebuild.
- **Continuous** syncs run without a schedule and read changes as they arrive. Only CDC connectors and stream connectors support continuous mode.

The shortest scheduled interval is 5 minutes. Customers with large sources can set a longer interval, and Support can advise on the right one. A full sync that is still running when the next scheduled run starts is not started a second time; the scheduler records it as skipped and the customer sees a warning on the connector's status page.

## Errors and Error Codes

Relay sync problems are reported with codes in the E4xxx range. The Hub Error Code Reference lists every code, its meaning, its customer wording and its first diagnostic steps. The codes that come from connectors are:

- **E4xxx** codes for sync failures, such as a source that is offline, a replication slot that has been lost or a schema that has changed.

The Relay Sync Troubleshooting Runbook gives Support the step-by-step checks for each code. Engineering owns the codes. Support owns the wording the customer sees. A new connector error must be added to the Hub Error Code Reference before the connector ships.

## Health and Monitoring

Every Certified connector publishes metrics to the central connector health dashboard. The metrics are uptime, error rate, average sync time and resource use. Alerts are set on error-rate spikes and on connector unavailability. Alerts go to the on-call engineer for the connector's team, as set in the On-Call Rotation Policy.

Customers can see a simplified version of the dashboard for their own connectors. The simplified view shows the last successful sync, the next scheduled run and any open error. It does not show internal metrics.

A connector that is unhealthy for many customers is handled as an incident under the Incident Severity and Escalation Matrix. A problem that affects one customer is handled as a ticket.

## Security and Credentials

Connectors store customer credentials only in the approved secrets manager. A connector never writes a credential to a log, a ticket or the connector's own output. Credentials are rotated under the customer's schedule, and Relay supports rotation without a connector restart.

Connections to sources use TLS. A source that does not support TLS can be connected only with the customer's written approval and a note on the connector record. Data at rest in Relay is encrypted, and EU customer data is stored in eu-west, as described in the Platform Architecture Overview.

Security findings in connectors are handled under the patch schedule in the Security and Vulnerability Policy: critical within 72 hours, high within 14 days, medium within 45 days and low within 120 days. Certified connectors follow the faster 24-hour rule for security patches described above.

## Support Model

Support handles connector questions through the Relay support channels in the Support SLA Policy. Certified connectors follow the full SLA. Preview connectors follow a best-effort response. Community connectors are escalated to the maintainer after Support has done the first checks.

When a customer reports a sync problem, the support engineer starts with the Relay Sync Troubleshooting Runbook. If the runbook does not resolve it, the ticket goes to the connector's maintainer on the rotation, and the engineer keeps the customer informed.

## Testing a Connector Before Release

Every connector release passes the same four stages before it reaches customers. The stages are run by the connector's team, and the results are attached to the connector release record.

1. **Unit and contract tests.** The connector's code is tested against recorded responses from the source. Each mapping is checked against the mapping file, and any field that is added or removed fails the build until the mapping file is updated.
2. **Sandbox run.** The connector runs against a test instance of the source for at least one full sync cycle in each sync mode it supports. The run must finish without errors above the warning level.
3. **Failure drills.** The team stops the source, removes permissions, rotates a credential and forces a rate limit. For database connectors the team also drops the replication slot on the test instance. The connector must report the matching E4xxx code each time and must resume without manual steps once the fault is removed.
4. **Customer staging.** For major versions, a design partner runs the connector against a copy of their own data for one week before the release is marked available. Minor and patch versions skip this stage unless the change touches authentication or the mapping.

A release that fails a stage is not shipped. The team records the reason on the connector release record and reruns the stage after the fix. A failure drill that is skipped must be justified in writing and approved by the engineering manager of the connector team.

Connector releases are recorded as changes under the Change Management Policy. A connector release that changes a certified connector's behaviour for customers is a normal change, and it goes to the Change Advisory Board in the next weekly session.

## Requesting a New Connector

Customers and Sales can request a connector that is not in the catalog. Requests are logged in the product tracker and reviewed each quarter in the roadmap planning. A request is accepted when it has at least three customers who need it, or when a Sales deal depends on it and the Deal Desk has approved the scope.

A new connector starts in Preview. It appears in the public marketplace only after it has at least **three users**, so there is enough feedback to show it is viable.

## Retirement of Connectors

A connector that has no active customers for 12 months is retired. Retirement follows the deprecation steps in this catalog. Its code is kept in the repository for 3 years after retirement so that old integrations can be checked.

## Related Policies and Documents

- Hub Error Code Reference: the codes that Relay syncs report.
- Relay Sync Troubleshooting Runbook: the Support steps for sync problems.
- Platform Architecture Overview: regions, data residency and the broker that carries sync events.
- Support SLA Policy: the response and resolution targets for each ticket priority.
- API and Integration Standards: rate limits and webhook rules that Relay follows for Hub destinations.
- Security and Vulnerability Policy: the patch schedule for connector security findings.
- Incident Severity and Escalation Matrix: how an unhealthy connector becomes an incident.
- Postmortem: INC-20931 Relay Sync Outage: a broker certificate failure that stalled syncs in September 2026.
