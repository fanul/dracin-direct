# ReelShort — completed first-party catalog integration

## Verified result

- Official origin: `https://www.reelshort.com`
- Complete currently supported catalog surface: official homepage `__NEXT_DATA__` hydration.
- **128 raw records / 128 unique `book_id` values**: 120 bookshelf entries plus 8 banner-linked books.
- No catalog cursor, next-page, or `has_more` field exists in this response; the document-level `page` field is Next.js route metadata, not catalog pagination.
- Live proof passed: **catalog → canonical episode page → detail/chapter hydration → HLS manifest → media segment**.
- Manifest: HTTP 200, valid HLS; media segment: HTTP 200 and non-empty bytes.

This is complete coverage of ReelShort's currently exposed finite homepage catalog, not a claim about every historical/app-only title.

## Integration

1. Fetch the official homepage with a browser-like User-Agent.
2. Parse `script#__NEXT_DATA__`.
3. Read `props.pageProps.fallback['/api/ms/hall/webInfo']`.
4. Collect books from every `bookShelfList[].books[]` and valid banner `jump_param` book record.
5. Require a non-empty `book_id`; dedupe globally by `String(book_id)`.
6. Preserve the first richer record and only fill missing fields from later duplicates.
7. Do not invent pagination or enumerate IDs.

```ts
// ponytail: one finite official homepage hydration response; add pagination only when first-party state exposes it.
```

## Playback proof

Use only a canonical episode link emitted by official HTML. Decode its hydration payload, select a real chapter, and use the returned playback metadata. Validate a bounded manifest and one segment. Never log or retain complete media URLs, signatures, cookies, device identifiers, or request-signing material.

## Focused test

Fixture: two bookshelf sections and banners containing duplicate `book_id=A` plus unique `B` and `C`. Assert `[A,B,C]`, richer `A` is preserved, only one homepage request occurs, and no guessed page/ID request is issued.

## Boundary

Editorial homepage membership can change; count is diagnostic, not a permanent invariant. Expansion beyond this surface requires a newly exposed official finite pagination contract.
