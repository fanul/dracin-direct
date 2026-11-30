# FlickReels — completed catalog crawl integration

## Verified result

- Official first-party API only: `https://apiweb.flickreels.net`.
- API-declared total: **2,251** English titles.
- Rows fetched: **2,251** across **76 pages** (`page_size=30`).
- Unique `playlet_id` values: **2,251**; duplicates: **0**.
- Live chain passed: **list → detail → episode → playback → HLS media**; media returned HTTP 200 and a valid manifest.
- No aggregators, brute-force IDs, credentials, or full signed media URLs were used or retained.

## Catalog endpoint

```text
POST /web/playlet_category/getPlayletList
Content-Type: application/json
Web-System: pc
```

Body:

```json
{
  "category_id": 0,
  "language_id": 1,
  "page": 1,
  "page_size": 30
}
```

Use the existing first-party request signer from the public Nuxt client. Do not log or duplicate signing constants in diagnostics or documentation.

Expected response fields:

```text
status_code = 1
data.data = playlet[]
data.page_info.total = finite integer
```

## Minimal integration

1. Fetch page 1 and validate HTTP success, `status_code === 1`, an array at `data.data`, and a finite non-negative `page_info.total`.
2. Compute `expectedPages = Math.ceil(total / 30)`.
3. Reject/stop if `expectedPages > 100` or declared titles exceed 3,000.
4. Fetch pages sequentially through `expectedPages`.
5. Dedupe globally by `String(playlet_id)`, preserving the first record unless a later duplicate only fills missing fields.
6. Stop early on an empty page, API failure, or a page contributing zero new IDs.
7. Report both the API-declared total and final unique count; they matched at 2,251 during validation.

```ts
// ponytail: API declares a finite total; cap at 100 pages / 3,000 titles and revisit only when the official catalog exceeds it.
```

Do not crawl categories to enlarge the catalog: `category_id=0` already returned the complete declared English set. Use search only for user-entered queries, never fabricated enumeration keywords.

## Detail and playback

- Detail route: `/episodes-list/{official-slug}-{playlet_id}`
- Playback route: `/playlist/{official-slug}/{playlet_id}/episode-{number}`
- Episode API: `POST /web/playlet/chapterList`
- Playback API: `POST /web/playlet/play`

Prefer the canonical href/slug emitted by the official site. The repository's generic punctuation-to-hyphen slugger can produce 404s: FlickReels removes punctuation such as em dashes and apostrophes without necessarily inserting a separator, then normalizes whitespace to hyphens.

For live proof, decode existing Nuxt detail/playback payloads, select a real chapter, then issue a small bounded media request. Require HTTP success, non-empty bytes, and a valid HLS prefix/content type. Never print a complete media URL.

## Focused test

Mock a declared total spanning three pages, with one duplicate across page boundaries. Assert:

- pages stop at `ceil(total / 30)`;
- the duplicate is emitted once;
- first/richer data is preserved;
- empty or zero-new-ID pages stop crawling;
- the 100-page/3,000-title ceiling is enforced.
