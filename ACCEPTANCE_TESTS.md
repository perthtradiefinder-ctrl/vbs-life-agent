# Acceptance Tests

## Baseline repository checks

- `npm run check` parses PRD.json, confirms required governing files and reports the next eligible story.
- `npm run secret-scan` scans tracked text for credential-shaped values and prohibited secret files.
- `npm run fixtures:test` confirms fixture policy and absence of real mailbox fixtures.
- `npm test` runs all baseline checks.

## Story contract

Every story must include acceptance criteria, verification commands, dependencies and evidence. A story can be marked passed only when its commands pass and its affected security invariants are checked.

## Provider contract

The fake adapter must prove normalized accounts, messages, threads, capabilities, bounded search, provider IDs and safe error categories. Each live adapter must pass the same conformance suite before that provider is activated.

The current pilot activates Gmail and Outlook through the shared Composio boundary. Gmail production is passed; Outlook read/intelligence is passed under COMPOSIO-05A, and its approved-reply UAT is the COMPOSIO-05B gate. Yahoo and generic IMAP/SMTP remain deferred.

## Approval contract

Tests must cover exact-content binding, edit invalidation, expiry, single-use approval, idempotency, correct provider/account routing and ambiguous-send reconciliation.

## Current Gmail pilot contract

Tests must cover one dedicated connected Gmail account, bounded Gmail read/search, grounded explanation, iPhone-first flow, safe logs and one controlled Gmail outbound smoke test through the shared approval service.

Cross-provider search is not a current-pilot requirement.

## Future provider expansion contract

When Outlook, Yahoo or generic IMAP/SMTP is activated later:

- That provider must pass its own conformance and bounded live smoke gate.
- Its credentials remain server-side and least-privilege.
- Cross-provider search becomes required only after more than one provider is deliberately activated.
- No provider may bypass the shared approval service.

## COMPOSIO-05B Outlook approved reply contract

- Exact discovered write schemas are recorded in `docs/outlook-write-schemas.json`; only create-draft-reply, update-new-draft and send-draft are allowlisted.
- `npm run reply:test` retains Gmail tests and executes synthetic Outlook approved-send, exact plaintext readback/account binding, Platform/legacy execute envelopes, concurrent duplicates, expiry, ambiguous-failure/state-specific repeat errors and actual browser Send-handler no-retry cases. The fixed session proxy read must remain GET-only, bounded to the new draft and inaccessible as a generic browser/model route.
- `npm test` and `npm run site:build` must pass, including the existing stateless Outlook Explain regression.
- Local and CI results do not satisfy the production iPhone gate. Controlled iPhone draft/edit/review/approval/separate send, receipt/threading, sanitized bounded Sent history/Audit trail and Gmail switch-back must pass before `COMPOSIO-05B.passes=true`.
- The exact human UAT checklist and accepted-submission-versus-receipt distinction are in `docs/COMPOSIO_05B_OUTLOOK_REPLIES.md`.

- Outlook failure diagnostics must expose only fixed allowlisted stages and safe categories; raw errors, request payloads and arbitrary trace values are excluded. Synthetic HTTP 400 tests must cover each request step and prove that stage reporting does not replay writes or create successful history.
