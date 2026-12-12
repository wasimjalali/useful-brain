# Facts added by the support department

Every specific value below is invented for this corpus and is not in the fact sheet, unless it is marked (interpretation), which means it is derived from a fact-sheet rule.

## agent-performance-scorecard
- Scorecard recalculated on the first business day of each month; owner is the VP Customer Support (Grace Abernathy).
- CSAT counted as share of closed tickets rated 4 or 5 out of 5.
- QA sample is 10% of closed tickets each week; QA scored per ticket.
- Productivity = closed tickets per productive day, compared with team median; scored 2 points lost per point under median.
- Scoring: 5 points lost per percentage point short of target (CSAT, SLA, QA).
- P0 gate: a P0 first response over 20 minutes caps the overall score at 70 for the month.
- Bands: 90 and above exceeds; 75-89 meets; 60-74 needs development with a plan reviewed after 60 days; below 60 at risk.
- Scorecard data kept 2 years; scorecard reports used as SOC 2 evidence.
- Agents with more than 3 ESC-2 or higher complaints in a quarter have CSAT figures reviewed.
- Quarterly check-ins and manual-adjustment note rule.

## support-channels-and-hours
- Each ticket channel writes to one Helm ticket; chat offers to open a ticket if no agent reply within 15 minutes.
- Business hours for SLA purposes = 07:00-19:00 local, Mon-Fri, excluding office closure days (interpretation of the staffed hours).
- P0 and P1 clocks run around the clock (interpretation; the fact sheet gives P0 response only as a time, not a clock rule).
- Follow-the-sun handover order Denver, Toronto, Dublin; handover note lists tickets due within 4 hours.
- Weekend non-P0 tickets wait until Monday's shift (interpretation of "weekend coverage for P0 only").
- Weekend P0 still carries the 20-minute response target (interpretation).
- P0 not acknowledged in 10 minutes passes to support manager on call, then VP Customer Support (support-only chain, distinct from the engineering on-call chain).
- Hub Enterprise phone numbers listed in Helm; callback request available in the portal.
- Holiday plan reviewed quarterly and signed off by the VP Customer Support.
- Territory mapping: Denver covers North America West, Toronto covers North America East, Dublin covers EMEA (from fact sheet territories).

## customer-complaint-escalation-path
- Luis Ortega (Denver) and Fiona Gallagher (Dublin) named as the support managers covering North America West and EMEA; Toronto manager not named.
- ESC-1 logged on first sign of complaint; over-logging preferred.
- ESC-2 entered when complaint is open after ESC-1 acknowledgement or customer asks for a manager (timing not given in fact sheet).
- ESC-3 triggers: open 5 business days after ESC-1 log; legal, regulator or media mention; goodwill above $2,000; annual contract value above $100,000.
- ESC-3 review target 3 business days (fact sheet) and General Counsel copied on legal or regulator mention (invented).
- ESC-4 office notified the same day (invented; the fact sheet gives only the 1 business day response).
- ESC-4 complaints reported to the board at the next quarterly meeting (invented).
- Goodwill above $10,000 approved by the CFO, Priya Natarajan (extends the fact-sheet CFO refund rule to goodwill; invented).
- Complaint records kept 7 years from complaint date (invented; the fact sheet has 7 years for HR records only).
- Complaints about billing disputes route to billing (no numbers).

## data-subject-request-process
- Helm ticket type "Data request"; ticket created within one business day of receipt.
- Five request types: access, correction, export, deletion, objection.
- Verification rules: customer admins checked against Helm account list; photo ID for deletion and large exports (invented).
- Brightwell acts as processor for end-user data; individuals referred to the customer administrator (interpretation consistent with the DPA rules).
- Escalation: open on day 25 to privacy team lead; DPO told on day 30 if no extension notice; VP Customer Support told on day 45 (invented).
- Legal approves refusals, regulator requests, requests covering more than 100 end users, and disputed-customer requests (invented thresholds).
- General Counsel owns regulator requests (invented assignment).
- CISO copied on deletions touching logs (invented).
- Privacy team reports quarterly to Legal and the CISO (invented).
- Refusal complaints go to the General Counsel through legal@ (routing invented; address is from the fact sheet).

## customer-onboarding-checklist
- Roles: customer success manager (CSM), implementation engineer, support trainer.
- Onboarding plan sent within 2 business days of kickoff; customer approval within 5 business days; CSM follow-up on day 3.
- Security checklist complete by end of week 2; administrator MFA enforced.
- Two training sessions in week 3; makeup available within 30 days of go-live.
- Success check calls on days 7, 14 and 30 after go-live.
- Handover to support 2 weeks after go-live (fact sheet); handover pack contents listed; support joins the day 30 success call (invented).
- Milestone slip of more than 5 business days escalates to the support manager for the region.
- Go-live past 6 weeks from signature escalates to the VP Customer Support and finance.
- Onboarding metrics reported monthly to the VP Customer Support.
- Larger implementations (including Relay or Lantern) use the date in the plan instead of the 6-week target (invented).
- Go-live change window Wednesday or Thursday 15:00-18:00 UTC (fact sheet change window applied).

## knowledge-base-article-guidelines
- Articles over 500 words split into sections.
- Urgent SEV-1 or SEV-2 articles may publish after technical review; editorial review within 5 business days.
- Articles without an owner unpublished after 90 days.
- Retired articles kept 2 years.
- Articles with no views in 12 months flagged for retirement review.
- Policy-change updates to articles within 5 business days.
- Owner replacement within 10 business days of owner leaving or changing role.
- Internal codes listed as SUP, ESC, CHG and KB (usage rule invented).
- Monthly freshness report and quarterly duplicate report.

## support-sla-policy
- Ticket assigned to on-call support engineer within 15 minutes; support manager copied on every P0 and P1.
- Enterprise = annual value above $100,000 (also used in ticket policy and complaint policy).
- Clock stops only while waiting on customer; restarts on reply.
- P1 clock runs around the clock (interpretation; fact sheet gives no clock rule for P1).
- P2 reclassified to P1 when impact grows; clock kept from creation.
- P3 turned bug reclassified as P2.
- Closed-no-response after three follow-ups over 10 business days.
- SLA credit approved by the support manager; request window 30 days (fact).
- Monthly SLA report by region.

## ticket-handling-and-priority-policy
- Six statuses: new, in progress, waiting on customer, waiting on engineering, resolved, closed.
- Resolved closes after 5 business days with no objection.
- Reopen allowed within 7 days of closure, original code and SLA position kept.
- Update cadence: P0 at every change and at least every 4 hours; P1 at every change; P2 every 2 business days; P3 every 5 business days.
- Priority corrections by support manager within one business day.
- Ownership changes limited to two without manager review.
- Weekly QA sample 10% of closed tickets.
- Ticket data kept 7 years as customer relationship records (invented; fact sheet gives no ticket retention).
- P2 bug fix target next release or the one after; P3 bugs triaged next sprint.

## status-page-guidelines
- Support duty lead posts; incident commander approves SEV-1 first notice.
- SEV-1 first notice follows approval; response within 10 minutes (fact sheet).
- SEV-3 and SEV-4 have no fixed status page rhythm (interpretation).
- Notice structure: five parts; three templates (investigating, identified, resolved).
- Operations team posts maintenance notices; duty lead checks customer list.
- Postmortem for SEV-1 and SEV-2 published within 5 business days of closure (fact sheet counts from the incident; interpretation).
- Corrections shown on the page with original text kept (invented).

## support-macros-library
- MAC-01 to MAC-12 with the given titles and use cases (IDs in the fact sheet format).
- P0 macro promises an update at least every 4 hours (matches the ticket policy).
- Macros reviewed every 6 months (matches KB review cycle).

## relay-sync-troubleshooting-runbook
- Sync states: Running, Paused, Failed, Waiting (invented names).
- Default batch window 15 minutes (invented); a sync waiting more than two batch windows counts as stalled.
- Clock skew threshold 10 seconds (invented).
- Batch stages: read from source, shape rows, validate, write to destination, commit checkpoint (invented).
- Relay error codes referred to only as the E4xxx range (no specific codes invented).
- Support does not change credentials, checkpoints or schemas; pause and resume require customer permission and a ticket (invented process).
- Source provider rate limits are separate from the Brightwell 600 requests per minute limit (interpretation).
- Disaster declaration: COO or CTO, VP Engineering after 30 minutes if both unreachable (fact sheet operations rule, restated).
- Engineering owns regional failover under the Disaster Recovery Runbook (interpretation).
- Support handover note contents and "waiting on engineering" status use (invented detail).
- Log access: read-only in the support console (invented).

## lantern-portal-admin-guide
- Lantern roles: Owner, Administrator, Member, Viewer (invented role names); Viewer is default invitation role.
- Administrators see the audit log for 90 days; Owners export the full log (invented limits).
- Invitations expire after 7 days.
- Idle timeouts: administrators 30 minutes default, end users 60 minutes default, both adjustable from 15 to 120 minutes.
- Draft kept 10 minutes after administrator sign-out.
- Account lockout after 5 failed attempts in 15 minutes, locked for 15 minutes.
- Attachments up to 10 MB per file, 5 files per request.
- Record import: CSV, up to 50,000 rows per file, record reference as first column.
- Default request statuses: Received, In review, Waiting for end user, Resolved, Closed; up to three custom statuses added.
- Requests waiting for end user for 14 days appear on a follow-up list.
- Five notification events; delivery results shown for 7 days.
- Portal region fixed after go-live (invented constraint).
- Monthly owner checks; signing certificate checked at least 60 days before expiry (invented).
- Lantern admin MFA enforced by the product (invented enforcement; fact sheet only says MFA required everywhere).
- Audit log retention: security logs 6 years, access logs 1 year (fact sheet, applied to Lantern).
- Export 30 days after cancellation; deletion 60 days after contract end (fact sheet).
- Hosting region rules (fact sheet).
- Sign-in error range E1xxx (fact sheet range only).
