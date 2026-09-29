# Progress

## Current checkpoint

- Product: VBS Life Agent
- Commercial readiness: 30% (prior checkpoint; not recalculated in LA-10-01)
- Portfolio state: Active Sprint
- Current pilot: one connected Gmail account
- Repository checkpoint: LA-10-01 functional correction and Netlify TOML fix are built on `main` and CI-tested; production still serves the older deploy
- Current eligible story: none; LA-10-01 remains blocked until the corrected main commit is deployed, server-side Gmail read credentials are configured, and iPhone UAT is repeated
- Feature implementation: LA-01-01 through LA-05-02, LA-08-01 and LA-09-01 passed; LA-10-01 remains open after failed iPhone UAT; LA-06-01 and LA-07-01 remain deferred
- Deployment state: corrected production build is live on Netlify at commit `4a5265eff835e3d7aff9f402f3a5516a6e7956cd`
- Production verification: corrected build/function deployment verified; live Gmail connection and repeat iPhone UAT pending
- Provider live tests: Gmail read/search previously passed; Gmail controlled send passed; Outlook and IMAP/Yahoo remain deferred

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

1. Corrected production deploy is now ready: deploy `6abb146f000fbef8c04aa917`, branch `main`, commit `4a5265eff835e3d7aff9f402f3a5516a6e7956cd`, with one deployed `pilot` server function at `/api/pilot/*`.
2. Netlify environment-variable audit confirms there are currently zero project environment variables. For persistent live Gmail read access, configure:
   - `GOOGLE_CLIENT_ID`
   - `GOOGLE_CLIENT_SECRET`
   - `GMAIL_REFRESH_TOKEN`
   - optional `GMAIL_TEST_ACCOUNT_LABEL`
   A short-lived `GMAIL_LIVE_ACCESS_TOKEN` is supported only as a temporary fallback.
3. Repeat iPhone UAT after deployment and server configuration.

## Next action

Trigger a production deploy of the existing `vbs-life-agent` Netlify project from the current `main` branch. Do not create another site. After the corrected build is live, configure the Gmail server variables in Netlify without putting secret values in chat or Git, then repeat iPhone functional UAT.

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

- Netlify parse failure reproduced from owner log: invalid TOML caused by literal `\\n` characters in `netlify.toml`.
- Fixed `netlify.toml` with real line breaks on commit `cc1e9222fdccb3d32eba8a161c3d6e9bd868f278`.
- GitHub Actions run `36507820978` passed `npm test` after the TOML fix.

- Netlify corrected deploy verified ready: `6abb146f000fbef8c04aa917` at `https://vbs-life-agent.netlify.app`, commit `4a5265eff835e3d7aff9f402f3a5516a6e7956cd`.
- Netlify reports one deployed `pilot` server function with route `/api/pilot/*`.
- Netlify deployment secret scan reported no matches.
- Netlify environment-variable audit returned an empty set; Gmail production runtime is therefore not yet configured.
