# Progress

## COMPOSIO-05B blocked — 2026-10-06 — production key lacks session proxy capability

- **Story:** COMPOSIO-05B remains `passes=false` and is now **blocked** on external Composio Project API-key configuration. No later story exists in the current PRD.
- **Production Doctor evidence:** owner screenshot IMG_3443 reports **Session PASS · created_from_user · requested_enabled**, **Account PASS**, **Source PASS · inbound_primary**, **Proxy readback FAIL · HTTP 403 · forbidden**, **Proxy reason: session proxy disabled**, **Mailbox writes: not_attempted**, recommendation **fix session proxy capability**.
- **What this rules out:** the selected Outlook source is readable, account binding works, and Doctor performed zero writes. This is not a recipient/body/hash problem and no send-stage payload was reached.
- **Session configuration recheck:** shipped `createSession()` already requests `workbench.enable_proxy_execution=true`. Remote workbench remains `enable=false`.
- **Current Composio contract:** current Composio documentation explicitly shows sessions with sandbox/workbench disabled can still use `session.proxyExecute()`. It also states the session proxy route is granted only by the separate Project API-key permission **Proxy execute (Legacy) → Write only**; **Session tool execution** does not include it.
- **Conclusion:** the production `COMPOSIO_API_KEY` does not have the required Proxy Execute capability (or is subject to the equivalent project-level denial). This is an external configuration blocker, not a code defect supported by the current evidence.
- **Required external change:** create a new **Project API key in the same Composio project**, preserve the current key's required permissions, add **Proxy execute (Legacy): Write only**, and replace only Netlify `COMPOSIO_API_KEY`. Never paste the key into chat, GitHub, logs, Drive, Airtable or project files.
- **After key rotation:** allow Netlify to restart/redeploy, then rerun **Outlook Doctor only**. A successful gate is **Proxy readback PASS**. Do not Draft reply / Approve / Send before that.
- **Verification already green for the deployed code:** main GitHub Actions run 363 / `37366053138` **PASS**; Netlify deploy `6ac3ff314429b400086c5938` is **READY** at `c23a4167b057952f6fdfbd12bd48f761468c2659`, one `pilot` function, zero secret-scan matches across 2,893 files.
- **Verification for this blocked-state update:** full `npm test` **PASS** on the exact PRD/PROGRESS change applied over the CI-passed run 363 source artifact. Build control reports **no eligible story is available** while COMPOSIO-05B is blocked; secret scan, provider, approval, Outlook reply/Doctor, pilot and Composio contract tests all pass.
- **Security invariants:** PASS — no mailbox write, no approval replay, no raw secret inspection, no generic proxy exposed to browser/model, Gmail unchanged.

## COMPOSIO-05B proxy rejection classification — 2026-10-06 — key permission now a high-probability candidate

- **Story:** COMPOSIO-05B remains the sole eligible story; `passes=false`.
- **Production evidence:** owner reran Doctor after the deployed backend parameter-shape repair. Result remained **Session PASS**, **Account PASS**, **Source PASS · inbound_primary**, **Proxy readback FAIL · HTTP 400 · invalid_request**, **Mailbox writes not_attempted**. Therefore the `type=query/header` repair was not the complete production root cause.
- **Current Composio permission contract:** current public Composio documentation states that **Session tool execution does not include session proxy execution**. A scoped Project API key needs a separate **Proxy Execute** permission, and denied proxy requests should have key scope checked before provider debugging. This matches the observed split — session creation and Outlook tools work, while the session proxy alone fails — but is treated as a high-probability candidate until production rejection text is safely classified.
- **Built:** Doctor now reduces the server-held Composio proxy rejection to a fixed safe `Proxy reason` allowlist: `api_key_proxy_permission`, `session_proxy_disabled`, `proxy_domain_restriction`, `proxy_parameter_rejected`, `proxy_endpoint_rejected`, `proxy_toolkit_restriction`, `proxy_account_resolution`, `proxy_400_unclassified`, or `proxy_failure_unclassified`. The raw upstream message/code never leaves the server.
- **UI:** Doctor renders only the safe **Proxy reason** plus the existing status/category/recommendation; PWA cache advances to v17.
- **Verification:** `node scripts/outlook-doctor-test.mjs` **PASS**, `node scripts/pilot-check.mjs` **PASS**, and full `npm test` **PASS** in a local reconstruction from the CI-passed `netlify-source` artifact of application commit `cf38bd3b7ce7fde2135b30ec2519d12363dbe205` with the exact current branch code changes overlaid. GitHub Actions branch run 358 / `37364941390` is **queued** and is not claimed passed.
- **Security invariants:** read-only Doctor only; no mailbox write; no old approval replay; no raw Composio/provider rejection text rendered or persisted; no API key value inspected; no generic proxy route exposed; Gmail unchanged.
- **Branch verification:** GitHub Actions run 361 / `37365610678` **PASS** with the full `npm test` suite on exact application/evidence commit `be1a2c8f1357c59e3de15f18a2683a8ee5bd92e5`. Main run 362 / `37365663305` is **queued** and is not claimed passed.
- **Production deployment:** Netlify deploy `6ac3fece9a75f60009b49767` is **READY** at exact commit `be1a2c8f1357c59e3de15f18a2683a8ee5bd92e5`, with one `pilot` function and zero secret-scan matches across 2,893 files.
- **Remaining blocker:** owner reruns **Outlook Doctor** only and returns the fixed **Proxy reason**. If it reports `api_key_proxy_permission`, create a new Composio Project API key with **Proxy Execute** permission and place it directly in Netlify as `COMPOSIO_API_KEY`; never paste the key into chat/repo/logs. Do not draft/approve/send until proxy readback passes.

## COMPOSIO-05B proxy parameter contract repair — 2026-10-06 — Doctor isolated HTTP 400

- **Story:** COMPOSIO-05B remains the sole eligible story; `passes=false`.
- **Production Doctor evidence:** owner iPhone UAT returned **Session PASS** (`created_from_user · requested_enabled`), **Account PASS**, **Source PASS · inbound_primary**, **Proxy readback FAIL · HTTP 400 · invalid_request**, **Mailbox writes: not_attempted**, recommendation **inspect proxy contract**.
- **Scope narrowed:** Outlook connection/account, selected source direction/readability and session availability are proven at this boundary. No mailbox write was attempted by Doctor.
- **Current Composio contract evidence:** the current Composio session-proxy helper serializes each query/header parameter as `{name, value, type: 'query'|'header'}`; its direct-backend regression asserts that shape. A separate read-only Microsoft Graph proxy request succeeded through the current helper with query/header parameters.
- **Root cause:** Life Agent's direct REST call used `{in: 'query'|'header', name, value}`. That shape is accepted by some SDK-side normalization code, but Life Agent bypasses that normalization and posts directly to the session `proxy_execute` backend, matching the production HTTP 400.
- **Built:** change only Doctor probe and exact-draft readback parameter objects from `in` to backend `type`. Keep the existing v3 session proxy route, Outlook toolkit, GET method, encoded provider message ID, fixed field projection and plaintext `Prefer` header.
- **Regression:** COMPOSIO-05B synthetic test now asserts the exact Doctor and draft-readback parameter arrays and confirms no parameter contains an `in` property.
- **Security invariants:** fixed server-only readback remains authenticated and GET-only; no generic proxy is exposed; no provider write tool is added; no approval/retry rule changes; Gmail path unchanged.
- **Verification:** branch GitHub Actions run 350 / `37362821561` **PASS** and main run 351 / `37362912666` **PASS** with the full `npm test` suite.
- **Production deployment:** Netlify deploy `6ac3f8e6a5a0b800085c564c` is **READY** at application commit `cf38bd3b7ce7fde2135b30ec2519d12363dbe205`, with one `pilot` function and zero secret-scan matches across 2,893 files.
- **Remaining blocker:** owner reruns **Outlook Doctor** only. If Proxy readback changes to **PASS**, proceed to one new controlled draft → review → explicit approval → separate Send. If Doctor still fails, use that exact safe status as the next evidence boundary; do not send.

## COMPOSIO-05B Doctor entry correction — 2026-10-06 — make diagnostics available before send

- **Story:** COMPOSIO-05B remains the sole eligible story; `passes=false`.
- **Production finding:** Netlify was already serving Doctor backend/main commit `e3588893d076accf826e3f1fc9910362503ed61a` as READY, but the owner correctly reported **No doctor** in the UI.
- **Root cause:** the client only created **Run Outlook doctor** inside the failed-send catch path. That design required another Outlook send attempt to expose the diagnostic control, contradicting the stop-send rule.
- **Built:** Outlook Explain now shows **Run Outlook doctor** before **Draft reply**. Outlook reply cards also prepend the same Doctor control in DRAFTED / REVIEW_REQUIRED / APPROVED states. The handler calls only the authenticated read-only `GET /api/pilot/outlook/doctor?messageId=…` route and returns before all reply prepare/edit/review/approve/send actions.
- **Regression:** `scripts/reply-ui-test.mjs` now proves Doctor can run directly with `mailboxWrites=not_attempted` and without preparing or sending a reply. `scripts/pilot-check.mjs` asserts the proactive control and PWA cache `v16`.
- **Verification:** GitHub Actions run 339 / `37357317295` **PASS** with full `npm test` at `712dc3ac221c831ca09905aac6b2a120e270924e`.
- **Security invariants:** no provider write tool added; no send is required to reveal diagnostics; approval service is unchanged; Gmail path unchanged; Doctor output remains sanitized and read-only.
- **Production deployment:** Netlify deploy `6ac3eec098c4fd0008aca793` is **READY** from main commit `71744243a36f1487c97d20f2b2fcdfaf57d21673`; 2 assets changed, 1 `pilot` function is deployed, and Netlify secret scanning found zero matches across 2,893 files.
- **Main verification:** GitHub Actions run 342 / `37357532079` **PASS**.
- **Remaining blocker:** owner production UAT only — reopen the PWA, open an Outlook message and confirm **Run Outlook doctor** is visible before any send, then run it once and return the sanitized result. Do not perform another send until that result is reviewed.

## COMPOSIO-05B diagnostic reset — 2026-10-06 — stop speculative patches; Outlook Doctor built

- **Story:** COMPOSIO-05B remains the sole eligible story with `passes=false`; no later story is started.
- **New production evidence:** sanitized owner screenshots show a post-deploy 00:52 AWST attempt still ended **SEND_FAILED / invalid_request / Read back approved draft** with no Sent-history success. A later 02:04 AWST attempt on a different source message ended **SEND_AMBIGUOUS / unavailable / Create reply draft**. No subject, body, recipient address, provider ID or screenshot is committed.
- **Conclusion:** the production failure boundary varies by source message. The previous session-proxy-capability repair was not sufficient to close 05B. Further one-off transport/request guesses are stopped.
- **Built:** an authenticated, read-only **Outlook Doctor** at the existing Life Agent server boundary. It checks: session availability and whether production is using a configured static session or a current created session; safe Outlook profile/account presence; selected source-message readability and direction relative to the primary connected identity; and the exact Composio proxy path through a metadata-only GET probe. It reports only fixed states/categories and performs **zero mailbox writes**.
- **UI:** after an Outlook send is blocked, the reply card now offers **Run Outlook doctor**. The result shows Session, Account, Source, Proxy readback, Mailbox writes and a fixed recommendation. It never renders message content, email addresses, provider IDs, tokens or session IDs.
- **Regression:** new doctor tests cover inbound-ready, self-authored-source, alias/unresolved, static-session proxy failure and session failure; anonymous doctor API access remains 401; authenticated actor binding and no-write state are asserted. PWA cache advances to v15.
- **Verification:** branch GitHub Actions run 329 / `37354852705` **PASS** with the full `npm test` suite at `6a52ab9345d1e851b152f7038bd51f5c08c56fcd`.
- **Main publication checkpoint:** diagnostic application/evidence head `dcd095cc985691338d7326ef33b1dab3634f8afa` is on `main`; GitHub Actions run 333 / `37355130628` **PASS**. Netlify production deployment is not claimed from this checkpoint until the live PWA exposes **Run Outlook doctor** and the owner returns its result.
- **Security invariants:** doctor is authenticated, bounded and read-only; no failed approval is replayed; no provider write tool is called; no generic browser/model proxy is exposed; no mailbox content or secret is persisted in diagnostic output; Gmail path is unchanged.
- **Remaining blocker:** publish the doctor to the existing Netlify production site and run it from the blocked Outlook reply. Use that production result to choose exactly one evidence-supported repair. Do **not** run another send until the doctor result is recorded.

## COMPOSIO-05B session proxy capability repair — 2026-10-06 — readback was disabled by session configuration

- **Story:** COMPOSIO-05B remains the sole eligible story with `passes=false`; no later story is started.
- **Production iPhone evidence:** owner screenshot IMG_3433 shows a new controlled Outlook attempt reaching separate Send and then **SEND_FAILED** at 00:12:04 AWST with Error `invalid_request`, Stage **Read back approved draft**. Outlook Sent history remains empty. The failed approval stays blocked and is not retried.
- **Prior hypothesis corrected:** the v3 proxy-route change did not move the production failure stage, so that API-version mismatch was not the demonstrated production root cause.
- **Deterministic configuration defect:** `createComposioClient.createSession()` configured `workbench.enable_proxy_execution=false`, while COMPOSIO-05B's exact plaintext verification calls that same session's `proxy_execute` endpoint. Current Composio session documentation states that setting `enable_proxy_execution=false` removes proxy execution from the session. This makes the readback path self-disabled before the request.
- **Built:** keep `workbench.enable=false` so remote workbench/code-execution tools remain unavailable, and set only `enable_proxy_execution=true` for the server-held session. The existing readback remains fixed to Outlook, GET-only, one encoded draft ID, the plaintext `Prefer` header and bounded selected fields; callers still cannot supply an arbitrary proxy URL, method, headers or field list.
- **Regression:** `scripts/composio-client-test.mjs` now asserts both `workbench.enable === false` and `workbench.enable_proxy_execution === true`; existing reply tests continue to prove fixed-target proxy construction and no blind retries.
- **Verification:** branch GitHub Actions run 315 / `37339738143` **PASS** with the full `npm test` suite.
- **Security invariants:** no old approval replay; no direct provider send; no new write tool; no remote workbench; no browser/model generic proxy; no mailbox contents/credentials/tokens committed; exact-content approval, single-use claim and failure no-retry behavior unchanged; Gmail path unchanged.
- **Production publication:** main `53778efd5554afa6993e4176d08e8c575ee039bb`; GitHub Actions run 317 / `37339994806` **PASS**; Netlify deploy `6ac3ce29c4be2500088f3eb2` **READY** at that exact commit with one `pilot` function and zero deployment secret-scan matches across 2,891 files.
- **Remaining blocker:** perform one **new** controlled iPhone Outlook draft → review → explicit approval → separate Send. A pass still requires one exact receipt/correct thread, sanitized Sent history/Audit and Gmail switch-back.

## COMPOSIO-05B readback proxy repair — 2026-10-05 — v3.1 proxy route corrected to v3

- **Story:** COMPOSIO-05B remains the sole eligible story with `passes=false`; no later story is started.
- **Production iPhone evidence:** owner screenshots IMG_3427–IMG_3431 show a new post-repair attempt progressing Reply prepared → Reply edited → Review requested → Approval granted → Send started, then **SEND_FAILED** at 23:56:57 AWST with Error `invalid_request`, Stage **Read back approved draft**. Outlook Sent history remains empty. The failed approval stays blocked and is not retried.
- **Prior hypothesis corrected:** the 2048-character opaque-ID repair did not change the production outcome, so the earlier 240-character length check was not the demonstrated production root cause.
- **Current Composio contract:** current Composio workbench/helper implementation and public shim regression use `/api/v3/tool_router/session/{session}/proxy_execute`. Life Agent's readback alone called `/api/v3.1/tool_router/session/{session}/proxy_execute`; create/update execution uses a different API path and is already passing.
- **Built:** change only the server-side Outlook exact-readback proxy route from `v3.1` to `v3`. Fixed Outlook toolkit, GET method, absolute Microsoft Graph target, plaintext preference, bounded selected fields and caller isolation are unchanged.
- **Regression:** synthetic readback now asserts the exact Composio backend URL is `https://backend.composio.dev/api/v3/tool_router/session/synthetic-session/proxy_execute`, preventing a return to the unsupported v3.1 proxy path.
- **Verification:** branch GitHub Actions run 311 / `37337661019` **PASS** with the full `npm test` suite.
- **Security invariants:** no old approval replay; no direct provider send; no new write tool; no mailbox body/recipient/token/credential in repository evidence; exact-content approval, single-use send claim and ambiguous/failure no-retry behavior unchanged; Gmail code path unchanged.
- **Remaining blocker:** publish this server repair to the existing Netlify production site, then perform one **new** controlled iPhone Outlook draft → review → explicit approval → separate Send. A pass still requires one exact receipt/correct thread, sanitized Sent history/Audit and Gmail switch-back.

## COMPOSIO-05B readback repair — 2026-10-03 — invalid_request localized to opaque draft-ID bound

- **Story:** COMPOSIO-05B remains the sole eligible story with `passes=false`.
- **Production iPhone evidence:** owner screenshots IMG_3351–IMG_3356 show the new controlled Outlook message was explained and the reply progressed through Draft → Review → Approval → separate Send. At 20:45:51 AWST the audit recorded **SEND_FAILED**, Error `invalid_request`, Stage **Read back approved draft**. Outlook Sent history remained empty. The failed approval is blocked and must not be retried.
- **Localization:** the permission refresh fixed the earlier create-reply barrier because this run reached update/readback. The readback client rejected any provider draft ID longer than 240 characters locally, before the fixed Composio proxy GET. Microsoft/Composio expose Outlook message IDs as opaque strings; the active tool schema does not define a 240-character maximum.
- **Built:** replace the 240-character assumption with a defensive 2048-character transport bound. URL encoding, the fixed Outlook-only GET endpoint, fixed text-body preference, fixed field selection and the no-general-proxy boundary are unchanged.
- **Regression:** synthetic readback now proves a 512-character opaque provider ID is accepted and encoded unchanged; IDs above 2048 remain rejected. Existing exact-content, recipient, thread, attachment, approval, idempotency and no-blind-retry tests remain intact.
- **Verification:** branch GitHub Actions run 306 / `37124604215` **PASS** with full `npm test`.
- **Security invariants:** no failed send retry; no old approval reuse; no model/provider direct send; no raw provider error persistence; no mailbox contents committed; no new write tool; Gmail path unchanged.
- **Production publication:** main `093c6f1a9e4f534b98c91f4dfe18906a542375cf`; GitHub Actions run 307 / `37124725995` **PASS**; Netlify deploy `6ac0fc6c5aff300008551d53` **READY** at that exact commit with one `pilot` function and zero deployment secret-scan matches across 2,891 files.
- **Remaining blocker:** run one **new** controlled iPhone Outlook draft → review → approve → separate Send. A success must still prove receipt/threading, Sent history/Audit and Gmail switch-back before `passes=true`.

## COMPOSIO-05B repair checkpoint — 2026-10-03 — failure localized to create-reply; permission refresh added

- **Story:** COMPOSIO-05B remains the sole eligible story with `passes=false`.
- **New production evidence:** owner screenshots IMG_3338–IMG_3339 show Reply prepared → Reply edited → Review requested → Approval granted → Send started → **Send ambiguous** at 15:33:54 AWST, Error `unavailable`, Stage **Create reply draft**. Outlook Sent history remains empty. The prior approval is not retried.
- **Localization:** the failure occurs before update, readback or send. Source inspection confirms the reply context stores the raw Microsoft provider message ID and the same source can be read immediately before create-reply, so no internal-ID conversion defect is found.
- **Permission gap:** Microsoft Graph createReply requires `Mail.ReadWrite`; draft send requires `Mail.Send`. The Outlook connection was established before COMPOSIO-05B and the existing connection flow reused any account whose profile read succeeded, so there was no explicit path to obtain newly required write consent. Composio documents that existing OAuth connections keep prior scopes until the user reconnects after a scope change.
- **Built:** add a connected-account **Refresh permissions** control. `/api/pilot/outlook/connect/start?reauthorize=write` deliberately bypasses the read/profile reuse shortcut and opens a fresh Composio/Microsoft consent link. Browser-bound signed state and callback validation remain; the callback reports `outlook=reauthorized`. No provider write occurs during refresh. Service-worker cache advances to v14.
- **Verification:** branch run 300 failed only because `pilot-check` still asserted v13; the assertion was corrected. Branch GitHub Actions run 301 / `37107381710` then **PASS** with full `npm test`, including shell, security, approval, reply, Outlook connection, provider and pilot regressions.
- **Security invariants:** no send retry, no old approval reuse, no direct provider send, no mailbox-body logging, no token exposure, no new provider application and no broader write tool allowlist. Gmail code path is unchanged.
- **Production publication:** main `4d79c49ce5789fadaff400a21659b5f22abd80fa`; GitHub Actions run 302 / `37107536351` **PASS**; Netlify deploy `6ac0b32a3b573d00087f71a0` **READY** at that exact commit with one `pilot` function and zero deployment secret-scan matches across 2,891 files.
- **Remaining blocker:** user completion of **Refresh permissions**, then one new controlled iPhone draft → edit → review → explicit approval → separate Send. Success still requires receipt/threading, Outlook Sent history/Audit and Gmail switch-back before `passes=true`.

## COMPOSIO-05B reconciliation checkpoint — 2026-10-03 — diagnostic release verified, controlled UAT still required

- **Story:** COMPOSIO-05B remains the sole eligible story with `passes=false`; no later story is started.
- **Production publication:** main `962ab49cca373dc14909e6f993acc7798a8980cf`; GitHub Actions Life Agent CI run 297 / `37069466940` PASS; Netlify production deploy `6ac027d4de0d6c000894bb52` READY at the exact commit, one `pilot` function, zero deployment secret-scan matches.
- **Schema recheck:** the active Outlook Composio connection is healthy and the current `OUTLOOK_CREATE_DRAFT_REPLY`, `OUTLOOK_UPDATE_EMAIL` and `OUTLOOK_SEND_DRAFT` input contracts still match the committed minimum write allowlist. No schema/permission change is justified from static inspection.
- **Read-only reconciliation:** bounded metadata-only reads checked recent Outlook Drafts, Sent Items and mailbox items around the failed 05:32:59 AWST attempt. Drafts was empty; Sent Items had no new 2026 send; no mailbox item was created around that failed attempt. Therefore the failed attempt did not leave an orphan draft and did not silently send. No body, subject, recipient, provider ID, account ID, token, credential or session value is copied into repository evidence.
- **Security invariants:** no live write was executed by the agent; no approval was reused; no send was retried; no mailbox ingestion or attachment retrieval; exact-content approval, single-use claim and no-blind-retry behavior remain unchanged.
- **Remaining blocker:** one new controlled production iPhone draft → edit → review → explicit approval → separate Send is required on the v13 diagnostic release. If it fails, the newly exposed safe Stage/Error identifies the exact request stage. If it succeeds, receipt/threading, bounded Sent history/Audit and Gmail switch-back must be demonstrated before `passes=true`.

## Authoritative diagnostic checkpoint — 2026-10-03 — COMPOSIO-05B Outlook invalid_request remains unresolved

This checkpoint supersedes any suggestion that the earlier response/readback repair passed production send UAT. COMPOSIO-05B remains the sole eligible story, `passes=false`, `blocked=false`; no later story is started.

- **Verified starting release:** main `67e359b99a89a25acfe254ae2ae25b30a0eb0a2c`, CI 296 / `36863621680` PASS; existing Netlify site deploy `6abe5550b9f5810007dcc99d` READY at that commit with pilot deployed. Current main/deploy were rechecked read-only, without accessing environment values.
- **Production iPhone evidence:** IMG_3327 confirms Gmail successful send and bounded history. IMG_3328 shows Outlook failed/blocked and empty history. IMG_3329 exposes the corresponding audit state SEND_FAILED, category `invalid_request`, timestamp 2026-10-03 05:32:59 AWST. It does not show a successful Outlook submission or receipt. Only sanitized state/category/time/source filenames are recorded; no screenshot, mailbox contents, identity, hash or provider IDs are committed.
- **Investigation:** the same three minimum write schemas were rediscovered and their inputs match the committed contract. The category alone cannot distinguish account/source reads, create, update, readback or send rejection. No particular payload bug, permission failure or remote service defect is claimed. No speculative request, write allowlist or permission change is made.
- **Built locally:** fixed stage constants accompany safe provider categories during approved-send failures. The shared audit validates the stage against an explicit allowlist before storing or exposing it. Browser Audit trail shows a human-readable Stage label only for recognized values. Legacy events remain without a stage; none are fabricated retrospectively. Shell cache advances to v13.
- **Tests:** synthetic HTTP 400 failures independently cover profile, source, create, update, readback and submission, asserting correct stage/category/state, no success history and no replay. Synthetic private-error/credential sentinels and malicious stage values never appear in exposed audit. Actual browser audit rendering rejects unknown/prototype stage values. `npm run reply:test`, full `npm test`, `npm run site:build` and pilot function bundle PASS, including unchanged Gmail shared/provider regressions and stateless Outlook Explain regression.
- **Security invariants:** the new field contains only fixed operation labels. No raw provider error, request payload, mailbox text, credential, token, Composio session or arbitrary trace enters audit/logs/artifacts. Existing exact-content approval, expiry, durable duplicate claim and blocked/uncertain no-retry behavior remain. No new write tool, generic proxy route, attachment read, repository, site, application, architecture or tracker. No live Outlook write was executed by the agent. Production runtime/provider logs were not independently inspected.
- **Remaining blocker:** production Outlook invalid_request is unresolved. Reconcile old failed/uncertain drafts, then use one new controlled conversation and exact human approval/separate Send. Successful exact receipt/thread/history/audit is required; if the request fails, the new Stage/Error identifies the next correction. Old failed approvals are never replayed. The owner screenshots do not satisfy the full 05B acceptance.
- **Publishing evidence:** commit/CI/deploy and public asset/anonymous authorization checks for this diagnostic checkpoint are verified after publication and reported in the session. They do not prove production Outlook send/receipt.
- **Next eligible:** COMPOSIO-05B. LA-10-01 remains dependency-gated and is not started.

## Authoritative repair checkpoint — 2026-10-01 — COMPOSIO-05B failed iPhone send; post-fix retest required

This checkpoint supersedes the earlier pending-UAT description below. COMPOSIO-05B remains the sole eligible story, `passes=false`, `blocked=false`. No later story is started.

- **Pre-fix deployed source:** main `ffcadc148c3549f17032f543808373ad0ad327d6`; CI 295 / `36841629622` PASS; existing Netlify deploy `6abe24e39f150200084328aa` READY at that exact commit with the existing pilot function. Production metadata was rechecked during repair without retrieving environment values.
- **Production iPhone evidence:** readable owner screenshots IMG_3307–IMG_3311 prove Outlook draft/review/approval/separate Send and a misleading approval-required error. IMG_3321–IMG_3325 prove another reviewed/approved Outlook attempt and an AMBIGUOUS audit event with safe category `unavailable`. A reply-looking Mail item does not establish receipt. No successful Outlook Sent history/receipt is demonstrated. IMG_3312–IMG_3318 demonstrate successful Gmail switch-back/send/history on the pre-fix release. No mailbox bodies, account/recipient values, IDs, hashes or screenshots are committed.
- **Reproduced defect:** replacing hosted success envelopes in the existing synthetic path with documented Platform `{data,error:null,log_id}` responses failed against the deployed source before repair. The write code incorrectly required `successful=true`. This is consistent with observed ambiguity; the precise production step is unproven because provider/runtime logs were not accessed.
- **Built locally:** accept documented Platform successes plus legacy affirmative envelopes; fail closed on explicit errors/false flags and missing/malformed data. Read back only the newly created draft via a fixed server-only Composio session GET with Microsoft plaintext preference and bounded fields; Graph defaults to HTML and the discovered GET_MESSAGE schema offers no format/header input. Keep exact body/recipient/subject/thread/draft/attachment validation and the same three write tools. No generic proxy URL/method/header input is exposed to the browser/model.
- **Blocked-send correction:** shared AMBIGUOUS/SENDING/SEND_FAILED states return accurate errors instead of asking to reapprove. The v12 browser locks editing and sending after a confirmed Send starts, removes those controls on errors/timeouts, refreshes sanitized activity after reply actions and resets stale connection/error empty text. Old approvals/claims remain intact; no old draft is resent, reset or cleaned up automatically.
- **Tests:** `npm run reply:test`, full `npm test` and `npm run site:build` PASS. Platform response regression, legacy envelopes, explicit provider errors, malformed results, exact plaintext/HTML rejection, fixed read targeting, repeated ambiguous/in-progress/failed states and actual browser handler tests pass. Gmail shared/provider regressions and the 05A stateless Explain regression pass. Netlify pilot function bundles successfully.
- **Security invariants:** unchanged exact-content approval and separate Send; durable duplicate claim retained; no automatic replay of uncertainty; no new write tools, attachment retrieval or mailbox ingestion; server-only credentials/session/permit; uncached same-origin client API; no real mailbox fixtures/artifacts. Secret/security/approval tests pass. Production runtime logs have not been independently inspected; no secret value was retrieved or printed.
- **Publishing evidence:** repair commit/CI/deploy/public asset and anonymous authorization checks are verified after publishing and reported in the session. These checks cannot prove authenticated Outlook submission or receipt.
- **Exact remaining gate:** reconcile earlier uncertain Sent Items/Drafts; then controlled post-fix production iPhone edit/review/approve/separate Send, one exact receipt/correct conversation, bounded sanitized Sent history/Audit trail and Gmail switch-back. Checklist: `docs/COMPOSIO_05B_OUTLOOK_REPLIES.md`. Do not mark passed until this succeeds.
- **Next eligible:** COMPOSIO-05B remains current. After genuine pass, LA-10-01 becomes eligible; it is not started.

## Authoritative checkpoint — 2026-10-01 — COMPOSIO-05B implemented; iPhone UAT pending

This checkpoint supersedes older current-state notes below. Historical 05A read-only acceptance evidence remains unchanged.

- **Story:** COMPOSIO-05B, sole eligible story on main `ba84ce9175c6550dfcaa8d32a06f410c6f7c51c3`. It remains `passes=false`, `blocked=false`; no later story is started.
- **Verified starting production:** existing site `vbs-life-agent`, site ID `55d73872-b541-44eb-bdb9-45176235ab7d`; deploy `6abdeeae5de263000880774d` READY at that main commit, one existing `pilot` function. CI run 294 / `36819664707` passed.
- **Schema discovery:** exact hosted Composio schemas preserved in `docs/outlook-write-schemas.json`, without sessions, connection identities or secrets. No live write tool was executed during discovery or implementation. Added allowlist entries are exactly `OUTLOOK_CREATE_DRAFT_REPLY`, `OUTLOOK_UPDATE_EMAIL` and `OUTLOOK_SEND_DRAFT`; delete/create-message/forward/direct-reply-send are excluded.
- **Built locally:** Outlook reuses `PilotReplyWorkflow`, `ApprovalAuthority`, existing same-origin reply handlers and review UI. Prepare/edit/review/approve do not modify mailbox state. Only separate Send can create/update/submit the new mailbox draft. Outlook history/audit are account-isolated within the existing Netlify site; no repository, site, provider app, project or tracker was created.
- **Exact approval:** hash includes provider/account, Microsoft profile identity and label, all recipients, subject/body/thread and stateless opaque source locator. Current profile, source thread and exact mailbox draft readback are checked. Expiry is rechecked before each write; attachments and content/context mismatches block sending.
- **Duplicate/uncertain outcomes:** production uses an atomic Netlify Blobs send claim before writes. Concurrent or repeated requests do not submit twice. Ambiguous drafts cannot be edited/reviewed into a blind retry. The claim is retained and incomplete provider drafts may remain for owner reconciliation.
- **Accepted submission is not receipt:** Graph SEND_DRAFT returns no final message ID. UI/history record `submissionId` and say submitted to Outlook; final message/thread IDs remain null. Actual receipt and correct threading are required at the iPhone gate.
- **Tests:** `npm test` and `npm run site:build` passed. Shared Gmail reply/approval/provider tests remain passing. New synthetic Outlook tests cover discovered schema arguments, no pre-Send writes, fresh instances, concurrent duplicate requests, binding/readback mismatches, account switching, edited/expired approval, expiry during writes, empty successful results, malformed/provider failures, ambiguous no-retry, session-gated routes and bounded sanitized history/audit. The 05A stateless Explain regression remains present and passing.
- **Security-invariant check:** credentials/sessions/permits remain server-side; no secret values were retrieved or printed. The client uses same-origin API only and APIs are not cached. No new attachment content reads, mailbox ingestion, model send capability or direct provider write routes. Source/fixture/secret-scan/security/approval tests pass. No real mailbox data or owner screenshots are committed. Production runtime logs and a production Outlook send/receipt have not been independently observed.
- **Production evidence for this change:** resulting commit, CI and Netlify deployment plus public asset/authentication probes are verified after publishing and reported in the session. Local/synthetic checks are not described as production approved-send verification.
- **Remaining blocker:** required controlled production iPhone Draft → Edit → Review → explicit Approval → separate Send, single receipt/correct thread, sanitized Sent history/Audit trail and Gmail switch-back regression. The previous owner `Pass` applied to 05A read-only UAT and is not 05B send evidence. Exact steps are in `docs/COMPOSIO_05B_OUTLOOK_REPLIES.md`.
- **Next eligible:** COMPOSIO-05B remains current until that gate genuinely passes. Afterward, LA-10-01 final release UAT becomes eligible; it is not started here.

## Authoritative checkpoint — 2026-10-01 — COMPOSIO-05A passed

This checkpoint supersedes older pending Outlook UAT, Gmail OAuth blocker and provider-deferral notes below where they conflict. Historical sections are retained only as evidence of the build path.

- **Production application-code baseline:** `61c9d1c2f7b787bf69b55c26971a44e5e6345bf6` — Merge COMPOSIO-05A Outlook Explain fix. Application CI run **291** passed.
- **Pre-closeout GitHub main:** `7dd97d436fd39b172aeddbb303820909237bb20b`; Life Agent CI run **293** / `36811898359` passed. Its later control-document changes preserved the application code.
- **Pre-closeout production deployment:** existing site `vbs-life-agent`, site ID `55d73872-b541-44eb-bdb9-45176235ab7d`; deploy `6abdd71d517d81000735d913` READY from that exact main commit, one `pilot` function at `/api/pilot/*`, zero secret-scan matches across 2,887 files.
- **Gmail:** production baseline PASSED through COMPOSIO-03 / 04A / 04B / 04C — connect, bounded Mail, Important, Ask, Explain, draft/edit/review, explicit approval, separate send, receipt, Sent history and sanitized audit trail. The owner confirmed Gmail Mail/Explain/Ask still work after switching back from Outlook.
- **Outlook / Microsoft 365:** **COMPOSIO-05A PASSED** after the owner confirmed the post-fix production iPhone checklist with `Pass` on 2026-10-01 at 13:21 AWST. Outlook remains read-only.
- **Next eligible story:** **COMPOSIO-05B — Outlook Approved Reply Workflow**. Not started in this iteration.
- **Final closeout after 05B:** LA-10-01 final iPhone PWA/navigation/reminders/people critical-path UAT and release evidence.
- **Deferred providers:** Yahoo and generic IMAP/SMTP.
- **Superseded path:** LA-05-03 direct-Google OAuth onboarding is no longer active; production Gmail is already connected and verified through Composio. Do not recreate completed Gmail work.

### Production iPhone UAT evidence

The owner's `Pass` directly answers the final iPhone checklist in this VBS Life Agent session and confirms:

1. Outlook active; Mail → selected Microsoft account message → Explain succeeds after the stateless locator fix.
2. Important succeeds with Outlook selected.
3. Ask → `What needs my attention?` succeeds.
4. Ask → `What are these Microsoft account emails about?` succeeds.
5. Evidence comes from Outlook rather than Gmail.
6. Outlook exposes no draft/send action.
7. Switching back to Gmail preserves Mail, Explain and Ask.

This is **owner-attested production iPhone UAT**. It is not agent-observed iPhone interaction or a substitute based on synthetic/mobile-browser tests. No screenshot, mailbox content, provider message locator, authentication credential or Composio session was copied into these control documents.

### Closure verification

- `npm test` — PASS on the exact current-main application source with the updated PRD/progress documents.
- `npm run site:build` — PASS; only public PWA assets generated.
- Full suite includes build control, secret scanning, fixture policy, mobile shell, security, provider, grounding, approval, reply, OAuth, pilot API/check and Composio tests.
- The Outlook regression recreates the provider between list and selected-message retrieval. The original opaque provider locator survives the new serverless instance while internal IDs remain bounded.
- Supplemental synthetic runtime verification passed Mail → fresh-instance Explain, Important, both exact Ask questions, Outlook-only evidence routing, read-only capabilities and Gmail route isolation.
- Pre-closeout production checks passed: five public assets match current main; Gmail metadata-only preflight returned 200/ok; ten anonymous Gmail/Outlook API probes returned exactly 401 `authentication_required` with `Cache-Control: no-store`.
- CI run 293 log checks found no credential-shaped values; deployment secret scan reported zero matches. Production runtime logs were not independently inspected.
- This closeout changes **PRD.json and PROGRESS.md only**. CI and Netlify deployment for the resulting closeout commit are verified after publishing and reported in the session; the pre-closeout identifiers above are not presented as that later commit's evidence.

### Security-invariant check

- Provider credentials and Composio sessions remain server-side; no secret values were accessed.
- Outlook's allowlist remains exactly `OUTLOOK_GET_PROFILE`, `OUTLOOK_LIST_MESSAGES`, `OUTLOOK_GET_MESSAGE` and `OUTLOOK_LIST_MAIL_FOLDERS`.
- No Outlook send, create-message, update or delete tool was enabled; provider draft/send capabilities remain false.
- Message reads remain bounded to at most 20 per Composio call; no default full-mailbox or attachment-content ingestion.
- Provider choice and Explain locators are not persisted in localStorage/sessionStorage.
- Gmail's shared exact-content approval service remains unchanged. Edits invalidate approval; approvals expire, are single-use and duplicate-protected; ambiguous sends are not blindly retried.
- Grounding, provider isolation, secret-scan, security and approval tests passed.

### Remaining execution path

1. **COMPOSIO-05B:** discover exact minimum Outlook write-tool schemas, explicitly allowlist and synthetically test them, then reuse the existing shared approval service and complete production iPhone approved-reply UAT.
2. **LA-10-01:** final PWA/reminders/people release UAT and closeout.

## COMPOSIO-05A Outlook / Microsoft 365

Status: **PASSED — implementation, prior live read-only tool proof and owner-confirmed production iPhone UAT.**

- Outlook reuses the existing provider-neutral `EmailProvider` and `MailIntelligence` architecture and existing Composio Platform project/session model.
- Prior live proof retrieved the Microsoft profile, bounded Inbox query, folder counts, and selected Sent Items metadata/full message without modifying mailbox state.
- The earlier iPhone UAT proved connection, Connected state, provider switching, Gmail coexistence and real Mail listing but initially failed Explain.
- Root cause: long Microsoft IDs were hashed into bounded internal IDs with a reverse lookup held only in one provider instance. Netlify could create a fresh instance for Explain.
- Fix: retain the original opaque Microsoft ID as the selected-message Explain locator, while the normal bounded internal ID contract remains unchanged. CI run 291 passed the deployed application fix `61c9d1c2...`; PWA cache is `v10`.
- The owner confirmed the final post-fix iPhone Explain / Important / both Ask questions / Outlook evidence / read-only UI / Gmail switch-back checklist with `Pass` on 2026-10-01 at 13:21 AWST.
- `PRD.json` now records `passes=true`; COMPOSIO-05B is the next eligible story. No 05B implementation or Outlook write-tool enablement occurred.


## COMPOSIO-04C audit trail and sent history

Status: **PASSED in production by live iPhone UAT.**

- Reply workflow transitions now write append-only sanitized audit events to the existing Netlify Blobs reply store.
- Actor identity is injected from the authenticated Life Agent session and is never accepted from browser payloads.
- Approval events record exact content hash, actor and approval timestamp.
- Successful sends record provider message ID and provider thread ID.
- Failed and ambiguous attempts are recorded explicitly and do not appear in successful Sent history.
- Public audit/history responses exclude reply bodies, recipient addresses, provider credentials, Composio sessions, OAuth tokens, API keys, client secrets, approval permits and idempotency keys.
- Mail now exposes Sent history and Audit trail panels with bounded read-only endpoints and manual refresh.
- CI run `247` at `4655a66828c0826f71fff1dc5fbfcd08e34495aa` passed the full test suite.
- The ledger is forward-only from COMPOSIO-04C deployment. The earlier COMPOSIO-04B live send is not backfilled because those audit fields did not exist at the time.
- Final live UAT evidence: Sent history showed approver, content hash, provider message/thread IDs, approval ID and timestamp; Audit trail showed Reply prepared → Review requested → Approval granted → Send started → Send succeeded with the same approved content hash.

## COMPOSIO-04A / 04B Gmail intelligence and approved replies

**COMPOSIO-04A — PASSED by live iPhone UAT.**

- Ask correctly answered `What needs my attention?`, `Do I have any invoices due?`, and `How much do I need to pay?` from live Gmail evidence.
- The Perth Tradie Finder test message produced the expected `$125` and `2 October` facts.
- Explain displayed sender, action, date, amount, finance classification and source-email evidence.
- No Gmail write was executed during 04A.
- Follow-up quality fix filters unrelated payment-search evidence and prefers action/date/payment reasons over unread-only wording.

**COMPOSIO-04B — PASSED by live iPhone send UAT.**

- A selected message can prepare a server-side reply draft without creating or modifying Gmail content.
- Draft body can be edited before review.
- Review locks the exact saved content; choosing Edit invalidates the active approval after save.
- Explicit approval is bound to the exact recipient/body/thread hash and does not send.
- A separate `Send approved reply` action is required, with an additional browser confirmation.
- Only after approval does the Gmail provider call Composio `GMAIL_CREATE_EMAIL_DRAFT` followed by `GMAIL_SEND_DRAFT`.
- Successful send state is idempotent; ambiguous outcomes fail closed and are not auto-retried.
- Reply workflow records persist in Netlify Blobs; approval signing material is derived server-side and never exposed to the browser.
- Full CI is green. Live iPhone UAT then completed the full draft → edit → review → explicit approval → send flow, and the recipient confirmed receipt.

## COMPOSIO-03 Netlify activation

Status: **PASSED in production.**

Verified/executed:
- Existing Netlify site `vbs-life-agent` / site ID `55d73872-b541-44eb-bdb9-45176235ab7d` is under the VBS Netlify account and remains the production target.
- Production `COMPOSIO_USER_ID` was added to Netlify with functions/runtime scope using the VBS Gmail identity.
- Netlify production has `COMPOSIO_API_KEY` configured as a secret and `COMPOSIO_USER_ID` in functions/runtime scope.
- The production Platform project/user boundary is now configured and verified by the production-only Composio gate.
- COMPOSIO-03 was merged to `main` and Netlify production deploy `6abc060ee0b4ac19513a3646` reached `ready`. One `pilot` function is deployed and the deploy secret scan reported zero matches across 2,831 files.

Production evidence:
- Production-only Composio gate passed during the Netlify build; a bad API key, missing session, wrong Gmail connection or mismatched Gmail profile would have failed the deploy.
- Netlify deploy `6abc060ee0b4ac19513a3646` is `ready` on the existing site.
- One `pilot` server function is deployed at `/api/pilot/*`.
- Netlify secret scanning found zero secret matches across 2,831 files.
- Gmail write tools remain disabled.

Remaining product gate: final user-facing iPhone functional UAT under LA-10.

## COMPOSIO-02 bounded Gmail read/search

Status: **PASSED in implementation/CI; production activation is a separate deployment configuration gate.**

Built on branch `feature/composio-02-bounded-gmail-read`:

- Added a server-side `ComposioGmailTransport` behind the existing provider-neutral `GmailEmailProvider` boundary.
- Restricted the Composio session tool allowlist to `GMAIL_GET_PROFILE`, `GMAIL_FETCH_EMAILS` and `GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID` only.
- Bounded Composio search pages to at most 20 messages, with `ids_only=true`, `include_payload=false`, `verbose=false`, spam/trash excluded and opaque pagination preserved.
- Hydrates metadata only for selected message IDs and explicitly discards Composio preview-body fields and non-essential infrastructure headers before normalization.
- Hydrates body text only when the existing provider-neutral Ask, Important or Explain flows request a selected message; attachment content is never downloaded.
- Netlify can opt into the Composio provider mode only when server-side Composio configuration exists. Without it, the current sealed-refresh-token Gmail path remains unchanged.
- No Gmail send, delete, label-modification or other write tool was added.

Verification:

- Hosted Composio account alias `life-agent-pilot` — ACTIVE for the VBS Gmail account.
- `GMAIL_GET_PROFILE` — PASS; profile returned 79 messages and 48 threads.
- `GMAIL_FETCH_EMAILS` — PASS with `max_results=2`, `ids_only=true`, no spam/trash and a bounded query.
- Selected-message metadata hydration — PASS.
- Selected-message full hydration shape check — PASS for one message; no attachment content fetched.
- GitHub Actions run `36606408224` / run 122 at `a9fd4c2381013d9b9d07923ac197cffb6299460d` — PASS; full `npm test` suite passed.

Production activation still requires the existing Netlify server to receive its own `COMPOSIO_API_KEY` and a valid `COMPOSIO_USER_ID` or `COMPOSIO_SESSION_ID` binding. No secret value is stored in GitHub.


## Current checkpoint

- Product: VBS Life Agent
- Commercial readiness: 30% (unchanged pending completed production Gmail connection and final UAT)
- Portfolio state: Active Sprint
- Current pilot: one Gmail account; mailbox API remains session-gated. COMPOSIO-02 now provides a CI-passed Composio-backed Gmail read/search path on a feature branch, while production Netlify activation still requires server-side Composio credentials/binding
- Repository checkpoint: LA-05-03 application commit `58545b74e766f328fd7b21459ee484def0753ba6` adds Connect/Disconnect Gmail, state and PKCE validation, sealed durable credentials, durable revocable sessions and owner-account matching while preserving the provider-neutral runtime
- Current directed story: COMPOSIO-05A — Outlook / Microsoft 365 connect + bounded read/search — implementation/live-tool proof passed; production iPhone UAT pending
- Feature implementation: LA-01-01 through LA-05-02, including LA-03-02, plus LA-08-01 and LA-09-01 passed; LA-05-03 is current; LA-10-01 remains blocked behind it; LA-06-01 and LA-07-01 remain deferred
- Deployment state: Netlify production deploy `6abbbf6f3c6271160943e2dc` is ready from LA-05-03 application commit `58545b74e766f328fd7b21459ee484def0753ba6`; one function was deployed and the deployment secret scan reported zero matches across 2,865 files
- Production verification: LA-03-02 API containment PASSED. LA-05-03 OAuth start and sealed-credential migration are verified in production; exact callback acceptance, owner consent and authenticated Status/Mail/Important/Ask checks remain pending
- Provider live tests: direct Gmail read/search and controlled send have prior bounded live evidence; Composio additionally passed live profile, bounded IDs-only search, metadata hydration and one selected full-message shape check; Outlook and IMAP/Yahoo remain deferred

## LA-05-03 Gmail OAuth implementation

Built in the current checkpoint:

- An explicit Connect Gmail action and a session-authenticated Disconnect Gmail action in the Mail screen.
- Server-side OAuth start and callback routes using a signed HttpOnly state cookie, single active encrypted state record, ten-minute expiry and PKCE S256.
- A fixed HTTPS callback URI and Google authorization endpoint; the browser never receives a client secret, access token or refresh token.
- Exact `gmail.readonly` acceptance with incremental authorization disabled for this private read-only connection.
- Pilot-owner matching by a sealed hash of the existing dedicated Gmail profile; a different Google account cannot replace the pilot credential.
- AES-256-GCM sealed Gmail refresh-token persistence in a durable site-scoped record store.
- Opaque signed session cookies backed by durable expiring and revocable server-side records.
- Disconnect deletes the active Gmail credential and session while retaining only the non-reversible owner fingerprint and leaving IndexedDB reminders/people unchanged.
- Synthetic coverage for successful connection, replay rejection, account mismatch, sealed storage, session issuance and disconnect.

Verification:

- `npm test` — PASS.
- `npm run build` — PASS.
- `npx netlify-cli functions:build --src netlify/functions --functions .netlify/functions` — PASS.
- Secret scan — PASS; only synthetic test values are present.
- GitHub Actions run `36575995359` — PASS.
- Netlify deploy `6abbbf6f3c6271160943e2dc` — READY; one function; zero secret-scan matches.
- Anonymous production status — exactly `401 authentication_required` with `Cache-Control: no-store`.
- Production OAuth start — `302` to Google's authorization endpoint with signed HttpOnly/Secure/SameSite=Lax state, PKCE S256 and exact `gmail.readonly` scope; no token or client secret was exposed.
- Post-migration redeploy — PASS after removing `GMAIL_REFRESH_TOKEN` from the deployment environment; OAuth start continued from the sealed owner anchor.

LA-05-03 remains `passes=false` until the exact production callback URI is accepted by the existing Google OAuth client, the owner completes consent, and authenticated bounded Status, Mail, Important and Ask retrieval is verified on the existing Netlify site.

## LA-03-02 mailbox API containment

The production mailbox boundary now:

- Requires an authenticated server-side session before route dispatch or provider construction.
- Returns a safe `401 authentication_required` response with `Cache-Control: no-store` when the session is absent, invalid or unavailable.
- Uses the existing opaque signed `vbs_session` cookie and server-side `SessionStore`; the Netlify function reads `SESSION_SECRET` only from the deployment environment.
- Fails closed when `SESSION_SECRET` is absent or invalid.
- Covers Status, Mail, Important, Ask and Explain with synthetic denial tests that assert no provider method is reached.
- Preserves bounded authenticated behavior and adds no provider-specific application branch or outbound send path.

Verification evidence:

- GitHub Actions run `36571899454` passed the full `npm test` suite.
- A reconstructed exact source snapshot also passed `npm test` and `npm run build` before upload.
- Netlify deploy `6abbb80ab7a03141b53fecf1` is `ready`, includes one `pilot` function at `/api/pilot/*`, and reported no secret-scan matches.
- Anonymous production probes for Status, Mail, Important, Ask and Explain each returned exactly `401 authentication_required`; the Status response also carried `Cache-Control: no-store`.

OAuth-backed session creation is deliberately not part of LA-03-02. LA-05-03 must issue the owner session after validated OAuth state/PKCE and server-side token exchange.

## LA-10-01 UAT finding

The owner tested the installed iPhone PWA and supplied screenshots. The evidence shows:

- Home Screen installation/standalone launch works.
- Navigation between Ask, Important, Mail, Reminders and People works.
- The deployed Ask screen still returned shell text rather than live grounded Gmail results.
- Important showed static pilot examples rather than live bounded Gmail evidence.
- Mail showed static provider status and no live mailbox list.
- The owner reported that interactions did not work beyond changing screens.
- Reminders and People therefore did not receive a passing persistence/functionality result.

This UAT is recorded as **failed**, not partially passed.

## Functional correction built

Main commit: `bab305a5b073a5bfc4ef41625911fe24298d60ab`

The correction:

- Adds a same-origin Netlify server function route at `/api/pilot/*`.
- Reuses the existing provider-neutral `GmailEmailProvider` and `MailIntelligence` modules rather than building a Gmail-specific application.
- Adds live Status, Ask, Important, Mail and Explain routes with bounded retrieval.
- Keeps Gmail credentials server-side; the browser receives no OAuth tokens or client secrets.
- Makes the UI report `Connected`, `Setup required` or safe provider errors instead of pretending Gmail is live.
- Reworks iPhone IndexedDB operations for Reminders and People and adds visible Saving/Saved/error feedback.
- Advances the service-worker cache and excludes all `/api/` responses from caching.
- Uses network-first shell updates to reduce stale installed-PWA behaviour.
- Restricts Netlify static publishing to generated `dist` assets, preventing server modules and repository files from being served as public static assets.
- Adds `pilot:api:test` and updates shell/security/pilot checks for the same-origin server boundary.

## Verification

GitHub Actions run `36504129196` on corrected `main`:

- `npm test` — PASS
- Secret scan — PASS
- Shell contract — PASS
- Security boundary tests — PASS
- Provider contract tests — PASS
- Grounding tests — PASS
- Approval tests — PASS
- Pilot API tests — PASS
- Pilot check — PASS

No real mailbox fixtures, tokens, passwords or user screenshot contents were committed.

## Security-invariant check for LA-10-01

- Provider credentials remain server-side.
- Browser code contains no Gmail token, refresh token, client secret or direct Gmail API URL.
- Client calls only the same-origin `/api/pilot` server route.
- Mail retrieval remains bounded.
- Attachment content is not fetched by the pilot API.
- Service worker does not cache API responses.
- Reminders and People remain local-only IndexedDB data.
- Gmail outbound remains behind the existing shared approval service; no new send path was added.
- Provider-neutral architecture remains intact.
- Static hosting is restricted to public PWA build assets.

## Remaining blockers

1. The owner must open Mail, choose Connect Gmail and complete the Google consent screen with the dedicated pilot Gmail account; this will also prove whether the existing client accepts `https://vbs-life-agent.netlify.app/api/pilot/oauth/callback`.
2. Verify authenticated `/api/pilot/status`, Mail, Important and Ask with bounded live evidence and no mailbox content in logs or artefacts.
3. LA-10 final iPhone UAT must not be repeated until LA-05-03 is marked passed.

## Next action

On `https://vbs-life-agent.netlify.app/#mail`, choose **Connect Gmail**, select the dedicated pilot Gmail account and approve the read-only scope. Then verify authenticated bounded Status/Mail/Important/Ask retrieval, mark LA-05-03 passed and stop; LA-10 iPhone UAT is the following story.


## Change log

| Date | Change | Evidence |
|---|---|---|
| 2026-09-28 | Reconciled Life Agent as provider-neutral product | Repository governing files |
| 2026-09-28 | Built LA-02-01 mobile Life Agent shell | `npm test` and `npm run build` passed |
| 2026-09-28 | Built LA-03-01 server-side session and credential boundary | `npm test` and `npm run security:test` passed |
| 2026-09-28 | Built LA-04-01 normalized EmailProvider contract and fake adapter | `npm test` and `npm run provider:test` passed |
| 2026-09-28 | Passed LA-05-01 Gmail read/search live smoke gate | `npm run live:gmail` and `npm test` passed |
| 2026-09-29 | Consolidated current pilot to one Gmail account | LA-05-02; provider-neutral expansion paths retained |
| 2026-09-29 | Built and passed LA-08-01 grounded mail intelligence and chat | Grounding tests passed |
| 2026-09-29 | Passed LA-09-01 controlled Gmail send gate | Explicit approval + successful live send through shared approval service |
| 2026-09-29 | Initial LA-10 iPhone UAT failed | Navigation worked; functional actions were still shell/static |
| 2026-09-29 | Built LA-10 functional correction | Main commit `bab305a5...`; CI run `36504129196` passed full functional/security suite |
| 2026-09-29 | Corrected configured-provider account ID and added regression coverage | `npm test`, `npm run pilot:check` and `npm run build` passed |
| 2026-09-29 | Reconciled the production blocker to missing product-level Gmail OAuth connection flow | Source inspection at main `509f959...`: OAuth helpers exist, but UI/start/callback/sealed account-connection path is not wired; LA-05-03 is now current |
| 2026-09-29 | Protected the production mailbox API | LA-03-02 application commit `02fe437...`; CI run `36571899454` passed; Netlify deploy `6abbb80...` ready; all five anonymous production probes returned `401 authentication_required` |
| 2026-09-29 | Built the LA-05-03 Gmail OAuth/session path locally | Connect/Disconnect UI, state + PKCE, sealed durable refresh token, durable session, owner matching and disconnect coverage; production consent still pending |
| 2026-09-29 | Merged and deployed the LA-05-03 production OAuth checkpoint | Application commit `58545b74...`; CI run `36575995359` passed; Netlify deploy `6abbbf6...` ready with zero secret-scan matches; plaintext refresh-token environment variable removed after sealed-vault migration; owner consent still pending |
| 2026-09-30 | Built COMPOSIO-02 bounded Gmail read/search path | Branch `feature/composio-02-bounded-gmail-read`; CI run `36606408224` passed; hosted Composio profile/search/hydration proof passed; production Netlify Composio credential binding remains separate |

- Netlify parse failure reproduced from owner log: invalid TOML caused by literal `\\n` characters in `netlify.toml`.
- Fixed `netlify.toml` with real line breaks on commit `cc1e9222fdccb3d32eba8a161c3d6e9bd868f278`.
- GitHub Actions run `36507820978` passed `npm test` after the TOML fix.

- Netlify corrected deploy verified ready: `6abb146f000fbef8c04aa917` at `https://vbs-life-agent.netlify.app`, commit `4a5265eff835e3d7aff9f402f3a5516a6e7956cd`.
- Netlify reports one deployed `pilot` server function with route `/api/pilot/*`.
- Netlify deployment secret scan reported no matches.
- Airtable's current Gmail integration record states the Google OAuth client ID, secret and a secret production Gmail refresh token are configured in Netlify. This does not constitute a passed product connection: the in-app OAuth journey and live bounded mailbox retrieval remain unverified.
