# VBS Life Agent — Master PRD

## Current release decision — Gmail production baseline complete; Outlook expansion active

As of **2026-10-01**, Gmail is the proven production baseline and Outlook / Microsoft 365 is the active expansion.

- Gmail connection, bounded Mail, Important, Ask and Explain are production-verified through the provider-neutral Life Agent boundary with Composio.
- Gmail draft → edit → review → explicit approval → separate send, receipt, Sent history and sanitized audit trail are production-verified on iPhone.
- Outlook authorization, Connected state, provider switching and real Mail listing are production-verified.
- The Outlook stateless Explain locator bug is fixed, merged on main at `61c9d1c2f7b787bf69b55c26971a44e5e6345bf6`, CI run 291 passed, and Netlify production deploy `6abdbdab668c0b00082e5690` is READY.
- COMPOSIO-05A passed on 2026-10-01 by owner-attested post-fix production iPhone Explain, Important, both Ask questions and Gmail switch-back UAT; closeout main `ba84ce9175c6550dfcaa8d32a06f410c6f7c51c3`, CI 294 passed, Netlify deploy `6abdeeae5de263000880774d` READY.
- COMPOSIO-05B is implemented using the shared approval service and three discovered minimum write tools. Production iPhone sends exposed ambiguous failures on 2026-10-01; response-contract, exact readback and blocked-send UI repairs are synthetically tested. Post-fix iPhone send still failed with invalid_request on 2026-10-03; fixed, sanitized failure-stage diagnostics are added, with no speculative request or permission changes. Controlled post-fix iPhone send/receipt/thread/history/audit UAT remains required; 05B is not passed.
- Yahoo and generic IMAP/SMTP remain deferred.

The earlier direct-Google OAuth onboarding story is superseded by the production Composio integration and must not be rebuilt unless the architecture is deliberately changed. The product remains provider-neutral; Composio is infrastructure beneath the existing provider boundary, not a separate product.

## Historical release decision — Gmail-first pilot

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

### Production baseline

1. **Gmail** — ACTIVE and production-verified through the shared provider-neutral runtime with Composio. Bounded read/search, grounded intelligence, approved send, Sent history and audit trail have passed live iPhone UAT.

### Active expansion

2. **Outlook/Hotmail/Microsoft 365** — ACTIVE through Composio behind the same provider-neutral EmailProvider and MailIntelligence boundaries. Connect and Mail listing pass in production. COMPOSIO-05A passed post-fix production iPhone UAT. COMPOSIO-05B enables only three discovered and synthetically tested write tools behind the shared exact-content approval service; its production approved-send UAT remains pending.

### Deferred

3. **Yahoo** — TLS IMAP/SMTP private-pilot profile remains deferred.
4. **Generic mail** — TLS IMAP/SMTP with explicit capability configuration remains deferred.

No provider-specific application may bypass the shared approval service or duplicate the intelligence layer.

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

## Definition of done — current active expansion

The current expansion is complete when:

1. COMPOSIO-05A passes production iPhone Explain, Important and Ask on Outlook while Outlook remains read-only.
2. COMPOSIO-05B proves Outlook draft → edit → review → explicit approval → separate send through the existing shared approval service.
3. Outlook Sent history and sanitized audit trail pass production UAT.
4. Gmail production behavior remains unchanged.
5. LA-10 final iPhone PWA/navigation/reminders/people critical path passes and release evidence is recorded.
6. Security invariants remain intact: server-side credentials, bounded retrieval, no attachment-content ingestion by default, exact-content approval, single-use approval, duplicate protection and no blind resend after ambiguous provider failure.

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
