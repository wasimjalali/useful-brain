---
version: "1.4"
effective_date: "2026-05-04"
---

# Purchasing and Vendor Policy

## Purpose and Scope

This policy sets how Brightwell Software, Inc. buys goods and services from outside vendors. It covers software, equipment, office supplies, contractors and professional services bought for internal use.

It does not cover sales to customers, which are governed by the Contract Review and Approval process, or payments to partners, which follow the Partner Program Policy. Operations owns this policy and shares it with Finance, which pays vendor invoices.

Purchases are tracked in BuyFlow, which holds purchase requisitions and vendor records. A purchase that does not go through BuyFlow is not approved, and an invoice without an approved requisition is not paid.

## Forms

Each step of buying uses a numbered form. The Procurement Forms and Workflow Guide has the full field list and the routing for each form.

| Form | Name | Used for |
|---|---|---|
| F-110 | Purchase Requisition | Every purchase above the manager limit, and any purchase that needs a budget check |
| F-120 | Vendor Registration | Registering a new vendor, including tax forms |
| F-130 | Contractor Engagement | Engaging a contractor, with scope, rate and dates |
| F-140 | Retroactive Approval | Approving a purchase that was made before it was approved |
| F-150 | Vendor Exception Approval | Buying from one source only, or with fewer quotes than the rule requires |

## Approval Thresholds

Approval depends on the total value of the purchase. Splitting one purchase into several to stay under a limit is not allowed.

| Purchase value | Approval | Other requirements |
|---|---|---|
| Up to $2,500 | Manager, by company card or purchase order | None |
| Over $2,500, up to $25,000 | Director | F-110 |
| Over $25,000, up to $100,000 | VP, plus Finance | F-110, 2 quotes |
| Over $100,000 | CFO | F-110, 3 quotes |

If a purchase is not in the budget, Finance does not approve it. Unbudgeted spend over $15,000 needs the CFO's approval even if the purchase value is within a lower threshold. The budget check is part of the request in BuyFlow, and the budget itself is set in the Budget Planning and Forecasting process.

## Quotes and Single-Source Purchases

Quotes are needed as follows:

- over $25,000 and up to $100,000: 2 quotes;
- over $100,000: 3 quotes.

The quotes must be attached to the F-110 before approval. If the buyer cannot get the required number of quotes, or only one vendor can supply the item, the buyer must complete F-150 Vendor Exception Approval. The form must be signed by the CFO. If the purchase is over $25,000, the General Counsel must also sign it.

A purchase that was made before approval, for example an emergency license renewal, is recorded on F-140 Retroactive Approval. The Controller reviews each F-140 before the CFO signs it, and repeated use of F-140 for the same vendor is reported to the CFO.

## Vendor Registration

No vendor can be paid until it is registered on F-120. The form collects the vendor's legal name, its tax registration details, its bank details, and a signed NDA where one is needed under the NDA Policy. Tax forms for vendors and contractors are collected on F-120.

Any vendor that will handle customer data or employee data must have a security review by the CISO's team before it is onboarded. The review covers the vendor's security posture, its data handling and its certifications. A vendor that fails the review is not registered, and the decision is recorded in BuyFlow. Questions about the review go to `security@brightwell.example`.

Registered vendors get a vendor record with a unique vendor ID, and the record is kept current in BuyFlow. Changes to bank details are checked with the vendor by phone before they take effect.

## Contractors

Contractors are engaged on F-130 Contractor Engagement, not through a standard purchase. The engagement records the scope of work, the rate, the start and end dates and the cost centre. The contractor's agreement must be signed before work starts, and the IP and Confidentiality Policy's assignment clause applies to every contractor engagement.

Contractor expenses follow the Contractor Expense Policy. Contractor access to company systems is removed on the engagement end date, and the Termination and Offboarding Policy's access steps apply.

## Paying Vendors

Standard vendor terms are **net 45**. Vendor payment runs go out every **Thursday**. Where a vendor offers early-payment terms of **2/10 net 45**, Finance takes the discount when it is offered and the invoice is approved in time.

An invoice must match an approved requisition in BuyFlow before it can be paid. An invoice without a match is returned to the vendor with a note. Vendor queries go to `ap@brightwell.example`, which is the accounts payable mailbox. Payment dates are published in the Vendor Payment Calendar.

## Vendor Reviews

Each year operations reviews every vendor for security posture, performance and price. The security part is run by the CISO's team. The review produces a scorecard, and a vendor that falls below the threshold gets a 30-day improvement plan or is replaced.

Critical vendors are those whose failure would stop customers being served. They are listed on the vendor dependency list kept under the Business Continuity Policy, and their failover plans are tested during the continuity exercises.

## Records and Reporting

Purchase requisitions, quotes, vendor records and approvals are kept for 8 years, consistent with the financial record rule in the Data Retention Policy. Each quarter operations audits approvals against the thresholds, checks for split purchases, checks quote compliance and confirms that vendor onboarding is complete. The audit results are part of the SOC 2 evidence.

Each quarter the procurement report, showing spend by category, vendor concentration and quote compliance, goes to the COO and the CFO. A single vendor that makes up more than 30% of spend is flagged to the CFO for review.

## Related Policies

- Procurement Forms and Workflow Guide: form fields and routing.
- Vendor Payment Calendar: when each payment run is paid.
- Budget Planning and Forecasting: how budgets are set and checked.
- Contractor Expense Policy: expenses for contracted staff.
- Contract Review and Approval: contracts above the legal review threshold.
- NDA Policy: vendor NDA templates.
- Security and Vulnerability Policy: rules for vendors with data access.
- Business Continuity Policy: critical vendor failover.
