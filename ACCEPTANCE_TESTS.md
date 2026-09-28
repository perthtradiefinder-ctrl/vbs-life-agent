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

The current pilot activates Gmail only. Outlook, Yahoo and generic IMAP/SMTP may remain implemented behind the shared boundary but their missing live credentials do not block Gmail-first stories.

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
