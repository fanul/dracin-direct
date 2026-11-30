# Complete Direct Provider Chains Implementation Plan

> **For Hermes:** Execute phase-by-phase with isolated subagents; verify every claimed provider through live first-party media before integration.

**Goal:** Complete the remaining provider chains from official bootstrap/session through catalog, detail, episodes, playback contract, manifest, and decoded media, then integrate only reproducible direct providers into Dracin.

**Architecture:** Each provider gets a small acquisition adapter that owns its official guest/session bootstrap and refresh. Browser capture or APK analysis is discovery evidence only; production must regenerate its own session/ticket unless the provider officially requires browser-side playback. No Anichin, Sansekai, Captain, copied expiring media URL, payment bypass, WAF bypass, forged attestation, or server-side DRM key extraction.

**Tech Stack:** TypeScript/Next.js, Node `fetch`/`crypto`, Vitest, official web hydration/bundles, authorized browser DevTools, APK static/runtime analysis, ffprobe, Portainer API deployment.

---

## Definition of complete

A provider is complete only when a clean run proves:

```text
fresh bootstrap/session
→ catalog
→ detail
→ episode list
→ playback ticket/signed URL
→ HLS/MP4
→ media bytes
→ ffprobe/decode
```

Required gates:

- No aggregator runtime.
- No copied browser session or hard-coded expiring URL.
- Guest/free content only unless the user supplies legitimate entitlement.
- Secrets stored under `/config/.hermes_2/secrets/` mode `0600`, never committed/logged.
- Focused regression test, `tsc --noEmit`, `next build`, live verifier.
- Deploy only by immutable image digest through Portainer stack 63.
- Public verification through `https://dracin.dadalum.com`.

## Phase 0: Preserve the verified baseline

**Current production:** DramaBite, StardustTV, FlickReels, StarShort.

**Steps:**
1. Keep Playlet working files untracked until its Node bootstrap passes from empty state.
2. Record current stack compose and immutable digest before each deployment.
3. Run four-provider regression before and after every new adapter.
4. Reject any integration that regresses existing home/detail/playback routes.

## Phase 1: Browser-complete provider — Playlet

**Objective:** Make the Node adapter reproduce browser initialization without copied session state.

**Files:**
- Existing draft: `src/lib/providers/playlet.ts`
- Existing test: `tests/playlet-direct.test.ts`
- Add live verifier: `scripts/verify-playlet-live.mjs`
- Wire only after clean bootstrap passes: home/provider/detail/episodes/playback routes and `src/lib/services/playback.ts`

**Steps:**
1. Capture the official browser sequence from fresh profile: initial cookies/config/storage → `deviceLogin`.
2. Compare decrypted pre-AES login payload field-by-field with Node output, including types, omissions, timestamp, device identifiers, and header case.
3. Reproduce only public static values and locally generated guest/device values; do not copy a browser session.
4. Run with deleted state: Node login → new session → `zoneColumnListNew` → `theaterDetailNew` → `issuePlayTicket` → free media.
5. Verify manifest/segment or MP4 bytes and ffprobe.
6. Add mocked exact-request test and one bounded live verifier.
7. Wire, build, publish, deploy, public verify.

**Acceptance:** Fresh Node process creates its own valid guest session and reaches free media without browser assistance.

## Phase 2: Almost complete providers

### Task 2A: ReelShort

**Objective:** Validate the recovered web signer/decoder independently.

**Steps:**
1. Audit `/tmp/reel_direct_probe.py` and official current JS chunks.
2. Prove canonical signing input, timestamp/device generation, headers, cookies, and response decode stages.
3. Run fresh anonymous session: `webInfo` → book → chapter list → chapter content → free media.
4. Validate three titles and ffprobe.
5. Implement minimal adapter/tests only after the chain is reproducible.

### Task 2B: NetShort

**Objective:** Complete visitor session through playback.

**Steps:**
1. Reproduce official `visitor_login` and persist only renewable guest state.
2. Use known catalog endpoints to obtain live drama IDs.
3. Trace official bundle/HAR for detail, episode list, and playback calls.
4. Verify free media for three titles.
5. Implement guest-session refresh, tests, and live verifier.

### Task 2C: DramaWave

**Objective:** Recover list payload and connect it to known detail/media flow.

**Steps:**
1. Capture official homepage/list POST and request body.
2. Feed list IDs into `/h5-api/drama/view`.
3. Normalize episode records and player request.
4. Validate three titles to media bytes and ffprobe.
5. Implement stateless adapter if no session is required.

## Phase 3: Signer/WAF/encryption blockers

### DramaBox

- Run official browser bootstrap from the same egress host as acquisition.
- Determine whether Akamai requires browser-managed challenge state.
- Prefer an authorized browser acquisition worker only if official server API cannot run directly.
- Do not synthesize challenge cookies or evade Akamai.

### ShortMax

- Obtain ticket and consume media from the same browser/session/IP.
- Test IP, cookie, Referer, User-Agent, and expiry binding separately.
- If browser-bound, return official playback to the browser instead of proxying across IPs.

### iDrama

- Capture authorized app runtime and trace Java/Kotlin interceptor → JNI signer inputs/outputs.
- Determine whether `libnetworksign.so` is reproducible or requires device attestation.
- If device-bound attestation is mandatory, document unsupported server adapter; do not forge attestation.

### PineDrama

- Inspect current official APK/runtime for regional host selection and signer stack.
- Prefer an official web/API route without mobile attestation.
- Do not reproduce private TikTok anti-abuse signatures or forge device integrity.

### Melolo

- Inspect MPD/init segment for CENC scheme, KID/PSSH, and official license flow.
- Implement browser EME playback for legitimately accessible content if supported.
- Never extract/store Widevine content keys or server-decrypt protected media.

## Phase 4: Missing contracts

### GoodShort and MoboReels

1. Download current official APK from Play Store mirror such as APKPure only when package identity/publisher/signature can be verified.
2. Store artifact hash/version/publisher.
3. Trace manifest, shared HTTP client, interceptors, base URL, guest bootstrap, feed, detail, episodes, and player.
4. Capture one authorized free episode runtime.
5. Reproduce with a clean client and validate media.

### FlareFlow and DramaNova

1. Verify current store listing/domain and whether the service is active.
2. Inspect certificate transparency/DNS redirects and latest bundle/APK.
3. If discontinued or feed remains empty, mark discontinued with evidence instead of creating dead code.

### iQIYI and WeTV

1. Narrow scope to specific free short-drama catalog.
2. Trace official anonymous web metadata/player flow.
3. Separate free preview from premium/geo-entitled content.
4. Use browser EME for DRM; no server-side key extraction/decryption.

## Account and temporary-email policy

- Temporary email may be used only where the provider officially permits ordinary signup and email receipt.
- Do not use temporary email to evade account limits, repeated trials, identity verification, region restrictions, payment, bans, or rate limits.
- Prefer guest/free flows first; create no account when unnecessary.
- Never automate CAPTCHA solving or bypass MFA/phone verification.

## Execution order

```text
1. Playlet
2. ReelShort
3. NetShort
4. DramaWave
5. GoodShort
6. MoboReels
7. DramaBox / ShortMax
8. iDrama / PineDrama
9. Melolo / iQIYI / WeTV
10. FlareFlow / DramaNova viability check
```

## Per-provider verification and deployment

1. Focused tests pass.
2. All existing direct-provider regression tests pass.
3. TypeScript lint and production build pass.
4. Live chain reaches media bytes and ffprobe.
5. Commit/push source.
6. Wait for CI success and immutable Docker digest.
7. Backup/read-back Portainer stack 63.
8. Deploy digest via Portainer endpoint 3.
9. Verify LAN API/UI/playback.
10. Verify `https://dracin.dadalum.com` home/provider/detail/episode/playback.
11. Write/read-back result to external Neo4j memory.

## Risks

- Provider frontend/API contracts can change without notice.
- Browser-only WAF and device attestation may make a stable server adapter impossible.
- DRM providers require browser/CDM playback, not server decryption.
- Temporary accounts can violate terms if used to evade controls; keep them to normal authorized signup only.
- Never claim completion from route discovery or CDN reachability alone.
