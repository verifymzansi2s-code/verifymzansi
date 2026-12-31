# VerifyMzansi — Operations Runbook

> Operational procedures for maintaining and operating the VerifyMzansi
> platform.
>
> Production runs the foundation backend (`database/foundation/`); browsers have
> no table access and every read and write goes through `api.*` functions.
> Sections marked "Historical" describe the retired source backend. Merging into
> `main` is a production release. Read [AGENTS.md](../AGENTS.md) first.

---

## Table of Contents

- [Secret Rotation](#secret-rotation)
  - [Ozow Webhook Secret (Svix)](#ozow-webhook-secret-svix)
  - [Ozow Webhook Subscription Setup](#ozow-webhook-subscription-setup)
  - [Switching on Ozow refunds](#switching-on-ozow-refunds)
- [Cloudflare MCP](#cloudflare-mcp)
- [Feature Flags](#feature-flags)
- [Supabase Access Boundaries](#supabase-access-boundaries)
- [DSAR Processing](#dsar-processing-popia)
- [Audit Logs](#audit-logs)
- [Deployment & Rollback](#deployment--rollback)
- [Database Backups](#database-backups)
- [Monitoring and Alerts](#monitoring-and-alerts)
- [Service Targets](#service-targets)
- [Sentry Bug Finding](#sentry-bug-finding)
- [KYC Provider Management](#kyc-provider-management)
- [Partner Payouts](#partner-payouts)
- [Incident Response](#incident-response)

---

## Cloudflare MCP

Use [docs/cloudflare-mcp.md](cloudflare-mcp.md) as the operator guide for
Cloudflare MCP in this workspace.

The intended setup is:

- Use `.vscode/mcp.json` as the primary VS Code/Copilot configuration.
- Treat `.mcp.json` as the remote-endpoint reference for clients that support
  direct remote MCP configuration.
- Validate MCP with read-only queries against the Cloudflare resources bound in
  `wrangler.toml` before attempting any mutating action.

Do not treat `npx -y @cloudflare/mcp-server-cloudflare init` as the primary
setup path for this workspace. That flow is oriented around Wrangler auth and a
Claude Desktop installation flow, while this repo uses workspace MCP config in
VS Code.

This keeps Cloudflare MCP aligned with the repo's actual production footprint:
R2 storage, OTP rate limiting in KV, OpenNext cache Durable Objects, and the
main Workers deployment.

### Cloudflare MCP Token Policy

Use least-privilege Cloudflare credentials for MCP access.

- Start with read-only access for inspection tasks.
- Scope access to the resources this repo actually uses: the `verifymzansi`
  Worker deployment, the `verifymzansi-public` and `verifymzansi-private` R2
  buckets, and the KV namespace bound as `OTP_RATE_LIMITS`.
- Add broader permissions only for approved workflows such as observability,
  build inspection, or intentional operational changes.
- If MCP starts on one machine but not another, compare local Cloudflare or
  Wrangler auth state before changing workspace config.

#### Recommended Token Split

Use separate tokens by workflow instead of one catch-all token.

- Baseline read-only token: Worker read access for `verifymzansi`, R2 read
  access for `verifymzansi-public` and `verifymzansi-private`, KV read access
  for `OTP_RATE_LIMITS`, and read access for Worker binding or Durable Object
  inspection.
- Optional observability token: Additional read access for logs, analytics, or
  Workers build inspection when needed for troubleshooting.
- Separate write-capable token: Created only for reviewed maintenance workflows
  that must mutate Cloudflare state.

#### Token-Scope Rules

- Prefer resource-scoped access over account-wide access.
- Prefer read-only access by default.
- Add write access only to the smallest Cloudflare surface needed for the
  approved task.
- Avoid unrelated product scopes such as DNS, WAF, or other account features
  unless the workflow explicitly requires them.
- If Cloudflare dashboard permission labels differ from this document, choose
  the narrowest permission set that satisfies the capability baseline above.

---

## Supabase Access Boundaries

Historical: describes the retired source backend. On foundation, server code
calls `api.*` functions through `src/lib/foundation/` (request-scoped for the
signed-in caller, trusted service commands only where the function requires
them). New code must not use the `@/lib/supabase/*` table clients described
below.

Use the narrowest Supabase client that matches the workflow.

### Default Rule

- Prefer the user-scoped client from `@/lib/supabase/server` or
  `@/lib/supabase/client` for any route or page that is acting on behalf of the
  authenticated account holder.
- Use the service-role client from `@/lib/supabase/admin` only when the workflow
  is intentionally backend-only and must bypass RLS.

### User-Scoped RLS Paths

These flows should use the authenticated user's Supabase session as the primary
data access path:

- Owner-managed reads of listings, promotions, and businesses.
- Owner-managed updates and deletes for listings, promotions, and businesses.
- Dashboard reads that only need the current account holder's data.
- Public detail routes where visibility is already modeled by RLS and the route
  should not broaden access with a service-role read.

Current examples:

- `src/app/api/listings/[id]/route.ts`
- `src/app/api/promotions/[id]/route.ts`
- `src/app/api/businesses/[id]/route.ts`
- `src/app/api/content/delete/route.ts`
- `src/app/api/content/resubmit/route.ts`
- `src/app/dashboard/promotions/page.tsx`

### Intentional Service-Role-Only Paths

These operations are expected to use `createAdminClient()` because they are not
normal end-user data access paths:

- Moderation and enforcement routes under `src/app/api/admin/**` after
  authentication and role checks succeed.
- Audit and compliance writes such as `consent_records`.
- Analytics or internal writes such as `listing_views`.
- Cleanup queue writes such as `r2_cleanup_queue`.
- Webhook and system jobs that run without an end-user session.
- KYC artifact access, evidence logging, and other backend-only review
  operations.

### Review Checklist For New Routes

- [x] Admin evidence desk fetches artifacts via POST body (not GET query params)
- [x] Admin Evidence Desk navigation uses clean URL (no stepId/userId query
      params)

Before introducing `createAdminClient()` in a route, answer these questions:

1. Is this route acting on behalf of the signed-in owner of the data?
2. Does RLS already model the intended visibility or write permission?
3. Would a user-scoped client return the same row set without broadening access?
4. Is the service-role client being used only for a backend side effect such as
   cleanup, analytics, or audit logging?

If the answer to the first three questions is yes, use the user-scoped client
for the primary fetch or write.

### Audit Expectations

- For moderator-or-admin routes, derive the actor role from normalized auth
  metadata rather than hard-coding `admin` in audit records.
- If a route allows both moderators and admins, the audit log should preserve
  which staff role actually performed the action.
- If a route is admin-only, keep the stricter role gate explicit instead of
  relying on convention.

### Common Regression Pattern

Avoid this pattern:

1. Fetch row with `createAdminClient()`.
2. Check `owner_id === user.id` in application logic.
3. Write with `createAdminClient()`.

That pattern works functionally, but it weakens defense-in-depth because a
future route bug can silently bypass the intended RLS boundary.

Prefer this pattern instead:

1. Authenticate the caller.
2. Use the user-scoped client for the primary fetch.
3. Let RLS constrain row visibility.
4. Keep explicit owner checks when they improve UX or protect against policy
   regressions.
5. Use the admin client only for backend-only side effects that truly require
   it.

---

## Secret Rotation

Production is the `verifymzansi` Cloudflare Worker on `verifymzansi.com` (see
`wrangler.toml`). "Updating a production secret" below depends on the name:

- The Deploy workflow (`.github/workflows/deploy.yml`) installs only the names
  listed in `scripts/prepare-cloudflare-candidate-secrets.mjs` (passed with
  `--secrets-file`); that script is the source of truth. Update those in the
  GitHub `production` environment (see "Where secrets live"), then redeploy.
- Every other secret is inherited from the current Worker version and is never
  set by a deploy. Rotate it with `pnpm wrangler secret put <NAME>`. That
  includes the Ozow secrets (`OZOW_CLIENT_*`, `OZOW_SITE_CODE`,
  `OZOW_WEBHOOK_SECRET`, the refund keys), `RESEND_API_KEY`,
  `AFRICASTALKING_API_KEY` and the `R2_*` keys. Changing only the GitHub secret
  of such a name changes nothing in production.

"Redeploy" below means a new release through the Deploy workflow.

### Where secrets live

- **Cloudflare (Worker secrets)** hold every value the running site needs. The
  runtime-only keys `KYC_ENCRYPTION_KEY`, `ID_ENCRYPTION_KEY`, `HMAC_SECRET` and
  `IP_HASH_SECRET` live **only** here; no workflow reads them. Release
  validation (`validate-launch-env.ts --runtime-secrets-in-cloudflare`) accepts
  their absence (a value that is present, even blank, must still pass every
  check). Before every production deploy, `pnpm cloudflare:secrets:check`
  confirms they exist on the Worker by name; the Cloudflare Candidate upload
  does not run that check (its inactive version inherits the Worker's secrets).
- **GitHub environment `production`** (deployment branch: `main` only) holds the
  values only the Deploy and Cloudflare Candidate workflows read. Each step
  receives only the values its scripts read
  (`src/__tests__/workflow-secret-scope.test.ts` pins every step's exact list).
  Dependency installation, the build (`scripts/build-cloudflare-release.mjs`,
  which builds with an allowlisted environment and synthetic private values),
  browser installation and upload steps receive none, and the deploy deletes its
  temporary secret files right after the last deploy step. Code installed
  earlier in the same job still runs later beside secrets, so dependency review
  remains a control.

  <!-- secrets:production -->
  - Supabase: `FOUNDATION_SUPABASE_URL`, `FOUNDATION_PROJECT_REF`,
    `FOUNDATION_SUPABASE_PUBLISHABLE_KEY`, `FOUNDATION_SUPABASE_SECRET_KEY`,
    `FOUNDATION_PHONE_OTP_KEY`
  - Site and public settings: `APP_URL`, `NEXT_PUBLIC_APP_URL` (if set),
    `TURNSTILE_SITE_KEY`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (if set),
    `KYC_PROVIDER`
  - Providers: `AFRICASTALKING_API_KEY`, `AFRICASTALKING_USERNAME`,
    `AFRICASTALKING_SENDER_ID`, `OZOW_ENV`, `OZOW_CLIENT_ID`,
    `OZOW_CLIENT_SECRET`, `OZOW_SITE_CODE`, `OZOW_PAYMENT_OAUTH_SCOPE`,
    `OZOW_WEBHOOK_SECRET`, `RESEND_API_KEY`, `TURNSTILE_SECRET_KEY`,
    `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`
  - Workers and release: `INTERNAL_JOBS_SECRET`, `OPS_JOBS_SECRET`,
    `HEALTH_DIAGNOSTIC_TOKEN`, `RATE_LIMITER_API_KEY`, `CLOUDFLARE_API_TOKEN`,
    `DEPLOY_HEALTHCHECK_URL`, `VIDEO_COPIES_SECRET` (the video copies job's own
    key; the website accepts it on the video copies routes only),
    `SUPABASE_ACCESS_TOKEN` (optional; read only by the sign-in settings check,
    "Live sign-in settings check")

  <!-- /secrets:production -->

- **GitHub environment `backup`** (deployment branch: `main` only) holds what
  only the backup and backup freshness jobs read; the deploy jobs cannot.

  <!-- secrets:backup -->
  - `SUPABASE_BACKUP_DB_PASSWORD`, `BACKUP_R2_ACCESS_KEY_ID`,
    `BACKUP_R2_SECRET_ACCESS_KEY`, `HEARTBEAT_URL_DATABASE_BACKUP`,
    `SUPABASE_NETWORK_TOKEN` (optional; see "Database login addresses")

  <!-- /secrets:backup -->

- **GitHub environment `staging`** holds the `STAGING_*` values the staging jobs
  read (see "Staging copy").
- **Repository level** keeps every value read by a job outside these
  environments, or by jobs in more than one of them. Any workflow on any branch
  can read these, so no production credential belongs here. Do **not** delete
  them when moving the others:

  <!-- secrets:repository -->
  - Account identifiers (not credentials): `CLOUDFLARE_ACCOUNT_ID` (production
    and staging deploys) and `R2_ACCOUNT_ID` (production validation and
    backups).
  - Scheduled monitoring (`synthetic-monitoring.yml`) and the deploy:
    `SITE_MONITOR_API_KEY`, `PRODUCTION_APP_URL`.
  - Pull-request CI (`ci.yml`): `FOUNDATION_STAGING_SUPABASE_URL`,
    `FOUNDATION_STAGING_PROJECT_REF`,
    `FOUNDATION_STAGING_SUPABASE_PUBLISHABLE_KEY`, `STAGING_APP_URL`.

  <!-- /secrets:repository -->

  The test above fails when a workflow change moves a value between these lists
  without updating them.

How GitHub resolves a name: a job that names an environment reads that
environment's secret first and falls back to the repository-level secret of the
same name when the environment has none. A job that names an environment that
does not exist yet makes GitHub create it, empty and with no protection rules,
so until the owner configures `production` and `backup` the workflows keep
reading the repository-level copies exactly as before. Protection starts only
once the environment is limited to `main` and its listed values are moved into
it and deleted from the repository level. Move the backup values (and create the
bucket token) before `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`: until then
the backup jobs fall back to them at repository level.

Keep the canonical copy of each value in the owner's password manager. GitHub
secrets cannot be read back; moving one means entering it again.

### Invoice seller address

`INVOICE_SELLER_ADDRESS` (Worker secret, read by
`src/lib/billing/invoice-settings.ts`) is printed on every customer invoice. Set
it to the company's registered business address only, never a home address.

### Supabase Keys

1. Go to Supabase Dashboard → Settings → API
2. Rotate the `service_role` key
3. Set the new secret key as `FOUNDATION_SUPABASE_SECRET_KEY` in the GitHub
   `production` environment. The next deploy installs it on the Worker as
   `FOUNDATION_SUPABASE_SECRET_KEY`.
4. Redeploy the application
5. Verify `/api/health` returns 200

> **Note:** The `anon` key is public and does not need rotation unless
> compromised.

### Ozow Credentials

#### OAuth Client Credentials

1. Log in to the Ozow merchant or developer portal
2. Rotate the OAuth client credentials
3. Update the production secrets:
   - `OZOW_CLIENT_ID`
   - `OZOW_CLIENT_SECRET`
   - `OZOW_SITE_CODE`
4. Confirm `OZOW_ENV=production`
5. Confirm Card Payments are enabled for the same Ozow merchant/site code if
   customers must be able to pay with Visa or Mastercard.
6. Redeploy and test a hosted checkout transaction, including the card option on
   the Ozow-hosted checkout page.

#### Ozow Webhook Secret (Svix)

The webhook endpoint uses Svix-style signature verification (`svix-id`,
`svix-timestamp`, `svix-signature`). The secret is stored in
`OZOW_WEBHOOK_SECRET` and consumed by `verifyOzowWebhookSignature()` in
`src/lib/payments/ozow.ts`.

**Rotation procedure:**

1. In the Ozow portal, navigate to the webhook subscription management page
2. Rotate (or regenerate) the webhook signing secret for the VerifyMzansi
   endpoint — Ozow may expose this via `GET /v1/webhooks/{id}/secret`
3. Copy the new secret (base64-encoded Svix signing key)
4. Update the Worker secret (the Deploy workflow does not install this one):
   ```bash
   pnpm wrangler secret put OZOW_WEBHOOK_SECRET
   ```
5. Redeploy the application
6. Send a test webhook from the Ozow dashboard or trigger a small test payment
7. Verify the webhook is accepted (HTTP 200) — check application logs for
   `"Ozow webhook signature valid"` audit event
8. Confirm no `403` or `"invalid signature"` errors in logs

> **Timing:** Rotate during low-traffic hours. There is a brief window between
> secret update and redeploy where incoming webhooks signed with the new secret
> will fail verification against the old secret. Keep this window as short as
> possible.

#### Ozow Webhook Subscription Setup

To register or update the VerifyMzansi webhook endpoint with Ozow:

1. **Endpoint URL:** `https://<DOMAIN>/api/webhooks/ozow`
   - Production: `https://verifymzansi.com/api/webhooks/ozow`
2. **Method:** POST
3. **Events to subscribe:** `transaction.complete` (covers successful and failed
   transactions)
4. **Signature format:** Svix — Ozow sends `svix-id`, `svix-timestamp`, and
   `svix-signature` headers
5. **Setup steps:** a. Log in to the Ozow portal → Webhooks section b. Create
   (or update) a webhook subscription pointing to the endpoint URL c. Select the
   `transaction.complete` event type d. Copy the signing secret provided by Ozow
   e. Store the secret as the `OZOW_WEBHOOK_SECRET` production secret f. Deploy
   and verify using the test webhook feature in the portal
6. **Verification checklist:**
   - [ ] Webhook returns HTTP 200 for valid signatures
   - [ ] Webhook returns HTTP 403 for missing or invalid signatures
   - [ ] Payment fulfillment completes (status transitions to `completed`)
   - [ ] Audit log entry is written for the webhook event
   - [ ] Amount and currency match validation passes

#### Switching on Ozow refunds

Staff refunds go to Ozow through its One API
(`src/lib/payments/ozow-refunds.ts`) once `OZOW_API_REFUNDS_ENABLED` is `"true"`
(production, in `wrangler.toml`) and the refund key
(`OZOW_REFUND_CLIENT_ID`/`_SECRET`, scopes `refunds` and `webhooks`) is a Worker
secret. Ozow's dashboard has no webhook page, so the refund notice webhook is
made through the API.

1. The setup script exists only on the pull request's branch
   (`claude/ozow-refunds-switch-on-2`) until it is merged, so check that branch
   out first and run `pnpm install`. In your own terminal, signed in to
   Wrangler, run `node scripts/setup-ozow-refund-webhook.mjs --dry-run` to see
   the existing webhooks, then `node scripts/setup-ozow-refund-webhook.mjs`. It
   checks the Wrangler sign-in first, asks for the refund client ID and secret
   (hidden), creates the `refund.complete` webhook for
   `https://verifymzansi.com/api/webhooks/ozow/refunds` unless one exists, and
   stores its signing secret as `OZOW_REFUND_WEBHOOK_SECRET` without showing it.
   It prints the webhook id; re-running it is safe.
2. Then merge the pull request that sets the switch to `"true"`; the deploy
   turns refunds on. Without step 1 refund notices are refused (503).

Refunds use only Ozow's `/v1/refunds` addresses. Ozow refuses the refund key
(403, "scope does not match") on `/v1/transactions/{id}/refunds`, which needs a
transactions scope (confirmed by Ozow, 17 December 2026).

Before each refund, remember the rules:

- Refunds are paid from a self-funded Ozow float: it must hold the refund
  amount, or Ozow fails the refund.
- Ozow's minimum refund is R10, and Ozow refunds a payment within 14 days; the
  site stops offering a refund through Ozow after 13 days.
- Ozow charges R3 per refund.
- One staff member can send a refund alone while the refunds on that payment
  total R1,000 or less. Above R1,000, or for a payment with no owner, a second
  staff member must approve it before it is sent.

### KYC Provider Webhook Secret

Removed (owner decision, 20 November 2026). The old provider callback,
`/api/webhooks/kyc/provider`, only wrote to the retired source backend and was
deleted together with its `KYC_WEBHOOK_SECRET` and
`ENABLE_DEV_KYC_WEBHOOK_BYPASS` settings. Identity checks are reviewed by staff
on the live backend. A provider integration (Didit) will be built fresh, with
its own route and secret. The `KYC_WEBHOOK_SECRET` value left in the GitHub
`production` environment and on the Worker is no longer read and can be deleted.

### R2 (Cloudflare Storage) Keys

1. Go to Cloudflare Dashboard → R2 → Manage R2 API Tokens
2. Create a new token with the same permissions
3. Update the production secrets:
   - `R2_ACCESS_KEY_ID`
   - `R2_SECRET_ACCESS_KEY`
4. Redeploy and verify file upload works
5. Revoke the old token

### Encryption Keys (KYC, ID, HMAC)

> **⚠️ CAUTION:** Rotating encryption keys will make previously encrypted data
> unreadable. Plan a migration strategy first.

1. Generate new 64-char hex keys:

   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

2. To rotate without data loss:
   - Add new key as `KYC_ENCRYPTION_KEY_NEW` (or equivalent)
   - Deploy code that decrypts with old key and re-encrypts with new key
   - Once all data is migrated, swap to the new key
3. Keys to rotate:
   - `KYC_ENCRYPTION_KEY` — KYC document encryption
   - `ID_ENCRYPTION_KEY` — SA ID number encryption
   - `HMAC_SECRET` — Deduplication hashing

### Resend (Email) API Key

1. Go to Resend Dashboard → API Keys
2. Create a new key with the same permissions
3. Update the `RESEND_API_KEY` production secret
4. Redeploy and send a test email
5. Revoke the old key

### Africa's Talking (SMS/OTP) API Key

1. Go to Africa's Talking Dashboard → Settings → API Key
2. Generate a new key
3. Update the `AFRICASTALKING_API_KEY` production secret
4. Redeploy and test OTP sending
5. Deactivate the old key

### Cloudflare Turnstile

1. Go to Cloudflare Dashboard → Turnstile
2. Rotate the secret key for your site
3. Update the production secrets:
   - `TURNSTILE_SECRET_KEY`
   - `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (if site key changed)
4. Redeploy and verify CAPTCHA works on login/register pages

---

## Feature Flags

### Viewing Current Flags

- Admin Panel: `/admin/feature-flags`
- Database: `SELECT * FROM feature_flags ORDER BY key;`

Province/city confirmation uses `kyc_v2_flow`. The old GPS endpoint has been
removed. New proof-of-address uploads are retired (HTTP 410); users select
province and city and receive automatic location approval.

### Toggling a Flag (Legacy)

Historical: describes the retired source backend (its `feature_flags` table and
the old `pages.dev` address no longer exist).

```bash
curl -X POST https://verifymzansi.com/api/admin/feature-flags/toggle \
  -H "Authorization: Bearer <admin-token>" \
  -H "Content-Type: application/json" \
  -d '{"key": "kyc_v2_flow", "enabled": true}'
```

### Canary Rollout

```bash
# Enable for 10% of users
curl -X POST https://verifymzansi.com/api/admin/feature-flags/toggle \
  -H "Authorization: Bearer <admin-token>" \
  -H "Content-Type: application/json" \
  -d '{"key": "new_checkout", "mode": "percent", "percent": 10, "reason": "Gradual rollout"}'

# Enable for specific roles only
curl -X POST https://verifymzansi.com/api/admin/feature-flags/toggle \
  -H "Authorization: Bearer <admin-token>" \
  -H "Content-Type: application/json" \
  -d '{"key": "admin_v2", "mode": "allowlist", "allowlist_roles": ["admin", "moderator"], "reason": "Staff testing"}'
```

### Emergency Flag Disable

1. Go to Admin Panel → Feature Flags
2. Toggle the flag off
3. Or via API: `{"key": "<flag>", "enabled": false}`
4. All changes are audit-logged

The feature flag rollback playbook is kept outside the public repository.

---

## DSAR Processing (POPIA)

> Privacy requests (access, correction, deletion, objection) are answered within
> **30 days**. An access request may be extended once, before its deadline, with
> written notice; a deletion request cannot be extended.

Everything below uses the live (foundation) backend. The old tables
(`dsar_requests`, `seller_profiles`, `verification_sessions`, `listings`,
`audit_events`) and "soft delete" no longer exist; never use them.

### Processing a Request

1. Requests arrive from the `/dsar` page (a signed-in member: the account is
   checked by its session), by email (staff record it in **Admin → DSAR**, with
   a manual identity check), or from **Delete account** on the profile's Account
   tab (a deletion request is recorded automatically when the member closes the
   account; it needs a password or Google sign-in from the last 15 minutes and
   is refused for a staff account).
2. Work in **Admin → DSAR** (`/admin/dsar`). You need the admin or governor role
   and an authenticator code from the last 15 minutes. You can never process
   your own request, and the database refuses it.
3. Verify the identity: a session request is already tied to its account; a
   manual (email) request is matched to the one confirmed account with exactly
   that email address. If there is no match or more than one, ask for more
   information; never guess the account.
4. Access: use **Export** (the database builds the member's own data), check it,
   and send it to the address on the request.
5. Correction or objection: make the change through the normal staff screens and
   complete the request with a short note.
6. Deletion: follow the deletion procedure below.
7. Complete the request on the screen. The database sends the "completed" notice
   to the address on the request; nothing else needs logging.

### Deletion requests

What "delete my account" does (owner decisions OD-10 and C1 to C5, database
updates `20261116175757_close_and_erase_account.sql` and
`20261130230100_staff_tools_and_closure_credit.sql`):

- **At once:** the account is closed. Its posts leave the site, sign-in is
  blocked and every session ends. Its unpaid invoices are cancelled, unless a
  bank transfer for the invoice is waiting to be confirmed or an Ozow payment is
  in progress (the erasure then waits for it).
- **After 30 days:** the retention job (every 5 minutes) erases the account:
  posts, enquiries it received and sent, photos and videos (queued for deletion
  from storage), profile, drafts, notifications, consent records, organisation
  roles and the sign-in itself. Paid time ends.
- **Kept:** invoices and payment records are tax records, kept 7 years (settled
  answer D5) with the buyer details on them; Multi-listing packages and partner
  commissions are kept 7 years too; the proof of an erasure that records a
  credit decision for 7 years (5 years otherwise); the identity-ban fingerprint
  and the trial fingerprint for their own periods; the verification history for
  5 years after closure; reports and released legal holds for their own periods.
  The empty Auth row is deleted automatically once nothing kept names it.
- **Waits:** the erasure does not run while any of these applies: a legal hold,
  an open fraud hold, a staff content hold, an open report about the person or
  their posts, a staff role, a rejected deletion request, a pending payment, a
  paid order still to be delivered, an open refund, a credit decision still to
  be made (paid time after the notice, see step 3), a bank transfer waiting for
  confirmation, an unpaid invoice, or an unpaid commission owed to the person as
  a partner. The reason is recorded and the job tries again an hour later.
- **Deadline:** a deletion request is due 7 days after the 30-day grace period
  ends.
- **Rejected requests:** rejecting a deletion request of a closed account places
  a legal hold ("Deletion request rejected; review by <date>", 12 months on) and
  records the rejection, so nothing erases the account on its own. At the review
  date decide: keep the hold, or release it and handle a new request. Privacy
  staff place this hold by rejecting the request; releasing it needs the
  legal-hold role (`legal_hold:manage`).
- **Closed requests:** once a completed or rejected request's last notice is
  sent (or 30 days after it closed), its email is replaced by "removed" and its
  phone and description are cleared; the record is deleted 5 years after it
  closed.
- **Cannot be undone after 30 days.** Within the 30 days a closure made by
  mistake can be reversed by the owner (see "Reopening an account closed by
  mistake" below).

One staff member with the privacy role and an authenticator code from the last
15 minutes handles the whole request (owner decision C1). The safeguards are the
identity check, the typed ERASE, the fresh authenticator code, the email to the
person, the 30 days before the erasure, and the request's event log. The
database refuses the requester, the account's own holder and a staff account.

A deletion starts in one of two ways: the member presses **Delete account** (the
account is closed at once and the request is linked to it), or the member emails
us and staff record the request in **Admin → Data requests**.

1. **Open the request** in **Admin → Data requests**. A deletion request shows
   its account: closed on, erased on (or what it waits for, in plain words), and
   the **Paid time** box.
2. **Verify the identity** (email requests only; a request made by **Delete
   account** is already tied to its account) and **approve** the request. Look
   for open reports, fraud holds or a legal reason to keep data (a dispute, a
   court order, a police request). If there is one, place a legal hold with the
   reason and tell the person what is kept and why.
3. **Paid time and credit** (refund policy, rule 8; owner decision C3). Closing
   counts as a cancellation. The **Paid time** box lists each paid slot and
   package still running at the closure: its end date, the unused whole days
   counted from the end of the 20 business days' notice (counted from when we
   received the request; from the closure when the member closed the account
   with no request before it), the daily price, one R50 fee per package (with
   the slots added to it) and per single slot, and the suggested credit (never
   below R0). Then either:
   - **Record credit:** record the refund in **Admin → Payments & refunds** on
     that payment (reason "Section 14 cancellation", the amount, paid back
     through Ozow, or by EFT to an account in the member's own name with the
     bank reference), then press **Use this refund** next to it in the **Paid
     time** box. A refund below the suggested credit asks for the reason. A
     credit above R1,000 needs a second staff member, as every refund does.
   - **No credit due:** give the reason (a company, close corporation, trust,
     partnership or association; or the credit is R0). The erasure waits until
     one of these is done, so nobody is erased while we owe them money.
4. **Erase account** (email requests): type ERASE and confirm. The account
   closes at once and the person gets one email: "Your account is closed and
   will be erased on <date>. If this was not you, reply before then."
5. **Wait 30 days.** The retention job erases the account on its own. The
   request shows where it stands: waiting for the 30 days, held (with the
   reason), erased, or removed (the Auth user is deleted too). If it stays held
   with an error (the retention job also logs the alert
   `account_erasure_errors`), report it as an incident. What to do for the other
   reasons:

   - Credit decision needed: step 3.
   - Unpaid invoice: void it (Admin → Payments → Invoices), or record its
     payment if the money arrived.
   - Unpaid commission (the person is a partner): pay out the commission and
     record the payout, or forfeit it (reverse it with the reason), so nothing
     is owed.
   - Open report: decide the open reports about the person or their posts. Open
     reports can delay the erasure past the request's deadline: decide them
     before the deadline, and if one needs longer, tell the person in writing
     that the erasure waits for the review and why.
   - Payment pending, payment unresolved, refund open, transfer waiting: finish
     the payment step (wait for Ozow, deliver or refund, confirm or decline the
     transfer).
   - Legal hold, fraud hold, content hold: the erasure waits until staff release
     the hold.

   A refund or chargeback of a payment whose account was erased always needs a
   second staff member's approval.

   The Auth sign-in log is cleared in one bounded batch (entries since the
   account was created, up to 10,000); older or further entries leave with the
   normal Auth log retention.

6. **Complete the request** with the attestation ("Erased under the deletion
   rules on <date>; invoices and payment records kept 7 years as tax records").
   The database refuses to complete a deletion request before the account is
   erased, or one naming an account before the erasure was ordered. A request
   that names no account (no match) is completed with the attestation only.

A staff member's own account is never erased this way: end their roles first
(staff governance), then process the request.

### Reopening an account closed by mistake (within 30 days)

Owner only, by hand (owner decision Q9): there is no button and no database
command for it. Possible only while the account is closed and not yet erased.
Not restored: invoices cancelled at the closure (issue a new one if needed),
package invoice requests withdrawn at the closure, the member's saved form
drafts and post templates, a running ID check (they start a new one), and any
credit already paid out (those paid days ended with it). Reopening also leaves
the accepted ID check and the verified phone numbers revoked (the member
verifies again), and it never clears a fraud ban.

1. In **Admin → Data requests**, **Reject** the deletion request. Reject stays
   available on a deletion request in progress until its account is erased, also
   after **Erase account** was pressed. This stops the erasure at once (it
   places the "Deletion request rejected" legal hold); the person is emailed
   that the request was rejected.
2. In the Supabase SQL editor (London project), check the account. Replace
   `<email>` and go on only if exactly one row comes back, `erased_at` is empty
   and `rejected_at` is set:

   ```sql
   select u.id, e.closed_at, e.erase_after, e.erased_at, e.rejected_at
   from auth.users u join private.account_erasures e on e.user_id = u.id
   where lower(u.email) = lower('<email>');
   ```

   Stop if the account has a ban, a fraud hold or an active restriction that the
   closure did not create (each count must be 0):

   ```sql
   select
     (select count(*) from private.frontend_account_restrictions x
       where x.account_id = '<id>' and x.lifted_at is null) as restrictions,
     (select count(*) from private.evidence_cases c
       join private.evidence_fraud_holds f on f.case_id = c.id
       where c.subject_id = '<id>' and f.closed_at is null) as fraud_holds;
   ```

3. Reopen it in one transaction (replace `<id>` with the account id from step
   2):

   ```sql
   begin;
   -- The evidence files whose keep-until date the closure set go back to the
   -- normal keep rules.
   update private.evidence_artifacts a set retain_until = null
   from private.account_closures c
   where c.user_id = '<id>' and a.owner_id = c.user_id
     and a.retain_until = c.evidence_delete_after;
   -- The closure: posts show again and the account can act again.
   delete from private.account_closures where user_id = '<id>';
   -- The erasure plan (its link to the request goes with it; the rejected
   -- request and its event log stay as the record).
   delete from private.account_erasures where user_id = '<id>';
   -- The sign-in block the closure set.
   update auth.users set banned_until = null where id = '<id>';
   commit;
   ```

   A partner account suspended at the closure stays suspended: reactivate it in
   **Admin → Partners** if it should earn again.

4. Release the "Deletion request rejected" legal hold (legal-hold role), so the
   member can manage their posts again.
5. Tell the member to sign in again (they were signed out; their password and
   Google sign-in still work).

After 30 days, or once the erasure has run, reopening is impossible: the account
is gone.

### Monitoring DSAR Deadlines

**Admin → DSAR** lists open requests with their deadlines, earliest first. Read
only, in the SQL editor:

```sql
select id, type, status, received_at, effective_due_at,
       case when now() > effective_due_at then 'OVERDUE' else 'OK' end as compliance
from private.privacy_requests
where status in ('submitted', 'identity_pending', 'in_progress')
order by effective_due_at;
```

A deletion request closed by the member is answered after the 30-day grace
period, so it can show as overdue by a day or so; complete it as soon as the
erasure has run.

---

## Audit Logs

### Viewing Audit Events

- Admin Panel: `/admin/audit-logs`
- Direct query:

  ```sql
  SELECT * FROM audit_events
  ORDER BY created_at DESC
  LIMIT 100;
  ```

### Key Audit Event Types

| Event                 | Description                         |
| --------------------- | ----------------------------------- |
| `login`               | User authentication                 |
| `kyc.submit`          | KYC verification submitted          |
| `kyc.decide`          | Admin KYC decision (approve/reject) |
| `feature_flag.toggle` | Feature flag changed                |
| `listing.create`      | New listing created                 |
| `listing.boost`       | Listing boosted                     |
| `content.flag`        | Content flagged for review          |
| `content.decide`      | Moderation decision                 |
| `dsar.request`        | DSAR submitted                      |
| `payment.complete`    | Payment processed                   |

### Security log

Kept outside the database, as GitHub keeps its security log
(`src/lib/security/security-events.ts`).

- **What:** each sign-in by password, Google or email link
  (`auth.sign_in.succeeded`, `auth.sign_in.failed`, `auth.sign_in.blocked`); a
  staff role change that took effect (`staff.role_changed`); an organisation
  administrator added by invitation or removed by staff
  (`organisation.admin_changed`); and refusals (origin, CSRF, rate limit,
  CAPTCHA, permission denied, staff second step, Ozow callback).
- **Fields:** event, time, account id, target account id or role decision id, a
  short reason, browser and system family, country and the route's shape. Email,
  IP and limiter key appear only as keyed fingerprints
  (`SECURITY_LOG_HASH_KEY`). Never names, emails, phone numbers, ID numbers,
  codes, tokens or passwords.
- **Where:** always the app Worker log line `security_event`. When the
  `SECURITY_LOG_*` secrets are set, also one object per event under
  `events/YYYY/MM/DD/HH/` in the private security log bucket, kept **180 days**
  by the bucket's lifecycle rule and lock. Repeated failed sign-ins and
  rate-limit hits from one source are recorded once a minute.
- **Not here:** the authenticator code step runs in the browser against Supabase
  Auth; Supabase's Auth audit log records it (database copy switched on in
  Supabase, kept 30 days by the retention job). The complete staff role history
  stays in the database (`/admin/audit-log`).

### Compliance Checks

```sql
-- Failed audit writes (check for gaps)
-- The application tracks auditFailureCount in the logger
-- Monitor for any audit gaps via:
SELECT date_trunc('hour', created_at) AS hour, COUNT(*)
FROM audit_events
GROUP BY 1
ORDER BY 1 DESC
LIMIT 48;
```

---

## Deployment & Rollback

### Standard Deployment

Successful push CI on the current `main` commit starts the Deploy workflow.
Manual dispatch remains available. Pull requests, forks, failed CI and older
queued commits cannot publish production. Both paths retain the foundation
release-acceptance preflight; an unreleased assembly blocks activation.

The production build takes its public settings from `wrangler.toml`, then
installs the app's scoped secrets with the same atomic code deployment. The
limiter, cleanup and operations Workers receive their matching shared keys. The
live deployment is tagged with the Git commit for traceability. Candidate
uploads remain manual and inactive; their successful upload is not a release.

Database updates are not part of the deploy. A foundation update is a new file
in `database/foundation/updates/` that travels in the same pull request as its
code. The owner approves the update before either step, and its pull request
states its order: **apply-first** (the default: apply in production, then merge)
or **website-first** (merge and deploy, then apply straight after), used when
the live website's strict readers would reject what the update adds.
([AGENTS.md](../AGENTS.md#database-changes)).

Historical: describes the retired source backend. For the 30 September 2026
audit changes, the pending migrations were applied through the source backend's
`supabase:db:push:safe` command (since removed) before deploying the application
(the database test lanes run then were removed on 11 November 2026).
`20260930170000_atomic_kyc_provider_webhook.sql` supplies the callback RPC;
`20260930180000_role_predicates_security_invoker.sql` removes unnecessary
elevation from three caller-scoped predicates while preserving their grants. The
latter requires the preceding staff MFA and organisation column-privacy
migrations. After rollout, rerun both strict Supabase advisors and the
production smoke checks; retained findings still require review.

```bash
# 1. Run the blocking launch gate
pnpm lint
pnpm typecheck
pnpm test
pnpm preflight
pnpm secret-scan
pnpm security:audit
pnpm licenses:check
pnpm build
pnpm test:e2e --project=chromium

# 2. Run the deep lane when the change set warrants it
pnpm test:coverage:core
pnpm test:e2e

# 3. Run production-only validation
pnpm validate:launch-env --mode=production
pnpm preflight:prod

# 4. Build the OpenNext Cloudflare bundle in a supported environment
# Native Windows is not authoritative for this step. Use Ubuntu WSL on ext4,
# Linux, macOS, or CI.
pnpm run build:cloudflare

# 5. Deploy the main OpenNext worker and auxiliary workers
pnpm exec opennextjs-cloudflare deploy
pnpm exec wrangler deploy --config wrangler.rate-limiter.toml
pnpm exec wrangler deploy --config wrangler.retention-cleanup.toml
```

### Staging copy

A separate copy for rehearsals (roadmap M0.15b). Nothing in it is shared with
production:

| Part                | Staging                                                                               |
| ------------------- | ------------------------------------------------------------------------------------- |
| Website             | Worker `verifymzansi-staging`, https://verifymzansi-staging.verifymzansi.workers.dev  |
| Database            | Supabase project `verifymzansi-staging` (`elffcygxzknhwrrsconq`, London, Free)        |
| Storage             | R2 `verifymzansi-public-staging`, `verifymzansi-private-staging`                      |
| Rate-limit state    | KV `verifymzansi-otp-rate-limits-staging`; Worker `verifymzansi-rate-limiter-staging` |
| PDF and share cards | Worker `verifymzansi-offload-staging`                                                 |
| Durable Objects     | Belong to the staging Worker names, so never production's                             |

Left out on purpose: payments (no Ozow settings exist for staging, so checkout
cannot start), phone codes (no SMS; Africa's Talking sandbox only), and
Cloudflare Images (its free monthly allowance is shared with production, so
staging refuses photo uploads). Every staging response carries
`X-Robots-Tag: noindex` and its `robots.txt` disallows everything; files served
straight from the static assets (scripts, styles) do not pass through the
Worker. To keep strangers out entirely, the owner can put the staging address
behind Cloudflare Access (Zero Trust, free for up to 50 users); the smoke test
would then need an Access service token.

**Release order.** The Deploy workflow deploys every main commit to staging
first (job `deploy-staging`), confirms the staging Worker serves that commit,
runs `e2e/foundation/fixture-smoke.spec.ts` against it
(`playwright.staging.config.ts`), and only then deploys production. A failed
staging deploy or smoke test stops the release. The job `staging-config` decides
first:

- While `STAGING_ENABLED` is not set to `true` (the same admin-only repository
  Actions variable used by `Staging keep-alive`), normal releases skip staging
  cleanly and deploy directly to production. Manual staging-only rehearsals
  still require all 15 staging secrets.
- Once `STAGING_ENABLED` is set to `true`, any missing staging secret stops the
  release unless the time-limited owner override below is active.
- The staging project does not answer (paused or unreachable), or
  `STAGING_FOUNDATION_SUPABASE_SECRET_KEY` is not a key of the staging project:
  the release fails before anything deploys.

`pnpm cloudflare:staging:isolation -- --require-staging` runs in CI and before
every staging deploy. It reads the staging settings both as written and as
wrangler resolves them, and refuses any production identifier, any route or
custom domain (inherited ones included), inherited cron triggers or shared
bindings, and any wrangler warning about the staging environment. A wrangler
upgrade that adds a new warning therefore fails this check on purpose: read the
warning, fix the staging settings or, if it is harmless, allow that exact
message in `scripts/check-staging-isolation.mjs` with a reason.

**Rehearse once first.** Before staging gates production, run Actions → Deploy →
Run workflow with target `staging`: it deploys and smoke-tests staging only and
never touches production.

**Releasing without staging (owner bypass).** Do not delete staging secrets. Set
the repository Actions variable `STAGING_BYPASS_UNTIL` (Settings → Secrets and
variables → Actions → Variables; only admins can change it) to a UTC time at
most 72 hours ahead, written exactly as `YYYY-MM-DDTHH:MMZ` or
`YYYY-MM-DDTHH:MM:SSZ`, for example `2026-11-20T18:00Z`. Until then every
release skips staging with a loud warning in the run and its summary. Any other
form ("tomorrow", "+48 hours", a time zone offset), an expired time or a time
more than 72 hours ahead is ignored with a warning. Remove the variable
afterwards.

**Do not add a protection rule** (required reviewers or a wait timer) to the
GitHub environment `staging`: both staging jobs use it, so every release would
wait for that approval. Limiting its deployment branches to `main` is fine.

**Keeping the project awake.** Free projects pause after a week without use; a
paused staging project stops the release. The workflow `Staging keep-alive`
reads the staging project anonymously once a day, but only after the owner sets
the admin-only repository variable `STAGING_ENABLED` to `true` (do that once
staging is configured, so an unfinished copy opens no daily failure issues). If
it reports "paused", restore the project in the Supabase dashboard (or use the
bypass above).

**Database.** Staging was built from `database/foundation/` (`candidate.sql`,
`replay/baseline-supplement.sql` before
`20261103154538_owner_signup_access.sql`, then every applied update in filename
order). `fingerprint.sql` on staging matches production's recorded fingerprint,
except `schema_grants` (7 instead of 8 until the Auth "Before user created" hook
is switched on in the staging dashboard). New updates reach staging before merge
(see `database/foundation/updates/README.md`).

**Secrets the owner sets.** Every staging secret lives in one place, the GitHub
environment `staging` (Settings → Environments → `staging`, deployment branches
limited to `main`), and the deploy sends them to the staging Workers. Never copy
a production value; every one is new.

| Environment secret                                         | Value                                                                                                                                                                                                                                                                                                             |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `STAGING_CLOUDFLARE_API_TOKEN`                             | A new Cloudflare API token for this account: Account → Workers Scripts Edit, plus only what the deploy needs (Account → Workers KV Storage Read, Account Settings Read). **No** Zone, Workers Routes or DNS permissions, so it can never move a domain. The staging deploy never uses the production deploy token |
| `STAGING_FOUNDATION_SUPABASE_SECRET_KEY`                   | Staging Supabase project → Project Settings → API Keys → new secret key (`sb_secret_…`)                                                                                                                                                                                                                           |
| `STAGING_FOUNDATION_PHONE_OTP_KEY`                         | New random 64 hex characters¹                                                                                                                                                                                                                                                                                     |
| `STAGING_KYC_ENCRYPTION_KEY`                               | New random 64 hex characters¹                                                                                                                                                                                                                                                                                     |
| `STAGING_ID_ENCRYPTION_KEY`                                | New random 64 hex characters¹                                                                                                                                                                                                                                                                                     |
| `STAGING_HMAC_SECRET`                                      | New random 64 hex characters¹                                                                                                                                                                                                                                                                                     |
| `STAGING_IP_HASH_SECRET`                                   | New random 64 hex characters¹                                                                                                                                                                                                                                                                                     |
| `STAGING_INTERNAL_JOBS_SECRET`                             | New random 64 hex characters¹                                                                                                                                                                                                                                                                                     |
| `STAGING_OPS_JOBS_SECRET`                                  | New random 64 hex characters¹                                                                                                                                                                                                                                                                                     |
| `STAGING_HEALTH_DIAGNOSTIC_TOKEN`                          | New random 64 hex characters¹                                                                                                                                                                                                                                                                                     |
| `STAGING_RATE_LIMITER_API_KEY`                             | New random 64 hex characters¹ (also given to the staging rate limiter)                                                                                                                                                                                                                                            |
| `STAGING_RESEND_API_KEY`                                   | A separate Resend API key named for staging, sending access only (`re_…`)                                                                                                                                                                                                                                         |
| `STAGING_AFRICASTALKING_API_KEY`                           | The API key of the Africa's Talking sandbox app (username `sandbox` is set in `wrangler.toml`; no real SMS)                                                                                                                                                                                                       |
| `STAGING_R2_ACCESS_KEY_ID`, `STAGING_R2_SECRET_ACCESS_KEY` | R2 → Manage API tokens → token with Object Read & Write on the two `-staging` buckets only                                                                                                                                                                                                                        |

¹ `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`

**Automatic ID checks on staging (optional).** Three more environment secrets
turn on Didit on staging. Set all three or none: a partial set stops the staging
deploy, and none leaves automatic checks off (members take photos on the page,
as on any site without them). They are not part of the 15 above, so staging runs
with or without them.

| Environment secret             | Value                                                                                                                                                             |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `STAGING_DIDIT_API_KEY`        | The API key of the Didit **sandbox** application ("verifymzansi (Sandbox)"). Never the live application's key                                                     |
| `STAGING_DIDIT_WORKFLOW_ID`    | The sandbox application's published workflow id ("Free KYC", the `workflow_id`, not a version id)                                                                 |
| `STAGING_DIDIT_WEBHOOK_SECRET` | The secret of the sandbox application's webhook: version 3, event `status.updated`, to `https://verifymzansi-staging.verifymzansi.workers.dev/api/webhooks/didit` |

The sandbox simulates every check and never bills, so it must never reach
production: a sandbox approval is not a real identity check. After a deploy,
switch Verify accounts to "automatic" on staging to start using it.

Turnstile on staging uses Cloudflare's published always-pass test keys; nothing
to set.

**Staging dashboard settings.** In the staging Supabase project: Data API
exposed schemas `api` only (the smoke test expects the `public` schema to be
refused); Auth site URL and redirect URLs on the staging address; Auth bot
protection with Turnstile and Cloudflare's published test secret; the "Before
user created" hook on `internal.acceptance_signup_guard`. Optionally attach the
custom domain `media-staging.verifymzansi.com` to `verifymzansi-public-staging`.

### Current Known-Good Runtime Baseline

- Current validated rollback baseline: `next@16.1.5`, `@next/env@16.1.5`, and
  `eslint-config-next@16.1.5` with `@opennextjs/cloudflare@1.17.1`.
- The current request gate remains `src/middleware.ts` delegating to
  `src/proxy-handler.ts`.
- `pnpm run build:cloudflare` passed for this baseline from the Ubuntu WSL ext4
  workspace and generated `.open-next/worker.js` successfully.
- The Next.js `middleware` deprecation warning is still expected on this line,
  but it does not block OpenNext bundling.

### Rollback on Failure

The Deploy workflow rolls **every** Worker back automatically
(`scripts/release-rollback.mjs`). In October 2026 rolling back only the main
Worker, to a guessed version, left production half old and half new; so the
release now records the exact versions first and restores all of them:

1. **Record.** "Record live versions" runs just before the first production
   change and writes the active version of all 7 Workers the release deploys
   (site monitor, offload, website, rate limiter, retention clean-up, payment
   clean-up, operations jobs). If any version cannot be read, the step fails and
   nothing deploys.
2. **Roll back.** When any later step fails or the run is cancelled (a Worker
   deploy, the health check), "Roll back every Worker" runs
   `wrangler rollback <recorded version>` for each Worker whose live version
   changed, the last deployed first, then confirms each one (up to 6 reads, 5 s
   apart, as Cloudflare's deployment list can lag a few seconds; a Worker that
   first reads as unchanged is read once more). It writes a table (Worker,
   version after the failed release, version restored, result) to the run
   summary, then re-runs the health check.
3. **Tell a person.** The step always fails, so the run stays red and the
   failure alert (`failure-alert.yml`) opens or comments on the owner's GitHub
   issue, which is emailed. "Release rolled back" means every changed Worker is
   back on its earlier version; "Partial rollback" names each Worker it could
   not roll back (Cloudflare refused, the change did not take effect, or older
   secret values were brought back): follow "Manual rollback (all Workers)"
   below for those. "Still unhealthy after rollback" means the cause may not be
   the code.

**Database updates are never undone** by a rollback, automatic or manual. Each
update only adds pieces (AGENTS.md, "Database changes"), so the earlier code
works with the database the failed release left behind ("database ahead"). The
video copies Worker deploys after the health check and never fails a release, so
it is not part of the automatic rollback; see
[Rolling back the video copies job](#rolling-back-the-video-copies-job).

After a rollback: revert the bad pull request on GitHub, and re-run Deploy only
after the revert's CI on `main` is green. A run that timed out or lost its
runner after "Record live versions" started may not have rolled back: follow the
manual procedure.

**Staging rehearsal (owner, once staging is configured).** The staging job has
the same record and rollback steps for its three Workers. After the staging
secrets are set, run Actions → Deploy → Run workflow with environment `staging`
and **rehearse_rollback** ticked: the run fails on purpose after the staging
deploy, rolls staging back, and the failure alert arrives. Check the summary
table, then tick "rehearsed on staging" on the launch checklist. This rehearsal
has not been run yet, because there is no staging copy.

### Manual rollback (all Workers)

Roll every Worker back to the same last good release, never only the main one.
`wrangler rollback` needs no build, so it also works from Windows (run the
commands in Git Bash, or use the PowerShell equivalents noted).

0. **Stop new deploys first.** Actions → Deploy → "…" → Disable workflow (or
   `gh workflow disable deploy.yml`). Otherwise the next green CI run on `main`,
   or a queued run, deploys over a half-finished rollback. Check Actions for a
   newer Deploy run: if one already fixed forward, do not roll back to an older
   release. Re-enable the workflow only after step 6.
1. **Pick the last good release and its version IDs.** Actions → Deploy: the
   newest successful run before the failed one. A run whose only failed steps
   are "Recheck live project security settings" or "Recheck live sign-in
   settings" deployed its code completely: it counts as good here (those steps
   report a dashboard setting to fix, not a bad release). Its log prints one
   `Current Version ID:` line per Worker; those IDs are the targets (the failed
   run's "Record live versions" log and rollback table list them too). For the
   main Worker, the target version's message is `verified-main-deployment`
   (inactive `inactive-main-candidate` uploads carry the same commit tag and are
   never a target). `wrangler versions list` shows only the 10 newest versions;
   use the Cloudflare dashboard (Worker → Deployments) for older ones.
2. **Check it is a foundation build.**
   `git show <sha>:wrangler.toml | grep NEXT_PUBLIC_DATA_BACKEND` (PowerShell:
   `git show <sha>:wrangler.toml | Select-String NEXT_PUBLIC_DATA_BACKEND`) must
   print `foundation` or nothing (builds after the retired backend was removed
   no longer set it; they cannot run the retired backend at all);
   `pnpm exec wrangler versions view <version-id> --env production` shows the
   version's own variables. Never roll back to a build made for the retired
   source backend.
3. **Check the database.** A Worker rollback does not undo database updates.
   `git diff <good-sha>..<bad-sha> -- database/` lists the updates in between.
   Older code works with updates that only added pieces; never roll back past an
   update that removed or renamed something the older code uses (see "Database
   changes" in [AGENTS.md](../AGENTS.md)). If unsure, stop and ask.
4. **Check secrets and schedules.** If `wrangler rollback` lists secrets that
   changed since the target version, confirming restores their old values. Stop
   unless those old values are still valid (a rotated and revoked key would
   break the site), or put the current secrets back right after the rollback.
   Cron schedules and routes are not part of a version:
   `git diff <good-sha>..<bad-sha> -- 'wrangler*.toml'` shows whether they
   changed. Durable Object and KV data is never rolled back.
5. **Roll back each Worker.** First run `deployments list` for every Worker and
   skip only a Worker that already shows its target version ID. For the rest:

   | Worker                   | Current deployment                                                             | Roll back                                                                                                                |
   | ------------------------ | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
   | `verifymzansi` (website) | `pnpm exec wrangler deployments list --env production`                         | `pnpm exec wrangler rollback <version-id> --env production --message "Manual rollback to <sha>"`                         |
   | site monitor             | `pnpm exec wrangler deployments list --config wrangler.site-monitor.toml`      | `pnpm exec wrangler rollback <version-id> --config wrangler.site-monitor.toml --message "Manual rollback to <sha>"`      |
   | rate limiter             | `pnpm exec wrangler deployments list --config wrangler.rate-limiter.toml`      | `pnpm exec wrangler rollback <version-id> --config wrangler.rate-limiter.toml --message "Manual rollback to <sha>"`      |
   | retention clean-up       | `pnpm exec wrangler deployments list --config wrangler.retention-cleanup.toml` | `pnpm exec wrangler rollback <version-id> --config wrangler.retention-cleanup.toml --message "Manual rollback to <sha>"` |
   | payment clean-up         | `pnpm exec wrangler deployments list --config wrangler.payment-cleanup.toml`   | `pnpm exec wrangler rollback <version-id> --config wrangler.payment-cleanup.toml --message "Manual rollback to <sha>"`   |
   | operations jobs          | `pnpm exec wrangler deployments list --config wrangler.ops-jobs.toml`          | `pnpm exec wrangler rollback <version-id> --config wrangler.ops-jobs.toml --message "Manual rollback to <sha>"`          |
   | offload                  | `pnpm exec wrangler deployments list --config wrangler.offload.toml --env=""`  | `pnpm exec wrangler rollback <version-id> --config wrangler.offload.toml --env="" --message "Manual rollback to <sha>"`  |

   **The video copies Worker is not in this table's pattern:**
   `wrangler rollback` returns only its code, not its schedule and not the
   container's image. Use
   [Rolling back the video copies job](#rolling-back-the-video-copies-job).

6. **Confirm and clean up.** `deployments list` shows every target version;
   `/api/health` answers `ok`; the site monitor is green. Revert the bad pull
   request on GitHub. When the revert's CI on `main` is green, re-enable the
   Deploy workflow and run it by hand (Actions → Deploy → Run workflow) so
   production matches `main` again.

### Is video processing ready?

A release has **two results**. The website can be live and healthy while the
video copies Worker's own deploy failed; that never rolls the website back. The
second result shows in three places:

- **The release**: the Deploy run's job "Video readiness" is red, and the
  failure alert says "The website release is live and healthy, but video
  processing is not ready". It checks that the Worker's deploy succeeded and
  that this exact commit takes all its traffic
  (`scripts/check-video-readiness.mjs`).
- **The admin home**, card "Video processing" (needs no GitHub). The Worker
  names its release every 5 minutes and with each finished video:

  | It says       | Meaning                                                                                  |
  | ------------- | ---------------------------------------------------------------------------------------- |
  | Not running   | No call for 30 minutes: not deployed, no schedule, or a wrong secret                     |
  | Not ready     | It runs another release, or another container program answered since the last conversion |
  | Not tested    | The right release, but no video processed with it yet                                    |
  | Partly tested | A video was processed, but none that had to be converted                                 |
  | Working       | This release's Worker and container converted a real video, checked and recorded         |
  | Not connected | The website cannot read its own release (a deploy without `--var RELEASE:`)              |

- **One staff email a day for each problem** while it is "Not running" or "Not
  ready", from an hour after the website's release (operations job). Another
  container program within that hour is the earlier one finishing: the card says
  so, without an email, until a video is converted.

**Before a pilot, and after each release during one:**

1. The Deploy run is green, "Video readiness" included.
2. The card says "Not tested" or better within 10 minutes.
3. Post one disposable video that must be converted (an iPhone MOV) from a test
   account. The card says "Working" within about 15 minutes; play the video on a
   phone, approve it, then remove the post.
4. No video waits or failed (below), and backups are recent.

Only then invite people. "Working" is about video processing; it does not
approve the pilot. If any step fails, do not start or widen the pilot: new posts
whose video must be converted would wait. To repair it, fix the cause named in
the "Deploy Video Copies Worker" step's log and run Deploy again, or deploy only
the Worker (step 2 under "Rolling back the video copies job"). The website stays
as it is.

### Videos waiting or failed

The queue is checked every 5 minutes. A staff email (once a day), the log line
`ALERT posted videos without copies` and, when set up, the outside "Video queue"
check (Healthchecks.io) say that posted videos wait too long or gave up. The
email tells apart: waiting; being processed; delayed (Cloudflare could not run
the processor; tried again after 5 minutes); failed and waiting for another try
(30 minutes, then 2 hours); given up after 3 tries. "Too long" is 15 minutes for
a video its post waits for and an hour for any other, counted from when the
video joined a post, so the first sign normally comes within about 20 minutes. A
video whose processing broke off without an answer counts as "being processed"
until its 30 minutes are over, so then it can take about 35.

1. **Find the cause first.** Look in the `verifymzansi-video-copies` Worker logs
   for `Video copy failed` and `ALERT video copies budget reached`. A used-up
   budget needs no retry: the videos go on next month, or when the owner raises
   it.
2. **List the failed ones** (Supabase SQL editor; reads only, and needs the
   owner's yes like any production SQL):

   ```sql
   select m.id, m.created_at, m.size_bytes, m.copy_given_back,
     internal.video_is_held(m) as post_waits_for_it
   from private.media_objects m
   where m.kind = 'video' and m.state = 'ready' and m.copied_at is null
     and m.copy_attempt >= 3 and m.withheld_at is null
     and coalesce(m.copy_lease_until, '-infinity') <= now()
     and exists (select 1 from private.post_media pm where pm.object_id = m.id)
   order by m.created_at;
   ```

3. **Try one again:** `select api.requeue_video_copy('<id>');`. It answers
   `{"requeued": true}` once; anything that did not fail, is withheld or is in
   no post stays as it is. Check that the video plays, then do the next.
4. `select api.requeue_video_copies();` retries every failed video at once and
   makes older converted videos again. Use it only when the cause was general
   and is fixed: it can use up much of the month's budget.

**A taken-down video that stays public.** `ALERT edge purge is not set up` in
the website's log means the secret `MEDIA_CACHE_PURGE_TOKEN` is missing: the
file is gone from the public bucket, but Cloudflare's cache may still show it,
so the takedown is not recorded as done and is tried again until the secret is
back.

**Cached copies of removed media are not cleared.** `ALERT edge purge failing`
in the website's log, with Cloudflare's answer: 400, 401 or 403 means the secret
`MEDIA_CACHE_PURGE_TOKEN` or `MEDIA_CACHE_ZONE_ID` is wrong or revoked; anything
else is usually short. The files are gone from storage and wait in the clean-up
queue (`edgePurge: "failed"`, `unpurged`). Every hourly run tries again, so once
the cause is fixed nothing else is needed; a backlog clears at about 25 files a
run. The staff operations page counts files waiting longer than a day, and a
closed account is fully removed only after its files are done.
`ALERT a removed video's cached copies were not cleared` is about one video that
was removed while it was being copied and is not tried again: purge its address
(the `objectKey` in the line) and the same with `.light.mp4` by prefix in the
Cloudflare dashboard, on `media.verifymzansi.com/` and on
`verifymzansi.com/api/media/serve/`.

### Rolling back the video copies job

The job has four parts: the website (`verifymzansi`), the Worker
`verifymzansi-video-copies` (code and schedule), its container image, and the
database functions of the queue. Neither the automatic rollback nor
`wrangler rollback` returns all of them, so deploy the Worker again from the
last good commit: that brings back its code, schedule and image together. Do the
steps in this order; stop after the first one that solves the problem.

1. **Only pause it?** Cloudflare dashboard > Workers >
   `verifymzansi-video-copies` > Settings > Trigger events: remove the schedule.
   Uploads go on; videos that must be converted wait, and their posts cannot be
   approved meanwhile. The outside checks report it, which is right.
2. **Worker and container.** In a clean checkout of the last good commit, with
   Docker Desktop running (`wrangler` builds the image) and `pnpm install` done:

   ```bash
   pnpm exec wrangler deploy --dry-run --config wrangler.video-copies.toml
   pnpm exec wrangler deploy --config wrangler.video-copies.toml --containers-rollout=immediate --tag "$(git rev-parse HEAD)"
   ```

   The tag is the release the Worker names. The admin home says "Not ready"
   while it differs from the website's: right after going back alone, and gone
   with the next release.

   The Worker's secrets stay. Then check `pnpm exec wrangler containers list`,
   and under Trigger events that the schedule is that commit's.

3. **Website**, when it must go back too: "Manual rollback" above. Either Worker
   works with either website, so the order of steps 2 and 3 does not matter. An
   earlier website does not know the queue check, so the "Video queue" outside
   check reports a problem until the website is new again: pause that check.
4. **Database: normally leave it.** Every earlier version works with the newer
   functions. Undo `20261228015000_video_queue_order.sql` only when its
   functions are the cause, with the owner's yes, using
   `database/foundation/rollback/20261228015000_video_queue_order.down.sql`, and
   **only after step 2** put back a Worker with the 5-minute schedule: with a
   run every minute and the earlier functions, an outage uses up a video's 12
   returns in 12 minutes. The website must be the earlier one by then as well;
   the newer one cannot read the queue without the update.
5. **Check.** One new video gets its copies within 10 minutes (Worker logs), and
   no video is stuck (the query under "Videos waiting or failed").

**A video in progress is safe at every step.** Replacing the Worker or the image
stops its conversion. Nothing half-made is recorded: the claim ends by itself
(at most 30 minutes; it uses one of the 3 tries), the video is taken again, and
a late answer from the stopped run is refused. A claim made before a database
step can be finished after it, in both directions. The month's counted container
time is kept. A stopped conversion leaves its whole reservation counted (up to
17 minutes, about $0.04), so the $20 budget errs on the safe side; never reset
it.

Rehearsed on 29 December 2026 without Cloudflare: both Worker versions on one
shared count, each Worker with the other website's answers, the database steps
with videos in progress (`scripts/test-foundation-video-queue-order.mjs`), and
the trial build of both. Not rehearsed: a real Cloudflare deployment.

### Live sign-in settings check

The hosted project's sign-in settings are recorded in
`supabase/auth-settings.expected.json` (Supabase Management API field names;
`supabase/config.toml` is only the local CLI's configuration). After every
production deploy, the Deploy step "Recheck live sign-in settings"
(`pnpm auth:settings:check`, `scripts/check-auth-settings.ts`) reads the live
values with one read-only Management API request and compares them:

- **Not checked** (a warning, the release passes) while the production secret
  `SUPABASE_ACCESS_TOKEN` is missing.
- **A setting differs**: the step fails and names each setting with its expected
  value; live values are never printed. The code is not rolled back (the step
  runs after the rollback step). Change the setting in the Supabase dashboard,
  or, if the change was intended, change the expected file in a pull request.
- **Not in the live answer**: the field name in the expected file is wrong;
  correct the name in a pull request.

Not checked on purpose: `disable_signup` (it changes at launch) and every
secret. The project is on Supabase Pro (since December 2026), so leaked-password
protection (`password_hibp_enabled`) is expected on, alongside the website's own
leaked-password check, and sessions end after 90 days (`sessions_timebox` 2160
hours) or 30 days without use (`sessions_inactivity_timeout` 720 hours).

Owner steps (the agent never changes live settings):

1. In the Supabase dashboard (London project), make the settings match the
   expected file: Authentication → Sign In / Providers: minimum password length
   12, confirm email on, secure email change on, secure password change on,
   require current password when updating on; Authentication → Emails → SMTP
   settings: host `smtp.mx.cloudflare.net`, port 465, user `api_token`, password
   a Cloudflare API token with only "Email Sending: Edit", sender
   `noreply@verifymzansi.com` / `VerifyMzansi Accounts`, minimum interval 60
   seconds; Authentication → Rate Limits: emails sent 100 an hour, sign-ins and
   renewals 3,000 and sign-ups, resets and resends 1,000 per 5 minutes (they
   count all visitors together); Authentication → URL Configuration: site URL
   `https://verifymzansi.com`, redirect URL
   `https://verifymzansi.com/auth/callback` (exact path). Under Authentication →
   Attack Protection: CAPTCHA on with Turnstile. Also switch on the Auth audit
   log copy in the database.
2. Supabase → Account → Access Tokens → create a scoped token named
   `verifymzansi-release-check`, for the London project only, with only "Auth
   config: Read only". GitHub → Settings → Environments → `production` → add the
   secret `SUPABASE_ACCESS_TOKEN` with that token.
3. Run Deploy once (or wait for the next release) and read the step summary of
   "Recheck live sign-in settings". Send the agent the names of any settings
   that differ or are not in the live answer, never their values.
4. Authentication → Attack Protection: leaked-password protection on.
   Authentication → Sessions: time-box 90 days (2160 hours), inactivity timeout
   30 days (720 hours). These are Pro-plan settings.

### Lost authenticator app (second sign-in step)

Some accounts must enter an authenticator code after the password (two-step
sign-in, `/account/two-step`). There is no self-service reset: a member who has
lost the app asks support, as the two-step page says.

1. The member emails the support address. Reply from the support mailbox, never
   to another address they name.
2. The owner checks it is the account holder before changing anything. The
   request must come from the account's own email address, and that alone is not
   enough: phone numbers and names on these accounts are public. On a short
   video call the member shows the ID document, and the owner compares the face
   and the ID details with the account's stored ID review. If anything does not
   match, stop and refuse. Staff accounts never use this route: the owner resets
   a staff member's app only after speaking to them directly.
3. The owner removes the factor in the Supabase dashboard (London project):
   Authentication → Users → the user → remove the MFA factor (the authenticator
   app). Nothing else on the account changes.
4. The member signs in again. An account that must have an app is sent to set
   one up straight away; the member scans the new code.
5. Email the account's own address from the support mailbox to say the
   authenticator app was removed and to contact support at once if they did not
   ask for it.
6. Record the request: date, account id, how identity was checked, who removed
   the factor. Keep it with the support request in the support mailbox.

### Worker Deployment

Application deployment uses the provisioned-runtime preflight for the existing
London database. The draft clean-database installer remains guarded separately;
app deployment does not run its migrations or declare full feature acceptance.
CI, environment validation, workerd startup and post-deployment readiness remain
required.

`verifymzansi-site-monitor` authenticates CI with its dedicated monitor secret
and runs the shared anonymous smoke scenarios plus deep readiness through an app
service binding. It forwards no caller cookies or authentication to the app.
Public-edge delivery is checked separately. A specifically identified Cloudflare
automation challenge is reported as **inconclusive** (a warning and a line in
the run summary), never as a pass, and it cannot make a failed service smoke or
readiness check pass. A regular 403/503 remains a failure.

The foundation payment, retention and operations workers call the main
`verifymzansi` Worker through the `APP` service binding. The internal requests
retain their scoped credentials and redirect refusal without traversing public
website bot challenges. `WORKER_API_KEY` on payment/retention matches the app's
`INTERNAL_JOBS_SECRET`; operations uses the shared `OPS_JOBS_SECRET`.

After editing companion configuration, run `pnpm cloudflare:types:companions`,
then `pnpm cloudflare:types:companions:check` and
`pnpm test:cloudflare:companions`. The latter executes all three scheduled
handlers in isolated workerd with a local app fixture and synthetic credentials.
Worker health URLs prove process liveness only; app deep readiness, failed-run
records and heartbeats establish job health (see
[Monitoring and Alerts](#monitoring-and-alerts)).

```bash
# Deploy individual workers
pnpm exec wrangler deploy --config wrangler.rate-limiter.toml
pnpm exec wrangler deploy --config wrangler.retention-cleanup.toml
pnpm exec wrangler deploy --config wrangler.payment-cleanup.toml
pnpm exec wrangler deploy --config wrangler.ops-jobs.toml

# Check worker health
curl https://verifymzansi-rate-limiter.verifymzansi.workers.dev/
curl https://verifymzansi-retention-cleanup.verifymzansi.workers.dev/
curl https://verifymzansi-payment-cleanup.verifymzansi.workers.dev/
```

### Production Pre-Deploy Checklist

- [ ] Use Ubuntu WSL on ext4, Linux, macOS, or CI for
      `pnpm run build:cloudflare`
- [ ] `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` are set for
      the production client bundle
- [ ] `NEXT_PUBLIC_APP_URL` and `NEXT_PUBLIC_TURNSTILE_SITE_KEY` are reviewed
- [ ] `ENABLE_DEV_PAYMENT_BYPASS` is NOT set
- [ ] `DEV_EXPOSE_OTP` is NOT set
- [ ] All secrets rotated from test/dev values
- [ ] `pnpm preflight:prod` passes
- [ ] Blocking launch gate passes
- [ ] Required deep-lane checks pass for the release candidate
- [ ] `pnpm run build:cloudflare` passes in a supported environment
- [ ] Post-deploy verify `/api/health`, `/`, `/login`, and a previously failing
      route before declaring the release healthy

---

## Database Backups

`.github/workflows/database-backup.yml` runs twice a day (scheduled for 22:47
and 10:47 SAST; GitHub usually starts it 3 to 5.5 hours later), and can be
started by hand from the Actions tab. Two runs keep the gap between stored
backups near 12 to 14.5 hours, inside the 24-hour recovery point; a single
failed run leaves a gap of about 24 to 26.5 hours instead of two days. It dumps
roles, schema and data with the Supabase CLI, checks the dump, encrypts it to
`.github/backup/database-backup-public-key.asc` and stores it in the private R2
bucket `verifymzansi-backups` under `database/YYYY/MM/DD/`. R2 deletes copies
after 35 days.

Each encrypted archive holds:

- `roles.sql`, `schema.sql`, `data.sql`: the application schemas (`api`,
  `private`, `internal`, `public`, `auth`, `extensions`).
- `platform-schema.sql`: the Supabase-managed `realtime` and
  `supabase_migrations` schemas, including the `owner_inbox_receive` policy on
  `realtime.messages`. `platform-data.sql`: the hosted migration ledger
  (`supabase_migrations.schema_migrations`). Realtime rows are transient and not
  kept; `storage` and `vault` are not used by the app and not dumped.
- `ROW-COUNTS.tsv`: the exact row count of every table whose data is dumped (the
  schemas above plus `supabase_migrations`), read from the live database just
  after the dump (`live_rows`) and counted from the dump itself (`dump_rows`).
  They can differ by rows written during the dump; `not_in_dump` marks tables
  the CLI leaves out (such as `auth.schema_migrations`). In `api`, `private`,
  `internal` and `public`, a table that is unreadable, not in the dump, or has
  more live rows than dumped (an empty dump included) beyond 50 rows or 1%
  (whichever is larger) is recorded as a problem, so a queue that fills just
  after the snapshot is not a false alarm.
- `FINGERPRINT.tsv`: `database/foundation/fingerprint.sql` run read-only on
  production, comparable with `fingerprint.json` `productionCheck`.
- `CONSTRAINTS.tsv`: every table rule (check, key, reference) in words, the
  lines behind the fingerprint's `constraints` row.
- `MANIFEST.txt`: dump start and end times, CLI and psql versions, the commit,
  any part that could not be captured (`problem:` lines) and the sha256 of every
  file. The queries are in `.github/backup/backup-manifest.sql`; the job log
  shows only totals, sizes and the fingerprint hashes.

If the platform schemas, row counts or fingerprint cannot be captured (each is
capped by a timeout: 5 minutes per platform dump, 7 minutes for the counts), or
the plaintext cannot be shredded, the run still stores the main backup and then
fails, so the failure alert fires. A backup with a missing part is stored under
`incomplete/` instead of `database/`. Use one only when no complete backup is
recent enough: `--accept-problems` (below) helps when every file is there and
only a check failed; `restore.sh` refuses an archive that misses a file, and
getting the rows out of that one needs an engineer.

- **Credentials** (GitHub environment `backup`, deployment branch `main`):
  - `SUPABASE_BACKUP_DB_PASSWORD`: the database password (Supabase > Project
    Settings > Database). Reset it there if a run reports an authentication
    failure, then update the secret. The connection string is built from it in
    one step and kept in a private file that only the dump and count steps read.
  - `BACKUP_R2_ACCESS_KEY_ID` and `BACKUP_R2_SECRET_ACCESS_KEY`: an R2 API token
    with Object Read & Write limited to the `verifymzansi-backups` bucket, so a
    leaked backup token cannot touch member media or ID evidence. The backup and
    the freshness check both use it.
  - `R2_ACCOUNT_ID` (repository level, shared with production validation).
  - Transitional only: until the bucket token exists, both jobs use the app's
    storage key (`R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY`, repository level)
    and warn on every run. Create the bucket token before moving the app's
    storage key into the `production` environment, which these jobs cannot read.
- **Decryption key:** only the owner holds the private key, offline (key
  fingerprint `CBADD845A4EEE95E8ADD376D8DD25F76A198D659`). Without it no backup
  can be restored. Never commit it or store it in GitHub, Cloudflare or
  Supabase.
- **Failure alerts:** GitHub emails the owner when a scheduled run fails, and
  the Failure alert workflow opens an issue.
  `.github/workflows/backup-freshness.yml` runs every 6 hours and fails (opening
  the same issue) when the newest complete backup (`database/` in the bucket) is
  27 hours old or older (two runs in a row stored nothing; one missed run leaves
  at most about 26.5 hours) or dated more than 5 minutes in the future, or when
  the latest commit is 45 days old or older. It lists the bucket with the backup
  job's credentials (above). GitHub pauses schedules in public repositories
  after 60 days without commits, the freshness check included; merge a change
  before then, or re-enable the workflows if that happens. A paused run sends no
  email, so the optional `HEARTBEAT_URL_DATABASE_BACKUP` heartbeat (see
  [Monitoring and Alerts](#monitoring-and-alerts)) is what catches backups that
  silently stop once schedules are paused.

### Backup from a computer

GitHub Actions makes the backups, checks that they are fresh and sends the
failure alerts, so when GitHub is unavailable all three stop at once and only
the optional heartbeat (see below) would say so. R2 deletes stored copies after
35 days. Until GitHub works again, make the backup from a computer with Docker
Desktop and Git, every day while members are posting:

```bash
node scripts/backup-database-from-computer.mjs <folder>
```

It asks for the database password (Supabase > Project Settings > Database), only
reads the database, and runs the same dump commands, checks and row counts as
the workflow. The rows are never written to disk unencrypted: the folder
receives one `.tar.gz.gpg` file for the same private key. Copy each file to a
second place, such as a USB stick kept elsewhere. It holds the same files as the
workflow's archive, `restore.sh` included. **Delete every copy, the second place
included, 35 days after it was made**: R2 does this by itself, a folder or USB
stick does not, and the privacy page promises it. If the login is refused, see
the next section. Restore it as below.

### Database login addresses

Only the backup job signs in to the database directly; the website uses the
HTTPS API, which this list does not affect. With the secret
`SUPABASE_NETWORK_TOKEN` in the `backup` environment, each run puts its own
address on the project's network restrictions list, dumps, and leaves the list
accepting nobody (`.github/backup/database-access.sh`; "nobody" is two
documentation-only addresses, because an empty list accepts everyone). Without
the secret the list is not touched and the run warns. If the list cannot be
changed or confirmed, the backup is still stored when the login works, and the
run then fails.

Owner steps:

1. Supabase > Account > Access Tokens: create a scoped token named
   `verifymzansi-backup-network`, for the London project only, with only
   "Network restrictions: Read and write".
2. GitHub > Settings > Environments > `backup`: add it as
   `SUPABASE_NETWORK_TOKEN`.
3. Actions > Database Backup > Run workflow. The run must be green; then
   Supabase > Project Settings > Database > Network Restrictions shows only
   `192.0.2.1/32` and `2001:db8::1/128`.

`pnpm database:access:check` says at any time whether the list is closed,
limited or open to every address (read-only, `SUPABASE_ACCESS_TOKEN` in
`.env.local`). Run it once a month and whenever the backup job is switched off:
a job that does not run leaves the list as it was. To close the list without the
job: Supabase > Project Settings > Database > Network Restrictions, only
`192.0.2.1/32` and `2001:db8::1/128`. The website keeps working; a direct login
(the backup from a computer) then needs that computer's address added first.

Each run replaces the whole list. To sign in from a computer, add its address
there for the time it is needed. When the token expires, runs fail until it is
replaced; to go back to accepting every address, delete the secret and choose
"Allow all access" in the same place.

### Photo and video backup

**Prepared, not running.** Supabase backs up the database; nobody backs up the
photos and videos in R2. R2 keeps several copies against broken disks, but a
file deleted by mistake, by a fault or with a stolen key is gone. The Worker
`workers/media-backup.ts` (`wrangler.media-backup.toml`) keeps a second copy in
a bucket the website cannot reach. No release deploys it, its bucket does not
exist and `MEDIA_BACKUP_MODE` is `off`, until the owner decides to pay for the
storage.

What it does once on (every hour, one whole walk a day):

- New and changed files from `media/` in both buckets are copied; a change is
  seen by the file's content, not its date. ID photos and business documents
  (`evidence/`) never are.
- A file the website deleted moves to `removed/<day>/` and is deleted from the
  backup 30 days later, so a mistake can be undone for 30 days.
- A file whose content changed under the same name is copied again. The version
  it replaces stays 30 days in `replaced/<day>/`. No restore brings it back by
  itself, because it may be an upload from before its place was removed.
- A run handles about 1,500 files (at most 2,500) or 10 minutes, then the next
  one carries on: 30,000 files need about a day the first time.

**Cost** (Cloudflare prices of December 2026, R2 Standard at US$0.0185 per GB a
month; the 10 free GB are shared with the website's own files):

| Photos and videos on the website | Extra a month for the backup |
| -------------------------------- | ---------------------------- |
| 5 GB                             | nothing (10 GB in total)     |
| 50 GB                            | about US$1                   |
| 100 GB                           | about US$2                   |
| 500 GB                           | about US$9                   |

Operations stay inside the free million writes a month up to about 900,000 new
files. Files deleted in the last 30 days count as well.

**Turning it on** (about 10 minutes; the owner's yes first, it is a paid use):

1. `pnpm test:cloudflare:media-backup` passes.
2. `pnpm exec wrangler r2 bucket create verifymzansi-media-backup --location weur`.
   Do not connect a domain to it or allow its public address, and do not add it
   to the website's R2 key. Then let Cloudflare itself delete what is over, so
   the 35 days hold even while the Worker is off, restoring or broken:

   ```bash
   pnpm exec wrangler r2 bucket lifecycle add verifymzansi-media-backup removed removed/ --expire-days 32
   pnpm exec wrangler r2 bucket lifecycle add verifymzansi-media-backup replaced replaced/ --expire-days 32
   ```

3. In `wrangler.media-backup.toml` set `MEDIA_BACKUP_MODE = "backup"`; in
   `wrangler.toml` add `verifymzansi-media-backup` to `STORAGE_WATCH_BUCKETS`
   (its size counts towards the 10 free GB and the storage emails). Add
   `wrangler.media-backup.toml` to the deploy and rollback lists
   (`.github/workflows/deploy.yml`, `scripts/release-rollback.mjs`) and the
   Worker to `scripts/check-backend-alignment.ts`.
4. The privacy page says how long database backups are kept; the same sentence
   must then cover photos and videos ("up to 35 days"). Change it in the same
   release.
5. `pnpm exec wrangler deploy --config wrangler.media-backup.toml`, then create
   a monitor (period 1 hour, grace 1 hour) and set `HEARTBEAT_URL_MEDIA_BACKUP`
   with `wrangler secret put --config wrangler.media-backup.toml`. The first
   ping comes when the first walk is complete.
6. The next day: `state/progress.json` in the bucket shows a `complete` walk.
   Then rehearse a restore with one test post that has a photo and a video:
   delete its files from the website's bucket by hand, restore, open the post.

The deletion clock starts when a walk finds a file gone, normally within a day.
If the heartbeat email says the backup stands still, repair it within 3 days or
empty the bucket (below): until a walk runs, deleted files stay in it.

**Restoring.** This writes to the live buckets: the owner's yes first.

1. Stop what deletes and moves files, so that nothing changes between the list
   and the restore: Cloudflare dashboard > Workers > Settings > Trigger events,
   remove the schedule of `verifymzansi-retention-cleanup` (deletions) and of
   `verifymzansi-video-copies` (conversions and takedowns), then wait 15 minutes
   for a run under way. If the database was lost too, restore that first.
2. **Make the list of files that may come back.** The backup is up to a day
   behind and cannot know what was deleted or taken down since; the database
   can. Run this read-only query (the owner's yes, as for any SQL) with "No
   limit" chosen, download the result as CSV and store it in the backup bucket
   as `state/allowed.txt`:

   ```sql
   with on_hold as (
     select hm.object_id from private.frontend_content_hold_media hm
     join private.frontend_content_holds h on h.id = hm.hold_id
     where h.released_at is null
     union
     select pm.object_id from private.frontend_content_holds h
     join private.posts p on p.id = h.post_id or p.edit_of = h.post_id
     join private.post_media pm on pm.post_id = p.id
     where h.released_at is null
   ), files as (
     select case when m.withheld_at is not null or internal.video_is_held(m)
       or (m.kind = 'video' and m.id in (select object_id from on_hold)
         and not exists (select 1 from private.post_media pm
           join private.public_eligible_posts e on e.id = pm.post_id
           where pm.object_id = m.id))
       then 'private ' else 'public ' end || m.object_key as line
     from private.media_objects m
     where m.state = 'ready'
   )
   select 'total ' || count(*) as line from files
   union all
   select line from files;
   ```

   Nothing outside the list comes back, and each file only into the bucket named
   there: a taken-down video, also one whose takedown had not run yet, never
   becomes public. The smaller and converted copies follow their original.
   Without the list, or with one that was cut short, the restore refuses to
   start. A new list starts it again, which is harmless.

3. Set `MEDIA_BACKUP_MODE = "restore"` and deploy with
   `pnpm exec wrangler deploy --config wrangler.media-backup.toml` from the
   computer; do not commit it (the tests refuse it). While it restores, nothing
   is copied or removed in the backup, except by hand. Do not leave it like this
   for more than 3 days: what people delete meanwhile stays in the backup, and
   the privacy page promises 35 days.
4. It copies back every listed file the website no longer has, and never
   replaces or deletes one. Files that a walk had already moved to `removed/`
   come back only with `MEDIA_RESTORE_REMOVED_SINCE = "YYYY-MM-DD"`, the day of
   the accident; of several versions the newest. A file replaced by a wrong one:
   delete the wrong one from the website's bucket and copy the right one from
   `replaced/` by hand.
5. Ready when `state/restore.json` has a `finishedAt`. `restored` files came
   back; `leftOut` files were missing but not on the list, which is right for
   everything people deleted.
6. Open a few posts, delete `state/restore.json` and `state/allowed.txt`, set
   the mode back to `backup`, deploy, and put both schedules back.

**Turning it off**: mode `off` and deploy, and in the same hour have the bucket
emptied. This is not only about cost: with the Worker off, nothing takes out
what people delete or what a deleted account leaves, and the privacy page
promises 35 days.
`pnpm exec wrangler r2 bucket lifecycle add verifymzansi-media-backup empty --expire-days 1`
empties it within about two days. Then delete the bucket and move its name to
`STORAGE_RETIRED_BUCKETS`.

### Restoring

Archives made since 29 December 2026 carry everything `restore.sh` needs. Run
the reviewed `.github/backup/restore.sh` of this repository (a clean checkout of
`main`), not the copy inside the archive: the archive cannot vouch for itself.
Use the copy inside only when the repository is not reachable. It refuses an
archive with a missing, altered or extra file and a project that already holds
anything (a table, function, rule, account or migration), restores, and then
proves the result.

1. Take the newest `.tar.gz.gpg` from the R2 bucket (Cloudflare dashboard > R2 >
   `verifymzansi-backups`) or from the folder or USB stick of a computer backup.
2. Import the private key once, then decrypt, unpack and check it:

   ```bash
   gpg --import verifymzansi-database-backup-PRIVATE-key.asc
   gpg --output backup.tar.gz --decrypt verifymzansi-db-<timestamp>.tar.gz.gpg
   mkdir backup && tar -xzf backup.tar.gz -C backup
   bash .github/backup/restore.sh backup --check
   ```

3. Create a new, empty Supabase project in the same region with Postgres 17, and
   leave the option for automatic row level security off: it adds a function to
   `public`, and the backup brings its own. When it has finished starting,
   restore into it, never on top of live data:

   ```bash
   read -rs PGPASSWORD && export PGPASSWORD
   bash .github/backup/restore.sh backup "host=<db host> user=<db user> dbname=postgres sslmode=require"
   ```

   It needs bash and `psql` 17. On Windows without them, use Docker Desktop:
   `docker run --rm -it -e PGPASSWORD -v "<folder>:/backup" -v "<repository>/.github/backup:/tools:ro" --entrypoint bash ghcr.io/supabase/postgres:17.11.0.004 /tools/restore.sh /backup "<connection>"`.

   The structure comes from `app-schema.sql` (the application's own schemas): a
   project already has Supabase's Auth tables, which nobody else may change, so
   replaying the whole `schema.sql` is refused there. `restore-after.sql` then
   puts back what those dumps leave out: the sign-up triggers on `auth.users`
   and `auth.mfa_factors`, the event trigger that refuses tables without row
   level security, the owner inbox rule on `realtime.messages`, the closed
   default rights of new tables and functions, and the migration history.

4. Read the last line. `Restored and proven: <n> tables, <n> rows` means equal
   row counts for every table in the dump, an equal structure fingerprint and
   every rule above in force. It does not compare the contents of rows: step 6
   does that by looking. After `STOPPED: the restore is not proven` do not use
   the project; make another new one for the next try. The note about
   `payment_refund_requests_send_state` is expected: Postgres prints that one
   table rule with fewer brackets after a restore. Every other table rule must
   be word for word the same as in the backup (`CONSTRAINTS.tsv`); one that is
   not is printed and stops it. If a later update adds a rule that Postgres also
   prints differently, add its two exact texts to `restore.sh` after reading
   them. A backup job that recorded a problem is refused; `--accept-problems` as
   a third argument restores what there is.

5. Set what is not in a database, in the new project's dashboard: API > Exposed
   schemas `api` only; Authentication: the before-user-created hook
   (`internal.acceptance_signup_guard`), email sending, URLs and limits, then
   `pnpm auth:settings:check` (`supabase/auth-settings.expected.json`). Then
   change the app's Supabase address and keys. Everybody signs in again.

Rehearsed on 29 December 2026 with local test data, between two complete local
Supabase stacks: 214 tables with equal rows; a member signed in with the old
password, read their own data and opened only their own live inbox; a new
account got its profile; a visitor was refused. Not rehearsed: a hosted project,
real data, and Supabase's own daily backup.

**An older archive** has no `restore.sh` and no `app-schema.sql`. Its rows are
complete, but its `schema.sql` restores only into a plain Postgres as superuser
(rehearsed), not into a Supabase project, which refuses it. Using one for a new
project needs an engineer, so make a new backup as soon as this version is in
use.

6. Point the app at the restored project only after checking accounts, posts and
   payments. Uploaded media and ID documents live in R2 and are not part of this
   backup.

---

## Monitoring and Alerts

The goal is that a broken site or a stopped timed job reaches a person within
minutes. Two free outside services do this, each for one job:

- **Better Stack** (uptime monitor) opens the website and the public health
  check every 3 minutes and emails when either fails.
- **Healthchecks.io** (heartbeat monitor) expects a ping from each of the five
  timed jobs and emails when the pings stop.

Both email two alert contacts: the owner and a second trusted person. Alerts are
email only; no one is on call at night. The code side is in place; the accounts
and the secrets that turn it into alerts are owner steps, listed below. Nothing
here alerts anyone until the owner does those steps.

### What the code does

- **Failure alert** (`.github/workflows/failure-alert.yml`) opens one issue
  titled "Automated alert: a main or scheduled workflow run failed", or comments
  on it while it is open, when a run on main or a scheduled run fails, times out
  or cannot start, when a scheduled run is cancelled, and when a Deploy is
  cancelled after its last "main has not moved" check (production may then be
  half old and half new). The issue is assigned to the repository owner, so
  GitHub emails each comment to them as a "participating" notification (in
  GitHub > Settings > Notifications > Participating, keep Email ticked); if the
  assignment fails, the alert run itself fails. Each workflow comments at most
  every 6 hours. Close the issue once the cause is fixed.
- **Main deployed** (`.github/workflows/main-deployed.yml`, hourly) fails when
  the newest commit on main has not been deployed for 3 hours (CI plus Deploy
  normally take under an hour). A deploy that stops at "Reject stale deployment
  sources" or "Recheck main immediately before production changes" because main
  moved on raises no alert of its own, nor does one cancelled before that check,
  since the deploy of the newer main follows; this check is the safety net if it
  does not. A cancelled Deploy run never counts as live.
- **Synthetic Monitoring** (`.github/workflows/synthetic-monitoring.yml`, asked
  for twice an hour; GitHub actually starts it about 4 times a day, sometimes 9
  hours apart) checks the public homepage and the authenticated site monitor. A
  missing setting fails the run; there are no skip-and-pass steps. A Cloudflare
  challenge on the public check is reported as inconclusive, not as a pass.
  Cloudflare's error page on a 503 counts as a failure. Inconclusive runs send
  no email, so if every run is inconclusive the public homepage goes unchecked
  from GitHub; the external public homepage check (owner step 1) covers that.
  GitHub emails one account when a scheduled run fails, and schedules can be
  delayed or paused, so this is a backstop rather than the main alert.
- **Timed Workers** (`verifymzansi-ops-jobs` every 5 minutes,
  `verifymzansi-payment-cleanup` every 10 minutes,
  `verifymzansi-retention-cleanup` hourly, `verifymzansi-video-copies` every
  minute): when the app cannot finish a run, the scheduled handler fails, so
  Cloudflare records the run as failed in the Worker's logs instead of logging
  an error and reporting success. After a successful scheduled run each Worker
  pings its own optional heartbeat URL. Authenticated manual runs do not ping,
  so a heartbeat means the schedule itself is firing. The video copies heartbeat
  proves only that its schedule fires and the app answers its claim and finish
  calls. A run fails only when the app cannot claim or finish a video; a copier
  outage (the container does not start, FFmpeg is broken, the app cannot store a
  copy) still ends the claim and still pings. Videos left waiting (a held one
  over 15 minutes, any other over an hour) or failed show in the app log line
  `ALERT posted videos without copies` (`alert: video_copies_behind`, checked
  every 5 minutes) and in one staff email a day; see
  [Videos waiting or failed](#videos-waiting-or-failed). The video copies Worker
  also keeps a monthly container budget (about $20: each conversion plus the 2
  minutes the instance stays up after it, at $0.000036 a second, minutes shared
  by two conversions counted once, kept in the copier's own storage). The
  longest possible run (17 minutes) is counted before the container starts and
  the unused part given back at the end, so a run cut off counts too much, never
  too little. Once a whole video no longer fits, no video is claimed until the
  next UTC month (uploads still work; videos wait un-copied and converted ones
  wait in review) and the Worker's log shows one
  `ALERT video copies budget reached` (`alert: video_copies_budget`) that month.
  The budget is a constant in `workers/video-copies.ts`; Cloudflare's own usage
  notification (Billing, Notifications) is the backstop. A tooling test
  (`scripts/worker-heartbeat-guard.test.mjs`) fails when a `wrangler*.toml` with
  cron triggers has a Worker that sends no heartbeat.
- **Database backup** pings its optional heartbeat URL only after the encrypted
  backup is uploaded and its size checked.
- A heartbeat is a plain HTTPS GET with no credentials and a short timeout. An
  unset URL sends nothing; a failed ping logs only the job name and never fails
  the job. The URL itself is treated as a secret and is never logged.
- **Operations jobs run each step on its own.** The timed sweeps and the email
  batch run side by side; a sweep that fails does not stop the other sweeps or
  the emails. When any step failed, the run is reported as failed after every
  other step has finished, and the app Worker log line
  `Operation job run failed` names the failed steps (for example
  `sweep:run_slot_renewals`, `claim:outbox`, `privacy_notice`,
  `lost_email_alert`).
- **Database sweeps run in the database.** pg_cron runs the sweeps that only
  change data (`internal.run_database_sweeps`): post lifecycle, sponsorships,
  intro trials, commissions, bank transfer expiry and added-slots invoices every
  5 minutes (job `vm_database_sweeps`), and the inbox, engagement, retention and
  form draft clean-ups hourly (job `vm_database_cleanups`). Each records its
  run, so the operations page shows a late one. A failed sweep is logged as a
  Postgres warning; recent runs are in `cron.job_run_details` (kept 7 days).
- **Queued emails** go out up to 25 a run: payment messages first, then the
  staff payment alerts and the lost-email alert, then privacy-request notices
  (up to five), then every other kind (staff deadline emails included). Every
  claim uses up one of a message's eight attempts, so messages are claimed one
  at a time, only while a worst-case send still fits, and each is sent straight
  away; the next claim runs while the previous outcome is recorded, except near
  the end of the send window, where a slow record could otherwise push it past
  the window. Sends are paced to the email provider's rate. The worker gives the
  request 50 seconds from its own start (including dispatch and start-up), so
  the run aims to end within 44 seconds: database calls are cut off then, and no
  claim or send (including the staff alert) starts after 13 seconds. Even a send
  that uses all its provider retries, and the record of its outcome, then end in
  time.
- **Unknown outcome.** When the provider refuses a repeat of an earlier request
  with the same key (still in progress, or sent with different content), the
  earlier request may have been delivered. The message is recorded with the
  error `outcome_unknown` and retried later; on its last attempt it is logged
  (`Queued email outcome unknown at its last attempt`) and listed in the
  lost-email alert marked "may have been delivered".
- **Last attempt.** A queued email or privacy-request notice is tried at most
  eight times. When one fails on its eighth attempt, the run logs
  `Queued email reached its last attempt` (kind and queue id only) straight
  away. The database finds every lost message (unsent after its eighth attempt,
  its lease over), including one whose last claim was cut off, and the email job
  sends one alert to the support address listing up to 50 of them (kind, queue
  id, attempts, when queued) with their total and a link to the operations page
  (`api.claim_lost_email_alert`, update
  `20261125131322_lost_email_alert_staff_deadlines.sql`). At most one alert a
  run and none within 15 minutes of the last one sent: losses in between go into
  the next alert. Each message is reported once. An alert that cannot be sent is
  given back and sent again by a later run under the same key (never twice);
  each such run logs `Lost email alert not sent` but still passes, so a refused
  alert never fails the routine emails. Only a database error with the alert
  fails the run (`lost_email_alert`).
- **Where lost emails stay.** The database never hands such an email out again
  and never purges it (only delivered emails are deleted, 30 days after
  delivery), so it stays in `private.outbox_events`. The owner can list them
  read-only in the Supabase SQL editor for the London project:

  ```sql
  select id, kind, created_at, delivery_attempts, delivery_error
  from private.outbox_events
  where processed_at is null and delivery_attempts >= 8
  order by created_at;
  ```

  `delivery_error` is `delivery_failed`, `deferred` or `outcome_unknown`. There
  is no retry button yet; tell the account owner directly if the email mattered.
  `lost_alert_id` names the alert that reported it (`private.lost_email_alerts`
  keeps each alert's list for 400 days after it was sent).

- **Staff deadline emails.** Each new privacy request, appeal and public report
  queues one email to every staff member whose role handles it (`dsar:manage`,
  `appeal:decide`, `report:resolve`), whose address is confirmed and who has a
  verified authenticator app, except whoever submitted it, the person a report
  is about, and, for an appeal, whoever took, approved or reported the decision
  appealed against (they may not decide it). An appeal with no independent
  decider is emailed to nobody, so check the staff appeal queue too. Privacy
  requests have a legal deadline, so they are outside the cap: each is emailed
  to staff who can act on it (a verified authenticator app), except that only a
  member's first request in any 24 hours is emailed (later ones are only in the
  staff queue). At most 30 appeal and report emails are queued in any 24 hours,
  all staff together (the email provider's free plan allows 100 a day; this
  keeps room for members); appeals and reports past the cap get no email but are
  still in the staff queues. The email holds only the type, a reference, when it
  was received and the deadline, with a link to the staff page: a privacy
  request's due date (30 days, or its extension), an appeal 3 and a report 2
  business days after receipt (weekends skipped, public holidays not, so the
  date shown is never later than the real one). It is not sent once the item is
  closed, or the staff member no longer holds the role or no longer has a
  verified authenticator app.

- Known gap: an email that fails an earlier attempt is retried later and does
  not fail the run, and a storage object that could not be deleted yet does not
  either, so a lasting email outage shows only through the last-attempt alert
  (about two hours after the first failure), which itself goes through the same
  email provider. Privacy-request notices that use up their attempts raise no
  alert yet. Payment checks with failures do fail the run.

### Operations health page: late jobs

The staff page `/admin/operations` (off until launch) lists the 17 timed jobs
with their last successful run (database update
`20261120163500_staff_operations_health.sql`). A job shows **Late** when it has
not run within its limit (10 minutes for the minute jobs, 30 for the 5-minute
jobs, 40 for the payment status check, 26 hours for the daily refund check), and
**Never** until its first run after the update.

- **Daily refund check shows Late or Never while the Ozow refund key is not
  set.** The check runs only with the key, so that is expected, not a fault.
  Once the key is set it records a run after its next daily run (05:15 UTC) in
  which Ozow's whole refund list was read.
- The payment status check is recorded only when no payment check failed, so a
  run with failures leaves it Late; see the Worker logs for the failed payments.
- Every other job is recorded by its own database command; a Late one usually
  means its Worker stopped (check the cron trigger and the Worker's logs).

### Payment alerts

Payment problems are logged, kept in the database and emailed to staff (database
update `20261112080000_payment_problem_alerts.sql`; see
`database/foundation/updates/README.md`).

- **What counts as a problem.** A correctly signed Ozow notice that can never be
  applied (wrong amount, currency, site, test flag, payment request or
  transaction; no payment for its reference; unreadable), a transaction the
  10-minute status check refuses for the same reasons, two successful
  transactions on one payment request, and settlement outcomes that need a
  person (a second successful payment, one bank transaction used for two
  payments, money received for a plan or add-on that could not be activated,
  money returned at the bank after activation). Nothing about the payment
  changes: no plan is removed, no refund is made.
- **Log lines** (app Worker logs, no member details): every problem is logged as
  `Payment problem` with `paymentId` (null when no payment matched), `reason` (a
  code such as `amount_mismatch`, `multiple_settlements` or
  `complete_unfulfillable_target`) and `source` (`notice` or `status_check`),
  plus `anomaly` (`wrong_amount`, `paid_twice`, `not_activated` or `refunded`)
  when staff are emailed at once. A wrong amount or a second transaction is
  emailed only when the bank reports it successful (money moved); otherwise it
  is in the daily summary only. Every failed status check is logged as
  `Payment status check failed` with `paymentId` and `reason` (a problem code,
  or `provider_unavailable`, `database_unavailable`, `network_error` and similar
  for outages), and the status-check job's reply lists them in `errors`.
  `Payment problem could not be recorded` means the database refused, was
  unavailable or did not answer within three seconds; the log line is then the
  only record.
- **Email at once.** The 5-minute sweep run, after the members' payment
  messages, sends one email listing every problem with an `anomaly` not emailed
  yet: payment number, Ozow reference, amount, payment state, how it was found
  and when it was flagged. A failed send fails that run (`payment_alert`) and is
  tried again, as the same email, five minutes later. A problem emailed before
  is emailed again when another bank transaction shows it (for example a third
  successful payment), at most five times. A flagged problem that could not be
  emailed within 7 days (for example while `PAYMENT_ALERT_EMAILS` was unset) is
  not emailed any more: find it with the query below. There is no
  acknowledgement yet; that comes with the staff payment tools.
- **Daily summary.** The first email job run after 07:00 South African time
  sends a summary of the problems seen since the previous summary, the payments
  still waiting for staff (paid but not activated; pending with an Ozow request
  for over 2 hours), problems flagged in the last 7 days and not emailed yet,
  and the count of each kind of payment notice and status check. It is sent
  every day, also when there is nothing to report, which shows the alert path
  still works. A retry after a failed send repeats the same summary.
- **Recipients.** `PAYMENT_ALERT_EMAILS`, one to three addresses separated by
  commas (the owner first; one or two trusted people later). Everyone listed
  sees the other addresses. The setting is read only when there is something to
  send. If it is not set, or not one to three valid addresses, nothing is
  emailed: while an alert waits, every email job run logs
  `Payment alert not emailed: no recipients configured` (with the payment
  numbers and reasons) and fails with `payment_alert:recipients`, so the
  operations heartbeat stops and its monitor alerts you; once a day the summary
  is logged instead
  (`Daily payment summary not emailed: no recipients configured`, with the day's
  counts) and that run fails with `payment_summary:recipients`. Payments and
  every other email keep working.
- **Reading the record.** In the Supabase SQL editor for the London project
  (read only):

  ```sql
  select payment_id, reason, source, needs_alert, alert_raised_at,
    alerted_at is not null as emailed, occurrences, first_seen_at, last_seen_at
  from private.payment_problems
  order by last_seen_at desc
  limit 50;
  ```

### Free-plan cost alerts

`src/lib/monitoring/cost-alerts.ts` (owner decision Q6). One email to the
support address, one `ALERT` log line and one Sentry warning:

Every message names its own day or month (UTC). One that could not be delivered
before that day or month ended is never sent afterwards as if it were current:
it is marked `expired unsent` in KV (log line
`ALERT cost alert email expired unsent`), and staff get one "late notice" that
says which day or month it was about, unless the new day or month already raised
the same warning.

- **80 emails sent today** (Resend free plan: 100 a day). The count is the
  `x-resend-daily-quota` header Resend returns with every send on the free plan,
  so it is seen on the site's next send. No token is needed. On a paid Resend
  plan the header is not sent and this alert stays silent. Account emails
  (sign-up, new link, password) are not in this count: Supabase sends them
  through Cloudflare.
- **160 account emails sent today** (Cloudflare Email Sending: 200 a day,
  `ACCOUNT_EMAILS_DAILY_LIMIT`), from Cloudflare's own count, checked once an
  hour (`cost-alert/account-emails/YYYY-MM-DD`). Past 200 nobody new can confirm
  an account until the next day (UTC): ask Cloudflare for a higher limit in
  time, before a campaign.
- **Many failures** (`cost-alert/failures/YYYY-MM-DD`): see "Failures people
  meet" below.
- **4,000 photo transformations this month** (5,000 are included, then US$0.50
  per 1,000), and once more at **20,000** (80% of the site's own monthly number,
  25,000: `IMAGES_MONTHLY_BUDGET` in `src/lib/monitoring/free-plan-limits.ts`).
  The count is the approximate monthly counter in KV
  (`images-transformations:YYYY-MM`, `src/lib/media/images-allowance.ts`).
- **The hourly limit of sign-in emails was reached** (Supabase, Authentication,
  Rate limits). Somebody who signed up, asked for a new link or asked to reset a
  password got no email. The page tells everybody to try again after a few
  minutes. One alert a day (`cost-alert/sign-in-emails/YYYY-MM-DD`). Raise the
  number only within what the email provider allows in a day.

- **File storage passed 5, 7 or 9 GB** (Cloudflare R2: 10 GB are free, then
  about US$0.0185 per GB a month from 15 March 2027, US$0.015 before). Measured
  once a day by the operations job (`src/lib/monitoring/storage-watch.ts`) with
  the analytics token of owner step 6, added up over every bucket of the
  account. A total counts only when it is complete: a size of the last 30 hours
  for the site's own two buckets, for those named in `STORAGE_WATCH_BUCKETS`
  (`wrangler.toml`: the database backups) and for every other bucket ever seen.
  A bucket that is really empty reports 0 and is complete; one that is missing
  is not, however long it is missing. To retire one on purpose, add its name to
  `STORAGE_RETIRED_BUCKETS` (`wrangler.toml`, separated by commas) and take it
  out of `STORAGE_WATCH_BUCKETS`. Otherwise the last complete total stays, the
  partial one is kept out of the forecast, and it asks again every hour; a part
  that already passes a limit still sends that warning ("at least"). The email
  carries a forecast from the last 30 days (`storage-watch/history` in KV) once
  there are 7. If there is no complete total for 3 days, one email says so and
  names the bucket. The admin home shows the last complete total and its day,
  and says "Not up to date", since when and which bucket is missing. The size
  says nothing about how new the backups are: that is checked apart from it
  (`backup-freshness.yml` every 6 hours on GitHub, and outside GitHub the
  "Database backup" heartbeat, owner step 2). Without the token nothing is
  measured and it says "Not connected".
- **80% of the month's video processing time was used**, and once more when no
  new video starts any more (`cost-alert/video-budget-80/YYYY-MM`,
  `cost-alert/video-budget-used/YYYY-MM`). The video copies Worker says so
  itself, hourly: it stops when a whole new video no longer fits (from 553,515
  of 555,555 seconds). Until then, 99% used is still open, and time only set
  aside for a video being processed never sends the second email.

Each alert is delivered once per day or month, and counts as sent only when the
email provider accepted it: then it is remembered per server copy and in KV
(`cost-alert/emails/YYYY-MM-DD` and so on, 40 days). Until then the exact email
waits in KV (`cost-alert-pending/...`, 2 days) and the operations job, which
runs every 5 minutes, sends it again after 5, 15 and 30 minutes, then 1, 2, 4, 6
and 8 hours: 9 tries in about 22 hours, so a used-up daily allowance is
outlasted. The email's idempotency key and unchanged text make the provider
deliver it once even when several server copies send it or an answer was lost.
The log line `ALERT cost alert email given up` means all 9 tries failed. When
the Resend one arrives: receipts, notices and enquiry emails past 100 fail until
the allowance resets (sign-up and password emails go through Cloudflare and
still arrive), so hold any bulk sending and consider the Resend Pro plan. At
25,000 photo transformations the small phone copies stop until the 1st (UTC):
new photos still upload, load slower on phones, and each is still billed. Raise
`IMAGES_MONTHLY_BUDGET` to go further.

Photo uploads fail with `images_allowance_exhausted` only if Cloudflare refuses
more transformations (error 9422), which happens past 5,000 when the Images plan
is not a paid one. ID photos and selfies of the site's own identity check use
one transformation each and stop too: members are told that photos are paused
(429, never sent again by the page). Then switch on Cloudflare Images Paid
(https://developers.cloudflare.com/images/pricing/).

### Failures people meet

The admin home card of that name shows, for the last 24 hours and 7 days, how
many uploads, enquiries, videos and account emails failed, of how many (emails:
today, UTC, as Cloudflare counts them). For each kind, staff get one email a day
when at least 5, and one in five or more, failed (`FAILURE_ALERT` in
`src/lib/monitoring/free-plan-limits.ts`).

- Uploads and enquiries: counted from the server's own answers (5xx is a
  failure; a refusal, such as a wrong file or an old session, is counted apart
  and never alerts). A busy server's "try again" is not counted, because the
  phone does. A group of photos counts as failed when the server was the reason
  for one of them. "No answer" comes from the phone: every try failed on the way
  or met a busy server; without a connection it is sent once that returns.
- Videos: counted in the browser from the moment one is asked to play
  (`src/lib/media/video-start-watch.ts`): started within 3 seconds, later, not
  after 15, or failed (also while still loading); and once if it stopped to load
  again (only one that really started). A missing light copy is not a failure:
  the video plays in HD.
- Account emails: Cloudflare's own delivery record.
- Files that could not be deleted are on the staff operations page (Deletions).

Where: Cloudflare Workers Analytics Engine, dataset `verifymzansi_outcomes`
(binding `OUTCOMES` in `wrangler.toml`; created by the first count, kept 3
months; 10 million counts a month are included). A count is a name and a number,
with nothing about the person, post, page or address. A browser can send wrong
numbers, so use them to notice trouble, never to decide about somebody. Read
with `CF_ANALYTICS_API_TOKEN`; without it the card says "Not connected".

What to do: uploads or enquiries failing: Workers Logs, filter `5xx` on
`/api/media/upload` or `/api/contact`. Videos: open the newest video posts on a
phone, then "Is video processing ready?". Emails: Cloudflare dashboard, Email
Sending, Activity log.

### Owner steps (not done in code)

1. **Uptime monitor (Better Stack, free plan).** Create two monitors, each
   alerting when the URL becomes unavailable, checking every 3 minutes with a
   3-minute confirmation period (so one short blip wakes no one):
   - `Website`: `https://verifymzansi.com/`
   - `Health check`: `https://verifymzansi.com/api/health?deep=1`. It needs no
     key: it answers 200 (`ok`) when the site and database are ready and 503
     (`degraded`) when not.

   The authenticated site monitor Worker (`verifymzansi-site-monitor`) stays for
   Synthetic Monitoring but needs no outside check, so its key is never typed
   into an outside service. If Cloudflare's bot protection blocks the monitor
   (it shows the site down while it works in a browser), propose a narrow rule
   letting only the monitor through; the owner approves that change on its own.

2. **Heartbeat monitor (Healthchecks.io, free plan).** One check per timed job,
   with a "Simple" schedule. Each check's ping URL is stored only as a secret,
   never in a `wrangler*.toml` `[vars]` block, the repository or a chat:

   | Job               | Secret name                       | Where it is set                                           | Runs every  | Grace      |
   | ----------------- | --------------------------------- | --------------------------------------------------------- | ----------- | ---------- |
   | Operations jobs   | `HEARTBEAT_URL_OPS_JOBS`          | Worker secret, `--config wrangler.ops-jobs.toml`          | 5 minutes   | 10 minutes |
   | Payment check     | `HEARTBEAT_URL_PAYMENT_CLEANUP`   | Worker secret, `--config wrangler.payment-cleanup.toml`   | 10 minutes  | 30 minutes |
   | Retention cleanup | `HEARTBEAT_URL_RETENTION_CLEANUP` | Worker secret, `--config wrangler.retention-cleanup.toml` | 1 hour      | 30 minutes |
   | Video copies      | `HEARTBEAT_URL_VIDEO_COPIES`      | Worker secret, `--config wrangler.video-copies.toml`      | 1 minute    | 20 minutes |
   | Video queue       | `HEARTBEAT_URL_VIDEO_QUEUE`       | Worker secret, `--config wrangler.video-copies.toml`      | 5 minutes   | 15 minutes |
   | Database backup   | `HEARTBEAT_URL_DATABASE_BACKUP`   | GitHub repository secret                                  | twice a day | 6 hours    |

   While GitHub does not run the workflows, neither the backup nor its freshness
   check runs. Only the heartbeat then reports it, and only once it is set up.

   Set a Worker secret in the Cloudflare dashboard (Workers & Pages, the Worker,
   Settings, Variables and Secrets, type Secret) or with
   `pnpm exec wrangler secret put HEARTBEAT_URL_OPS_JOBS --config wrangler.ops-jobs.toml`
   (and likewise for the others). GitHub starts scheduled runs late, recently by
   three to four hours, hence the long backup grace. Deploys keep Worker secrets
   that are not in the deploy's secrets file. The Worker code that reads these
   must already be deployed; until a URL is set no heartbeat is sent, and a
   check that has never been pinged stays "new" and never alerts.

   **Video copies and Video queue answer different questions.** The first says
   the job runs; it stays healthy while every video fails. The second is sent
   only after a check that found the queue healthy: no video late and none given
   up in the last 24 hours. Healthchecks.io sends its own email, so it also
   arrives when the site's email provider is down or its daily allowance is used
   up. After one video gives up, this check reports "down" once and "up" a day
   later.

3. **Two alert contacts.** Add the second person's email to both services
   (Healthchecks.io: an Email integration with "down" and "up" ticked, which
   they confirm; Better Stack: a team invite, with email alerts on in their
   profile). Then test both: Healthchecks.io's "Test!" button on each email
   integration, and a temporary Better Stack monitor of a page that does not
   exist, deleted once both people received its "down" email. The second contact
   gets only "site down" and "job stopped" alerts, not payment alerts or GitHub
   alerts. GitHub's failed-run email reaches only one account. Names and
   addresses of alert contacts are never written in this repository.
4. **Error reporting.** Sentry event delivery needs `NEXT_PUBLIC_SENTRY_DSN`
   (see [Sentry Bug Finding](#sentry-bug-finding)); it is a separate owner step.
5. **Payment alert addresses.** Set the app Worker secret `PAYMENT_ALERT_EMAILS`
   to the addresses that should receive payment alerts and the daily payment
   summary (one to three, separated by commas):
   `pnpm exec wrangler secret put PAYMENT_ALERT_EMAILS --env production`.
   Deploys keep it (it is not in the deploy's secrets file). Apply the database
   update `20261112080000_payment_problem_alerts.sql` and set this secret before
   the release that uses them is deployed. To check the address works, look for
   the next morning's daily summary.
6. **Site health traffic.** Create a Cloudflare custom API token with only
   Account Analytics Read and Zone Analytics Read, and set it as the app Worker
   secret `CF_ANALYTICS_API_TOKEN`:
   `pnpm exec wrangler secret put CF_ANALYTICS_API_TOKEN --env production`. The
   staff home's site health panel also needs the plain variable `CF_ACCOUNT_ID`
   in `wrangler.toml` (`[env.production.vars]`); without both it says traffic is
   not connected. The Growth part of the admin home reads visits from Cloudflare
   Web Analytics with the same token and account (Account Analytics Read);
   without them it says visits are not available.

### When an alert arrives

Every alert below goes to both alert contacts by email. Whoever sees it first
replies to the other ("I have it") so the work is not done twice.

- **Website or Health check down (Better Stack):** the site did not load, or the
  health check answered 503 (`degraded`: the app is up but a readiness check
  failed: the database or its schema, file storage (R2), the shared rate
  limiter, the audit check, or a required setting or provider key) for 3
  minutes. Open both URLs in a browser. If they work there, the monitor may be
  blocked by Cloudflare's bot protection (see owner step 1). Otherwise follow
  [Service Down](#service-down). The "up" email says when it recovered.
- **Rate limiter down (Sentry issue "Shared rate limiter unavailable"; app
  Worker log line `ALERT shared rate limiter unavailable` with the action and
  reason):** the shared rate-limiter Worker (`verifymzansi-rate-limiter`) did
  not answer; at most one alert per 15 minutes. Reads go ahead; writes are
  refused or use the local fallback until it is back. Check that Worker's logs
  and recent deploys in the Cloudflare dashboard.
- **Heartbeat missing (Healthchecks.io), "job stopped":** a timed job did not
  report a successful run within its grace time (owner step 2 names the job and
  its Worker). It failed, hung or stopped being scheduled. Open the Worker in
  the Cloudflare dashboard (Workers & Pages, the Worker, Logs) and look for
  failed scheduled runs and their error message
  (`App job returned HTTP <status>`, `App job request failed` or
  `Invalid job configuration`; for video copies
  `App claim answered HTTP <status>` or `App finish answered HTTP <status>`).
  Then check the app Worker's logs for the matching route. No failed runs at all
  means the cron trigger stopped: check the Worker's Triggers tab. For the
  backup, open the failed Database Backup run in GitHub Actions. The "up" email
  says when pings came back.
- **Video queue missing (Healthchecks.io):** videos wait too long or gave up, or
  the queue could not be read. Follow
  [Videos waiting or failed](#videos-waiting-or-failed).
- **Lost-email alert:** check the email provider's status page and sending
  limits, then the stuck emails on the staff operations page (or the read-only
  query under "Where lost emails stay"). Those emails are not retried
  automatically; tell the affected account owners if the message mattered
  (payment messages first).
- **Payment alert:** look the payment up in Ozow's merchant portal by the Ozow
  reference in the email, and in the staff payments list by its payment number.
  Wrong amount: the payment was not settled; confirm with Ozow what was paid.
  Paid twice: one payment was settled (or, from the status check, none); return
  the extra payment at Ozow and record the refund. Paid but not activated: the
  money was received and the plan or add-on was not given; contact the member,
  then activate it or refund. Money returned after activation: the plan is still
  active; decide whether to end it. The app Worker logs hold the same payment
  number under `Payment problem`.
- **Package moves** (a "package move is stuck" email to the payment alert
  addresses, `PAYMENT_ALERT_EMAILS`; database update
  `20261119151152_package_gap_fixes.sql`): the minute sweep could not move a
  post into a Multi-listing package (when its Individual slot ended) or out of
  one (into a free Individual slot in the package's last 7 days) for over 30
  minutes, or repeatedly in the package's last day. Each stuck move is emailed
  once; the operations run keeps passing. The app Worker log line
  `Package move stuck` lists each one (package, post, direction, tries, first
  failure, reason); staff see the current ones under "Needs attention" on
  Payments & Refunds. The sweep keeps trying every minute. `busy` means another
  transaction kept the post or package locked; `error <SQLSTATE>` means the move
  itself failed (often a post saved under rules that have since changed). A post
  the package takes stays live until the package ends even before it moves, but
  one that never moved then falls into the 3-day grace instead of following the
  package; fix the cause before then, or tell the member. A run that fails with
  the step `package_move_alert` could not send that email (no addresses set, or
  the provider refused); the moves are in the log line
  `Package move alert not emailed`. `Package moves skipped this run` and
  `Package moves stuck` alone are warnings: the moves are retried on the next
  run.
- **SMS daily limit** (a cost alarm on the staff cost page for "SMS verification
  codes sent today (daily limit)", metric `sms_codes_day`; database update
  `20261120074411_sms_daily_limit.sql`): 'warning' means the day's SMS codes
  reached 70% of the site-wide daily limit, 'critical' that the limit was
  reached. From then until midnight (South African time) no code is sent:
  members asking for one see "We can't send codes right now. Please try again
  later.", and the app Worker logs each refused request as
  `Foundation owner request failed` with `errorReason` `sms_daily_limit`. Check
  whether the codes went to real sign-ups or to a flood from many accounts (the
  app Worker logs for `/api/otp/send`, and Africa's Talking's sent messages).
  For real demand, the owner raises the limit
  (`update private.cost_allowances set free_quantity=<n> where metric='sms_codes_day';`
  in the SQL editor, or a reviewed update); it takes effect on the next request.
  Acknowledge the alarm afterwards.

---

## Service Targets

What we aim for, and what we size the free plans and limits against. These are
internal targets, not promises to members; this section changes no wording on
the website.

- **Post review:** a submitted post is reviewed within 2 business days. Business
  days are Monday to Friday, not counting South African public holidays.
- **Uptime:** best effort, with no guarantee. Alerts reach two people by email
  within minutes (see [Monitoring and Alerts](#monitoring-and-alerts)); no one
  is on call at night, so a night-time outage is handled in the morning.
- **Planning figure:** 30 sign-ups a day. It is what free plans, sending limits
  and daily caps are checked against, not a promise or a forecast.
- **Promises members already see** (unchanged by this section): the reply times
  on the Contact page, and on the Advertise page the rule for a site down for
  more than 24 hours in a row (lost days are added first; a partial refund if
  still asked for).

---

## Sentry Bug Finding

Use [playbooks/sentry-bug-finding.md](playbooks/sentry-bug-finding.md) for the
two-lane Sentry workflow:

- live triage against unresolved production issues and recent events
- local route-by-route debugging with the Sentry Toolbar

The runbook standardizes these operator inputs:

- `NEXT_PUBLIC_SENTRY_DSN` for SDK event delivery
- `SENTRY_ORG`, `SENTRY_PROJECT`, and `SENTRY_AUTH_TOKEN` for CLI/API reads and
  release or source-map validation

Use it when you need to turn a Sentry issue into a concrete repo repro target
before changing code.

---

## KYC Provider Management

### Current Setup

There is no KYC provider integration: every identity check goes to staff review.
The deploy workflow turns a missing `KYC_PROVIDER` or `stub` into `manual`; the
launch check refuses `stub` in production and warns about any other value except
`manual`. The unused `src/lib/services/kyc-provider.ts` stub was removed on 20
November 2026.

### Adding a New KYC Provider

A provider integration will be built fresh (see `docs/kyc-audit-guide.md`): its
own module and routes on the live backend, its keys as production secrets (see
Secret Rotation), the launch check updated for its `KYC_PROVIDER` value, and
staff review kept for every result it cannot decide. Test it on a non-production
project before enabling it.

### Monitoring KYC Queue

```sql
-- Pending manual reviews
SELECT COUNT(*) FROM verification_sessions WHERE status = 'pending_review';

-- Average review time
SELECT AVG(EXTRACT(EPOCH FROM (updated_at - created_at))) / 3600 AS avg_hours
FROM verification_sessions
WHERE status IN ('approved', 'rejected')
AND updated_at > NOW() - INTERVAL '7 days';
```

---

## Partner Payouts

Monthly, on the first working days of the month (partner agreement
`partner-agreement-v1`, database update `20261204101513_partner_programme.sql`).

1. Open **Admin → Partners & Commission**. Each partner shows the agreement
   (date and typed name) and **Due now**: approved commission less refunds to
   take back. Commission whose payment has a refund waiting or being sent stays
   for next month.
2. For each partner with **Record payout** (R100 or more due): check the bank
   confirmation letter the partner emailed us (the account is in the partner's
   or their company's name). Click **Record payout**, enter the EFT reference
   you will use and a reason. Recording first freezes the amount and the
   commissions it pays; if the amount changed since the page loaded, it is
   refused: reload and check.
3. Then make the EFT for **exactly** the amount recorded, with that reference.
   Bank details are never stored on the website.
4. Less than R100 carries over. A refund after a payout is taken off the next
   payout; a clawback a partner who left never earns back is written off.
5. A payment from a government or public-sector buyer earns no commission:
   reverse its commission by hand (**Reverse** on the commission, with the
   reason) during its 30-day hold.

Only partners who are switched on and whose ID review is current can be paid. A
staff member a partner referred cannot record that partner's payout.

A suspended or closed partner is not paid. Before suspending a partner, record a
final payout of what is due. When a partner's account is closed, reverse any
commission still left on it (**Reverse**, with the reason): an open commission
otherwise blocks erasing that account.

## Incident Response

### Service Down

1. Check Cloudflare status:
   [https://www.cloudflarestatus.com/](https://www.cloudflarestatus.com/)
2. Check Supabase status:
   [https://status.supabase.com/](https://status.supabase.com/)
3. Verify health endpoint: `curl https://verifymzansi.com/api/health`
4. Check deployment logs in Cloudflare Dashboard for the main worker and worker
   versions
5. If recent deploy caused the issue, rollback immediately (see above)

### Security compromise (POPIA section 22)

Use this when someone may have reached personal information without permission:
a leaked key, an account taken over, a staff account misused, data copied out,
or an operator telling us of a breach on its side.

1. **Contain.** Suspend or contain the accounts involved (staff enforcement
   page, `/admin/governance/enforcement`), end their sessions
   (`internal.end_account_sessions`, the step account closure uses), and replace
   only a key or secret that was actually exposed (see
   [Secret Rotation](#secret-rotation)). Never replace the ID-evidence
   encryption key on suspicion alone: documents stored under it would become
   unreadable.
2. **Keep the evidence.** Copy the [security log](#security-log) for the period
   (Worker logs first: they are short-lived; the bucket lock stops early
   deletion in the bucket), export the staff audit page (`/admin/audit-log`) and
   the Supabase Auth audit log. Do not delete or edit anything that may be
   evidence.
3. **Decide within 24 hours** whether personal information was reached, and
   whose. The Information Officer decides and writes down why.
4. **Tell the Information Regulator.** Our own target is **72 hours** from
   becoming aware; the law says "as soon as reasonably possible". Use the
   security compromise form on the Information Regulator's **eServices portal**.
   Delay only if SAPS or the Regulator says that telling people would impede a
   criminal investigation (s22(3)).
5. **Tell the affected people** in writing, by email to each one, with what
   section 22(5) requires: the possible consequences, what we have done and will
   do, what they can do to protect themselves, and who reached the information
   if we know. If we have no address for someone, publish a notice on the
   website.
6. **Hacking or fraud:** open a case with SAPS (Cybercrimes Act) and keep the
   logs for it.
7. **Operators** (Supabase, Cloudflare, Resend, Ozow, Didit, Africa's Talking)
   must tell us at once of a breach on their side (s21). Treat their notice as
   step 1.
8. **Record** every compromise, including ones not reported, in the incident
   record: what happened, when we knew, who was affected, what we did, and the
   date of each notice.

### High Error Rate

1. Check application logs in Cloudflare Dashboard → Workers & Pages →
   verifymzansi → Logs
2. Check Supabase Dashboard → Logs for database errors
3. Review recent deploys for potential regressions
4. Check feature flags — disable any recently enabled flags
5. If persistent and correlated with the Next.js 16.2.0 window, revert to the
   validated `16.1.5` baseline or rollback the current worker version

### Verification Camera Prompt Not Showing

Use this playbook when users report the verification camera fails to open, no
permission prompt appears, or the UI shows camera denied/blocked messages.

1. Reproduce on `/verification` with a test account and confirm route reaches
   Step 2 (ID) or Step 3 (Selfie).
2. Confirm the browser receives `Permissions-Policy` with `camera=(self)` on the
   first app document the user loads, especially
   `/login?returnUrl=/verification`, `/dashboard`, and `/verification`. In-app
   navigation keeps the original document policy, so a stale `camera=()` policy
   can block the prompt after the user reaches verification.
3. Ask user to open in-flow verification help (`/help/verification`) from the
   error panel and reset camera permission in browser/site settings.
4. Verify fallback upload path works immediately for both ID document and selfie
   steps.
5. In Sentry, filter events for `camera_init_failed` and inspect `camera_init`
   context (`errorName`, `permissionState`, `facingMode`, `isSecureContext`,
   `mobile`, `platform`).
6. If many events show `MediaDevicesUnavailable` or `SecurityError`, validate
   users are on modern browsers and secure HTTPS origins only.
7. If many events show `NotReadableError`, advise closing other apps/tabs that
   may lock the camera and retry.
8. If issue persists for multiple users across browsers, run targeted KYC
   verification E2E matrix and escalate as platform incident.

Quick validation commands:

```bash
pnpm test:e2e --project=chromium --project=mobile-chrome e2e/foundation/staff-review.spec.ts
pnpm foundation:e2e:down   # delete the local test copy afterwards
```
