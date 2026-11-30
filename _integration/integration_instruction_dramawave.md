# DramaWave — completed first-party catalog crawl integration

## Verified result

- Official public web surface: `https://drama-wave.com/`.
- The live home catalog declares **374 titles** and exposes **16 pages**.
- A complete `Next`-link crawl returned **374 cards** and **369 unique drama slugs**: pages 1–15 returned 24 cards each; page 16 returned 14 and no `Next` link.
- The site exposes **17 category pages** (18 navigation links including `All`); category pages use the same `?page=N` navigation.
- Live free chain passed: **list → drama detail → episode 1 watch page → first-party media**. The sampled detail exposed 17 episodes; a bounded `Range: bytes=0-1023` media request returned HTTP 206, 1,024 bytes, `video/mp4`.
- Counts are a live snapshot and may drift. No aggregator, guessed IDs, brute force, account, secret, or full media download was used.

## Catalog integration

1. Request `/` and parse drama cards linking to `/dramas/{slug}`.
2. Follow only the literal `Next` link returned by the current page (currently `?page=N`).
3. Stop when `Next` is absent; also stop on a repeated page URL.
4. Dedupe by normalized drama slug while preserving the first, richer card and filling only missing fields from duplicates.
5. Keep a 100-page safety ceiling.

```ts
// ponytail: 100-page circuit breaker; normal completion follows the site's literal Next link.
```

Do not infer page counts from the displayed total, enumerate slugs, or crawl sitemap video URLs. For a category, start at `/categories/{category-slug}` and apply the identical `Next`-link algorithm. The category slugs exposed by the live home page are:

`romance`, `billionaires-ceos`, `revenge-comebacks`, `werewolves`, `mafia`, `marriage`, `family`, `hidden-identities`, `fantasy-supernatural`, `historical-royal`, `time-travel-rebirth`, `action`, `thriller-suspense`, `workplace`, `comedy`, `sci-fi-apocalypse`, `power-struggles`.

## Detail, episodes, playback, and media

For one collected slug:

1. Request `/dramas/{slug}`.
2. Read episode links matching `/watch/{slug}/{episode}` from the detail page; do not synthesize episode numbers.
3. Select an episode explicitly marked free (the validated public catalog currently marks its cards free).
4. Request that exact watch URL.
5. Read the rendered `<video src>`, `<source src>`, or the page's `VideoObject.contentUrl`; resolve relative URLs against `https://drama-wave.com`.
6. Accept only same-origin `https://drama-wave.com/media/video/...` media URLs.
7. Validate with a small bounded range and the watch-page `Referer`; require HTTP 200/206, non-empty bytes, and a video content type.
8. Never log query strings or download a complete video during health checks.

## Focused test

Mock three list pages: page 1 has `A, B` plus `Next`; page 2 has duplicate `B`, new `C`, plus `Next`; page 3 has `D` and no `Next`. Assert:

- output slugs are `A, B, C, D`;
- only the three literal page URLs are requested;
- the first richer `B` survives;
- crawling stops without requesting page 4;
- detail/watch/media requests are not part of catalog collection.

Then fixture one detail page with two explicit watch links and one watch page with a same-origin media URL. Assert the mapper uses only observed episode/media URLs and rejects cross-origin media.

## Blockers and boundaries

- The current generic `captain.sapimu.au/dramawave` adapter is an aggregator path and is outside this first-party integration; replace it only in a separate implementation change.
- This task was research/instruction only: no provider code or deployment was changed.
- The public website is currently sufficient for free content. If it removes server-rendered cards, episode links, or media URLs, stop rather than adopting undocumented app internals or bypassing access controls.
