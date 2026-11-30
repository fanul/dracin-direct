# StarShort catalog crawling integration

## Verified first-party source

- Website: `https://starshort.tv/`
- Bundles inspected: `/js/app.304f6b68.js` and `/js/downloadPage.f892f299.js`
- Content API: `https://cdp.wolftv.online`
- User API: `https://user.wolftv.online`
- Existing catalog count before expansion: **7** unique titles.
- Read-only live validation found **61** unique titles across official tabs (count may drift).

## Official catalog flow

1. Perform the existing guest login and retain its values only in memory.
2. Request `GET /cdp/home/tab/list`.
3. Crawl returned tabs whose `type` is `3` or `4`; skip banner tab type `1`.
4. For each selected tab request:

```text
GET /cdp/home/tab/content
  ?pageNum=N
  &pageSize=50
  &homeTabId={tab.id}
  &clientId=1057
  &osType=5
  &language=3
```

5. Start `pageNum` at `1`; stop that tab when the returned array has fewer than 50 items.
6. Dedupe globally by `fakeId`, preserving the first/richer occurrence.
7. Cap each tab at **5 pages** and place this comment beside the loop:

```ts
// ponytail: official tabs currently fit one 50-item page; cap at 5 pages for future growth.
```

Do not hardcode tab IDs: discover them from `/cdp/home/tab/list` each run.

## Focused test

Mock the tab list with two content tabs and one banner tab. Return duplicate `fakeId=A` in both content tabs plus unique `B`. Assert:

- banner tab is not requested;
- both content tabs are requested;
- result IDs are `[A, B]`;
- first occurrence of `A` remains intact;
- pagination stops on a short page.

## Required live proof

For one unlocked title:

1. catalog card from tab content;
2. detail: `GET /content/compilations/v2/{fakeId}`;
3. episodes: `GET /content/state_res/episodic_movie/movies/{fakeId}`;
4. playback: existing `POST /cdp/episodic_drama_video/play_info` body from the selected episode;
5. fetch only a small media range or manifest and require HTTP success plus non-empty content.

Never print guest-login fields, request identity headers, session values, or complete playback URLs.
