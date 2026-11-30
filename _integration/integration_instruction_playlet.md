# Playlet — completed catalog crawl integration

## Verified result

- Official first-party API only: `https://api2.playlet.com/v2/8000/600001/`.
- Catalog endpoint returned **70 theater records** across all nested official columns.
- After dedupe by theater ID: **62 unique titles**.
- No page/cursor/next/has-more field exists in the live response; one request is the complete supported catalog surface.
- Live chain passed: **guest login → catalog → detail → 65 episodes → playback ticket → media**; media returned HTTP 206 with non-empty HLS data.
- No aggregator, brute-force ID, deployment, or credential/session/device/token disclosure occurred.

## Existing first-party flow

```text
POST user/deviceLogin
POST column/zoneColumnListNew
POST theater/theaterDetailNew
POST theater/issuePlayTicket
```

Keep the existing encrypted envelope and runtime-provided app configuration. Never print or persist app configuration, guest session, UID, device fields, ticket tokens, or signed media URLs.

## Catalog integration

1. Establish the existing in-memory guest session.
2. Call `column/zoneColumnListNew` once.
3. Recursively traverse the complete decrypted response.
4. Select objects containing:
   - `theater_id` or `theaterId`; and
   - non-empty `title`, `theater_name`, or `name`.
5. Dedupe across every official column by stable theater ID.
6. Preserve the first record; only fill fields that were empty from a later duplicate.
7. Do not issue speculative pagination requests: the validated response exposes no supported page or cursor mechanism.

```ts
// ponytail: one complete official-column response; add pagination only when the API exposes an explicit cursor/page field.
```

## Detail, episodes, and media

For one catalog theater:

1. Call `theater/theaterDetailNew` with the existing request shape:
   - `theater_id`
   - `video_type=encrypt_pure`
   - `deep_link_value=theater_{id}_1`
   - `is_multi_audio=1`
   - `finish_theater_plan=1`
   - `first_source_page=home`
2. Recursively collect chapter objects containing `chapter_id` or `chapterId`.
3. Prefer an explicitly free/unlocked chapter; otherwise use the first returned chapter.
4. Call `theater/issuePlayTicket` using the real theater/chapter IDs and chapter video type.
5. Append the returned media token only when required and not already present.
6. Fetch a small bounded media range using the official Origin/Referer headers.
7. Require HTTP 200/206 and non-empty media bytes.

## Focused test

Use one nested catalog fixture where the same theater appears in several columns. Assert:

- all nested columns are traversed;
- 70 raw-style records can dedupe by theater ID;
- the same ID is emitted once;
- richer missing fields are filled without replacing existing values;
- catalog collection performs no detail, ticket, guessed-ID, or speculative page requests.

## Deployment boundary

The provider code is complete, but production remains intentionally undeployed. Run the live chain above with runtime configuration before any later deployment; deployment is outside this instruction.
