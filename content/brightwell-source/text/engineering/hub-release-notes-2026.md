---
version: "2.0"
effective_date: "2026-12-10"
---

# Brightwell Hub Release Notes 2026

## About These Notes

These release notes cover the Brightwell Hub releases shipped in 2026, plus the 10.0.0 beta that is available as a preview in December 2026. They are written for customer administrators, Support engineers, solution architects and partners who need to plan an upgrade. Each release section says what changed, what to check before upgrading and what is known to be open.

Hub is the core operations platform for work orders, scheduling and inventory. It is offered in three plans: Hub Essentials, Hub Professional and Hub Enterprise. Features are described in each release section. Where a feature is available on only one plan, the section says so.

## Release Cadence and Version Numbers

Hub uses semantic version numbers in the form `major.minor.patch`.

- A **major** release (9 to 10) can change behaviour that customers rely on. It comes with a migration guide, and customers are given advance notice before it reaches general availability.
- A **minor** release (9.1 to 9.2) adds features and fixes without breaking existing integrations. Minor releases ship about every **8 weeks**.
- A **patch** release (9.2.1 to 9.2.2) fixes security problems and serious bugs. Patches ship as needed, and they do not add features.

Every release follows the Software Development Lifecycle and the change windows in the Change Management Policy. Security patches follow the faster patch deadlines in the Security and Vulnerability Policy.

Customers on Hub can skip minor versions within the same major version. Patches should be applied as soon as they are available, because they often close security issues.

## Release Summary for 2026

| Version | Released | Type | Headline |
|---|---|---|---|
| 9.0.0 | February 2026 | Major | New work-order board and the reworked inventory model |
| 9.1.0 | April 2026 | Minor | Barcode scanning for inventory and offline mode for technicians |
| 9.2.2 | July 2026 | Patch | Emergency fix for a scheduling-calendar timezone bug (CHG-5812) |
| 9.4.0 | October 2026 | Minor | Insight analytics add-on support and reworked scheduling |
| 10.0.0-beta2 | December 2026 | Preview | Beta of the next major version, not for production use |

## Release 9.0.0, February 2026

Release 9.0.0 is the first major release of 2026 and the current major version. It reworked the work-order board so that dispatchers can see open work orders by technician, by site and by due date on one screen. The board loads the first 200 items immediately and fetches the rest as the user scrolls, so large sites no longer wait for the full list.

The inventory model was reworked at the same time. Stock is now recorded as reservations against work orders. A reservation holds the stock until the work order is closed, cancelled or moved to another site. Before 9.0.0, stock was reduced at the moment a work order was created, which caused problems for sites that cancelled orders often.

### Before You Upgrade

- Export your inventory reconciliation report from the previous version. The reservation model migrates existing stock, and the report is the easiest way to check the totals afterwards.
- Review any custom integration that writes stock directly. Stock writes now need a reservation reference, and integrations that send only a quantity are rejected with a validation error.
- Check the work-order board permissions. Dispatchers can see all sites only if they hold the site-wide role in the admin console.

### Known Issues at Release

- Reservations on work orders moved between sites before the upgrade are not shown on the destination site until the next nightly job runs.
- The board's sort by due date ignores time zones for sites that span midnight. The fix is in 9.1.0.


### Admin Steps After Upgrading to 9.0.0

1. Open the admin console and go to Settings, then Inventory, and confirm that the reservation model is switched on. It is on by default after the upgrade.
2. Run the reconciliation report for each site and compare the totals with the export you took before the upgrade. Any difference greater than zero should be raised with Support before the site goes back into daily use.
3. Review the site-wide dispatcher role. Remove it from users who only dispatch for one site, and give each of them the site role instead.
4. Ask one dispatcher per site to open the work-order board and confirm that the first screen loads the 200 most urgent items.
5. Update custom integrations that write stock, so that each write includes a reservation reference.

## Release 9.1.0, April 2026

Release 9.1.0 is a minor release. It adds barcode scanning to inventory. Technicians can scan a barcode or a QR code to find an item, reserve it against a work order or record a count. The scanner works in the Hub mobile app and in the web app on devices with a camera.

It also adds offline mode for technicians. In offline mode, the mobile app keeps work orders, checklists and stock lookups on the device and sends changes when the connection returns. Offline mode is available on Hub Professional and Hub Enterprise. On Hub Essentials, the mobile app keeps its previous online-only behaviour.

### Before You Upgrade

- Offline mode stores data on the device. Check your device policy before you turn it on. The data is encrypted on the device, but administrators can wipe it remotely.
- Barcode formats supported at release are Code 128, Code 39, EAN-13 and QR. Other formats need a request to Support.
- A change made offline to a work order that someone else has also changed is shown as a conflict. The technician chooses which version to keep. Conflicts are listed on the work order's history tab.

### Known Issues at Release

- On some older Android tablets, the camera takes a few seconds to start. Restarting the app fixes it.
- Offline conflicts on checklists with more than 100 items take longer to resolve than expected. The team is tracking this for a later minor release.


### Admin Steps After Upgrading to 9.1.0

1. Turn on barcode scanning in Settings, then Inventory, and choose the barcode formats your sites use. Leave the others off to reduce false matches.
2. For offline mode, open Settings, then Mobile, and set the offline data limit for each device group. The default limit keeps the work orders for the next 14 days and the stock lookups for the site.
3. Ask a small group of technicians to test offline mode at a site with poor signal. Have them record a count, close a work order and reconnect, then check that the changes arrived.
4. Set the conflict rule. The default is to ask the technician. Sites that prefer the latest change can set the rule to keep the most recent edit instead.
5. Check the device policy for remote wipe. Offline data is removed when the device is wiped.

## Release 9.2.2, July 2026

Release 9.2.2 is a patch release. It fixes a scheduling-calendar timezone bug that shifted some appointments by an hour for sites in certain time zones when the calendar was viewed across a daylight-saving change. Customers saw appointments in the wrong slot, and dispatchers could double-book a technician without seeing the clash.

The fix was treated as an emergency change, recorded as **CHG-5812**. The on-call engineering director approved it, it was tested through the canary stages and the CAB chair ratified it within two business days. The change record holds the approval, the test results and the rollback plan, which was not needed.

### What Changes for You

- Appointments that were stored with the wrong offset are corrected by a one-time job that runs at the next start-up of the 9.2.2 service. Check the calendar for any appointment that was created or moved in the two weeks before the upgrade.
- The scheduling calendar now reads each site's time zone from the site record, not from the viewing user's browser. If a site's time zone is wrong, correct it in the site record before you upgrade.
- No other behaviour changes in this patch.

### Known Issues at Release

- Recurring appointments that were created in a time zone with a half-hour offset may need to be checked by hand. Support has a list of affected sites and will send it to the customer's administrator on request.


### Admin Steps After Upgrading to 9.2.2

1. Check the time zone on every site record. Open each site, confirm the time zone, and save. The calendar uses this value from 9.2.2 onwards.
2. Open the calendar for the two weeks before the upgrade and look for appointments that moved by one hour. Correct them by hand if the one-time job did not catch them.
3. Confirm with dispatchers that no technician is booked twice in the same slot.
4. Keep the change record number, CHG-5812, in your own records if your internal audit asks about the fix.

## Release 9.4.0, October 2026

Release 9.4.0 is a minor release. It adds support for Brightwell Insight, the analytics add-on that launched in September 2026. Once Insight is enabled for an account, Hub work orders, inventory movements and scheduling events are available to Insight dashboards. The data is read through the same API that customers use, so the API rate limits apply.

It also reworks scheduling. Dispatchers can now drag an appointment to another technician and see the travel time that the change adds. Travel times come from the site's address and a standard driving estimate, and they can be overridden per appointment. The override is kept in the appointment's history.

### Before You Upgrade

- Insight needs its own add-on licence. Check the account's order before you enable it. Licensing is a Sales matter. Pricing is in the 2027 price list (BW-PL-2027).
- If your integrations read appointments directly, check that they can handle the new travel-time field. Clients that reject unknown fields need an update.
- The scheduling rework changes the default for new appointments to "one technician". Teams that used the old default of "any available technician" should change the default in the admin console.

### Known Issues at Release

- Travel-time estimates are not shown in the mobile app until the next patch.
- Insight dashboards that were built against 9.1 fields may show blank tiles until the dashboard is refreshed once.


### Admin Steps After Upgrading to 9.4.0

1. Turn on Insight in Settings, then Add-ons, once the account's Insight licence is in place. Insight will not appear as an option until the licence is active.
2. Choose which Hub data sets Insight can read: work orders, inventory movements, scheduling events or all three. A data set that is not selected is not visible to any Insight dashboard.
3. Set the default assignment mode for new appointments to "one technician" or "any available technician". The default from 9.4.0 is "one technician".
4. Ask dispatchers to try the new drag-to-reassign feature on a test appointment and confirm that the travel-time estimate looks right for their sites.
5. Refresh each Insight dashboard once after the upgrade, so that tiles built on 9.1 fields pick up the new schema.

## Release 10.0.0-beta2, December 2026 Preview

Release 10.0.0-beta2 is the second beta of the next major version. It is a preview for customers who want to test the changes ahead of general availability. It is not for production use. Data created in the beta may need to be migrated again before general availability, and the beta can be reset by Support at any time.

The beta includes a new permissions model for work orders, a rebuilt reporting engine and changes to the API for scheduling events. Changes to the API are listed in the API and Integration Standards, and any change that breaks an existing client is marked as a breaking change in the beta notes.

### What to Test

- Permissions for work orders, especially for users who hold roles at more than one site.
- Reports that run on more than 10 million rows. The reporting engine is faster on large sets, but the beta has not been tested on every report layout.
- Integrations that call scheduling endpoints. These are the most likely to change.

### Preview Limits

- The beta is available to Hub Enterprise accounts only, by invitation through Support.
- The beta has no service level, and the support response follows the Preview rules for beta software.
- The beta is not covered by the regional recovery targets in the Platform Architecture Overview.

## Roles and Permissions Changes

The 2026 releases changed several admin roles. Check this table before you give a role to a new administrator, because a role that worked in 9.0.0 can need a different scope after 9.4.0.

| Role | Change | Where it applies |
|---|---|---|
| Site dispatcher | New in 9.0.0. Scoped to one site and sees only that site's work orders | Every site |
| Site-wide dispatcher | Kept for dispatchers who manage several sites. Granted only from the admin console | Accounts with multiple sites |
| Inventory controller | Can approve reservations and stock adjustments. From 9.1.0 can also manage barcode settings | Warehouse and stores |
| Technician | From 9.1.0 can use offline mode when the device group allows it | Field staff |
| Scheduling manager | From 9.4.0 can change the default assignment mode for the account | Dispatch teams |
| Insight administrator | New in 9.4.0. Can enable Insight and choose its data sets | Accounts with the Insight licence |

Roles are assigned in the admin console. Support can explain a role's scope but does not change roles for a customer without the customer's administrator asking for the change in writing.

## Admin Settings Reference

The table lists the settings added or changed in 2026. Each setting is in the admin console under the menu shown.

| Setting | Menu | Added or changed | Default |
|---|---|---|---|
| Reservation model | Settings, then Inventory | Added in 9.0.0 | On |
| Barcode formats | Settings, then Inventory | Added in 9.1.0 | Code 128 and QR |
| Offline data limit | Settings, then Mobile | Added in 9.1.0 | 14 days of work orders |
| Offline conflict rule | Settings, then Mobile | Added in 9.1.0 | Ask the technician |
| Site time zone | Site record | Used by the calendar from 9.2.2 | Set when the site is created |
| Insight data sets | Settings, then Add-ons | Added in 9.4.0 | None selected |
| Default assignment mode | Settings, then Scheduling | Changed in 9.4.0 | One technician |

Settings that are changed by an upgrade are listed in the upgrade log in the admin console, with the old and new value. Keep the upgrade log with the change record for the upgrade.

## Upgrade Checklist

Use this checklist for every upgrade, in order.

1. Confirm the target version and read its release section in this document.
2. Confirm that the account's plan includes the features you need. Offline mode and some scheduling features depend on the plan.
3. Take the export you need for your own records, such as the inventory reconciliation report.
4. Check custom integrations against the API version they use and the API and Integration Standards.
5. Check the status page for any planned maintenance in the window.
6. Choose a window with the fewest active dispatchers. Support avoids Friday and does not upgrade Hub Enterprise sites during a month-end close.
7. Run the upgrade and complete the admin steps for the release.
8. Test with a small group of users for one working day before you tell everyone.
9. Record the outcome in your own change log, and tell Support if anything is wrong.

## Frequently Asked Upgrade Questions

**Can I go straight from 9.0.0 to 9.4.0?** Yes. Minor releases can be skipped within the same major version. Read the admin steps for every release you skip, because the settings listed in each section are all applied in one upgrade.

**Will my work orders change after the upgrade?** Work orders keep their data. The board layout changes in 9.0.0, and the reservation model moves existing stock to reservations. The work-order history records the migration.

**Do I have to use offline mode?** No. Offline mode is off until an administrator turns it on for a device group. Devices that are not in an offline group keep the online behaviour.

**Why does the calendar show a different time for an old appointment?** The 9.2.2 correction changed appointments that were stored with the wrong offset. If the time still looks wrong, check the site's time zone first, then ask Support to check the appointment's history.

**Can I use Insight without the 10.0 beta?** Yes. Insight works with the 9.4.0 release. The 10.0 beta is a separate preview and is not needed for Insight.

**What happens to my custom integration after a major release?** Major releases can change behaviour, and the migration guide for that release lists each change. Integrations that call only documented endpoints in the public API keep working unless the release notes say otherwise.

## Support for Upgrade Problems

Customers report upgrade problems through Helm, the support portal, or by phone for Hub Enterprise. A report should name the version before and after the upgrade, the site, the time the problem started and the error code if one appeared. Error codes are explained in the Hub Error Code Reference.

Problems that stop dispatch for a whole site are P0 tickets under the Ticket Handling and Priority Policy. Problems that affect one user or one report are normally P2. Support does not roll back a customer's upgrade without the customer's administrator agreeing, and a rollback is always recorded on the customer's account.

## Upgrade Planning

Before any upgrade, customers should check:

1. The release section for the version they are moving to.
2. Any custom integration that writes to Hub. Check it against the API version it uses.
3. The admin roles and site permissions, which can change between major versions.
4. The status page for any planned maintenance in the upgrade window. Scheduled maintenance is on Sundays from 03:00 to 05:00 UTC, and customers are given 7 days' notice of any planned maintenance that affects them.

Support schedules upgrades for Hub Enterprise accounts. Upgrades for other plans are done by the customer's administrator using the upgrade guide in the admin console.

## Support for Hub Versions

Brightwell supports the current major version and the one before it. The current major version is 9. When 10 is generally available, 9 keeps receiving security patches and critical fixes for the support period set in the release announcement. A version that is out of support receives no patches, and Support asks customers to upgrade.

Patches are released for every supported version. A minor version receives patches only until the next minor version ships in the same major line, so customers on an older minor version should move to the newest minor version.

## Terms Used in These Notes

- **Reservation:** stock held against a work order. It is released when the work order is closed, cancelled or moved.
- **Offline mode:** the mobile app's ability to keep work orders and checklists on the device and send changes when it reconnects.
- **Offline conflict:** a change made offline to a work order that someone else has also changed. The technician chooses which version to keep.
- **Travel-time estimate:** the drive time the scheduling calendar adds between two appointments, based on site addresses. It can be overridden for one appointment.
- **Data set (Insight):** a group of Hub records, such as work orders or inventory movements, that an Insight dashboard is allowed to read.
- **Canary:** the stage of a release that sends a small share of traffic to the new version before the rest. Hub releases follow the canary stages in the Code Deployment Policy.
- **Emergency change:** a change that fixes a serious problem outside the normal window, recorded under the Change Management Policy with its own approval path.

## Known Issues Across 2026

The following issues were open at the end of 2026 and are tracked for later releases.

- Offline conflicts on large checklists take longer than expected to resolve.
- Some older Android tablets are slow to start the camera for barcode scanning.
- Recurring appointments in half-hour time zones may need a manual check after the 9.2.2 correction.

## Related Documents

- Software Development Lifecycle: how Hub releases are planned and tested.
- Change Management Policy: the change windows and the emergency change process.
- Code Deployment Policy: how releases are deployed.
- API and Integration Standards: versioning and deprecation rules for the public APIs.
- Platform Architecture Overview: the regions and services that Hub runs on.
- Hub Error Code Reference: the error codes that can appear after an upgrade.
- Support Channels and Hours: how to get help with an upgrade.
