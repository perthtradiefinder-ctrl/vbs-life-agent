# IMAP/SMTP EmailProvider

The IMAP/SMTP adapter covers Yahoo private pilot mailboxes and compatible generic IMAP providers behind the same `EmailProvider` contract as Gmail and Outlook.

Boundary rules:

- IMAP and SMTP configuration must require TLS.
- Passwords and app passwords are server-side secrets only. They are never accepted by the client and never stored in repository files.
- Reads are account-scoped and bounded through the provider contract.
- Search uses provider IMAP search capability only when the adapter declares `fullSearch`.
- Message retrieval returns normalized body text only when explicitly requested.
- Attachments are metadata references only; the adapter does not fetch attachment bytes.
- Draft and send operations stay disabled until the shared approval service owns outbound delivery.

Yahoo is represented as a constrained profile over the generic IMAP/SMTP boundary. The current official Yahoo help pages were rate-limited during the LA-07 build, so the implementation relies on the existing provider register plus IMAP/TLS standards rechecked on 2026-09-28.
