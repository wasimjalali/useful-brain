---
document_id: bw_sales_proposal_and_quote_process
title: Proposal and Quote Process
source_name: Brightwell Proposal and Quote Process
source_path: brightwell/sales/proposal-and-quote-process.md
department: sales
access_scope: department
allowed_roles: []
allowed_departments: [sales, finance]
version: "2.3"
effective_date: "2026-07-01"
---
# Proposal and Quote Process

## Purpose

This process covers how Brightwell builds, prices and issues proposals and quotes for new business, renewals and expansion. Sales owns the process and Finance checks quotes at billing. Every quote has a quote ID in the format Q-######, and every order refers back to its quote.

Sales does not set prices. The pricing source of truth is the 2027 price list (BW-PL-2027), which Finance maintains in the pricing system. Sales applies the list price and the discounts approved under the Discount Approval Policy. Questions about the process go to sales operations.

## Quote Structure

A quote contains:

- The customer and its billing contact.
- Each product and plan: Hub Essentials, Hub Professional or Hub Enterprise for Brightwell Hub, and the product lines for Relay, Lantern and Insight.
- The quantity for each line, such as seats or units.
- The term, which is annual or monthly.
- The list price, the discount and its approval reference, and the resulting price.
- The invoice currency: USD, EUR or CAD.
- The tax line. Irish customers are charged VAT at 23%. Ontario customers are charged HST at 13%.
- The quote validity date.

The pricing system builds the quote from the price list and blocks invalid combinations. For example, it blocks a discount with no approval, and partner pricing on a direct quote. Quotes must use SKUs from BW-PL-2027. Sales does not create SKUs or change them.

## Quote Validity

A quote is valid for 30 days from its issue date. After that the pricing system marks it as expired. A customer that accepts an expired quote is re-quoted at the current list price, and the new price can differ from the old one.

A rep cannot extend the validity period on their own. A sales manager can approve a written extension, and an extension is limited to a short, stated period. A customer that signs after the validity date but before re-quoting has no price guarantee.

## Approval Chain

Every quote needs approval before it is issued. The approval runs in two parts that must both be complete:

1. **Discount approval.** The discount is approved under the Discount Approval Policy and attached to the quote. The pricing system rejects a quote that has a discount with no approval.
2. **Quote approval.** The quote is approved at the level set by its total contract value (TCV), using the same bands as signature authority in the Contract Review and Approval process.

A quote with a pending discount or a pending approval cannot be issued. Billing checks the approved discount again at the first invoice.

Any quote above $75,000 TCV is sent to Legal for review at the contract stage, as the Contract Review and Approval process requires. Quotes with non-standard terms are also sent to the Deal Desk, as set out in the Enterprise Deal Desk Playbook.

## From Quote to Order

When the customer accepts, the acceptance is recorded in the pricing system and the order is created with the quote ID. The contract is then executed under the Contract Review and Approval process. The customer is onboarded under the Customer Onboarding Checklist.

The first invoice is raised at contract start, using the quote's prices and terms. The standard payment term is net 30. Enterprise customers can be given net 45 with Deal Desk approval. An invoice that does not match its quote is rejected by billing.

Changes after acceptance, such as add-on products or a change of term, are new quotes with their own approvals.

Cancellations after acceptance are handled under the Customer Refund Policy. Annual plans can receive a full refund within 21 calendar days of the subscription start. Monthly plans can receive a refund within 7 days of the charge. After the refund window, the customer's remaining options depend on its contract and the SLA credit rules in the Support SLA Policy.

## Renewals and Expansion

A renewal quote is issued 120 days before the term ends. It follows the same process as a new quote: a new quote ID, the current price list, a new discount approval and the same 30-day validity. Prior discount approvals do not carry over to a renewal.

The contract renews under its standard terms, but the renewal quote sets the price. A renewal quote that the customer has not signed by the renewal date is billed at the new price, and the customer is told in writing before that date.

Expansion, such as add-on products or more seats, is quoted at list price unless a new discount is approved under the Discount Approval Policy.

## Quote Records

Quotes are kept in the pricing system with their quote IDs, including expired and declined quotes. Quotes that became contracts are kept with the contract. Quote records are kept under the Data Retention Policy.

The quote-to-close rate and the average discount are reported to the VP Sales each month. These figures feed the pricing review in the Discount Approval Policy.

## Related Policies

- **Discount Approval Policy.** Sets the discount levels that the quote applies.
- **Enterprise Deal Desk Playbook.** Reviews every enterprise quote and any quote with non-standard terms.
- **Contract Review and Approval.** Sets the TCV bands and the legal review threshold that apply to quotes.
- **Customer Invoicing and Payment Terms.** Bills from the quote and sets payment terms and invoice currencies.
- **Customer Refund Policy.** Governs cancellations after acceptance.
- **Partner Program Policy.** Sets partner pricing. Partner deals use partner quotes, which follow that policy.
- **Territory and Account Assignment.** Decides which rep owns the quote and the deal.
- **2027 Price List (BW-PL-2027).** The source of list prices and SKUs.
- **Data Retention Policy.** Sets how long quote and contract records are kept.
