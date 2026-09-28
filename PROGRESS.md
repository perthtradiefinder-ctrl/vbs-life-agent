# Progress

## Current checkpoint

- Product: VBS Life Agent
- Commercial readiness: 30% (prior checkpoint; not recalculated in LA-09-01)
- Portfolio state: Active Sprint
- Current pilot: one connected Gmail account
- Repository checkpoint: LA-09-01 approval/send implementation is built and synthetic-tested; one explicitly approved controlled Gmail send attempt failed non-ambiguously because the stored short-lived Gmail token is invalid/expired
- Current eligible story: none; LA-09-01 is blocked on the live send gate and LA-10-01 is dependency-gated
- Feature implementation: LA-01-01 through LA-05-02 and LA-08-01 passed; LA-09-01 built but not passed; LA-06-01 and LA-07-01 remain deferred
- Deployment state: not deployed
- Production verification: not production-verified
- Provider live tests: Gmail read/search previously passed; two explicitly approved Gmail outbound attempts failed non-ambiguously and no successful send is claimed; Outlook and IMAP/Yahoo remain deferred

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
- GitHub Actions run 36494222530: exact `npm run live:send-smoke` initially stopped before request because live-send configuration was absent.
- The owner then explicitly approved one exact controlled send to the confirmed recipient and permitted use of `gmail.send`.
- GitHub Actions run 36494821901: the approved send passed the content/approval gate and reached the provider path, then failed non-ambiguously with `send_failed_new_approval_required`; no successful send is claimed.
- GitHub Actions run 36494963174: a read-only OAuth tokeninfo check returned HTTP 400 without printing token details, consistent with the stored short-lived Gmail access token being invalid or expired.
- The one-time workflow that bound the approved recipient/content hash was removed after the failed attempt so it cannot fire on later commits.
- A later explicitly approved retry used the original approval-bound workflow and again failed non-ambiguously at the provider boundary; no successful send is claimed.

## Security-invariant check for LA-09-01

- No secrets, tokens, passwords or mailbox message contents were committed. The approved recipient address was temporarily bound in the one-time workflow used for the controlled test, and that workflow has since been removed.
- Gmail send capability is not enabled by default; it requires the `gmail.send` scope and a server-side approval authority.
- Direct provider send without a valid shared approval permit is rejected before network I/O.
- Approval binds provider account, recipients, subject, body, thread context and content hash.
- Edits invalidate prior approval.
- Approval is expiring and single-use.
- Duplicate-send protection is enforced by an idempotency key and cached final result.
- Ambiguous failures do not automatically resend.
- The controlled live smoke script refuses to send until its exact content hash has been explicitly approved.
- Outbound remains behind the shared approval service.

## Remaining blocker — fresh Gmail token and re-approval required

LA-09-01 cannot be marked passed until one controlled Gmail send smoke completes successfully.

The prior human approval was consumed by a non-ambiguous failed send attempt and will not be reused. Before retry:

1. Generate a fresh short-lived Gmail access token for the dedicated test account that includes `gmail.send` (and the required read scope used by the adapter).
2. Replace the GitHub Actions secret `GMAIL_LIVE_ACCESS_TOKEN` with that fresh token. Do not paste the token into chat or commit it.
3. Re-confirm the same recipient and exact subject/body so a new single-use approval can be issued.

No successful outbound email is claimed.

## Next action after token update and re-approval

Run a fresh exact-content `npm run live:send-smoke`. If it passes, mark LA-09-01 passed and advance to LA-10-01.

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
| 2026-09-29 | Built LA-09-01 approval/send boundary | `npm test` and `npm run approval:test` passed |
| 2026-09-29 | Attempted approved LA-09 Gmail send smoke | Exact approval gate passed; provider attempt failed non-ambiguously; tokeninfo returned HTTP 400; no successful send claimed |
