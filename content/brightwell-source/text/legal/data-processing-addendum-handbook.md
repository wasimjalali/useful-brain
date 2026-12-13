---
version: "4.2"
effective_date: "2026-06-01"
---

# Data Processing Addendum Handbook

## Purpose and Audience

This handbook explains the Data Processing Addendum (DPA) that Brightwell Software, Inc. (Brightwell) uses with customers. It is written for account executives, Deal Desk reviewers, customer success managers, support leads and anyone who answers a customer's data protection questions. It explains when a DPA is needed, what each main clause does, which clauses can be discussed and which cannot, and who approves a change.

The handbook does not replace the signed DPA. If the handbook and a signed DPA ever seem to say different things, the signed DPA governs and you should tell Legal straight away.

Legal owns this handbook. The General Counsel, Ingrid Solberg, is the final approver for DPA positions. The Data Protection Officer, Aoife Brennan, owns the privacy side of the DPA and can be reached at privacy@brightwell.example. Legal can be reached at legal@brightwell.example.

## When a DPA Is Required

Brightwell needs a DPA whenever it processes personal data for a customer. The rule is simple: if a customer gives Brightwell personal data, and Brightwell stores, indexes, retrieves or otherwise handles it on the customer's behalf, a DPA is required. Brightwell Hub, Brightwell Relay, Brightwell Lantern and Brightwell Insight can all process customer personal data, so the DPA question comes up in almost every enterprise deal.

### Controller and Processor Roles

Data protection law sorts the parties into two roles.

- The **controller** decides why personal data is processed and how. Most customers are controllers for the data that their own staff, employees and end users put into a Brightwell product.
- The **processor** handles the data for the controller, on the controller's written instructions. Brightwell is a processor for customer data.

When Brightwell is a processor, the DPA sets out what Brightwell may do with the data, what it must protect, and how it must help the customer meet its own legal duties. When Brightwell is a controller for its own data, such as prospect contact details or website analytics, the DPA does not apply and the Privacy Policy governs.

Some relationships are unclear, for example where a customer has some control over processing and Brightwell has some autonomy. If the roles are not clear from the deal, send the question to Legal before the customer's paper is shared.

### Triggers in Practice

The table below shows the most common cases. It is a guide, not a substitute for a Legal decision.

| Situation | DPA needed? | What to do |
|---|---|---|
| Customer asks for a DPA | Yes | Send the standard DPA to Legal for the current version |
| Customer is subject to GDPR or UK GDPR | Yes | Use the standard DPA with the EU residency schedule |
| Contract includes any data location commitment | Yes | Add the residency schedule through Legal |
| Customer's own policy requires a signed processing agreement from vendors | Yes | Use the standard DPA, or send the customer's form to Legal |
| Brightwell uses its own product usage data, with no customer data | No | Standard contract terms apply |
| Data is anonymised but can still be linked back to individuals | Yes | Treat it as personal data and ask Legal |

Do not assume a DPA is not needed because the customer is in the United States or is small. Many US customers now ask for a DPA as a matter of procurement policy, and some industries need one whatever the jurisdiction.

### Sensitive Data

Any customer that plans to process sensitive data needs a DPA, whatever its size or location. Sensitive categories include government identifiers, financial account information, and any data that would cause material harm to individuals if it were disclosed. Tell Legal early if you think the customer's data is sensitive. It is better to put a DPA in place than to find out later that Brightwell agreed to process data without the right safeguards.

### Timing

Raise the DPA question before the term sheet is signed. A DPA requested after signature becomes an amendment, and it must be approved by the same signatories as the original contract. Late DPA requests create friction, because the customer's terms may conflict with the main contract. If a DPA is needed late in a deal, tell Legal the same day so review time can be planned.

## Who Approves What

Changes to the standard DPA are approved by the General Counsel, usually with the CISO or the CTO consulted on technical points. The levels are as follows.

| Type of change | Approver |
|---|---|
| Clarifying wording, or adding a region to the residency schedule | General Counsel, with the Data Protection Officer informed |
| Customer's own DPA that differs materially in scope, liability or data location | General Counsel sign-off, after legal review |
| Custom subprocessor approval process | General Counsel, with the CISO |
| Breach notice timeline shorter than 36 hours | General Counsel and CISO, with executive approval |
| Data location change or new region | CTO, with the CFO if infrastructure spend is needed |

A customer's DPA that differs materially from Brightwell's standard usually needs legal review time. Flag this to the deal team before the customer expects a signature date.

## Rules for Sales and Customer Success

The most important rule for anyone who deals with customers is this. Never accept a customer's data protection language into a binding communication without sending it to Legal first. That includes signed emails, statements of work, data specification documents, security questionnaires that are signed, and any addendum the customer supplies. A document marked "for reference only" is binding if it becomes part of the deal record or is referenced in a signed agreement.

Route any customer data protection language to Legal before you acknowledge it in writing. This rule has no exceptions for deal size or time pressure. A quick "that looks fine" in an email can create a commitment that Brightwell cannot meet.

## Clause-by-Clause Walkthrough

The standard DPA is built from functional sections. The walkthrough below covers the sections that customers ask about most, in the order they appear in the document.

### 1. Scope, Duration and Processing Purpose

The DPA defines the personal data in scope, the categories of data subjects, and how long Brightwell processes the data. Processing lasts for the length of the contract. After the contract ends, Brightwell deletes the customer's personal data on the timeline in section 9 below.

The processing purpose is the delivery of the contracted service. For Brightwell Hub, this covers storing and running work orders, schedules and inventory records. For Brightwell Relay, it covers moving and syncing data between the customer's systems. For Brightwell Lantern, it covers the customer's portal content and user accounts. Brightwell does not use customer personal data for its own advertising, and it does not train products on it without the customer's written consent.

Customers sometimes want to exclude a processing purpose. Some purposes can be excluded without affecting the product, such as marketing analytics. Others are part of the product, such as indexing data so the customer can search it. Do not agree to exclude a purpose that the product needs. Flag the request to Product and Legal, because a restriction Brightwell cannot honour creates a compliance problem later.

### 2. Categories of Personal Data

The DPA lists the types of personal data in scope, such as names, work email addresses, phone numbers, usage data, content data and IP addresses. If a customer excludes a data type, the exclusion must be written into the DPA. Brightwell's backups and logs can contain data the customer thought was excluded, so the DPA must name what is excluded and how Brightwell will handle it.

Excluding content data from processing can limit what Brightwell can do for the customer. For example, usage insights that depend on the content of work orders will not be available. Tell the customer this before the exclusion is agreed, so the product is not sold on a feature the contract removes.

### 3. Security Measures

Brightwell commits to security controls appropriate to the risk. The core controls are:

- encryption in transit, using TLS for all customer data transmission;
- encryption at rest for customer data;
- multi-factor authentication for all staff access to systems that process customer personal data;
- access logging and access reviews, which run every quarter;
- security training for staff, and background screening for staff with access to customer data.

The detailed controls are in the Security and Vulnerability Policy, which the DPA incorporates by reference. Brightwell is audited against SOC 2 Type II each year, and an external penetration test runs every October. Customers can request the current SOC 2 report through their account owner.

Customers that want customer-managed encryption keys need a technical review, because customer-held keys stop Brightwell's support team from reading the data during a support case. Send the request to the CISO before any commitment is made.

Some customers ask for audits or certifications on a schedule Brightwell cannot meet, such as quarterly on-site audits. Send these requests to the CISO for feasibility review. Do not agree to a schedule first.

### 4. Personnel Confidentiality

Everyone who can access customer personal data must be bound by confidentiality. This includes employees, contractors, temporary staff, interns and vendors' staff who have access to systems that hold customer data. Employees sign confidentiality terms as a condition of employment. Contractors must sign a non-disclosure agreement before access is granted, under the NDA Policy.

Customers sometimes ask for background checks beyond Brightwell's standard screening, for example fingerprint checks for every person with access. These requests go to the CISO. Brightwell does not agree to a specific check without a feasibility review.

### 5. Audit Rights

Customers can audit the parts of Brightwell's systems that process their data. The DPA sets the rules for an audit.

- The customer gives prior notice, normally 30 days.
- The audit is scheduled to avoid disrupting operations.
- The scope is limited to systems that process the customer's data. Audits do not cover all of Brightwell's infrastructure.
- The audit can be run by the customer's own staff, an external audit firm, or a regulator.

Requests for continuous monitoring, unannounced access or monthly audits are an operational burden. Send them to the CTO for a feasibility assessment and, if they are approved, document the approved scope in an addendum so the audit does not drift into unrelated systems.

### 6. Breach Notification

Breach notification is the clause customers negotiate most, and the one with the greatest business impact. Under Clause 6.4(c) of the standard DPA, Brightwell notifies the customer of a personal data breach within 36 hours of confirming it.

The 36 hours run from confirmation, not from the first alert. Confirmation normally means evidence of actual access to or exposure of personal data, not just a vulnerability or a suspicious log entry. The investigation team works to confirm the facts as fast as it can, and the notice goes out within the 36 hours even if the investigation is still open. Any notice gives what is known at the time and says what is still being checked.

Brightwell does not accept carve-outs for "authorised" access, because any access outside the customer's instructions must be assessed. A breach includes internal misuse, external intrusion and accidental disclosure.

A customer may ask for a shorter period. Do not agree to anything under 36 hours without approval from the General Counsel and the CISO. Brightwell's regulator notice obligations are different and are covered in the Privacy Policy. Do not mix the two timelines in customer communications.

### 7. Subprocessors

Brightwell uses subprocessors, which are third-party vendors that process customer personal data for Brightwell. Examples include cloud infrastructure providers, email delivery, backup storage, payment processors and analytics providers.

Brightwell gives customers 30 days' notice before a new subprocessor begins processing customer personal data. Customers can object within 15 days of the notice. An objection starts a conversation, not a veto. Brightwell works with the customer to find an arrangement that meets both sides' requirements. If the objection cannot be resolved, the General Counsel decides the next steps with the customer.

Every subprocessor is listed in the Subprocessor Register. A vendor must be listed in the register before it processes any customer data. The notice period starts when the vendor is added to the register and begins processing, not when the contract with the vendor is signed. Before any vendor is onboarded, the business owner completes a vendor security review, and Legal checks that the vendor's contract has data protection terms that are no weaker than the customer DPA.

Brightwell remains responsible to the customer for its subprocessors. If a subprocessor fails to meet a requirement in the DPA, the customer's remedy is against Brightwell.

Customers sometimes ask for pre-approval of every subprocessor. These requests go to the General Counsel. A pre-approval process needs a fixed customer response time, normally 15 days, and it must say what happens if the customer does not respond. Without that, the process can block operations and incident response.

### 8. Data Location and International Transfers

Brightwell hosts customer data in two regions.

- **us-central** is the primary region for customers in the United States and Canada. The failover region is **us-east**.
- **eu-west**, based in Dublin, hosts EU customer data. EU customer data stays in the EU.

Customers that need a specific region are covered by a residency schedule in the DPA. Once agreed, Brightwell does not move that customer's data outside the named region without the customer's written consent. Some customers require that data never leaves the region even for backup or disaster recovery. Brightwell can only commit to that after a technical review by the CTO, because it limits failover options.

Transfers of personal data out of the EU or UK rely on Standard Contractual Clauses (SCCs), together with a documented transfer impact assessment where the law requires one. The Data Protection Officer signs off each transfer impact assessment. Requests for a copy of the assessment go to Legal. If a transfer mechanism is challenged by a regulator or court, Legal and the Data Protection Officer tell affected customers and work out an alternative.

If a customer needs a region that Brightwell does not host, do not promise it. Tell the deal team that a region request is a product decision that needs CTO and CFO approval, and that it may take months to deliver.

### 9. Return and Deletion at Contract End

When a contract ends, Brightwell deletes the customer's personal data within 60 days. The first 30 days of that period are the export window, during which the customer can export its data in a standard, machine-readable format such as CSV or JSON. After the export window, Brightwell deletes the data from production systems and from backups on the normal rotation.

Customers can ask for earlier deletion at any time through the Data Subject Request Process. Shorter deletion timelines than 60 days need the CTO's technical review, because deletion has to reach replicas and backups. Some customers ask for written certification of deletion. The certification is signed by an executive, after the deletion log has been checked.

Large data sets take longer to export, so start the export early in the 30-day window. Do not promise an export format or timing that the technical team has not confirmed.

### 10. Data Subject Requests

When an individual whose data is in a Brightwell product asks to exercise a right, such as access, correction, deletion or objection, the request usually goes to the customer, which is the controller. Brightwell responds directly only if the DPA says so.

Brightwell answers a request within 30 days. A request that is complex or has high volume can be extended once, by up to 60 days, with notice to the requester. The steps for handling these requests are in the Data Subject Request Process and the Privacy Policy.

### 11. Liability

Liability for data breaches is set in the main contract, and the DPA refers to that cap so the two documents match. Customers sometimes ask for unlimited liability, carve-outs, or a higher cap for large deals. These requests go to the General Counsel, who may involve the CFO if the exposure is significant. Legal models the financial exposure before any number is offered.

## Negotiation Guide

Some parts of the DPA can be discussed. Some cannot. The table below sets out the usual position.

| DPA item | Can it be negotiated? | Usual position |
|---|---|---|
| Breach notice (Clause 6.4(c)) | Only with executive approval | 36 hours from confirmation |
| Subprocessor notice and objection | Custom approval processes by request | 30 days' notice, 15-day objection window |
| Deletion timeline | Shorter timelines need CTO review | Export window of 30 days, deletion within 60 days |
| Hosting region | Only for a region Brightwell hosts | us-central and us-east, or eu-west |
| Audit notice | Yes, within reason | 30 days' prior notice |
| Processing purposes | Some purposes only | Purposes needed for the product stay in scope |
| Liability | Yes, with Legal and Finance review | Cap set in the main contract |

## Procedure: Handling a Customer DPA Request

Follow these steps when a customer asks for a DPA, sends its own DPA or asks to change one.

1. **Log the request.** The account owner opens a DPA request in the contract tracker and records the customer, the deal's TCV, the expected signature date and the data types the customer will send.
2. **Confirm the trigger.** Legal confirms whether the deal needs a full DPA, a streamlined processor amendment or no DPA. The answer is recorded on the request.
3. **Send the current standard.** Legal sends the current standard DPA. The account owner does not send an older version from a shared folder.
4. **Review the redline.** Legal reviews any redline against the walkthrough in this handbook. A change to a clause that is listed as fixed goes to the approver in the table above.
5. **Check the technical points.** The CTO confirms any deletion timeline, hosting region or audit scope that differs from the standard. The CISO confirms any security requirement that differs from the standard.
6. **Sign and file.** The signed DPA is stored with the main contract in the contract tracker, under the same contract code.
7. **Set the reminders.** The account owner notes any subprocessor objection window, audit notice or residency commitment in the customer record, so the obligation is tracked after signature.

Allow at least 5 business days for step 4 on a standard redline, and more for a custom DPA. A DPA that is reviewed late in a deal is more likely to be rushed, and a rushed review is the most common cause of a missed term.

## Procedure: Handling a Suspected Breach

A suspected breach is handled in parallel by the security, engineering and Legal teams. Customer success is told only what Legal approves.

1. **Report.** Anyone who suspects personal data has been accessed or exposed reports it at once to security@brightwell.example.
2. **Triage.** The CISO's team decides whether the report is a real incident and opens a record in the incident process.
3. **Confirm.** The team confirms whether personal data was actually accessed or exposed. The 36-hour clock starts when this confirmation is made.
4. **Scope.** The team identifies the affected customers, the data types and the period of exposure. Brightwell does not wait for a complete picture before it prepares the notice.
5. **Notify.** Legal prepares the customer notice from the standard template. The notice goes to the customer's named contact within 36 hours of confirmation.
6. **Update.** The notice is updated as facts change, and the final report follows once the investigation closes.

Keep the customer notice separate from any regulator notice. The regulator timeline is set out in the Privacy Policy, and the two notices can have different content and recipients.

## Worked Examples

**Example 1: a regional request.** A customer in Germany asks for its data to stay in the EU. Its contract already runs on eu-west, so the account owner adds a residency schedule that names eu-west and sends it to Legal. The schedule is a clarifying change, so the General Counsel approves it. No CTO review is needed, because the region is one Brightwell already hosts.

**Example 2: a shorter deletion timeline.** A customer in Toronto asks for all its data to be deleted within 7 days of contract end. Brightwell's standard is 60 days, with a 30-day export window. The account owner sends the request to the CTO, who confirms whether replicas and backups can be cleared in 7 days. Until the CTO has answered, the account owner tells the customer that the timeline is under review and does not promise 7 days.

**Example 3: a new subprocessor.** Operations wants to add a new email vendor for invoice delivery. The vendor's contract is signed in March, but the first live invoices are sent in May. The 30-day notice starts when the vendor is listed in the Subprocessor Register and begins processing customer data in May, not when the contract is signed in March. Legal confirms the vendor's contract has data protection terms no weaker than the DPA, and the Data Protection Officer adds the vendor to the register before the first live send.

**Example 4: an unclear role.** A customer wants Brightwell to run its own analytics on customer data for the customer's own benchmarking. The account owner does not agree. Legal decides whether Brightwell acts as processor or controller for that use, and the DPA is drafted to match that decision.

## Common Mistakes

These are the mistakes that most often create compliance exposure.

1. Accepting a customer's DPA by email before Legal has reviewed it.
2. Promising a 24-hour breach notice, or any breach notice under 36 hours, without approval.
3. Agreeing to a deletion timeline shorter than 60 days without the CTO's review.
4. Promising a hosting region that Brightwell does not operate.
5. Treating anonymised data as outside the DPA when the data can still be linked to individuals.
6. Starting work with a new vendor before it is listed in the Subprocessor Register.
7. Mixing the customer breach timeline with the regulator timeline in one message.

## Escalation Contacts

- Contract and DPA positions: General Counsel, through legal@brightwell.example.
- Privacy questions and transfer assessments: Data Protection Officer, through privacy@brightwell.example.
- Security controls, audits and certifications: CISO.
- Hosting regions, deletion timelines and technical feasibility: CTO.
- Infrastructure spend for a new region: CFO, with the CTO.

## Related Policies

- Contract Review and Approval: when a DPA triggers Legal review and who can sign.
- Privacy Policy: individual rights, regulator notices and Brightwell's own personal data.
- Subprocessor Register: the list of vendors that process customer data.
- Data Retention Policy: retention periods for customer and company records.
- Data Subject Request Process: how individual requests are handled step by step.
- Security and Vulnerability Policy: the technical controls the DPA incorporates.
- NDA Policy: confidentiality agreements for contractors and vendors.
