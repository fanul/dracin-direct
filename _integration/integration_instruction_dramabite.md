# DramaBite catalog crawling integration

## Verified first-party source

- Website: `https://www.dramabite.media/`
- Bundle inspected: `/js/index.3635ed6c.js`
- API base: `https://www.dramabite.media/short_video/video_svr`
- Existing catalog count before expansion: **10** unique titles.
- Read-only live validation found **280** unique titles with the bounded integration below (count may drift as the live catalog changes).

## Integrate

1. Keep the existing `homepage` request and card mapper.
2. Seed a `Map` keyed by `cid` from every `module_list[].video_list[]` item.
3. Request `GET /end_module?page=N`, starting at page `0`.
4. Add `video_list[]` items only when their `cid` is not already present. Do not overwrite richer homepage cards with sparse recommendation duplicates.
5. Stop when `has_next_page` is false, or after **10 pages**.
6. Keep the ceiling beside the loop:

```ts
// ponytail: cap the first-party infinite feed at 10 pages; raise only if request cost stays acceptable.
```

Use the same first-party headers and timestamp query already used by the provider. Do not enumerate `cid` values.

## Focused test

Mock:

- `homepage`: one card `cid=A`.
- `end_module?page=0`: duplicate `A`, new `B`, `has_next_page=true`.
- `end_module?page=1`: new `C`, `has_next_page=false`.

Assert IDs are `[A, B, C]`, page requests are `0, 1`, and the original richer `A` remains unchanged.

## Required live proof

Choose the first returned title and verify:

1. catalog card has `cid`;
2. `episode_list?cid=...` returns an episode;
3. `episode_detail?cid=...&vid=...` returns detail plus playback metadata;
4. construct media exactly through the existing CDN/path logic;
5. fetch only a small range or manifest and assert HTTP success plus non-empty content.

Never log or save playback query strings. Redact the URL to origin + pathname in diagnostics.
