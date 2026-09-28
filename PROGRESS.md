# Progress

## Current checkpoint

- Product: VBS Life Agent
- Commercial readiness: 30% (prior checkpoint; not recalculated in LA-09-01)
- Portfolio state: Active Sprint
- Current pilot: one connected Gmail account
- Repository checkpoint: LA-09-01 approval/send implementation is built and synthetic-tested; the controlled live Gmail send smoke is blocked before request pending human authorization and send-scoped Gmail configuration
- Current eligible story: none; LA-09-01 is blocked on the live send gate and LA-10-01 is dependency-gated
- Feature implementation: LA-01-01 through LA-05-02 and LA-08-01 passed; LA-09-01 built but not passed; LA-06-01 and LA-07-01 remain deferred
- Deployment state: not deployed
- Production verification: not production-verified
- Provider live tests: Gmail read/search passed; Gmail outbound has not been sent; Outlook and IMAP/Yahoo remain deferred

## LA-09-01 evidence

- Added a shared server-side approval service and approval authority.
- Draft creation is application-side and does not imply permission to send.
- Review objects expose the exact provider account, recipients, subject, body and deterministic content hash that must be approved.
- Editing recipient/content after review invalidates the prior approval.
- Approvals expire and signed send permits are single-use.
- Provider calls reject missing, altered, expired or reused approval permits before a network request.
- Repeated successful send calls are idempotent and do not call the provider twice.
- Retryable/timeout provider failures become AMBIGUOUS and cannot auto-resend; explicit reconciliation is required.
- Gmail outbound support uses `gmail.send` and POSTs only through `sendApprovedDraft` after the shared approval service issues a valid permit.
- Existing Gmail read-only behavior remains compatible; the send scope is added only when outbound capability is deliberately enabled.
- GitHub Actions run 36494222530: `npm test` passed.
- GitHub Actions run 36494222530: explicit `npm run approval:test` passed.
- GitHub Actions run 36494222530: exact `npm run live:send-smoke` executed and stopped before any Gmail request because a send-scoped `GMAIL_LIVE_ACCESS_TOKEN` and `GMAIL_SEND_TO` were absent.

## Security-invariant check for LA-09-01

- No secrets, tokens, passwords, real recipient addresses or mailbox contents were committed.
- Gmail send capability is not enabled by default; it requires the `gmail.send` scope and a server-side approval authority.
- Direct provider send without a valid shared approval permit is rejected before network I/O.
- Approval binds provider account, recipients, subject, body, thread context and content hash.
- Edits invalidate prior approval.
- Approval is expiring and single-use.
- Duplicate-send protection is enforced by an idempotency key and cached final result.
- Ambiguous failures do not automatically resend.
- The controlled live smoke script refuses to send until its exact content hash has been explicitly approved.
- Outbound remains behind the shared approval service.

## Remaining blocker — human authorization required

LA-09-01 cannot be marked passed until one controlled Gmail send smoke is authorized and completed.

Required before that request can be made:

1. Explicit permission to add/use the least-privilege `gmail.send` scope for the dedicated Gmail test account.
2. Confirmation of the exact recipient email address for the controlled smoke message.
3. Exact-content approval for:
   - Subject: **VBS Life Agent controlled send smoke**
   - Body: **This is a controlled VBS Life Agent send-smoke message. It was sent only after exact-content human approval.**
4. A short-lived server-side Gmail access token that includes `gmail.send`.

No live outbound request has been made.

## Next action after authorization

Run `npm run live:send-smoke` with the confirmed recipient, send-scoped token and exact approval hash. If it passes, mark LA-09-01 passed and advance to LA-10-01.

## Change log

| Date | Change | Evidence |
|---|---|---|
| 2026-09-28 | Reconciled Life Agent as provider-neutral product | Repository governing files |
| 2026-09-28 | Built LA-02-01 mobile Life Agent shell | `npm test` and `npm run build` passed |
| 2026-09-28 | Built LA-03-01 server-side session and credential boundary | `npm test` and `npm run security:test` passed |
| 2026-09-28 | Built LA-04-01 normalized EmailProvider contract and fake adapter | `npm test` and `npm run provider:test` passed |
| 2026-09-28 | Passed LA-05-01 Gmail read/search live smoke gate | `npm run live:gmail` and `npm test` passed |
| 2026-09-29 | Consolidated current pilot to one Gmail account | LA-05-02; provider-neutral expansion paths retained |
| 2026-09-29 | Built and passed LA-08-01 grounded mail intelligence and chat | CI grounding tests passed |
| 2026-09-29 | Built LA-09-01 approval/send boundary | `npm test` and `npm run approval:test` passed; live send smoke stopped before request pending explicit authorization |
