# Clinical Massage Works — LaunchWorks staging
An isolated, single-tenant staging scaffold for the November 29 SOW. Use fictional data only. This is not approved for clinical records or production use.

## Run
Requires Node 22.13 or later, including node:sqlite. No third-party packages are required by this app.

```sh
DATA_DIR=./data PORT=5567 node server.mjs
npm test
```

The first start creates a private `setup-token` in DATA_DIR. Open `/admin/` over the approved HTTPS staging connection, enter that token and choose an owner email and a unique password of at least 12 characters. Retrieve the token only through an authorized private host session. Never paste it into chat. Setup consumes it. Staff accounts can then be created by the owner.

Set `SECURE_COOKIES=1` for HTTPS. Bind to loopback behind the approved HTTPS proxy. Use a private data directory with restrictive permissions and a restrictive umask. Do not commit the database, session data or setup token.

## Available in this scaffold
- Responsive public website, service menu and individual service pages with generated page titles and descriptions.
- Staff service editing, publishing and booking synchronization.
- Weekly hours, practitioner assignments, buffers, available-time requests and status review. Dates use America/Chicago.
- Inquiry directory and status tracking.
- Optional client-approved consent wording, typed acknowledgment and timestamp.
- Manually recorded gift certificates with unique references, status and printable output.
- Draft and approval-based journal publication.
- Owner-managed staff access and basic counts.
- Session cookies, password hashing, request-origin checks and basic login throttling.

## Before production
This is a standalone scaffold, not a certified integration with the shared Scalar engine. Confirm the platform integration and tenant boundaries before migrating any records. It does not send emails or SMS, process payments, provide an AI copy service, run automated SEO research, or sync external calendars. Follow-up/review messages remain manual. Add approved email delivery and reminder scheduling, media portfolio editing, backup/restore, audit logging, operational monitoring and a full security/privacy review before launch. The consent workflow requires the client's approved wording and legal review. No diagnoses, clinical notes, health histories or payment-card data belong here.

Collect the client's actual branding, service descriptions/prices/durations, hours, staff names, policies, consent wording, gift terms and authorized listing access. The SOW's 72-hour staging target depends on received inputs and platform readiness. Production requires client acceptance and agreed payment terms. The 90-day growth program starts after agreed access and start date.

## Operations
The staging service uses a separate data directory. Stop the service before copying SQLite and its WAL files, or use SQLite's online backup API. Preserve backups privately. Roll back code to the prior reviewed release without deleting data. Remove only the dedicated staging proxy and service when decommissioning.

## Starlight staging deployment
The dedicated service runs as the scoped dev user on loopback port 5567. Tailscale Serve publishes it on tailnet-only HTTPS port 9443. The unit in deploy/ records the current staging configuration; adjust WorkingDirectory for any new release. The staging data directory is /var/lib/launchworks-clinical-staging, owned by dev with mode 0700.

Open /admin/ over the tailnet HTTPS URL. In an authorized private Starlight terminal, read /var/lib/launchworks-clinical-staging/setup-token as dev to complete owner setup. Do not paste the token into chat or logs. Setup consumes the token.

Rollback: stop and disable launchworks-clinical-staging, then remove only the 9443 Serve mapping with `tailscale serve --https=9443 off`. Preserve the data directory and backups. The other Serve mappings remain untouched.
