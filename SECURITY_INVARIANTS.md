# Security Invariants

1. No email credentials in client code.
2. No secrets in Git.
3. No unnecessary plaintext provider credentials.
4. OAuth tokens and credentials are server-side.
5. Persisted credentials are encrypted or sealed.
6. Provider scopes are least privilege.
7. No full mailbox ingestion by default.
8. Retrieve only needed messages and fields.
9. Do not retrieve attachment content unless needed.
10. Sensitive mailbox data is excluded from logs.
11. The model has no direct send capability.
12. A draft does not imply permission.
13. Explicit human approval is required before every consequential send.
14. Approval binds provider account, recipients, subject, body and hash.
15. Editing invalidates approval.
16. Approval expires and is single-use.
17. Duplicate send protection is required.
18. Ambiguous provider failures must not automatically resend.
19. All provider sends use the same approval service.
20. Mailbox answers are grounded in retrieved evidence.

