# Acceptance Tests

## Baseline repository checks

- npm run check parses PRD.json, confirms required governing files and confirms exactly one next eligible story.
- npm run secret-scan scans tracked text for credential-shaped values and prohibited secret files.
- npm run fixtures:test confirms fixture policy and absence of real mailbox fixtures.
- npm test runs all baseline checks.

## Story contract

Every story must include acceptance criteria, verification commands, dependencies and evidence. A story can be marked passed only when its commands pass and its affected security invariants are checked.

## Provider contract

The fake adapter must prove normalized accounts, messages, threads, capabilities, bounded search, provider IDs and safe error categories. Each live adapter must pass the same conformance suite before provider-specific behavior is accepted.

## Approval contract

Tests must cover exact-content binding, edit invalidation, expiry, single-use approval, idempotency, correct provider/account routing and ambiguous-send reconciliation.

## Pilot contract

Tests must cover at least two provider types, cross-account search, grounded explanation, iPhone-first flow, safe logs and one controlled outbound smoke test through the approval service.

