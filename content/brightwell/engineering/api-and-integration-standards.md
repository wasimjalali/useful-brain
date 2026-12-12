---
document_id: bw_engineering_api_and_integration_standards
title: API and Integration Standards
source_name: Brightwell API and Integration Standards
source_path: brightwell/engineering/api-and-integration-standards.md
department: engineering
access_scope: public
allowed_roles: []
allowed_departments: []
version: "2.1"
effective_date: "2026-03-02"
---
# API and Integration Standards

## Purpose and Scope

These standards set how Brightwell builds, documents and supports the APIs and integrations for Brightwell Hub, Brightwell Relay, Brightwell Lantern and Brightwell Insight. They cover three kinds of interface: public APIs used by customers and partners, internal APIs between Brightwell services, and integrations that partners build under the Partner Program Policy.

Engineering owns these standards. They are published to the whole company because sales, support and partners all point customers to them. The CTO reviews them once a year, and the review checks that the documentation still matches what the APIs do.

## Design Rules

Public APIs use REST conventions with JSON request and response bodies. Resources are plural nouns, HTTP methods describe the action, and every error response uses the same shape: an error code, a human-readable message and a request ID. Support teams ask customers for the request ID when they open a ticket, so it must be present on every response, including errors.

Every public path carries a major version, such as `/v3/`. Brightwell does not change the meaning of a field inside a version. Adding an optional field is allowed. Removing a field, renaming it or changing its type requires a new major version.

List endpoints use cursor pagination. A page returns at most **200** items, and the response includes a cursor for the next page. Offset paging is not offered on new endpoints because it gives inconsistent results when records change during a read.

## Authentication

Customers and partners authenticate with OAuth 2.0 using the client credentials grant. A client exchanges its client ID and secret for an access token at the token endpoint. Access tokens expire after **60 minutes**, so integrations must request a new token before the old one expires instead of waiting for a 401 response.

Client secrets are issued through the developer portal. They are shown once, stored by the customer in a secrets manager, and can be rotated at any time. A client secret must never appear in a URL, a log line or a documentation example. Examples in documentation use placeholder values such as `<client_secret>`.

All connections use TLS 1.2 or higher. Requests that carry personal data are encrypted in transit and at rest. The access rules for Brightwell's own staff, including MFA and privileged access, are in the Security and Vulnerability Policy and the Production Access Requests guide.

## Rate Limits and Retries

The default rate limit is **600 requests a minute per API key**, with bursts of up to **100** requests. A client that goes over the limit gets a `429 Too Many Requests` response with a `Retry-After` header in seconds. Integrations must honour that header and back off. Retrying in a tight loop is treated as abuse, and the key can be suspended until the owner contacts support.

Limits for individual endpoints can be lower than the default, and each endpoint page in the developer portal lists its own limit.

## Webhooks

Webhooks send an event to a customer's endpoint when something changes, such as a work order being closed or a Relay sync finishing. Each delivery is signed with HMAC-SHA256 in the `X-Brightwell-Signature` header, using a secret the customer sets for the subscription. The receiving system must verify the signature before it acts on the event.

If the customer endpoint does not return a 2xx response, Brightwell retries the delivery **8 times over 24 hours**, with the gaps growing after each attempt. After the last retry the event is marked as failed and appears in the delivery log, where the customer can replay it. Event handlers must be idempotent, because a retry can arrive after the first attempt was already processed.

## Versioning and Deprecation

A major version is supported for at least the life of the next major version plus a notice period. Deprecations get **12 months' notice**. A deprecated endpoint keeps working during the notice period, returns a `Deprecation` header on every call, and appears in the developer portal with its sunset date.

Minor additions do not count as breaking changes. Brightwell adds new optional fields, new enum values that clients can ignore, and new endpoints without a version change. Clients are expected to ignore unknown fields.

## Integration Requirements

Integrations must use the documented public APIs. The developer portal is the only supported interface, and integrations that depend on undocumented endpoints are not supported. Before a partner integration is listed in the marketplace, it passes a compatibility test run by engineering against the current release of each product it touches.

Integrations must handle rate limits with backoff, include the request ID in any support request, and handle webhook signatures correctly. Integrations that process personal data must support the deletion and access requests described in the Data Subject Request Process, and the data flow must be covered by the Data Processing Addendum Handbook.

## Documentation Standards

API reference pages are generated from the API descriptions and published with each release. Every endpoint page lists the authentication it needs, its rate limit, its parameters, example requests and responses, and its error codes. Error codes shown in the reference must match the codes used by the Hub Error Code Reference.

Documentation changes go through the same review as code changes. A change to a public endpoint is not complete until the reference page is updated in the same pull request. Support articles about integrations link to the developer portal instead of copying it, so there is only one source for each parameter.

## Support and Lifecycle

Support answers integration questions from the developer portal and the knowledge base. A question that shows a gap in the documentation is logged as a P2 ticket under the Ticket Handling and Priority Policy and passed to engineering. An integration that breaks after an API change and stops a customer from using the product is treated as a P1 ticket.

The incident process in the Incident Severity and Escalation Matrix applies to API outages. Uptime and response targets for customers are set in the Support SLA Policy.

## Related Policies

- Security and Vulnerability Policy: API keys, authentication controls and the vulnerability process.
- Change Management Policy: how API changes are scheduled and approved.
- Code Deployment Policy: how API releases are deployed.
- Software Development Lifecycle: how API code is built, tested and reviewed.
- Data Processing Addendum Handbook and Privacy Policy: personal data in API payloads.
- Knowledge Base Article Guidelines: how support articles about the APIs are written.
