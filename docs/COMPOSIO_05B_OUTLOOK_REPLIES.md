# COMPOSIO-05B — Outlook approved replies

Status: failed production iPhone send UAT; repairs synthetically verified; controlled post-fix production iPhone UAT remains required. `passes=false` until that evidence exists.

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

The adapter checks the current Microsoft profile against the approved account, checks the original source thread, and checks permit expiry again before each write. It verifies the created resource is a new draft in that conversation; only that new resource can be updated. It then reads the draft back through a fixed server-only session proxy GET to `https://graph.microsoft.com/v1.0/me/messages/{encoded-new-draft-id}`, with the `Prefer: outlook.body-content-type="text"` header and only id/isDraft/conversationId/subject/body/recipient/hasAttachments fields. GET_MESSAGE has no discovered format/header argument; Graph defaults to HTML. No general proxy route is exposed to the browser or model, caller-supplied methods/URLs/headers are ignored, and no proxy write is possible through this method. This bounded read checks its ID, draft state, conversation, subject, plaintext body, all recipients and absence of attachments before Send. A mismatch stops the send. No automatic retries or automatic cleanup/delete occur; an incomplete mailbox draft can remain for owner reconciliation after a failure.

Graph accepts SEND_DRAFT with an empty successful data object. The Platform session execute contract returns `{data,error,log_id}`; explicit `error:null` with an object data payload confirms success without a hosted-tool `successful` flag. Legacy affirmative success envelopes remain supported. Any explicit error/false flag, missing data or malformed response blocks confirmation and is treated conservatively as uncertain. The resulting draft submission reference is recorded as `submissionId`, with null final provider message/thread IDs. It is not claimed as a delivery receipt or final Sent Items ID. The UI and bounded history say submitted to Outlook. Receipt and threading must be confirmed in production UAT.

Gmail keeps its existing routes/store/adapter. Outlook uses the same handlers/workflow with a separate account store in the existing Netlify site. Browser actions capture their provider; old async responses cannot render a reply card for another active provider. API responses remain session-gated and uncached, and API responses are never stored by the service worker.

## Automated evidence

`npm run reply:test` includes the existing Gmail regression and the synthetic Outlook test. The Outlook test validates request arguments against discovered schemas and covers no writes before separate Send, fresh serverless instances, exact readback, account switching, content/recipient/thread/attachment mismatches, expiry during writes, concurrent duplicate requests, repeated sends, missing permits, edited approvals, empty successful send data, malformed responses, provider failures, ambiguous no-retry behavior, bounded sanitized history/audit and authenticated route dispatch.

`npm test` also retains the stateless long-ID Explain regression, Outlook connection/read tests, Gmail provider/connection tests, grounding, security, secret scanning and PWA contracts. `npm run site:build` verifies public asset packaging. All test messages and account identities are synthetic.

## Failed production iPhone evidence and repair

On 2026-10-01 the owner supplied readable production iPhone screenshots. IMG_3307–IMG_3311 showed Outlook draft/review/approval/separate Send followed by an approval-required message. IMG_3321–IMG_3325 showed another Outlook draft/review/approval/confirmation and an AMBIGUOUS audit event, category `unavailable`. No successful Outlook history or delivery receipt is demonstrated. IMG_3312–IMG_3318 show Gmail switching and successful send/history on the pre-fix release. These observations are screenshot evidence, not agent-operated iPhone tests. No screenshot or real mailbox contents are committed.

The Platform execute-response regression failed against the deployed source before repair; earlier tests used hosted success envelopes. This mismatch is consistent with the observed ambiguity, but production provider/runtime logs were not inspected to prove the precise failing step. The repair uses the documented Platform envelope and exact plaintext readback, retains fail-closed checks and the durable send claim, and returns state-specific errors on repeated AMBIGUOUS/SENDING/SEND_FAILED requests. The browser locks Send/Edit as soon as a confirmed Send starts, removes those controls after failures, treats timeouts as uncertain and refreshes sanitized history/audit. A successful activity load resets stale connection/error text. The shell cache advances to v12.

Primary contracts inspected before the repair:

- [Composio session execute response](https://docs.composio.dev/reference/api-reference/tool-router/postToolRouterSessionBySessionIdExecute)
- [Composio session SDK: error is null on success; proxy header parameter shape](https://github.com/ComposioHQ/composio/blob/next/ts/docs/api/tool-router.md)
- [Composio session proxy request and response](https://docs.composio.dev/reference/api-reference/tool-router/postToolRouterSessionBySessionIdProxyExecute)
- [Microsoft Graph Get message: default HTML and explicit text preference](https://learn.microsoft.com/en-us/graph/api/message-get?view=graph-rest-1.0)

The browser handler regression executes the actual Send handler with synthetic DOM/API surfaces: cancel sends nothing; pending sends block editing; ambiguity, timeout, authentication and failed outcomes remove retry controls; history/audit refresh; repeated interactions never send again; successful rendering remains. Synthetic adapter tests cover Platform and legacy envelopes, explicit errors, malformed responses, HTML rejection and bounded readback targeting. All data in automated tests is synthetic.

## 2026-10-03 post-fix invalid-request evidence

Owner screenshots IMG_3327–IMG_3329 confirm Gmail successful send/history and Outlook SEND_FAILED with category `invalid_request` at 05:32:59 AWST, with empty Outlook Sent history. This was release `67e359b99a89a25acfe254ae2ae25b30a0eb0a2c`, CI 296 PASS, deploy `6abe5550b9f5810007dcc99d` READY. No screenshot contents, identities, hashes or provider IDs are stored here.

The three current write input schemas were rediscovered and match `outlook-write-schemas.json`. The existing error category is insufficient to locate the rejected request. A production permission failure, particular malformed payload or provider bug is not established. No speculative request/schema/permission changes are made.

The diagnostic checkpoint records only allowlisted stage constants: account/source verification, reply session, create, new-draft checks, update, readback, exact-content checks and submission. Raw provider error strings, HTTP request bodies, arbitrary traces and credential/session data remain excluded. UI Audit trail translates recognized constants into Stage labels; old records have no inferred stage. Stage-specific HTTP 400 synthetic tests and browser rendering tests pass. Failed and uncertain approvals remain blocked; diagnostics do not reset a claim, create a new approval or replay a request.

The next controlled iPhone attempt must confirm exact receipt and threading plus sanitized history/audit. If it fails, provide the new Stage and Error fields; the old failure card cannot gain a stage retrospectively. This is a diagnostic deployment, not a proven fix of invalid_request.

## 2026-10-03 bounded reconciliation after diagnostic deployment

Production publication of the diagnostic checkpoint is verified at main `962ab49cca373dc14909e6f993acc7798a8980cf`, GitHub Actions run 297 / `37069466940` PASS and Netlify deploy `6ac027d4de0d6c000894bb52` READY with zero deployment secret-scan matches. The active Outlook connection and the three minimum write schemas were rechecked; no schema mismatch was found.

A bounded read-only mailbox reconciliation retrieved metadata only. Drafts was empty, Sent Items had no new 2026 item, and no mailbox item was created around the failed 05:32:59 AWST attempt. This demonstrates that the failed attempt did not leave an orphan draft and did not result in a hidden successful send. It does not identify which request returned `invalid_request`, so no speculative payload, tool, permission or retry change is made.

No subject, body, recipient, message ID, account ID, credential, token or Composio session value is recorded. The next valid evidence is one new controlled iPhone attempt on v13; if it fails, capture only the sanitized Stage/Error.

## 2026-10-03 create-reply-stage evidence and permission-refresh repair

Owner screenshots IMG_3338–IMG_3339 provide the first stage-specific production evidence. The controlled Outlook workflow reached Reply prepared, Reply edited, Review requested, Approval granted and Send started, then became `AMBIGUOUS` at 15:33:54 AWST with safe Error `unavailable` and Stage **Create reply draft**. Outlook Sent history remained empty. No screenshot, content hash, mailbox body, recipient, provider message ID or account identifier is committed.

This localizes the failure to the first provider write. The source message was successfully re-read immediately before that step, and code inspection confirms `replyToMessageId` is the raw Microsoft provider message ID rather than the Life Agent internal normalized ID. No locator-conversion repair is justified.

Microsoft Graph requires `Mail.ReadWrite` to create a reply draft and `Mail.Send` to submit an existing draft. The current Outlook connection was created before the approved-write story, while the existing connect flow returned immediately when a read/profile call succeeded. Composio documents that changing OAuth scopes affects new connections only and that existing users must reconnect to grant new scopes. This is evidence for a permission-refresh gap, not proof of the exact upstream rejection string because raw provider errors remain intentionally excluded.

The repair adds a visible **Refresh permissions** action for an already connected Outlook account. It calls the same existing server-side Composio connection flow with `reauthorize=write`, deliberately bypasses the profile-only reuse shortcut, issues a fresh browser-bound state record, and opens a new Microsoft consent link. The callback retains exact state/cookie validation and returns `outlook=reauthorized` after profile verification. Permission refresh performs no provider write, does not resend or unlock any prior approval, and does not change the three-tool write allowlist. Shell cache advances to v14.

Branch CI run 300 failed solely because the pilot contract still expected v13. After advancing that assertion, run 301 / `37107381710` passed the complete `npm test` suite. Production deployment and post-refresh iPhone UAT remain required.

## 2026-10-03 readback-stage invalid_request and opaque-ID repair

Owner screenshots IMG_3351–IMG_3356 show the post-permission-refresh production workflow reached the controlled Clarkson test message, prepared a reply, completed review and explicit approval, and entered the separate Send action. At 20:45:51 AWST the audit recorded `SEND_FAILED`, safe category `invalid_request`, Stage **Read back approved draft**, with no Outlook Sent-history success. No screenshot, mailbox text, recipient, content hash or provider identifier is committed.

This is materially different from the earlier create-reply failure: create and update completed, so the authorization refresh moved the workflow forward. Code inspection of `fetchOutlookReplyDraft` found a deterministic application-side rejection before the proxy request: any Outlook draft ID longer than 240 characters raised `invalid_draft_id` with HTTP-category 400, which is surfaced to the audit as `invalid_request` at the readback stage.

The 240-character threshold was not part of the discovered Composio schema or a Microsoft Graph message-ID contract. Outlook message IDs are provider-generated opaque strings and must not be assigned an application-specific format/length assumption. The repair preserves a defensive transport ceiling of 2048 characters while allowing long valid provider IDs. The fixed Outlook-only Graph endpoint, `GET` method, text-body preference, fixed selected fields and exact-content validation remain unchanged; there is still no browser/model route to arbitrary proxy execution.

Synthetic coverage now passes a 512-character opaque draft ID through the readback builder and verifies exact URL encoding and fixed proxy targeting. Values above 2048 are still rejected. Branch GitHub Actions run 306 / `37124604215` passed the full `npm test` suite. This is synthetically verified only until production deploy and a new controlled iPhone send complete.

## 2026-10-05 readback-stage retest and Composio proxy-route repair

Owner screenshots IMG_3427–IMG_3431 show a fresh controlled production attempt after the opaque-ID-bound release. The reply progressed through preparation, editing, review, explicit approval and separate Send, then at 23:56:57 AWST recorded `SEND_FAILED`, safe category `invalid_request`, Stage **Read back approved draft**. Outlook Sent history remained empty. No screenshot, content hash, mailbox body, recipient, provider ID or account identifier is committed.

This retest disproves the prior assertion that the 240-character provider-ID check was the demonstrated production root cause. That defensive-bound change remains harmless, but it did not move the failure stage.

The next inspection compared the server readback call with the current Composio implementation rather than another mailbox hypothesis. Composio's current public workbench shim and its regression use the public session proxy route `/api/v3/tool_router/session/{session}/proxy_execute`. Life Agent's `fetchOutlookReplyDraft` alone called `/api/v3.1/tool_router/session/{session}/proxy_execute`. The write tools are executed separately and had already progressed successfully to the readback stage, so this mismatch is isolated to the read-only verification request.

The repair changes only the proxy API version for exact Outlook draft readback from v3.1 to v3. It does not change the Outlook write allowlist, create/update/send arguments, approval state machine, provider message ID, endpoint host, HTTP method, plaintext preference, selected fields, recipient/body/thread validation or duplicate-send controls. A synthetic regression now asserts the exact v3 backend proxy URL. Branch GitHub Actions run 311 / `37337661019` passed the full `npm test` suite.

This remains built/tested evidence until the resulting main commit is deployed and one new owner-controlled iPhone send proves the production path.

## 2026-10-06 persistent readback failure and session proxy-capability repair

Owner screenshot IMG_3433 shows a new production attempt after the proxy-route release. The reply again reached the separate Send action and then recorded `SEND_FAILED`, safe category `invalid_request`, Stage **Read back approved draft** at 00:12:04 AWST, with no Sent-history success. No screenshot, mailbox body, recipient, content hash or provider identifier is committed.

This retest disproves the previous API-version hypothesis as the demonstrated production root cause. The next inspection found a direct configuration contradiction in the shipped server client: every Composio session was created with `workbench: { enable: false, enable_proxy_execution: false }`, while the Outlook approved-send path later required that session's `proxy_execute` API for exact plaintext draft verification.

Current Composio session documentation states that `enable_proxy_execution=false` removes proxy execution from the session. The separate `enable=false` setting disables remote workbench/code-execution tools. The repair therefore preserves `enable=false` and changes only `enable_proxy_execution` to `true`. This does not expose a generic proxy route to the browser or model: the Life Agent server still constructs the sole proxy call internally with a fixed Outlook toolkit, GET method, Microsoft Graph message path derived from the newly created draft ID, the plaintext body preference and a bounded field projection.

The client contract test now requires both conditions: remote workbench stays disabled and session proxy execution is enabled for this server-only verification path. Existing reply regressions continue to prove callers cannot choose a proxy endpoint/method/headers/fields, and failed/ambiguous sends are never replayed. Branch GitHub Actions run 315 / `37339738143` passed the full `npm test` suite.

This is built/tested evidence only until the resulting main commit is deployed and a new owner-controlled iPhone send proves production readback and submission.

## 2026-10-06 production Doctor result — proxy parameter contract isolated

The production Outlook Doctor provided the first clean boundary measurement: session passed, account passed, the selected source was readable and classified as inbound to the primary connected identity, and no mailbox write was attempted. The only failing check was the fixed server proxy readback: HTTP 400 / `invalid_request`.

Inspection of the current Composio helper and its direct-backend regression showed that session-proxy query/header parameters are serialized as `{ name, value, type }`, where `type` is `query` or `header`. Life Agent instead posted `{ in, name, value }` directly to the backend route. SDK-side code can normalize `in` as an alias, but Life Agent's direct REST request does not pass through that SDK normalization layer.

A separate read-only Composio proxy request to Microsoft Graph succeeded using the current helper-generated query/header parameter shape. The repair therefore changes only the fixed proxy parameter objects used by the Doctor probe and exact draft readback. It does not change the session route, connected account, Outlook permissions, write tools, approval hash, recipient/body/thread validation, duplicate-send controls or ambiguous-send handling.

Synthetic coverage now requires the exact current parameter arrays and asserts that no `in` property survives into the backend request. Production Doctor rerun is required before another Outlook send attempt.

## 2026-10-06 Doctor rerun — proxy rejection classification

The production Doctor was rerun after the proxy parameter-shape deployment and still returned HTTP 400 / `invalid_request` at the fixed proxy readback, while session, Outlook account, source-message read/direction and the no-write condition all passed. That production result disproves the parameter-shape change as the complete root cause.

Current Composio Project API-key documentation states that session tool execution and session proxy execution are separate permission areas. A scoped Project key must explicitly allow **Proxy Execute**; Composio advises checking key scope before continuing provider debugging when proxy calls are denied. The observed production split is consistent with that condition because session creation and allowlisted Outlook tools work while the proxy alone fails. It is not yet marked proven because Life Agent intentionally strips raw upstream errors from the browser.

The next diagnostic change does not alter Outlook, Microsoft permissions, write tools or approval behavior. It classifies the server-side Composio rejection into a fixed safe allowlist and renders only that classification as **Proxy reason**. Raw provider/Composio text, request payloads, email addresses, message IDs, connected-account IDs, API keys and session identifiers remain excluded. The fixed classifications cover API-key proxy permission, session proxy disabled, domain restriction, malformed proxy parameters/endpoint, toolkit restriction, account resolution and an unclassified fallback.

Local verification passed the Doctor regression, pilot shell check and the full `npm test` suite using a reconstruction from the previously CI-passed Netlify source artifact with the current branch code changes overlaid. Branch GitHub Actions is queued and is not represented as passed evidence. Production Doctor rerun is required before any further send attempt.

## Required post-fix production iPhone UAT

1. First reconcile the earlier uncertain attempts in Outlook Sent Items and Drafts. Do not resend old approvals or infer receipt from a reply draft appearing in Mail. Then open the existing production Life Agent on iPhone and refresh to the current shell. Select Outlook. Use a controlled test conversation from an address the owner can receive at; do not send a test reply to automated Microsoft account notices.
2. Explain that message, then Draft reply. Confirm the displayed Outlook account, recipient and subject. Edit the body and save. Confirm draft preparation has not created/sent a mailbox message.
3. Review exact draft, then Approve exact draft. Confirm approval alone does not send. Edit again and verify the old approval cannot send; review and approve the new exact body.
4. Choose the separate Send approved reply action and confirm the exact controlled message. Confirm one received reply with the approved recipient, subject and body in the correct conversation; check Outlook Sent Items. Do not retry if an ambiguous outcome occurs.
5. Check Life Agent Sent history and Audit trail: submission ID, approver, hash and timestamps; no body, recipient address, credential, token or Composio session. A repeated Send action must not create another message.
6. Switch back to Gmail and verify Mail/Explain and the existing draft/review flow still work. No new Gmail send is needed unless the owner deliberately approves a controlled message.

Record owner-attested iPhone results distinctly from browser, CI or local evidence. The owner screenshots prove the pre-fix production reply flow reached ambiguous outcomes. No successful production Outlook send or receipt is claimed, and the agent executed no live Outlook write during implementation or repair. No later story is started while this gate remains open.
