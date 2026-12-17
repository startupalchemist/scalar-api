# Clinical Massage Works — LaunchWorks backend

## Scope and state

The Scalar API clinical module is an isolated staging candidate. It uses a dedicated PostgreSQL database and the platform's existing session authentication. It is not connected to the currently running SQLite prototype. No production deployment or client data migration is included.

## Implemented

- [x] Register the clinical client and gate startup on the dedicated database identity and schema version.
- [x] Publish, edit and retrieve services with duration, integer-cent pricing, slug and SEO metadata. Drafts remain private.
- [x] Capture minimal contact inquiries and service booking requests. Requests snapshot the selected service and are not reserved time slots.
- [x] Provide authenticated queues and status updates.
- [x] Publish versioned acknowledgment text with admin approval. Store the acknowledged version and timestamp on new requests when a version is active.
- [x] Provide root-only staff provisioning with a three-account limit and session revocation on removal.
- [x] Add a terminal-only initial owner bootstrap and PostgreSQL integration tests.

## Next in order

- [ ] Connect the clinical frontend to Scalar. Replace prototype SQLite calls with a same-origin proxy or API adapter, including login, cookies, CSRF header, service editor, consent and queues. Keep staging separate until end-to-end tests pass.
- [ ] Implement real availability with practitioner IDs, weekly hours, exceptions, America/Chicago timezone, service duration and buffers. Use a transactional overlap constraint or lock for slot reservations. Current status labels do not reserve time. Add rescheduling and cancellation.
- [ ] Obtain the client's approved consent text and privacy wording. Publish only after approval. Define retention, access and deletion rules for contact data.
- [ ] Add an outbox and delivery worker for confirmation and reminder emails. Configure an approved sender, delivery retries, opt-outs where appropriate and audit history. Do not send real emails in staging.
- [ ] Implement blog drafts, approval and published SEO pages using the shared CMS workflow with clinical-specific access controls.
- [ ] Implement manual gift certificates with unpredictable codes, balance/status and redemption history. No payment processing.
- [ ] Implement neutral review invitation tracking and the client's approved review link. Avoid filtering invitations by sentiment.
- [ ] Add audit events, pagination, backups/restore verification, secret rotation and production-grade rate limiting. Test accessibility, mobile workflows and permissions.
- [ ] Deploy a dedicated staging API/database after review, run browser acceptance tests, and obtain explicit approval before production promotion.

## API

Public reads: GET /api/clinical/services, GET /api/clinical/services/:slug, GET /api/clinical/consent.

Public writes: POST /api/clinical/inquiries and POST /api/clinical/booking-requests. A booking request needs name, email and service_slug. If consent is active, include acknowledged=true and consent_version matching the public version ID.

Authenticated root/admin/staff: GET /api/clinical/admin/services, POST /api/clinical/admin/services, PUT /api/clinical/admin/services/:id; GET /api/clinical/admin/inquiries and /booking-requests; PATCH the corresponding /:id with a valid status.

Root/admin: POST /api/clinical/admin/consent with body and approved=true. Root only: GET/POST /api/clinical/admin/staff and DELETE /api/clinical/admin/staff/:id.

Session login is POST /api/auth/login and logout is POST /api/auth/logout. Mutating requests require x-launchworks-request: 1. Send JSON for requests with a body. Browser origins must match CLINICAL_ALLOWED_ORIGIN. Serve behind HTTPS with NODE_ENV=production for secure cookies. The current in-memory limiter is for a single staging process and uses the socket address. Configure trusted edge rate limiting before production.

## Staging setup

1. Create a new dedicated PostgreSQL database named clinical_massage_works_<environment>. Use a dedicated least-privilege role. Never use another tenant's database.
2. Apply apps/platform-api/migrations/001-clinical.sql with the authorized migration role. The migration rejects unrelated database names.
3. Set DATABASE_URL through the secret manager, PLATFORM_CLIENT_KEY=clinical-massage-works, CLINICAL_ALLOWED_ORIGIN to the exact HTTPS origin without a trailing slash, and HOST=127.0.0.1 behind the staging proxy. Set PORT to an unused staging port. Set NODE_ENV=production for HTTPS cookie security.
4. With DATABASE_URL supplied securely, run node apps/platform-api/scripts/bootstrap-clinical-owner.mjs "Owner Name" owner@example.com in an interactive terminal. Enter the password at the hidden prompt. The script refuses a nonempty user table.
5. Start the API using the approved staging service runner. Check /healthz and the authenticated routes. Never publish credentials or database URLs in source or logs.

## Verification

Run npm ci and npm run check. The integration test requires a disposable empty database named clinical_massage_works_test_<suffix>. Supply CLINICAL_TEST_DATABASE_URL securely and run node --test apps/platform-api/test/clinical.integration.test.mjs. Without that variable the test is skipped. The test creates tables and sample records, so never point it at a persistent workspace.

The test covers login and role restrictions, draft visibility, duplicate slugs, intake, consent versioning and the staff cap. The migration and tests do not certify production readiness. Do not enter medical histories, clinical notes or other sensitive health information in these forms.
