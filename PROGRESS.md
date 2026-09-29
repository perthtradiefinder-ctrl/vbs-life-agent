# Progress

## Current checkpoint

- Product: VBS Life Agent
- Commercial readiness: 30% (unchanged pending completed production Gmail connection and final UAT)
- Portfolio state: Active Sprint
- Current pilot: one Gmail account; mailbox API is session-gated, but account connection and session issuance are not yet production-verified
- Repository checkpoint: application-code commit `02fe437af34797f9db79f1bdef4f04179616a353` adds the LA-03-02 fail-closed session gate in front of every `/api/pilot/*` route; Gmail OAuth helper primitives exist, but the product-level connection and session-issuance journey is not wired
- Current eligible story: LA-05-03 — complete production Gmail OAuth connection flow and issue the authenticated owner session
- Feature implementation: LA-01-01 through LA-05-02, including LA-03-02, plus LA-08-01 and LA-09-01 passed; LA-05-03 is current; LA-10-01 remains blocked behind it; LA-06-01 and LA-07-01 remain deferred
- Deployment state: Netlify production deploy `6abbb80ab7a03141b53fecf1` is ready from the reconstructed private-source snapshot at application-code commit `02fe437af34797f9db79f1bdef4f04179616a353`; deployment secret scan reported no matches
- Production verification: LA-03-02 API containment PASSED. Anonymous Status, Mail, Important, Ask and Explain probes each returned exactly `401 authentication_required`. Product connection/UAT remains NOT PASSED because OAuth-backed session issuance and the in-app Gmail connection journey are not yet implemented
- Provider live tests: Gmail read/search and controlled send have prior bounded live evidence; Outlook and IMAP/Yahoo remain deferred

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

1. The product has no explicit **Connect Gmail** action in the Mail UI and therefore cannot yet issue the authenticated owner session required by the mailbox API.
2. The pilot API has no production OAuth start route that creates/validates state and PKCE before redirecting to Google consent.
3. The pilot API has no callback route that validates state, exchanges the code server-side and stores the refresh token through the existing sealed credential boundary.
4. Airtable records the Google client ID, client secret and a secret production Gmail refresh token as configured in Netlify, so a missing secret is no longer the portfolio blocker; the working product connection path and live retrieval still require verification.
5. LA-10 final iPhone UAT must not be repeated until LA-05-03 reports Gmail `connected` and bounded Mail/Important/Ask retrieval works from the deployed product.

## Next action

Implement **LA-05-03** in the existing `perthtradiefinder-ctrl/vbs-life-agent` repository and existing Netlify site: Connect Gmail UI → server-side OAuth start/state/PKCE → Google consent → callback/code exchange → sealed server-side refresh-token storage → issue the authenticated owner session → `/api/pilot/status` connected → bounded live Mail/Important/Ask retrieval. Then repeat the iPhone LA-10 critical-path UAT. Do not create another site and do not put token values in Git, Airtable or client code.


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

- Netlify parse failure reproduced from owner log: invalid TOML caused by literal `\\n` characters in `netlify.toml`.
- Fixed `netlify.toml` with real line breaks on commit `cc1e9222fdccb3d32eba8a161c3d6e9bd868f278`.
- GitHub Actions run `36507820978` passed `npm test` after the TOML fix.

- Netlify corrected deploy verified ready: `6abb146f000fbef8c04aa917` at `https://vbs-life-agent.netlify.app`, commit `4a5265eff835e3d7aff9f402f3a5516a6e7956cd`.
- Netlify reports one deployed `pilot` server function with route `/api/pilot/*`.
- Netlify deployment secret scan reported no matches.
- Airtable's current Gmail integration record states the Google OAuth client ID, secret and a secret production Gmail refresh token are configured in Netlify. This does not constitute a passed product connection: the in-app OAuth journey and live bounded mailbox retrieval remain unverified.

