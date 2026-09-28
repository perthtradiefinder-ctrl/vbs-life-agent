# VBS Life Agent Gmail Pilot Runbook

## Pilot boundary

- Current live provider: one dedicated Gmail account.
- Outlook, Yahoo and generic IMAP/SMTP remain deferred.
- Provider credentials and OAuth tokens stay server-side.
- The PWA stores only user-created reminders and people context locally in IndexedDB.
- Mailbox bodies, provider tokens and approval permits are not persisted in the browser.

## Pre-pilot verification

Run:

```
npm test
npm run pilot:check
```

Before a live Gmail read/search smoke, confirm the server-side token has the required Gmail read scope.

Before a live Gmail send, confirm:

1. The exact provider account is selected.
2. The exact recipients, subject and body are shown for human review.
3. The content hash matches the approved content.
4. The approval is fresh and single-use.
5. The Gmail credential has `gmail.send` only when outbound testing is deliberately enabled.

## Ambiguous send

If a provider timeout or retryable failure occurs after a send request may have reached Gmail:

- Mark the send as ambiguous.
- **Do not automatically resend.**
- Reconcile against provider evidence or the controlled test inbox before deciding whether a new approval is needed.
- If the result cannot be established, leave the item unresolved and require a new human decision.

## Non-ambiguous send failure

If Gmail returns a definite failure:

- Treat the approval as consumed for that attempt.
- Do not reuse the approval permit.
- Fix the credential/scope/configuration issue.
- Request a new exact-content approval before another live send.

## Rollback

### Disable outbound

To disable live outbound immediately:

1. Remove or rotate the server-side Gmail send-capable token/credential.
2. Do not issue new send approvals.
3. Keep the provider adapter in read-only mode until outbound is deliberately re-enabled.

The application must remain usable for local PWA reminders/people and previously verified read-only flows without a send credential.

### Provider rollback

If Gmail integration is unhealthy:

1. Mark Gmail unavailable in the server-side connection state.
2. Do not substitute another provider automatically.
3. Keep provider-specific errors behind the unified EmailProvider boundary.
4. Preserve local reminders and people data.

## PWA reset

To reset local pilot data on an iPhone or browser:

1. Remove the installed Life Agent PWA from the Home Screen if installed.
2. Clear website data for the pilot origin.
3. Re-open the secure pilot URL and install it again.

This clears local IndexedDB reminders/people and cached shell assets. It does not revoke provider credentials; provider revocation/rotation is a separate server-side operation.

## Sensitive-data review

- Do not copy real mailbox contents into fixtures, Git history, screenshots committed to the repo or logs.
- Logs may record safe outcome categories and trace references, but not message bodies, tokens, passwords or approval secrets.
- Test fixtures remain synthetic.
