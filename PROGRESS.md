# Progress

## Current checkpoint

- Product: VBS Life Agent
- Commercial readiness: 30% (prior checkpoint; not recalculated in LA-10-01)
- Portfolio state: Active Sprint
- Current pilot: one connected Gmail account
- Repository checkpoint: LA-10-01 PWA/reminders/people pilot shell is built and CI-tested on main; deployment and iPhone UAT are not yet completed
- Current eligible story: none; LA-10-01 is blocked on an approved HTTPS deployment and manual iPhone critical-path verification
- Feature implementation: LA-01-01 through LA-05-02, LA-08-01 and LA-09-01 passed; LA-10-01 built/tested but not passed; LA-06-01 and LA-07-01 remain deferred
- Deployment state: production deploy ready on Netlify
- Production verification: deployment verified; iPhone UAT pending
- Provider live tests: Gmail read/search passed previously; Gmail outbound controlled send passed; Outlook and IMAP/Yahoo remain deferred

## LA-10-01 evidence

- Added an installable PWA manifest, service worker and Home Screen installation guidance.
- Added offline shell caching without caching provider credentials or mailbox content.
- Added local reminders stored in IndexedDB.
- Added explicit Waiting on tracking and counts.
- Added local People context stored separately from mailbox/provider data.
- Added optional feature-detected voice input with typing fallback.
- Updated the Mail view to show Gmail as the active pilot provider while keeping Outlook/Yahoo/generic paths deferred.
- Added `PILOT_RUNBOOK.md` covering ambiguous-send reconciliation, definite-send failures, disabling outbound, provider rollback, PWA reset and sensitive-data review.
- Updated shell/pilot contracts so the completed Gmail-first pilot state is verified rather than the older disconnected-shell state.
- GitHub Actions run 36500348888: `npm test` passed.
- The `npm test` chain explicitly ran `npm run pilot:check`.
- Pilot check passed installable PWA markers, reminders/people/waiting-on, optional voice, Gmail pilot status and rollback/reconciliation runbook checks.
- Secret scan passed with no credential-shaped values found.
- Read-only Netlify audit found no existing dedicated Life Agent deployment in the authoritative VBS team; no replacement or duplicate site was created.

## Security-invariant check for LA-10-01

- No provider token, password, client secret or mailbox content was added to client code.
- Client-side persistence is limited to user-created reminders and people context in IndexedDB.
- Mailbox/provider credentials remain server-side.
- The PWA service worker caches only static shell assets.
- Provider-neutral architecture remains intact.
- Gmail outbound remains behind the shared approval service.
- Ambiguous sends remain no-auto-resend.
- Real recipient mailbox details were not copied from the user-provided confirmation screenshot into project files.
- The historical LA-09 evidence in PRD was normalized to refer to a confirmed dedicated test recipient rather than storing the real recipient address.

## Remaining blocker

LA-10-01 requires an HTTPS deployment before the installable iPhone PWA can be truthfully verified end to end.

A dedicated Netlify project exists: `vbs-life-agent` (site ID `55d73872-b541-44eb-bdb9-45176235ab7d`). Production deploy `6abb031eaf0cce553816388b` is ready over HTTPS at `https://vbs-life-agent.netlify.app`, from branch `main` commit `f027b008d9e10620a9c2a7f8c945ccc49b7f9e4c`.

The owner approved creation and deployment. The Netlify production deploy is now ready. The only remaining LA-10 gate is manual iPhone Add-to-Home-Screen and critical-path UAT.

After deployment, manual iPhone UAT must confirm:

1. The secure URL opens in Safari.
2. Share → Add to Home Screen installs Life Agent.
3. The installed app opens standalone.
4. Ask, Important, Mail, Reminders and People navigation works.
5. A local reminder persists after closing/reopening the PWA.
6. A Waiting on reminder is counted correctly.
7. A local People record persists after closing/reopening the PWA.
8. No provider credentials are exposed in the client.

## Next action

Run iPhone UAT against `https://vbs-life-agent.netlify.app`: open in Safari, Add to Home Screen, launch standalone, verify all five tabs, add/persist one reminder, verify a Waiting on count, add/persist one person, and confirm no provider credential entry is exposed. If all pass, mark LA-10-01 passed.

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
| 2026-09-29 | Passed LA-09-01 controlled Gmail send gate | Explicit approval + successful `npm run live:send-smoke` through shared approval service |
| 2026-09-29 | Built LA-10-01 PWA/reminders/people pilot shell | CI `npm test` passed including `pilot:check`; blocked on approved HTTPS deployment + iPhone UAT |

- Netlify project created under the authoritative VBS team: `vbs-life-agent` / `55d73872-b541-44eb-bdb9-45176235ab7d`.
- Netlify upload could not complete from this runtime because `netlify-mcp.netlify.app` could not be resolved; no deploy exists yet.

- Netlify production deploy verified ready: deploy `6abb031eaf0cce553816388b`, branch `main`, commit `f027b008d9e10620a9c2a7f8c945ccc49b7f9e4c`, HTTPS alias `https://vbs-life-agent.netlify.app`.
