# Outlook Graph EmailProvider

The Outlook adapter is a server-side `EmailProvider` implementation for Outlook.com, Hotmail and Microsoft 365 mailboxes exposed through Microsoft Graph.

Boundary rules:

- OAuth helpers allow only `Mail.ReadBasic` or `Mail.Read`, plus `offline_access` for server-side refresh.
- `Mail.ReadBasic` is the default metadata mode and does not request body, preview body, attachment content or write scopes.
- `Mail.Read` is required before any body read or Graph `$search` query is used.
- Draft and send operations are intentionally disabled until the shared human approval service owns provider-independent send.
- Graph next links are wrapped as opaque cursors.
- Attachment handling is metadata-only. The adapter never requests MIME or attachment bytes.

The implementation follows Microsoft Graph docs rechecked on 2026-09-28: list messages supports `$top`, `$select` and `@odata.nextLink`; `Mail.ReadBasic` is least privileged for basic message and folder reads; authorization-code refresh tokens are server-side and require `offline_access`.
