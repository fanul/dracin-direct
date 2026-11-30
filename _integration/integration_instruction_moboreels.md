# MoboReels — completed first-party catalog integration

## Verified result

- Official website: `https://www.moboreels.com/`
- Complete default-English SSR catalog crawl: **2,315 unique drama URLs**.
- Pagination: **78 non-empty pages**, 30 cards per full page; page 79 returned no drama links.
- Canonical dedupe key: normalized official `/drama/...` URL (stable numeric series ID remains embedded in it).
- Live proof passed: **catalog → detail → episode → official detail API → signed MP4 playback**.
- No login, aggregator, guessed ID, or app-only entitlement was used.

This count covers the live default-English web catalog, not other languages or app-only inventory.

## Catalog routes

```text
Page 1: https://www.moboreels.com/dramas
Page N: https://www.moboreels.com/dramas/page/{N}
```

## Minimal integration

1. Fetch page 1, then follow the official sequential page pattern.
2. Extract only canonical `/drama/...` links from primary catalog cards.
3. Resolve and normalize URLs against `https://www.moboreels.com`.
4. Dedupe globally by canonical drama URL or its embedded stable series ID.
5. Preserve the first richer card; fill only missing fields from duplicates.
6. Stop on an empty primary list, zero new IDs, HTTP failure, or after 100 pages.
7. The validated crawl stopped naturally after page 78 because page 79 was empty.

```ts
// ponytail: cap the official SSR crawl at 100 pages; raise only if page 100 still contributes new IDs.
```

## Detail, episodes, playback

- Detail/episode API observed: `https://videoapi-hk.cdreader.com/video/h5/series/homeSeriesDetail`
- Subtitle API observed: `https://videoapi-hk.cdreader.com/backend/epis/getSubtitles`
- Episode route: `/episode/{series-slug}-{series-id}-{two-digit-episode}`

Prefer canonical detail/episode URLs emitted by SSR HTML. The official detail page supplies title, synopsis, language, genres, cover, and declared episode count. Episode ranges may be grouped (for example 1–40 and 41–end). Resolve playback just in time from the official episode page/API; signed MP4 URLs are ephemeral and must never be stored or logged.

## Focused test

Mock page 1 with `A,B`, page 2 with duplicate `B,C`, and page 3 empty. Assert `[A,B,C]`, exactly three requests, richer `B` is preserved, and no guessed series IDs are requested.

## Boundary

Do not retain/replay expired signatures or request locked/app-only media. If SSR pagination disappears, stop rather than substitute an aggregator.
