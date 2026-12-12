---
document_id: bw_support_data_subject_request_process
title: Data Subject Request Process
source_name: Brightwell Data Subject Request Process
source_path: brightwell/support/data-subject-request-process.md
department: support
access_scope: department
allowed_roles: []
allowed_departments: [support, legal]
version: "1.6"
effective_date: "2026-05-11"
---
# Data Subject Request Process

## What This Process Covers

A data subject request, or DSAR, is a request from an individual to access, correct, export, delete or object to the use of personal data that Brightwell holds. Requests come from two kinds of people. Some come from a customer's administrator asking for data about the customer's own users. Others come from a person whose data Brightwell holds directly, such as a prospect, a billing contact or a visitor to a Brightwell website.

This process is run by the support privacy team, with the VP Customer Support as owner, and it is supervised by the Data Protection Officer (DPO), Aoife Brennan.

Support agents do not answer a DSAR themselves. Their job is to recognise the request, log it and pass it to the privacy team within one business day.

## How Requests Arrive

A DSAR can reach Brightwell in three ways:

- By email to `privacy@brightwell.example`, which the privacy team monitors during business hours.
- Through a Helm ticket, where a customer or a person asks for their data in the ticket.
- Through a chat, if the person is writing in and the agent sees a request for data.

Whichever way it arrives, the agent opens a Helm ticket with the `SUP-######` code and sets its type to Data request. The ticket is then assigned to the privacy queue. The agent records the request type, the requester's name and contact details, the account name if it applies, and the data scope, which is the data categories the person is asking about.

A DSAR is not a normal support ticket. It does not run on the Support SLA Policy clock. It runs on the 30-day response window in this process. If a request is really something else, such as a refund or a complaint, the agent moves it to the right process, closes the Data request ticket as routed and links the new ticket. A refund request, for example, goes to the Customer Refund Policy.

## Request Types

The privacy team sorts each request into one of five types. The type decides the steps that follow.

| Type | What the person asks for | Typical steps |
|---|---|---|
| Access | A copy of the personal data Brightwell holds | Collect data, review for third-party content, send a secure copy |
| Correction | A change to inaccurate data | Confirm the correct value, update the record, tell the requester what changed |
| Export | Their data in a machine-readable file | Produce a CSV or JSON file, send it through the secure channel |
| Deletion | Removal of their data | Confirm scope, delete from production and backups, record the deletion |
| Objection | A stop to a specific use of their data | Record the objection, stop the use, confirm the change |


## Verifying the Requester

Before any data leaves Brightwell, the privacy team checks who is asking. The checks depend on the kind of requester.

- **Customer administrators** are verified against the list of administrators on the customer's account in Helm. The request must come from an address already on that list.
- **Individuals whose data a customer holds** are referred to the customer's administrator, who verifies the person. Brightwell does not release that person's data directly, because Brightwell is the processor for that data.
- **Brightwell's own contacts**, such as prospects and billing contacts, are verified by the privacy team directly. The team asks for a reply from the address on file, and for high-risk requests, such as deletion or a large export, it asks for a copy of photo identification.

If identity cannot be verified, the request is paused and the requester gets a written note saying what is missing. The 30-day clock stops while verification is outstanding, and the pause is logged with its start and end dates.

## Response Windows

Brightwell answers a DSAR within 30 days. The window is extended once, by 60 days, when the request is complex or large, and the requester must be told in writing that the extension applies. The privacy team sends that notice within the first 30 days.

Inside the window, deletion requests are completed. Deleted data is removed from production systems straight away, and from backups at the next backup cycle, in line with the Data Retention Policy. Export files are sent in CSV or JSON. Correction requests are applied and the requester is told what changed.

Refusals are rare. A refusal is given in writing with the legal basis for it, and the Legal team approves it before it is sent. A requester who disagrees with a refusal can complain to the General Counsel through legal@brightwell.example.

## Roles and Approvals

The privacy team owns the request work day to day. Legal approves refusals, requests from regulators, requests that cover more than 100 end users, and any request where the customer is in a dispute with Brightwell.

Requests from regulators are handled by Legal directly, outside this process.

Where a deletion touches logs, the Chief Information Security Officer's team is copied. Logs that hold no personal data are not returned in a DSAR export.

## Escalation and Missed Deadlines

A request that is still open on day 25 is escalated to the privacy team lead. If it passes day 30 without an extension notice, the DPO is told the same day. If it reaches day 45, the VP Customer Support is told as well.

A request that reveals a personal data breach is handled under the Incident Severity and Escalation Matrix, and the suspected breach is reported to legal@brightwell.example within 24 hours. Customers affected by a confirmed breach are told within 36 hours of confirmation. Regulators are told within 72 hours where the law requires it. These two timelines are separate, and each one is tracked on its own record.

## Records and Reporting

Every DSAR is recorded in the privacy system with its type, dates, verification steps, approvals and response. The privacy team reports request volumes, response times, extension rates and refusal rates to Legal and the CISO each quarter.

## Related Policies

The Privacy Policy sets the rights and the response windows this process applies. The Data Retention Policy sets how long data and records are kept. The Customer Refund Policy covers refund requests, which are routed out of this process. The Customer Complaint Escalation Path covers complaints about data handling. The Data Processing Addendum Handbook covers the subprocessor and breach terms that apply to customer data.
