---
document_id: bw_legal_subprocessor_register
title: Subprocessor Register
source_name: Brightwell Subprocessor Register
source_path: brightwell/legal/subprocessor-register.md
department: legal
access_scope: public
allowed_roles: []
allowed_departments: []
version: "2.1"
effective_date: "2026-10-15"
---
# Subprocessor Register

## What This Register Is

A subprocessor is a third-party company that processes personal data for Brightwell Software, Inc. (Brightwell) on behalf of a customer. This register lists every subprocessor that processes customer data, together with what it does and where it processes the data. It is the public list that customers and prospects can use to see the full set of vendors behind Brightwell's products.

The register is maintained by the Data Protection Officer, Aoife Brennan, with input from Operations and Security. Questions go to privacy@brightwell.example. Customers are told about the register and where to find it when their contract starts, and again whenever it changes.

The names below are fictional. They stand in for real vendors in this internal reference set and do not describe any actual company.

## Rules for Adding a Subprocessor

A vendor must be listed in this register before it processes any customer data. There are no exceptions for a short trial, a test environment or an urgent fix. If a vendor is needed in a hurry, the business owner asks the Data Protection Officer, who can speed up the steps below but cannot skip them.

Before a vendor is listed, the following must be done.

1. **Vendor security review.** The business owner proposing the vendor completes the vendor security review under the Purchasing and Vendor Policy. The review confirms that the vendor has controls equal to Brightwell's own and reviews its certifications and data practices.
2. **Contract terms.** Legal checks that the vendor's contract includes data protection terms no weaker than the customer DPA. This covers security, confidentiality of staff, audit rights and breach notice.
3. **Location.** The vendor's processing location is recorded, so that data residency commitments can be checked. Customer data in the EU stays in the EU.
4. **Register entry.** The Data Protection Officer adds the vendor to this register, with the purpose and region.

Brightwell remains responsible to its customers for every subprocessor, even when the subprocessor fails.

## Notice and Objection

The notice period begins when a new subprocessor is added to the register and starts processing customer data. It does not begin when the contract with the vendor is signed, because a vendor can be contracted weeks before it processes live data.

- Customers get **30 days' notice** before a new subprocessor begins processing their personal data.
- A customer can **object within 15 days** of the notice.
- An objection starts a discussion. Brightwell works with the customer to find an arrangement that meets both sides' needs. If the concern cannot be resolved, the General Counsel decides the next steps with the customer.

Where a customer asks for a longer notice period than 30 days, that request is recorded in a side letter or contract amendment before it applies to that customer.

## Changes and Removals

A subprocessor that stops processing customer data is removed from the register once its data has been deleted or returned, and the deletion has been confirmed in writing. A subprocessor that is acquired by another company is treated as a new subprocessor, and it goes through the full approval steps again before it can keep processing customer data.

Each change is recorded in the register's change log. Customers can see which subprocessors were added or removed in each version.

## Annual Review

Each year, the Data Protection Officer reviews every subprocessor. The review confirms that the vendor is still needed, that it still meets Brightwell's security standards, and that its location is still accepted. The updated register is published before the start of the year, to give customers time to object before the new year begins.

## Subprocessor Register, Version 2.1

The table lists each subprocessor, what it does for Brightwell and the region where the customer data it handles is processed. Region names match the hosting regions used in the Data Processing Addendum Handbook.

| Subprocessor | Purpose | Region |
|---|---|---|
| Ridgeway Compute | Cloud infrastructure and primary hosting for Brightwell Hub and Brightwell Lantern | us-central, with failover to us-east |
| Quillfeather Cloud | Cloud infrastructure for customers hosted in the EU | eu-west |
| Tidewater Backup | Encrypted backup storage for production data | us-central |
| Marrow Mail | Transactional email, such as invoices, notices and password resets | us-central |
| Hollowmere Analytics | Product usage analytics on aggregated data | us-central |
| Asterra Payments | Card and bank payment processing for customer invoices | us-central |
| Coppergate Chat | Live chat tool used by customer support | us-central and eu-west |
| Stonebridge Identity | Sign-in and multi-factor authentication for customer and staff portals | us-central and eu-west |

Customer data in the EU, including data processed by Quillfeather Cloud, Coppergate Chat and Stonebridge Identity, stays in the EU region. Customers that have a residency schedule in their DPA receive a notice before any change to a subprocessor that affects their region.

## How Customers Use the Register

Customers can read the current register on the Brightwell website or ask their account owner for a copy. Customers that want to track changes can download the register each time it is updated, and the change log shows what changed between versions.

Account owners do not give customers a subprocessor list that is different from the published register. If a customer asks about a vendor that is not in the register, the account owner sends the question to Legal, and does not give an answer from memory.

## Questions

Questions about a subprocessor go to privacy@brightwell.example. Requests for a custom approval process, such as pre-approval of every new vendor, go to the General Counsel, as described in the Data Processing Addendum Handbook.

## Related Policies

- Data Processing Addendum Handbook: the DPA terms that apply to subprocessors.
- Privacy Policy: how Brightwell handles personal data and the 30-day notice rule.
- Purchasing and Vendor Policy: vendor onboarding and vendor security review.
- AI Tools Acceptable Use Policy: how AI vendors are approved before customer data goes near them.
- Data Retention Policy: retention rules for customer data held by subprocessors.
