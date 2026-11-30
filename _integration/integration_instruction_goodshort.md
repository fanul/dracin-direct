# GoodShort — completed first-party catalog integration

## Verified result

- Official origin: `https://www.goodshort.com`
- Official catalog API: `POST /hwycreels/genres/search` with JSON `{"pageNo": N, "pageSize": 100}`.
- Live response declared `books.total = 6,396` and honored `books.size = 100`.
- Sequential crawl fetched **6,396 raw rows** across **64 non-empty pages** (63 × 100 plus 96): raw rows reconcile exactly with the declared total (**6,396 = 6,396**).
- Global dedupe by stable `String(bookId)` produced **6,093 unique books** and **303 duplicate rows**.
- Live proof passed: **catalog row → official detail page → official chapter-list page → free episode page → signed HLS manifest → bounded media bytes**.
- Probe evidence: selected catalog `bookId` `31001002357`; chapter `12571808` was explicitly free (`price = 0`); manifest HTTP 200 (valid `#EXTM3U`, 737 bytes); ranged media request HTTP 206 (`video/MP2T`, 65,536 bytes).
- No login, aggregator, guessed ID, paid playback, or signature disclosure was used.

The declared total is a raw-row count, not a uniqueness guarantee. Preserve both diagnostics: `raw = 6396`, `unique = 6093`, `duplicates = 303`, `pages = 64`. Because a live offset catalog can move while crawling, do not assert that `unique === total`; assert that the sequential raw-row count reaches the response's stable declared total and report dedupe separately.

## Catalog integration

1. POST page 1 with `pageNo: 1` and `pageSize: 100`.
2. Validate `status === 0`, `success === true`, and `data.books.records` is an array.
3. Capture `data.books.total`; require it to remain unchanged throughout that crawl. Honor the returned `books.size` if the server changes it.
4. Fetch page numbers sequentially. Append every returned row before deduplication.
5. Stop when `records` is empty or raw fetched rows reach the declared total. Reject overshoot or an early empty page as an incomplete/inconsistent snapshot; retry the whole crawl rather than guessing IDs.
6. Require every retained row to have a non-empty `bookId`. Dedupe globally by `String(bookId)`, preserving the first richer record and filling only missing fields from duplicates.
7. Keep the raw/unique/duplicate/page counters as crawl telemetry. Do not persist signed media URLs.

```ts
// ponytail: sequential pages make total reconciliation deterministic; add bounded concurrency only if measured crawl time requires it.
```

Useful first-party row fields include `bookId`, `bookName`, `bookResourceUrl`, `cover`, `introduction`, `chapterCount`, `defaultChapterId`, `defaultChapterName`, `chapterResourceUrl`, `genreList`, `tagsList`, `language`, and `writeStatus`.

## Detail, chapters, and playback

Build routes only from identifiers and resource slugs returned by the catalog/API or official HTML:

```text
Detail:       /drama/{bookResourceUrl}
Chapter list: /episodes/{bookResourceUrl}
Episode:      /episode/{bookResourceUrl}/{chapterResourceUrl}
```

The verified example used catalog-emitted `bookResourceUrl = born-in-dust-crowned-by-power-31001002357` and `chapterResourceUrl = 001-12571808`. The official chapter-list HTML exposed episode links and lock state; episodes 1–6 were shown free and later episodes locked. Select only a chapter explicitly marked free (`price === 0` and no lock marker).

On the official episode page, parse the server-rendered state and read `BookRead.chapterInfo` (or the matching entry in `chapterList`). Require the chapter ID and book ID to match the selected official links, require `price === 0`, and resolve `m3u8Path` just in time. Fetch a bounded HLS manifest, require HTTP 200 and `#EXTM3U`, then resolve one manifest-emitted media URI and request a bounded byte range. Accept HTTP 206 (or a bounded HTTP 200 response) only when non-empty media bytes are returned.

Treat the complete `m3u8Path`, query parameters, segment URLs, cookies, and signing material as secrets: never log, cache, store, return in diagnostics, or include them in fixtures/documentation. Record only redacted facts such as host, status, content type, byte count, and whether a signed query was present.

## Focused runnable check

Mock page 1 with IDs `A,B`, page 2 with duplicate `B` plus `C`, and page 3 empty. Assert raw `4`, unique `[A,B,C]`, duplicates `1`, exactly three sequential requests, first/richer `B` retained, and no guessed IDs. Separately fixture an official free episode state and assert that locked or positive-price chapters are rejected before any manifest request and that media reads are byte-bounded.

## Boundary

Counts are a point-in-time diagnostic for the live catalog. Retry from page 1 if `total` changes, pagination ends early, validation fails, or rows overshoot the declared total. Do not compensate with ID enumeration, aggregators, locked chapters, paid playback, expired signatures, or stored playback URLs.
