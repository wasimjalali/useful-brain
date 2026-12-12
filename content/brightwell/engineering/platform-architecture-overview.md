---
document_id: bw_engineering_platform_architecture_overview
title: Platform Architecture Overview
source_name: Brightwell Platform Architecture Overview
source_path: brightwell/engineering/platform-architecture-overview.md
department: engineering
access_scope: department
allowed_roles: []
allowed_departments: [engineering]
version: "1.0"
effective_date: "2026-02-16"
---
# Platform Architecture Overview

## Purpose

This document gives engineers a map of the Brightwell platform: the products, the services behind them, where they run, where customer data lives and how the platform recovers from failure. It is written for engineers and for engineering managers who plan changes that cross services. It does not replace the runbooks, which hold the step-by-step procedures.

## The Products

Four products run on the shared platform.

- **Brightwell Hub** is the core operations platform for work orders, scheduling and inventory. It is offered in three plans: Hub Essentials, Hub Professional and Hub Enterprise. The current major version is 9. Hub 10 is in beta.
- **Brightwell Relay** is the data integration product. It has about 70 connectors for moving data between customer systems and Hub, and it is on major version 4.
- **Brightwell Lantern** is the customer-facing portal that companies give their own customers.
- **Brightwell Insight** is the analytics add-on, launched in September 2026. It reads from the same data stores as Hub and Relay.

Hub and Relay share an identity service, a billing and entitlements service and an audit log. Lantern and Insight call those shared services through the same APIs that customers use, described in the API and Integration Standards.

## Core Services

The platform has four layers. Each layer is owned by one engineering team, and each team's on-call rotation is listed in the On-Call Rotation Policy.

| Layer | What it does | Used by |
|---|---|---|
| Edge and API gateway | Terminates TLS, applies rate limits and routes requests to services | All products |
| Application services | Hub services, Relay sync workers, Lantern portal services, Insight query services | The products |
| Shared services | Identity, sessions, billing and entitlements, notifications, audit logging | All products |
| Data and messaging | Primary databases, the message-queue broker that carries sync events, object storage for files | All services |

Relay sync workers read customer source systems and write to a message-queue broker. Hub and Insight consume the broker's messages. Because every Relay sync passes through the broker, a broker problem stops syncs across all customers that use it. The broker's certificates are managed under the Security and Vulnerability Policy.

## Regions

Brightwell runs in three regions.

- **us-central** is the primary region for customers in the United States and Canada.
- **us-east** is the failover region for us-central. Data is replicated to it so that it can take over if us-central is lost.
- **eu-west** is in Dublin and hosts the data of EU customers. EU customer data stays in the EU, including its backups and its failover copies.

Customers choose their hosting region when they sign. A customer's region can change only through a planned migration, which is a normal change under the Change Management Policy and needs the customer's written agreement.

## Data Residency

Personal data and customer records are kept in the customer's home region. Cross-border transfers are covered by the Standard Contractual Clauses in the Data Processing Addendum Handbook. Log data follows the same rule: logs for EU customers stay in eu-west, and the logs' retention is set by the System Log Retention Policy.

Engineers must not copy customer data to another region for debugging. A diagnostic copy is made inside the customer's region under the rules of the Production Access Requests guide.

## Failover and Recovery

The platform's recovery targets are:

- **Recovery time objective (RTO):** 4 hours for Hub.
- **Recovery point objective (RPO):** 15 minutes for Hub.

The database failover from us-central to us-east is procedure **DR-07** in the Disaster Recovery Runbook. Other procedures, DR-01 to DR-14, cover the rest of the recovery work, such as broker recovery and Relay replay.

A disaster is declared by the COO or the CTO. If neither of them can be reached for 30 minutes, the VP Engineering declares it. The disruption levels, D1 to D4, are set in the Business Continuity Policy. The crisis team is chaired by the COO.

Recovery tests run twice a year, in April and October, as part of the continuity exercises in the Business Continuity Policy.

## Logs and Audit Trail

Each service writes application logs, access logs, debug logs and security logs. Each class has its own retention period, which is set out in the System Log Retention Policy. Security logs, including authentication events and admin actions, are kept for 6 years, and they are backed up on the same schedule as production data.

Audit logging for the shared services is the source for SOC 2 evidence and for the security investigations described in the Security and Vulnerability Policy.

## Change and Release Path

A change to the platform moves through the path in the Code Deployment Policy: build, staging, a canary at 5% for 2 hours, 25% and then 100%. Platform-wide changes go through the Change Advisory Board. Scheduled planned maintenance for the platform runs on Sunday from 03:00 to 05:00 UTC, under the Scheduled Maintenance Policy.

## Where to Look Next

- Disaster Recovery Runbook: the DR-01 to DR-14 procedures.
- Business Continuity Policy: targets, disruption levels and exercises.
- System Log Retention Policy: retention periods for each log class.
- Production Access Requests: how to get access to the systems described here.
- Hub Error Code Reference: the error codes that come from each service.
- Relay Connector Catalog: the connectors that feed the sync workers.
