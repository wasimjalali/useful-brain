---
version: "2.0"
effective_date: "2026-06-01"
---

# Knowledge Base Article Guidelines

## Purpose

The Brightwell knowledge base is the self-service library that customers and support agents use to solve problems with Hub, Relay, Lantern and Insight. These guidelines explain how articles are written, reviewed, retired and maintained.

The knowledge base is open to the whole company because every department writes for it. Support writes how-tos and troubleshooting steps. Engineering writes integration notes. Product writes feature documentation. The knowledge base editor sits in support, and questions about these guidelines go to the support manager for the article's region.

Every article has a code in the format `KB-####`, and every article has a named owner who is accountable for keeping it correct.

## Article Structure

Each article has the same parts, in the same order:

1. A title that states the task or the problem.
2. A summary of no more than two sentences.
3. The audience, meaning who the article is for.
4. The steps or the content.
5. A related articles section.

Titles describe the task, not the feature. "How to invite a user to Lantern" is correct. "User invitations" is not. Steps are numbered and each step starts with a verb.

Articles longer than 500 words are split into sections with their own headings, because search returns sections rather than whole articles. Screenshots are welcome, but each one must match the current product. A screenshot of an old screen is worse than no screenshot, so the owner replaces screenshots at each release that changes the screen.

Write in plain language at a level a customer's office manager can follow. Avoid internal jargon and avoid abbreviations the customer will not know.

## Accuracy Rules

An article must describe the shipped product. If a feature is in beta, the article says so and links to the beta notice. An article that gives a number must give the number from the governing policy, for example a refund window or an SLA target, and that number must match the policy exactly.

Support articles do not invent or change policy. When a policy number is needed, the article links to the policy and does not restate it in a way that could drift. The Support SLA Policy, the Customer Refund Policy and the Customer Complaint Escalation Path are the usual links.

When a policy changes, the policy owner tells the knowledge base editor. Every article that quotes the changed number is updated within 5 business days of that notice.

## Review and Approval

Every article goes through two reviews before it is published. The first is a technical review by the product or engineering owner for the feature. The second is an editorial review by the support manager.

The one exception is an urgent article written during a SEV-1 or SEV-2 incident. Such an article can be published after the technical review alone, and the editorial review follows within 5 business days.

Articles without a named owner are unpublished after 90 days. The review history is kept with the article code.

## Review Cycle

Each article is reviewed for accuracy every 6 months. The review is logged against the article, and the owner confirms that the steps still match the product and that every policy link still points to the current policy. An article that misses its review is flagged on the monthly freshness report, which the knowledge base editor sends to the support manager.

## Retirement and Merging

An article that describes a removed feature is retired, not edited. It is marked as retired and redirects to its replacement or to the relevant policy. Retired articles are kept for two years, because customers may still have links to them.

When two articles answer the same question, they are merged. The merged article keeps the older code, and the newer code redirects to it.

The support team runs a duplicate-detection report each quarter. Articles with no views in 12 months are flagged for a retirement review.

## Linking to Policies

Articles that touch policy link to the policy and never contradict it. The usual links are:

- Refund questions link to the Customer Refund Policy.
- Response and resolution questions link to the Support SLA Policy.
- Complaint questions link to the Customer Complaint Escalation Path.
- Data questions link to the Privacy Policy and the Data Subject Request Process.
- Hours and channel questions link to the Support Channels and Hours policy.

Customer-facing articles never refer to internal processes or internal codes. Codes such as `SUP-######` tickets, `ESC-` complaint levels and `CHG-####` change records appear only in articles marked internal. Internal articles are not visible to customers in the portal.

## Internal Articles

Agent-only articles follow the same structure and may include approval limits, escalation paths and internal codes. They are marked as internal. Agent articles are the first place agents look during triage, so they are written to be scanned. The answer goes in the first two sentences, and the detail follows below it.

Agents who publish or substantially update an article are credited in the monthly review. The credit is one of the inputs to the Agent Performance Scorecard. Credit is given for a new article or for a rewrite that changes the steps, not for a typo fix.

## Who Owns What

The knowledge base editor, in support, runs the publishing queue and the monthly freshness report. The article owner is accountable for accuracy. The support manager for the article's region approves the editorial review. The product or engineering owner approves the technical review. When the owner leaves Brightwell or changes role, the support manager names a new owner within 10 business days, or the article is unpublished at the 90-day mark.

## Related Policies

The Support SLA Policy defines the response and resolution targets that help articles quote. The Customer Refund Policy and the Customer Complaint Escalation Path define refund and complaint rules. The Privacy Policy and the Data Subject Request Process define data rights. The Agent Performance Scorecard uses the knowledge base contribution as one of its inputs. The Trademark and Brand Usage policy defines how product names are written in every article.
