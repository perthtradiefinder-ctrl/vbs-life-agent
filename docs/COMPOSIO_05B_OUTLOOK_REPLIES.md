# COMPOSIO-05B — Outlook approved replies

Status: implemented and synthetically verified; production iPhone UAT remains required. `passes=false` until that evidence exists.

## Discovered write contract

Exact hosted Composio tool schemas were obtained on 2026-10-01 and saved in `outlook-write-schemas.json`. Discovery executed no mailbox writes and the artifact contains no account, connection, session or credential values.

Only these three write tools are allowlisted, alongside the four existing bounded read tools:

| Tool | Arguments used | Purpose |
|---|---|---|
| OUTLOOK_CREATE_DRAFT_REPLY | user_id=me, message_id=approved original locator | Preserve the source conversation in a new provider draft |
| OUTLOOK_UPDATE_EMAIL | user_id=me, message_id=new draft ID, subject, body={contentType:Text,content}, to_recipients, cc_recipients, bcc_recipients | Replace automatic quoted content and recipient defaults with the exact approved content |
| OUTLOOK_SEND_DRAFT | user_id=me, message_id=verified new draft ID | Submit that verified draft |

Update recipient arrays use flat `{address,name}` objects, as discovered. No attachment, category, read-state, flag, sender, delete, create-message, forward or direct-reply-send tool is used. A single direct reply tool cannot explicitly set the exact To/subject/body tuple, so it is not allowlisted.

## Shared approval path

Prepare, edit, review and approve persist a local Life Agent draft; they never create or change a provider draft. Only the separate authenticated Send handler calls the provider through `PilotReplyWorkflow` and `ApprovalAuthority`.

Review binds provider, internal account, Microsoft profile ID and account label, recipients, subject, body, thread and original opaque source locator to the same content hash. Existing Gmail hashes remain unchanged because the added adapter context fields are optional. The review UI shows the account and subject with the existing recipient/body controls.

The production store atomically claims a draft's send key with Netlify Blobs `onlyIfNew` before issuing a write permit. The claim is retained, including after uncertain failures. Edits invalidate approval, approval expires, permits are single-use, duplicate requests do not resend, and an ambiguous draft cannot be edited or reviewed to trigger a blind retry. Failed sends require reconciliation; a claimed draft is never automatically reused.

The adapter checks the current Microsoft profile against the approved account, checks the original source thread, and checks permit expiry again before each write. It verifies the created resource is a new draft in that conversation; only that new resource can be updated. It then reads the draft back and checks its ID, draft state, conversation, subject, plaintext body, all recipients and absence of attachments before Send. A mismatch stops the send. No automatic retries or automatic cleanup/delete occur; an incomplete mailbox draft can remain for owner reconciliation after a failure.

Graph accepts SEND_DRAFT with an empty successful data object. Success requires an affirmative successful wrapper; malformed/failed results are treated as uncertain. The resulting draft submission reference is recorded as `submissionId`, with null final provider message/thread IDs. It is not claimed as a delivery receipt or final Sent Items ID. The UI and bounded history say submitted to Outlook. Receipt and threading must be confirmed in production UAT.

Gmail keeps its existing routes/store/adapter. Outlook uses the same handlers/workflow with a separate account store in the existing Netlify site. Browser actions capture their provider; old async responses cannot render a reply card for another active provider. API responses remain session-gated and uncached, and API responses are never stored by the service worker.

## Automated evidence

`npm run reply:test` includes the existing Gmail regression and the synthetic Outlook test. The Outlook test validates request arguments against discovered schemas and covers no writes before separate Send, fresh serverless instances, exact readback, account switching, content/recipient/thread/attachment mismatches, expiry during writes, concurrent duplicate requests, repeated sends, missing permits, edited approvals, empty successful send data, malformed responses, provider failures, ambiguous no-retry behavior, bounded sanitized history/audit and authenticated route dispatch.

`npm test` also retains the stateless long-ID Explain regression, Outlook connection/read tests, Gmail provider/connection tests, grounding, security, secret scanning and PWA contracts. `npm run site:build` verifies public asset packaging. All test messages and account identities are synthetic.

## Required production iPhone UAT

1. Open the existing production Life Agent on iPhone and refresh to the v11 shell. Select Outlook. Use a controlled test conversation from an address the owner can receive at; do not send a test reply to automated Microsoft account notices.
2. Explain that message, then Draft reply. Confirm the displayed Outlook account, recipient and subject. Edit the body and save. Confirm draft preparation has not created/sent a mailbox message.
3. Review exact draft, then Approve exact draft. Confirm approval alone does not send. Edit again and verify the old approval cannot send; review and approve the new exact body.
4. Choose the separate Send approved reply action and confirm the exact controlled message. Confirm one received reply with the approved recipient, subject and body in the correct conversation; check Outlook Sent Items. Do not retry if an ambiguous outcome occurs.
5. Check Life Agent Sent history and Audit trail: submission ID, approver, hash and timestamps; no body, recipient address, credential, token or Composio session. A repeated Send action must not create another message.
6. Switch back to Gmail and verify Mail/Explain and the existing draft/review flow still work. No new Gmail send is needed unless the owner deliberately approves a controlled message.

Record owner-attested iPhone results distinctly from browser, CI or local evidence. The authenticated production reply flow has not been observed by the agent; no production Outlook message was sent during implementation. No later story is started while this gate remains open.
