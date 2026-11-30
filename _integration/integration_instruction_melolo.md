# Melolo integration instruction (verified bounded result)

Verified against first-party Melolo pages on 2026-11-30. This is a read-only integration boundary; it does not guess IDs, bypass access controls, persist signed URLs, or treat sitemap lag as playable inventory.

## Result

Full playable-catalog completeness is **not currently provable**.

The official sitemap index exposes one detail sitemap and five episode sitemaps. After separating canonical English paths from locale alternates:

- `movie.xml`: **4,913** unique canonical detail URLs (`/dramas/{slug}`).
- `movieplay.xml` through `movieplay4.xml`: **62,089** unique canonical episode URLs (`/dramas/{slug}/ep{n}`).
- Episode sitemap coverage: **4,908** distinct detail slugs, with **1–108** listed episodes per covered title.
- Deduplication: canonical URL identity is `(slug)` for details and `(slug, episode path segment)` for episodes. Locale-prefixed alternates are translations, not additional titles/episodes.
- No episode-sitemap slug lacks a canonical detail row.
- Exactly five canonical detail rows lack episode-sitemap rows:
  - `doomsday-highway-infinite-fuel-infinite-upgrades`
  - `hurt-my-child-cross-into-hell`
  - `i-married-a-mafia-king-for-a-lie`
  - `love-wasnt-where-i-looked`
  - `sorry-but-mercy-ends-here`

Each of those five detail pages returned HTTP 200 and advertised its own `/ep1` path, but every advertised episode page returned HTTP 404 during verification. Therefore the stable, fully enumerable boundary is **4,913 catalog details**, while the maximum verified episode-page boundary is **62,089 sitemap-listed episode URLs for 4,908 titles**. Do not synthesize episode rows for the five lagging titles.

## Integration contract

1. Fetch `https://melolo.com/sitemap.xml` and select only the first-party sitemap URLs named `movie.xml` and `movieplay{optional-number}.xml`.
2. Parse XML by namespace-aware `<loc>` extraction. Reject non-HTTPS URLs and hosts other than `melolo.com`.
3. Build the canonical catalog only from paths exactly matching `/dramas/{slug}` in `movie.xml`. Ignore locale-prefixed alternates for identity purposes.
4. Build episodes only from paths exactly matching `/dramas/{slug}/ep{positive-integer}` in every episode sitemap named by the current index. Deduplicate by `(slug, episode number)`.
5. Join episodes to details by exact slug. Fail the refresh if an episode slug has no detail row; report detail rows with no episodes as `pending`, not empty series.
6. Fetch detail pages for metadata. Prefer structured page data/JSON-LD for title, description, genre, image, rating, and `numberOfEpisodes`; retain the canonical sitemap URL as source identity.
7. Fetch an episode page only from an episode URL actually listed by the current official episode sitemaps. A page must return HTTP 200 before it is exposed as playable.
8. Media URLs embedded in live episode HTML are ephemeral signed delivery data. Resolve them just in time, keep them in memory only, never log or return them through catalog APIs, and never strip/forge signatures.
9. Before playback, make a bounded byte request using the current page-provided URL and ordinary browser-compatible request context. Accept only an HTTP success carrying media bytes. Treat 401/403/404/5xx as unavailable; do not retry by mutating tokens, guessing paths, or bypassing controls.
10. Refresh from the sitemap index atomically. Record fetch timestamp, sitemap `<lastmod>`, row counts, and content digest. Reject a refresh that unexpectedly drops rows until manually reviewed.

## Minimal acceptance check

A refresh is valid only when all of these hold:

- canonical detail URLs are unique;
- canonical episode URLs and `(slug, episode number)` identities are unique;
- every episode slug joins to one canonical detail;
- every exposed playable episode page returns HTTP 200;
- at least one representative current episode yields permitted media bytes without altering its embedded authorization data;
- signed media values are absent from logs, persisted records, and API responses.

The final media-byte acceptance check did **not** pass in this environment: a fresh known episode page returned HTTP 200 and embedded media candidates, but direct range probes returned HTTP 403 or 500. Keep Melolo integration disabled/fail-closed for playback until that check succeeds through the intended permitted client flow.

## First-party sources

- https://melolo.com/robots.txt
- https://melolo.com/sitemap.xml
- https://melolo.com/sitemap/movie.xml
- https://melolo.com/sitemap/movieplay.xml
- https://melolo.com/sitemap/movieplay1.xml
- https://melolo.com/sitemap/movieplay2.xml
- https://melolo.com/sitemap/movieplay3.xml
- https://melolo.com/sitemap/movieplay4.xml
- https://melolo.com/category
