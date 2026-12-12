---
document_id: bw_support_customer_onboarding_checklist
title: Customer Onboarding Checklist
source_name: Brightwell Customer Onboarding Checklist
source_path: brightwell/support/customer-onboarding-checklist.md
department: support
access_scope: department
allowed_roles: []
allowed_departments: [support, sales]
version: "1.7"
effective_date: "2026-01-19"
---
# Customer Onboarding Checklist

## Purpose

This checklist covers onboarding for new Brightwell customers, from the signed contract to the handover to support. It is used by the customer success team and shared with sales, because the account executive hands each customer to onboarding at signature. The target is go-live within 6 weeks of the signed contract for a standard Hub implementation. Larger implementations, including those that add Relay or Lantern, have a go-live date agreed in the onboarding plan, and that date replaces the 6-week target.

Each step has a named owner. A step is not complete until the owner has checked it off in the onboarding tracker and the customer has been told.

## Roles

- **Customer success manager (CSM)** runs onboarding from kickoff to handover and owns the onboarding plan.
- **Account executive** introduces the customer and leaves the account at kickoff. After kickoff, the CSM owns the relationship until go-live.
- **Implementation engineer** provisions the environment, configures single sign-on and runs the data migration.
- **Support trainer** delivers the training sessions.
- **Customer project lead** and **customer technical contact** are named by the customer and sit on every milestone.

## Week 0: Kickoff

The kickoff call takes place within 5 business days of signature. The attendees are the CSM, the account executive, the customer project lead and the customer technical contact. The kickoff agenda covers the timeline, the data migration approach, the training plan and the success measures the customer cares about.

The CSM sends the written onboarding plan within 2 business days of the kickoff. The plan lists the go-live date, the milestones, the owner of each milestone on both sides and the success measures. The customer approves the plan within 5 business days. If the customer does not respond, the CSM follows up on day 3 and copies the account executive.

## Weeks 1 and 2: Setup and Migration

In weeks 1 and 2, the implementation engineer does four things. First, provisions the customer's workspace in the right hosting region. Customers in the United States and Canada are set up in us-central, with us-east as failover. Customers in the EU are set up in eu-west, and their data stays in the EU. Second, configures single sign-on and enforces multi-factor authentication for every administrator. Third, sets up roles and permissions, using the list the customer's administrator sends. Fourth, starts the data migration in a staging environment.

The customer provides the source files or source connections. Migrated data is checked by the customer before production migration. The customer's sign-off on the staging data is a required step, and production migration does not begin until it is recorded in the tracker.

The security checklist is completed by the end of week 2. It covers single sign-on, role review, administrator multi-factor authentication and access to the audit log. Any integration that uses the Brightwell API follows the API and Integration Standards, including rate limits and the 200-item page limit.

## Week 3: Training

Training is scheduled in week 3. There are two sessions: one for administrators and one for end users. Both are delivered by the CSM or a support trainer, and both are recorded and posted to the customer's Helm training space.

The administrator session covers user management, roles and permissions, billing contacts and the support channels. The end-user session covers the core workflows for the product in use, and where to get help.

Training attendance is tracked against the customer's user list. A customer who misses a session can book a makeup within 30 days of go-live. Training materials are drawn from the knowledge base, and the articles follow the Knowledge Base Article Guidelines.

## Go-Live

Go-live happens on the date in the approved plan. Before go-live, the CSM confirms that every checklist item is complete and that the customer has signed off the migrated data. Any production change needed for go-live is raised as a change request under the Change Management Policy, with its CHG-#### record. Go-live is scheduled in a change window, which is Wednesday or Thursday, 15:00 to 18:00 UTC, and the customer is told the time in writing.

Billing is not changed by onboarding. The first invoice goes out under the Customer Invoicing and Payment Terms policy at contract start, and it is not held back for onboarding progress.

## Post-Go-Live Success Check

After go-live, the CSM runs a 30-day success check. The CSM holds review calls on day 7, day 14 and day 30, and support joins the day 30 call. Each call checks progress against the success measures in the onboarding plan and records any gap with an owner and a date.

## Handover to Support

Support takes over from the CSM 2 weeks after go-live. The handover pack contains the onboarding notes, the customer's configuration summary, the open items list, the escalation contacts and the customer's preferred support channel. The customer is told who their support contact is and how to reach support through the Support Channels and Hours policy.

If the customer has an open complaint during onboarding, for example a missed go-live date, the complaint is logged under the Customer Complaint Escalation Path. The onboarding team also fixes the underlying cause, so that the complaint does not come back at handover.

Onboarding metrics are reported to the VP Customer Support each month. The report covers the time from kickoff to go-live, the number of missed milestones and the number of onboardings that went past 6 weeks.

## Delayed Onboardings

If a milestone slips by more than 5 business days, the CSM escalates it to the support manager for the region, who reviews the plan with the customer. If go-live moves past 6 weeks from signature, the CSM escalates to the VP Customer Support and tells the finance team, because the customer's first invoice falls due on the normal terms whatever the onboarding progress.

A customer who cancels during onboarding is handled under the Customer Refund Policy. Annual plans can receive a full refund within 21 calendar days of the subscription start. Monthly plans can receive a refund within 7 days of the charge. The CSM records the onboarding work to date in the offboarding notes.

## Related Policies

The Customer Refund Policy and the Customer Invoicing and Payment Terms policy govern billing during onboarding. The Change Management Policy governs production changes, including go-live. The API and Integration Standards govern technical integrations. The Support SLA Policy and the Ticket Handling and Priority Policy govern support from the first ticket. The Data Subject Request Process covers data requests raised during migration.
