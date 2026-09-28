# VBS Life Agent — Master PRD

## Product

VBS Life Agent is a personal AI assistant for email and everyday admin. It provides a unified, evidence-grounded experience across Gmail, Outlook/Hotmail/Microsoft 365, Yahoo and compatible generic IMAP/SMTP providers.

Mum is the first pilot user, not the product market. The system has no age- or gender-specific branding.

## User outcome

A user can ask what matters, search across connected accounts, understand a message, prepare a reply, remember follow-up work and approve a consequential send with confidence.

## V1 navigation and scope

Ask, Important, Mail, Reminders and People. V1 includes multi-account connection, cross-account search, important-mail review, explanation, action/date/amount extraction, cautious suspicious-email indicators, grounded chat, draft/edit/review/approve/send, reminders, people, waiting-on tracking, iPhone-first PWA and optional voice input.

V1 excludes banking, payments, medical records, full personal finance, autonomous purchasing, unrestricted calendar changes, a general CRM and unrelated life-management features.

## Architecture

Application features call a unified EmailProvider layer. Adapters implement Gmail API, Microsoft Graph, Yahoo IMAP/SMTP and generic IMAP/SMTP capabilities. A fake adapter and synthetic fixtures establish the contract before live providers.

Canonical entities are EmailAccount, Message, Thread, Sender, Recipients, AttachmentRef, Timestamp, Folder, ReadState, ProviderMessageID, ProviderThreadID and Capabilities.

All provider sends use one approval service. Approval binds exact provider account, recipients, subject, body and content hash. The model never calls a provider send operation.

## Provider plan

1. Gmail: Google OAuth 2.0 and Gmail API, read/search first, least privilege.
2. Outlook/Hotmail/Microsoft 365: Microsoft identity platform OAuth and delegated Microsoft Graph permissions, read/search first.
3. Yahoo: secure IMAP/SMTP private-pilot adapter using supported app-password flow, with a future OAuth-compatible boundary.
4. Generic mail: TLS IMAP/SMTP adapter with explicit capabilities and provider-specific auth configuration.

Provider documentation is re-checked at the start of each adapter story.

## Build sequence

### LA-01 — Repository and build control

Repository, specification, deterministic loop, CI foundation, fake adapter contract, fixtures and secret scanning.

### LA-02 — Mobile Life Agent shell

Chat-first iPhone UI with the five primary navigation areas and explicit unavailable-state handling.

### LA-03 — Security and credential/token vault

Authentication, sessions, server-side secret boundary and encrypted provider credential persistence.

### LA-04 — Unified EmailProvider core

Normalized contracts, capability model, fake/test adapter, bounded retrieval and provider-independent error categories.

### LA-05 — Gmail

OAuth, read/search, account connection, Gmail conformance and bounded live smoke tests.

### LA-06 — Outlook

Microsoft OAuth/Graph, read/search, account connection, Outlook conformance and bounded live smoke tests.

### LA-07 — Yahoo and generic email

Secure Yahoo connection plus generic IMAP/SMTP adapter, explicit capability configuration and conformance tests.

### LA-08 — Mail intelligence and Life Agent chat

Important Mail, Explain, classification, multi-account search and grounded answers with evidence.

### LA-09 — Draft, review, approve and send

Provider-independent approval state machine and outbound adapters with expiry, single-use and duplicate protection.

### LA-10 — PWA, reminders, people and multi-provider pilot

Installable iPhone PWA, reminders, people, waiting-on, optional voice and a controlled cross-provider pilot.

## Completion model

Commercial readiness is assessed using: specification/architecture 10%, core implementation 30%, workflow completeness 20%, testing/QA 15%, security/permissions 10%, deployment/infrastructure 5%, onboarding/configuration 5%, pilot readiness/documentation 5%. A plan does not count as implementation.

## Non-functional requirements

Server-side secrets, encrypted persisted credentials, least privilege, no default full-mailbox ingestion, bounded retrieval, attachment minimization, sensitive-log redaction, grounded responses, human approval for every consequential send, and safe handling of ambiguous provider failures.

## Definition of done for V1 pilot

At least two provider types pass bounded end-to-end read/search; the normalized model and grounded intelligence pass tests; an edited draft invalidates approval; one controlled send passes through the shared approval service; PWA and iPhone-first critical path pass; test data and logs are safe; and the runbook documents reconciliation and rollback.

