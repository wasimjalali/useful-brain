# Facts added by operations (invented, not in fact sheet)

## Business Continuity Policy
- D1 to D4 meanings: D2 = one office unusable or a customer feature degraded for several hours; COO told within 1 hour. D3 = a Hub region unavailable to customers or two or more offices unusable; crisis team convened, executives told same day. D4 = business-wide.
- Office closure longer than 10 business days moves critical on-site roles to the nearest office.
- Declarations logged against an INC-##### record.
- Continuity exercises produce a written report to COO and CTO.
- Policy reviewed each January.
- Public statements about a disaster approved by the CEO.

## Disaster Recovery Runbook
- DR-01 to DR-14 step names, owners and exit conditions (DR-07 = database failover us-central to us-east, per fact sheet).
- Phase budgets: write freeze 10 min, pipeline quiesce 15 min, database promotion 30 min, traffic repoint 30 min, verification 45 min, write lift 5 min (total 135 min).
- Triage window: 30 minutes, no failover actions during it. Five triage checks.
- Disaster threshold: customer impact over 15 minutes, or restoration not credibly on track within 2 hours at the 30-minute mark.
- Provisional declaration by on-call lead when COO, CTO and VP Engineering unreachable; written notice to all within 30 minutes.
- Interim command rules; transfer acknowledgment within 60 seconds.
- Abort decision windows: 5 min (write freeze), 8 min (quiesce), 15 min (whole sequence).
- Standby replication lag under 60 seconds; transaction logs covering the last 30 minutes.
- Pre-failover snapshot at DR-06.
- Write freeze returns HTTP 403 with error `writes_frozen`.
- Pipeline quiesce query timeout 10 min.
- Promotion 15 to 25 min; health suite about 5 min; status posts every 5 min.
- Traffic repoint: graceful drain maximum 10 min; 90% and 95% migration milestones; posts every 5 min.
- Verification smoke tests run twice each.
- Corruption threshold: more than 5% of one account's data.
- Older backup restore needs written approval from CTO and VP Engineering; old primary kept offline at least one week.
- Status page first post within 15 min of declaration; updates every 30 min; follow-up email promises full update within 2 hours.
- Stand-down buffer: 30 minutes after all-clear; issues every 20 minutes for several cycles escalate to CTO.
- Hand-off document filed in incident archive.
- Post-event review within 48 hours of stand-down; written report within 1 week; recommendations decided within 30 days.
- Quarterly-style exercise log content; exercises reset standby to a snapshot 30 min before test start.
- Email customer notices use the incident notice template in Helm.
- OPEN ITEM: no failover target for eu-west named; CTO to name one in Platform Architecture Overview. Runbook says EU data stays in EU meanwhile.

## Equipment Return Policy
- Asset tag format AST-####.
- IT sends a prepaid return box to remote leavers' home addresses.
- Loaner reminders at 30 and 40 days.
- Equipment not returned 30 days after last working day referred to Finance; Controller decides recovery.
- Damage claim threshold $500 per incident; appeal within 10 business days, decided within 5 business days, appeal decided by Head of Facilities.
- Inspection within 2 business days; escalation to IT Director.
- Transfer: old device returned within 30 days of transfer date.
- Badge returned on last working day, deactivated same day.
- Quarterly sample check of wipe records.
- Wipe within 5 business days (fact sheet value, used exactly).

## Office and Facilities Guide
- Local facilities lead per office; hot-desking in all three offices.
- After-hours access request in PeopleDesk at least 1 business day ahead.
- Meeting rooms not checked in within 15 minutes of start are released.
- Visitor network access via IT guest account for the visit.
- Facilities request reference FAC-#####; answer within 2 business days.
- Parent room priority to returning parents; rooms cleaned daily.
- Reception does not accept personal packages.
- Quarterly facilities review of occupancy and spend.
- Accommodation requests raised with People (people@ mailbox).
- Facilities requests and desks booked in PeopleDesk (system roles per fact sheet).

## Scheduled Maintenance Policy
- Proposed Sunday posted on maintenance calendar at least 14 days ahead.
- Sunday window runs on public holidays unless COO moves it.
- Out-of-window work needs COO approval.
- Emergency maintenance approved by COO, or CTO if COO unavailable.
- Status page updated within 1 hour of emergency approval.
- Account-level maintenance: account owner notes customer 5 business days ahead.
- Post-maintenance review filed within 5 business days.
- Three emergency maintenances in a quarter trigger infrastructure backlog review.
- Maintenance records kept 3 years.
- Database queue set on last Friday of prior month.
- Approvals: Engineering lead for planned work.

## Purchasing and Vendor Policy
- Form field lists and routing via Procurement Forms and Workflow Guide (title only).
- Budget check runs in BuyFlow before approval.
- F-140 reviewed by Controller; repeated use reported to CFO.
- Bank detail changes verified by phone with vendor.
- Security review failure = vendor not registered, decision logged in BuyFlow.
- Annual vendor scorecard; 30-day improvement plan for vendors below threshold.
- Vendor concentration above 30% of spend flagged to CFO.
- Quarterly procurement report to COO and CFO.
- Purchase and vendor records kept 8 years (applies the fact-sheet financial records period).

## Laptop and Device Standards
- Device classes: engineering laptop, standard laptop, loaner.
- Engineering roles include platform and database roles.
- Replacement clock starts at first issue date.
- Early replacement approved by IT Director; repair must complete within 5 business days or device replaced.
- Required controls: disk encryption, MDM enrolment on day one, MFA on all accounts (fact sheet), critical vulnerability patches within 72 hours (fact sheet).
- IT confirms device requests within 2 business days.
- Loaners wiped before issue and on return.

## Fire and Emergency Procedures
- Fire wardens named on notice boards; lead warden per office; monthly walk-round.
- Drill records kept by facilities; drill calendar posted in PeopleDesk.
- Roll-call uses badge access list and visitor sign-in log.
- After-hours list held at reception; approval via PeopleDesk.
- Assembly points per fact sheet (Alder Street plaza, Harbour Lane car park, Larkspur Avenue parkette).
- Facilities alarm and fault log reviewed quarterly.
