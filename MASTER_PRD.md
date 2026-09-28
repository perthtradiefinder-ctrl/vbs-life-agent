# VBS Life Agent — Master PRD

## Current release decision — Gmail-first pilot

The current VBS Life Agent pilot requires **one connected Gmail account**.

Gmail is the only live provider required to continue and complete the present pilot. Outlook/Hotmail/Microsoft 365, Yahoo and generic IMAP/SMTP are deferred until the owner can complete their account setup on a computer.

This is a release-scope decision, not an architecture rollback. VBS Life Agent remains provider-neutral and must not become a separate Gmail application.

## Product

VBS Life Agent is a personal AI assistant for email and everyday admin. It helps a user understand what matters, search retrieved mail, explain messages, prepare responses and manage follow-up work while keeping consequential actions under explicit human control.

Mum is the first pilot user, not the product market. The system has no age- or gender-specific branding.

## Current pilot outcome

With one connected Gmail account, a pilot user can:

- Ask what matters in their mail.
- Search the connected Gmail account with bounded retrieval.
- Understand and explain a message using retrieved evidence.
- Extract relevant actions, dates and amounts when present.
- Review cautious suspicious-email indicators.
- Draft and edit a reply.
- Review the exact recipient, subject and body before approval.
- Explicitly approve a consequential send.
- Track reminders, people and waiting-on items.
- Use an iPhone-first installable PWA.

Cross-provider search is not required until a second provider is deliberately activated.

## Navigation and scope

Primary navigation remains:

**Ask · Important · Mail · Reminders · People**

The current pilot includes Gmail connection, bounded Gmail search/read, important-mail review, explanation, grounded chat, draft/edit/review/approve/send, reminders, people, waiting-on tracking, iPhone-first PWA and optional voice input.

The current pilot excludes banking, payments, medical records, full personal finance, autonomous purchasing, unrestricted calendar changes, a general CRM and unrelated life-management features.

## Architecture boundary

Application features call one unified `EmailProvider` layer. Provider adapters remain replaceable infrastructure beneath that layer.

The canonical model remains provider-neutral: EmailAccount, Message, Thread, Sender, Recipients, AttachmentRef, Timestamp, Folder, ReadState, ProviderMessageID, ProviderThreadID and Capabilities.

Existing Outlook, Yahoo and generic IMAP/SMTP adapter work is retained. It is deferred from live activation, not deleted or split into separate applications.

All provider sends use one shared approval service. Approval binds the exact provider account, recipients, subject, body and content hash. The model never calls a provider send operation directly.

## Provider plan

### Active now

1. **Gmail** — Google OAuth 2.0 and Gmail API. Read/search live smoke has passed. Gmail is the sole provider required for the current pilot.

### Deferred until owner setup is available

2. **Outlook/Hotmail/Microsoft 365** — Microsoft identity platform OAuth and Microsoft Graph.
3. **Yahoo** — TLS IMAP/SMTP private-pilot profile using supported server-side authentication.
4. **Generic mail** — TLS IMAP/SMTP with explicit capability configuration.

Deferred providers must still pass their own conformance and bounded live smoke gates before they are activated.

## Build sequence

### LA-01 — Repository and build control
Repository, deterministic loop, CI foundation, fixtures and secret scanning.

### LA-02 — Mobile Life Agent shell
Chat-first iPhone UI with Ask, Important, Mail, Reminders and People.

### LA-03 — Security and credential/token boundary
Authenticated sessions, server-side credentials and sealed persistence.

### LA-04 — Unified EmailProvider core
Normalized provider contract, fake adapter, bounded retrieval and provider-independent errors.

### LA-05 — Gmail
Gmail OAuth/read/search and bounded live smoke validation.

### LA-05-02 — Gmail-first pilot scope
One Gmail account is sufficient for the current pilot. Additional provider setup is deferred without changing the provider-neutral architecture.

### LA-06 — Outlook expansion — deferred
Adapter code may remain, but live activation is not required for the current pilot.

### LA-07 — Yahoo/generic expansion — deferred
Adapter code may remain, but live activation is not required for the current pilot.

### LA-08 — Mail intelligence and Life Agent chat
Important Mail, Explain, classification and grounded answers using the connected Gmail evidence.

### LA-09 — Draft, review, approve and send
Provider-independent approval state machine and outbound Gmail path with expiry, single-use and duplicate protection.

### LA-10 — PWA, reminders, people and Gmail pilot
Installable iPhone PWA, reminders, people, waiting-on, optional voice and a controlled Gmail pilot.

## Non-functional requirements

The existing security requirements remain unchanged:

- Server-side secrets and provider credentials.
- Encrypted or sealed persisted credentials.
- Least-privilege provider permissions.
- No default full-mailbox ingestion.
- Bounded retrieval and attachment minimization.
- Sensitive-log redaction.
- Grounded mailbox answers.
- Human approval before every consequential send.
- Approval invalidation after any recipient, subject, body or content-hash change.
- Single-use approval, duplicate-send protection and safe ambiguous-failure handling.

## Definition of done — current Gmail pilot

The current pilot is complete when:

1. One dedicated Gmail account passes bounded end-to-end read/search.
2. Grounded mail intelligence and chat pass their tests using retrieved evidence.
3. Draft editing invalidates prior approval.
4. Exact-content approval, expiry, single-use and duplicate-send controls pass.
5. One controlled Gmail outbound smoke test passes through the shared approval service.
6. PWA installation and the iPhone-first critical path pass.
7. Logs and test artefacts are reviewed for sensitive-data leakage.
8. A reconciliation/rollback runbook exists.

Multi-provider activation and cross-provider search are **post-pilot expansion gates** and do not block this definition of done.
