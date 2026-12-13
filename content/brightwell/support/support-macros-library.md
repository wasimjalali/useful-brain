---
document_id: bw_support_support_macros_library
title: Support Macros Library
source_name: Brightwell Support Macros Library
source_path: brightwell/support/support-macros-library.md
department: support
access_scope: department
allowed_roles: []
allowed_departments: [support]
version: "1.4"
effective_date: "2026-05-04"
---
# Support Macros Library

## Purpose

Macros are canned replies that support agents insert into a Helm ticket or a chat. They save time on questions that come up many times, and they keep the answers the same across Denver, Toronto and Dublin. This library lists each approved macro with its ID, the situation it fits and the text the agent sends.

Agents may edit a macro before sending it to fit the customer's name and the ticket details. Agents may not change the numbers, dates or policy statements in a macro. If a macro's numbers look wrong, the agent stops and raises it with the support manager. The numbers in every macro match the Support SLA Policy, the Customer Refund Policy, the Data Subject Request Process and the Status Page Guidelines.

Macro IDs run from MAC-01 to MAC-12. The ID is shown in Helm so that reporting can show how often each macro is used.

## Macro List

### MAC-01: Ticket received

**Use when:** a new ticket arrives at any priority and no other macro fits.

**Text:** "Thank you for contacting Brightwell support. Your ticket is [SUP-######] and it has been given priority [P-level]. Your next step is [next step] and you can expect the next reply by [time]. Your named contact is [agent name]."

### MAC-02: P0 acknowledgement

**Use when:** a ticket is classed as P0, meaning production is down for all users with no workaround.

**Text:** "We have treated your ticket [SUP-######] as a production outage and it is assigned to our on-call support engineer. You will receive a first response within 20 minutes. We will update you at every change in status and at least every 4 hours until service is restored."

### MAC-03: P1 acknowledgement

**Use when:** a ticket is classed as P1, meaning a major feature is broken with no workaround.

**Text:** "Your ticket [SUP-######] is classed as P1. A support engineer is assigned and you will receive a first response within 2 hours. Our resolution target is 1 business day."

### MAC-04: Waiting on customer reminder

**Use when:** the agent has asked a question that blocks progress and the customer has not replied.

**Text:** "We are waiting for the information we asked for on ticket [SUP-######]. If we do not hear from you within 7 days, the ticket will close automatically. You can reopen it within 7 days of closure, and it keeps its original place in the queue."

### MAC-05: SLA credit request

**Use when:** a customer asks whether they are owed a credit for a late response.

**Text:** "SLA credits are 5% of your monthly fee for each missed P0 or P1 response target, capped at 25% of the monthly fee in any one month. Credits apply to missed response targets only. To request a credit, reply within 30 days of the missed target and include the ticket number. We will confirm the outcome in writing."

### MAC-06: Complaint acknowledgement

**Use when:** a customer says they want to speak to someone about how a ticket was handled, and the complaint is logged at ESC-1.

**Text:** "We are sorry this has been frustrating. We have logged your concern as a complaint and [named owner] is reviewing your ticket history. You will hear from us within 1 business day. Our reply will confirm what happens next. It will not yet promise a particular outcome."

### MAC-07: Refund request routing

**Use when:** a customer asks for a refund during a ticket or a chat.

**Text:** "We have received your refund request. Monthly plans can be refunded in full within 7 days of the charge. Annual plans can be refunded in full within 21 calendar days of the subscription start. Refunds reach the original payment method within 10 business days. We will confirm the decision on ticket [SUP-######]."

### MAC-08: Data request received

**Use when:** a customer or a person asks for a copy, correction, export or deletion of personal data.

**Text:** "We have received your request about your personal data and logged it as ticket [SUP-######]. Our privacy team will reply within 30 days. If we need to check who is asking, we will tell you what we need. For questions about how we use personal data, see the Privacy Policy or write to privacy@brightwell.example."

### MAC-09: Data export after cancellation

**Use when:** a customer has cancelled and asks how to get a copy of their data.

**Text:** "You can export your data for 30 days after cancellation. Your data is deleted 60 days after the contract ends, so please finish your export within the 30-day window. To start the export, reply on ticket [SUP-######] with the account name and the administrator who will receive the file."

### MAC-10: Major outage update

**Use when:** a SEV-1 incident is live and the customer has asked for an update in a ticket or a chat.

**Text:** "We are aware of an outage affecting [product]. You can follow live updates at status.brightwell.example. During a major outage we post an update every 30 minutes. We will also reply on your ticket [SUP-######] when there is a change that affects you."

### MAC-11: Planned maintenance notice

**Use when:** a customer asks about planned work or about a maintenance notice they have received.

**Text:** "Planned maintenance happens in our maintenance window, Sunday from 03:00 to 05:00 UTC. Customer-affecting planned maintenance is announced at least 7 days ahead on status.brightwell.example and by email to your account contacts. Your notice is reference [MNT-####]. If you have a concern about the timing, reply on ticket [SUP-######] and we will look at it with you."

### MAC-12: Phone support request

**Use when:** a customer on Hub Essentials or Hub Professional asks to speak to someone on the phone.

**Text:** "Phone support is available for Hub Enterprise customers. On your plan, the fastest route is chat or email, and we will answer in the order your ticket arrived. If your issue is urgent and stops all users from working, please say so in the ticket and we will treat it as a P0. Your ticket is [SUP-######]."

## Related Policies

The Support SLA Policy sets the response and resolution targets quoted in MAC-02, MAC-03 and MAC-05. The Customer Refund Policy sets the refund windows quoted in MAC-07. The Data Subject Request Process and the Privacy Policy govern the answers in MAC-08 and MAC-09. The Status Page Guidelines set the update rhythm and the maintenance notice used in MAC-10 and MAC-11. The Customer Complaint Escalation Path governs MAC-06.
