# VBS Life Agent

VBS Life Agent is a provider-neutral personal AI assistant for email and everyday admin.

## Current pilot

The current pilot requires **one connected Gmail account**. Gmail read/search has passed its bounded live smoke gate.

Outlook/Hotmail/Microsoft 365, Yahoo and generic IMAP/SMTP remain future provider-expansion paths behind the same unified `EmailProvider` boundary. Their live setup is deferred until the owner can complete it on a computer. They do not block the current Gmail-first pilot.

## Source of truth

- `MASTER_PRD.md` — consolidated product and current release scope.
- `PRD.json` — executable story/dependency state.
- `SECURITY_INVARIANTS.md` — non-negotiable security boundaries.
- `ACCEPTANCE_TESTS.md` — release and provider test gates.
- `PROGRESS.md` — evidence-based current checkpoint.

## Deterministic loop

Read `PROMPT.md` and execute one iteration.

Run `npm test` before committing. The next eligible implementation story after the Gmail-first scope consolidation is **LA-08-01 — grounded mail intelligence and chat**.

## Safety

Never commit secrets, tokens, passwords, app passwords or real mailbox contents. Use synthetic fixtures, dedicated test accounts and bounded live smoke tests. All outbound provider actions must pass through the shared approval service.
