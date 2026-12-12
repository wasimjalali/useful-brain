# Engineering: invented facts (not in fact-sheet)

## api-and-integration-standards
- Version 2.1, effective 2026-03-02.
- Access tokens and client secrets issued through the developer portal (name only).
- TLS 1.2 or higher for every connection.
- Rate-limit response: 429 with Retry-After header in seconds; keys can be suspended after abuse.
- Webhook signing: HMAC-SHA256 in header X-Brightwell-Signature.
- Deprecated endpoints return a Deprecation header.
- Idempotency is handled by event handlers (no numbers).
- Offset paging not offered on new endpoints.

## change-management-policy
- Version 3.0, effective 2026-01-05.
- Change types table and approval owners (standard = owning engineering manager; normal = CAB; emergency = on-call engineering director, ratified by CAB chair).
- Standard changes may run Monday to Thursday under the Code Deployment Policy (normal changes run in the Wed/Thu window).
- During the freeze only emergency changes may run.
- CAB membership by role (chair is "the CTO's delegate"; members: engineering manager, Support representative, Operations representative, Information Security representative).
- Emergency changes: CAB chair ratifies within 2 business days (fact); if not ratified, next CAB review.
- Failure review within 5 business days of a failed or rolled-back change.
- Change records kept 3 years; monthly change report content.
- CHG-5812 approval narrative (approved by on-call engineering director, tested via canary, ratified within 2 business days, rollback not needed).

## code-deployment-policy
- Version 3.0, effective 2026-02-02.
- Approvals: engineering manager of owning team; second approval from security group reviewer for authentication, billing or data export changes.
- Signed build artifact with build number.
- No deployments started within two hours of end of owning team's working day.
- Friday deployment exception needs CTO written approval.
- Canary stage 3 (25% for 2 hours) and stage 4 health signals (p95 latency, throughput).
- Manual rollback permitted by deploying or on-call engineer.
- Retrospective/review within 5 business days (rollback review; emergency retrospective).
- Three emergency deployments in a month from one team triggers CTO testing review.

## incident-severity-and-escalation
- Version 2.0, effective 2026-04-01.
- SEV-2 still open after 4 hours reviewed by VP Engineering.
- Incident commander named when SEV-2 declared or above.
- Severity change rule: on-call engineer chooses higher when in doubt; CTO can change severity.
- Role names: VP Customer Support coordinates customer comms.
- Status page cadence for SEV-1 30 min and SEV-2 hourly (fact-sheet covered).

## on-call-rotation
- Version 2.0, effective 2026-01-12.
- Each product team runs its own rotation.
- Engineers must reach a production-access laptop within 30 minutes of a page.
- Overnight-page threshold uses fact-sheet numbers; day off in lieu taken within the following month (invented timing).
- Shift swap rule: no engineer primary two weeks in a row (invented).
- On-call log and calendar kept 3 years.
- Incident-commander role rotates through on-call engineering managers and directors.
- Engineers complete on-call training and shadow one week before first shift.
- Escalation logs written to the incident record.

## security-and-vulnerability-policy
- Version 3.0, effective 2026-04-20.
- Access removed/ reviewed quarterly by managers; access removal logged with reason.
- Shared accounts prohibited.
- Compensating controls for unpatched critical vulnerabilities; CISO's team reviews register weekly.
- Penetration test results: critical finding patched within 72 hours.
- Security-sensitive changes (authentication, billing, data export) need two reviewers, one from security group; CISO can formally accept a finding.
- Extra training module for authentication/billing engineers.
- Secrets stored in an approved secrets manager; exposed secret rotated at once.
- Staff may not test vulnerabilities on production without CISO approval.
- Customer breach notice via Data Processing Addendum Handbook (no numbers).

## software-development-lifecycle
- Version 4.0, effective 2026-03-09.
- Sprint planning on the first day of the sprint; review and retro at sprint end.
- Quarterly roadmap planning signed off by CTO (fact-sheet: quarterly roadmap planning).
- Code review first-review target one business day; escalation after two business days (invented).
- Quarantined flaky tests tracked on team board; fix or quarantine within one sprint.
- Relay and Lantern ship on their own schedules agreed in quarterly planning.
- Relay 5 "planned for Q1 2027" (fact-sheet).

## system-log-retention-policy
- Version 2.0, effective 2026-01-15.
- Development environment logs 30 days (invented).
- Retention job runs daily; each deletion recorded.
- Backups can hold logs up to 30 days after production deletion (invented lag).
- Legal hold code format HLD (invented; no number).
- Security log classes list: break-glass events and incident records included.
- Monthly deletion verification by engineering manager.

## postmortem-inc-20931
- Version 1.0, effective 2026-09-29 (5 business days after 2026-09-22).
- Timeline (all UTC on 2026-09-22): cert expiry 05:58; first handshake failures 06:03; page 06:41; ack 06:49; INC opened 07:05; commander and status page 07:12; cert expiry confirmed 07:30; first broker node 07:44; all nodes 08:20; last stalled sync recovered 09:15 (3h12m from 06:03); backlog cleared 09:40; resolved 10:04.
- Stall window interpreted as 06:03 to 09:15 (consistent with 3h12m).
- No alert on repeated connection retries (invented detection gap, 38 minutes to page).
- Renewal job scheduled 30 days before expiry; credentials changed in an unrelated change the previous month (invented cause detail).
- Support volume: 3 customers raised P1 tickets (invented).
- No customer data lost; no duplicates found in checks (invented).
- Hub views slower to refresh (invented impact detail).
- Action items with owners by role (Platform engineering lead; Relay engineering manager; Support engineering lead; VP Engineering) and due dates October 16, October 23, October 30, November 13 2026.
- Six action items total.

## platform-architecture-overview
- Version 1.0, effective 2026-02-16.
- Service layers: edge/API gateway, application services, shared services (identity, sessions, billing and entitlements, notifications, audit logging), data and messaging.
- Hub and Relay share identity, billing and entitlements, audit log (invented architecture).
- Relay sync workers write to a message-queue broker consumed by Hub and Insight (invented).
- Insight reads from same data stores (invented).
- Customers choose hosting region at signing; region change needs a planned migration and written agreement (invented).
- Logs for EU customers stay in eu-west (consistent with fact-sheet data residency; log rule invented).
- Diagnostic copies stay inside customer's region (invented).
- Scheduled maintenance named as platform window (fact-sheet).

## production-access-requests
- Version 1.0, effective 2026-03-16.
- IT portal flow: manager approval then system owner approval; both required.
- Standard access up to 12 months (invented).
- Access levels read, change, admin, with extra requirements (invented).
- Break-glass granted by the on-call engineering director; recorded on incident (invented approver).
- Break-glass reviewed by CISO's team within 5 business days (invented).
- Break-glass misuse treated as security incident (invented).

## relay-connector-catalog
- Version 6.1, effective 2026-11-02.
- Certification: Certified, Preview, Community with support/sales rules; Preview two to four months before promotion (invented duration).
- Certified security patches within 24 hours (invented; not in fact-sheet).
- Connector release notes and email notice (invented process).
- Connector-level SDK backward compatibility within major (invented process, no numbers).
- Deprecation notice on the Relay status page (invented).
- Connector example names and states (PostgreSQL CDC, MySQL binlog, SQL Server polling, object storage, SFTP, event streams; application connectors CRM, helpdesk, billing invoices, project tracker, survey responses).
- SQL Server polling minimum interval 5 minutes; table size guidance "a few hundred million rows" (invented).
- MySQL binlog retention requirement (no numbers).
- Retries: maximum 5 times for a rate-limited request (invented; Hub E4302 retry matches).
- Object storage stability wait 5 minutes; files over 2 GB read in ranges (invented).
- Stream lag alert: 15 minutes behind for 10 minutes (invented).
- Destination write modes; Replace not used above 10 million rows (invented).
- Destination flagged when more than 1% of writes fail over 30 minutes (invented).
- Shortest scheduled sync interval 5 minutes (invented).
- Relay Connector retirement after 12 months with no active customers; code kept 3 years (invented).
- Connector request accepted with at least three customers; marketplace listing needs three users (fact-sheet silent; invented).
- Testing stages, one-week customer staging for major versions (invented).
- Relay credentials rotation without restart (invented).
- Encryption at rest in Relay (general statement).

## hub-error-code-reference
- Version 4.0, effective 2026-10-01.
- Error family owners (Platform engineering, Relay engineering, Finance and Platform engineering).
- Impact levels Critical/High/Medium/Low defined here (not in fact-sheet). Impact does not set SEV.
- Codes and customer wording: E1004, E1017, E1026 (60-second clock window), E1033, E1041, E1058, E1062, E4102, E4118, E4215, E4226, E4302 (stops after 5 attempts), E4417, E4433, E4580, E7001, E7052, E7118, E7210, E7304, E9001, E9112, E9204, E9340, E9518.
- E1017 escalation threshold: more than 20 distinct users in an hour is raised as an incident (severity per the Matrix).
- E4417 always SEV-1 or SEV-2.
- E4433 rate-limit wording (uses fact-sheet 600/min and bursts 100).
- E7 billing errors: Finance owns explanations (invented ownership).
- E9112 uses us-central to us-east (fact-sheet DR-07 context).
- Rule: code added before feature ships; codes never reused.
- Stream lag and destination error thresholds reference the Relay catalog (invented).
- Support procedures: security reporting to security@ (fact-sheet).

## hub-release-notes-2026
- Version 2.0, effective 2026-12-10.
- Headline features per release (invented): 9.0.0 work-order board paging at 200 items, inventory reservations model; 9.1.0 barcode scanning (Code 128, Code 39, EAN-13, QR), offline mode on Professional and Enterprise only, offline conflict handling, 14-day offline data default; 9.4.0 drag-to-reassign with travel-time estimate and override, default assignment mode "one technician", Insight data sets; 10.0.0-beta2 permissions model, rebuilt reporting engine, Enterprise-only invitation beta.
- Known issues and workarounds (invented).
- Hub 9.2.2 timezone bug description (fact: scheduling-calendar timezone bug; detail invented).
- Hub minor releases 8 weeks (fact-sheet); patches as needed (fact-sheet).
- Support period for previous major version and minor-version patch rule (invented).
- Admin roles and settings tables with menu paths (invented).
- Offline mode device-wipe behavior; conflict listed on history tab (invented).
- Upgrade checklist and FAQ (invented).
- Support schedules upgrades for Hub Enterprise (invented); Support does not roll back without admin agreement (invented).
- Reports tested on more than 10 million rows (invented).
- Insight licence is separate add-on (invented detail; pricing referenced only as 2027 price list BW-PL-2027).
- Helm used for upgrade reports (fact-sheet: Helm portal on all plans).
