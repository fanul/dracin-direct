# StardustTV — completed catalog crawl integration

## Verified result

- Official first-party only.
- Crawled **397 unique titles** from the complete finite set of currently exposed locale landing shelves.
- Identity/dedupe key: final numeric video ID from canonical `/episodes/...-{vid}` path.
- Live chain passed: **list → detail → 60 episodes → playback → HLS media**; bounded media request returned HTTP 206 and a valid `#EXTM3U` prefix.
- No credentials, guessed IDs, aggregators, or full media URLs were used or retained.

This is complete coverage of the currently exposed SSR locale shelves, not a claim about StardustTV's historical database. Shelves rotate, so the count can change on later crawls.

## Catalog routes

Fetch each route once:

```ts
const routes = [
  '/', '/ja/', '/ko/', '/id/', '/es/', '/pt/', '/ar/',
  '/fr/', '/de/', '/th/', '/zh-Hant/', '/tr/', '/vi/', '/ru/',
];
```

Do not add `/en/`; English is served by `/` and `/en/` is not a distinct catalog surface.

## Minimal integration

1. Replace the current single `/videos` fetch with the 14-route finite crawl above.
2. Reuse the existing HTML anchor extraction and `decodeNuxt()` implementation.
3. Extract only canonical anchors matching localized or default `/episodes/...-{decimal vid}` paths.
4. Decode HTML entities and resolve relative paths against `https://www.stardusttv.net`.
5. Parse the final decimal path component as the stable video ID.
6. Dedupe globally by video ID. Preserve the first canonical path; replace an empty cover only when a duplicate provides a non-empty cover.
7. Use bounded concurrency and retry transient failures only. Treat HTTP 403 as throttling; do not bypass it.

```ts
// ponytail: one finite request per exposed locale (14 max); add routes only when first-party navigation exposes them.
```

## Detail, episodes, and playback

For a retained canonical path:

1. Fetch its SSR page.
2. Decode `script#__NUXT_DATA__` with the existing reference-array decoder.
3. Read `data['episodes-data-' + vid]`.
4. Map title, cover, synopsis, and labels from `video_info`.
5. Map episodes from `list`, using actual episode `id` rather than array index where possible.
6. Use a non-empty episode `filepath` for playback.
7. Validate with a small Range request; require HTTP 200/206, non-empty bytes, and `#EXTM3U` or an expected media content type.

Never log complete `filepath` values or query parameters.

## Focused test

Mock two locale pages containing duplicate video ID `A` and unique IDs `B` and `C`. Assert:

- exactly the configured finite routes are fetched;
- IDs become `[A, B, C]`;
- duplicate `A` is emitted once;
- the first canonical path remains;
- a later non-empty cover can fill an empty cover;
- no guessed pages or IDs are requested.

## Explicitly excluded

Bundles expose signed/encrypted `/api/video/*` endpoints and ranking routes, but direct unsigned calls fail. Do not reproduce signing material or manufacture visitor credentials. Expand beyond the 14 routes only when public first-party navigation exposes another finite catalog surface.
