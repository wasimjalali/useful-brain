---
document_id: bw_support_support_channels_and_hours
title: Support Channels and Hours
source_name: Brightwell Support Channels and Hours
source_path: brightwell/support/support-channels-and-hours.md
department: support
access_scope: public
allowed_roles: []
allowed_departments: []
version: "3.0"
effective_date: "2026-03-02"
---
# Support Channels and Hours

## Purpose

This policy sets out how customers reach Brightwell support, when support is staffed, and what a customer can expect from each channel. It applies to Hub, Relay, Lantern and Insight customers on every paid plan. The priority levels that set response targets are covered in the Support SLA Policy, and the ticket rules are in the Ticket Handling and Priority Policy.

Support is owned by the VP Customer Support, Grace Abernathy. Customer support is staffed from three offices: Denver, Toronto and Dublin.

## Support Channels

Brightwell offers four ways to get help.

- **Email** to `support@brightwell.example`. Every email creates a Helm ticket automatically.
- **Chat** from inside the Helm portal and from the product help menu. Chat is available on all plans.
- **Helm portal**, where customers open tickets, follow their status and read their history. The portal is available on all plans.
- **Phone**, for Hub Enterprise customers only. Phone is not offered on Hub Essentials or Hub Professional, and a customer on those plans who asks for a phone call is pointed to chat or email.

Every channel writes into the same Helm ticket history. A customer who emails, then chats, then opens a ticket sees one thread with one ticket code in the format `SUP-######`. Support agents do not start a second ticket for the same issue. If a chat turns into a longer problem, the agent converts it to a ticket and keeps the transcript attached.

Status updates for incidents and planned maintenance are published on the status page at `status.brightwell.example`. The status page is not a support channel for individual tickets, and agents do not answer ticket questions there. See the Status Page Guidelines for how notices are written.

## Staffing and Hours

Support is staffed from 07:00 to 19:00 local time, Monday to Friday. The three offices cover the day in turn, so the queue follows the sun from Denver to Toronto to Dublin.

- **Denver** staffs the start of the day for customers in North America West.
- **Toronto** takes over the queue when Denver's shift ends, and covers North America East.
- **Dublin** covers the EMEA queue and takes over the open queue at the end of the Toronto shift.

Each office hands its open tickets to the next office in a written handover note. The note lists every ticket that is waiting on the customer, on engineering or on a deadline within the next four hours. Handover notes are written in Helm, and the receiving office confirms the handover in the queue.

Weekend coverage is provided for P0 tickets only. Weekend P0 tickets go to the weekend on-call support engineer, and the P0 response target in the Support SLA Policy still applies. Non-P0 tickets received at the weekend wait for the next Monday shift.

Support closure days follow the office closure calendar for each office. For the dates, see the 2027 Office Closure Calendar. When one office is closed, its queue moves to the next open office, and the handover note records the change.

## Business Hours

Business hours for SLA purposes are 07:00 to 19:00 local time at the office that owns the ticket, Monday to Friday, excluding office closure days. P2 and P3 response and resolution targets run on business hours. A ticket received outside business hours starts its clock at 07:00 local on the next business day.

P0 and P1 tickets run their clocks around the clock, whatever the hour.

## Response Expectations by Channel

Response targets depend on the ticket priority, not on the channel the request came in through. The Support SLA Policy sets the targets:

- P0: first response within 20 minutes, resolution target 4 hours.
- P1: first response within 2 hours, resolution target 1 business day.
- P2: first response within 8 business hours, resolution target 5 business days.
- P3: first response within 2 business days, resolution target at the next release.

Chat is answered by a person during staffed hours. If a chat has no agent response within 15 minutes, the chat offers to open a ticket so the request is not lost. The 15-minute chat rule is a support standard and not an SLA target. Email and portal submissions wait in the same queue as tickets created by phone.

A customer who says a channel failed them, for example an unanswered chat or a phone call that was never returned, has a complaint to make. Log it as a complaint under the Customer Complaint Escalation Path. Do not treat the channel failure as a normal ticket.

## Phone Support for Hub Enterprise

Phone support is for Hub Enterprise customers only. The phone number is listed in the Helm portal for each account, and a Hub Enterprise customer can ask for a callback from the portal as well. Phone calls are logged against the customer's account and create a ticket when the call needs follow-up.

Phone is staffed during the same hours as chat and email. Weekend phone calls reach the weekend on-call support engineer for P0 tickets only. A Hub Enterprise customer with a non-P0 issue at the weekend is asked to open a ticket in Helm and will get a response in the next business day's queue.

## Out-of-Hours Coverage

Out-of-hours coverage exists for P0 issues. The weekend on-call support engineer carries the P0 queue and the phone line for Hub Enterprise. If the on-call engineer does not acknowledge a P0 within 10 minutes, the page goes to the support manager on call, and then to the VP Customer Support.

Support on-call and engineering on-call work together on a P0 that is also a production incident. The support engineer owns the customer-facing ticket, and the engineer on call owns the technical response.

## Holiday Coverage

Each office publishes its holiday plan in the 2027 Office Closure Calendar. When an office is closed, the queue moves to the next open office under the same handover rules. Support does not stop for holidays.

## Related Policies

The Support SLA Policy sets the response and resolution targets that the hours in this policy feed into. The Ticket Handling and Priority Policy explains how each ticket is classified and assigned. The Customer Complaint Escalation Path covers complaints, which have their own response times and do not run on the ticket clock. The Status Page Guidelines cover incident and maintenance notices. The Office and Facilities Guide covers the offices that the coverage schedule relies on.
