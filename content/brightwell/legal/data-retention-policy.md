---
document_id: bw_legal_data_retention_policy
title: Data Retention Policy
source_name: Brightwell Data Retention Policy
source_path: brightwell/legal/data-retention-policy.md
department: legal
access_scope: public
allowed_roles: []
allowed_departments: []
version: "3.4"
effective_date: "2026-02-01"
---
# Data Retention Policy

## Purpose and Scope

This policy sets how long Brightwell Software, Inc. (Brightwell) keeps its records and data, and what happens when each retention period ends. It covers company records in every form, including paper, email, files, databases and backups, and it applies in all three offices (Denver, Dublin and Toronto).

Legal owns this policy, and the General Counsel, Ingrid Solberg, makes the final decision on retention questions. Where a law requires a longer or shorter period than this policy, the law applies. Questions about retention go to legal@brightwell.example.

This policy covers records. It does not cover system logs, which follow their own schedule in the System Log Retention Policy. Questions about logs go to Engineering.

## Retention Periods at a Glance

| Record type | Kept for | Clock starts |
|---|---|---|
| Financial records, including invoices, payment records and credit notes | 8 years | Date of the record |
| Contracts, including customer, vendor and partner agreements | 8 years | End of the contract, not signing |
| HR records, including personnel files, leave and performance records | 7 years | End of employment |
| Candidate data for open roles | 12 months | Date the candidate was last active in recruiting |
| Customer data, including data stored in Brightwell products | 60 days | End of the contract |
| Marketing and prospect data | 24 months | Last interaction with the prospect |

The sections below explain each category and the rules that apply to it.

## Financial Records

Financial records are kept for 8 years. This covers invoices, credit notes, payment records, bank statements tied to customer or vendor payments, and the supporting documents for expense claims. The 8 years run from the date of the record.

The Controller owns financial retention, and Finance keeps the archive.

## Contract Records

Contracts are kept for 8 years after they end. The clock starts when the contract ends, not when it is signed, so a three-year agreement signed in 2026 is kept until 8 years after its end date. This covers customer agreements, vendor agreements, partner agreements and non-disclosure agreements. The contract tracker stores each contract with its code, in the format CT-####, and the same code is used by Finance when it reconciles invoices to contracts.

## HR Records

HR records are kept for 7 years after employment ends. This covers personnel files, offer letters, performance reviews, leave records, disciplinary records and termination records.

HR records are held in the HR system. Access is limited to the HR team and the managers who need the information to do their jobs. Payroll records follow the financial record period above, because they are financial records. Exit interview notes are kept under the Termination and Offboarding Policy.

Each January and July, HR deletes HR records that have passed the 7-year period. Each deletion is recorded in the deletion log.

## Candidate Data

Data about candidates for open roles is kept for 12 months from the candidate's last activity in recruiting. Once the period ends, the candidate's application, interview notes and contact details are deleted.

## Customer Data

Customer data is data that customers store in Brightwell Hub, Brightwell Relay, Brightwell Lantern and Brightwell Insight, along with the customer's personal data that Brightwell processes for the customer.

Customer data is deleted 60 days after the contract ends. The first 30 days of that period are the export window, during which the customer can export its data. After the 60 days, the data is deleted from production systems, and the Deletion and Destruction rules below apply to backups.

A customer can ask for earlier deletion at any time through the Data Subject Request Process. Brightwell completes deletion requests within 30 days.

Customer data is not held longer because a customer is late paying. The suspension steps in the Customer Invoicing and Payment Terms do not stop the retention clock.

## Marketing and Prospect Data

Marketing and prospect data, meaning contact details gathered through forms, events and content downloads, is kept for 24 months after the last interaction. An interaction is an email opened, a meeting held or a website visit that identifies the person. After 24 months without an interaction, the record is deleted from the marketing system.

An opt-out is recorded permanently, and Brightwell keeps the minimum information needed to honour it. A prospect who becomes a customer moves to the customer data rules, and the 24-month clock stops.

## Deletion and Destruction

Deletion means the data is removed from production systems and from backups no later than the next backup rotation after the period ends. A backup that holds data past its period is removed at the next scheduled rotation, so real deletion can lag by up to 30 days.

Paper records are shredded by the Facilities team. Digital records are deleted using a deletion log that records the record type, the volume and the date. Deletion logs are kept for 3 years.

## Legal Holds

Data under a legal hold cannot be deleted, even if its retention period has ended. A hold is needed when there is a litigation hold or an investigation hold.

The General Counsel issues a litigation hold within 2 business days of a credible threat of legal action. Once a hold is issued, the owning department suspends deletion for the records it covers, and Legal records the hold in the legal system. The hold stays in place until Legal lifts it in writing.

Deleting records under an active hold is a serious breach of this policy. It is handled as misconduct under the Termination and Offboarding Policy.

## Who Owns What

Each department owns the retention schedule for its records.

- Finance owns financial and contract records.
- HR owns HR records and candidate data.
- Customer Support owns the deletion of customer data after a contract ends.
- Marketing owns marketing and prospect data.
- Legal owns the legal hold process and this policy.

A department that misses a deletion deadline has 30 days to fix it. A repeated failure goes to the CFO and to the Chief People Officer.

## Related Policies

- Privacy Policy: personal data rights, prospect data and individual requests.
- Data Processing Addendum Handbook: customer data deletion and return under the DPA.
- Contract Review and Approval: how signed contracts are stored and approved.
- Dispute Resolution Policy: legal holds during a dispute.
- Termination and Offboarding Policy: discipline for breaches of retention rules.
- IP and Confidentiality Policy: confidentiality obligations that continue after records are kept or deleted.
