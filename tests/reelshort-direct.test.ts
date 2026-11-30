import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fetchReelShortCatalog,
  fetchReelShortDetail,
  fetchReelShortEpisodes,
  getReelShortPlayback,
} from '@/lib/providers/reelshort';

function nextHtml(props: Record<string, unknown>, extraHtml = '') {
  return new Response(
    `${extraHtml}<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: props } })}</script>`,
    { status: 200, headers: { 'content-type': 'text/html' } }
  );
}

describe('ReelShort direct first-party provider', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('hydrates homepage shelves and banners in a single request, dedupes [A, B, C], and preserves richer A', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      nextHtml({
        fallback: {
          '/api/ms/hall/webInfo': {
            bookShelfList: [
              {
                books: [
                  { book_id: 'A', book_title: 'Rich Book A', book_pic: 'https://img.test/a.jpg', chapter_count: 60, theme: ['Romance'] },
                  { book_id: 'B', book_title: 'Book B', book_pic: 'https://img.test/b.jpg', chapter_count: 45 },
                ],
              },
              {
                books: [
                  { book_id: 'A', book_title: 'Sparse A', book_pic: '', chapter_count: 0 },
                ],
              },
            ],
            banners: [
              { jump_param: { book_id: 'A', book_title: 'Banner Duplicate A', book_pic: '', chapter_count: 0 } },
              { jump_param: { book_id: 'C', book_title: 'Banner Book C', book_pic: 'https://img.test/c.jpg', chapter_count: 50 } },
            ],
          },
        },
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const catalog = await fetchReelShortCatalog();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe('https://www.reelshort.com/');
    expect(catalog.map((item) => item.providerDramaId.split(':', 1)[0])).toEqual(['A', 'B', 'C']);
    expect(catalog[0]).toMatchObject({
      title: 'Rich Book A',
      coverUrl: 'https://img.test/a.jpg',
      episodeCount: 60,
      tags: ['Romance'],
    });
  });

  it('fetches movie detail, chapters with paid_start lock state, and HLS playback', async () => {
    const moviePayload = {
      data: {
        book_id: 'book123',
        book_title: 'Test Drama',
        book_pic: 'https://img.test/cover.jpg',
        special_desc: 'Synopsis here',
        paid_start: 2,
        online_base: [
          { chapter_id: 'ch0', serial_number: 0 },
          { chapter_id: 'ch1', serial_number: 1 },
          { chapter_id: 'ch2', serial_number: 2 },
        ],
      },
    };
    const epPayload = {
      data: {
        book_id: 'book123',
        chapter_id: 'ch1',
        video_url: 'https://v-mps.crazymaplestudios.com/vod/test.m3u8',
      },
    };

    vi.stubGlobal(
      'fetch',
      vi.fn()
        .mockResolvedValueOnce(nextHtml(moviePayload))
        .mockResolvedValueOnce(nextHtml(moviePayload))
        .mockResolvedValueOnce(nextHtml(moviePayload))
        .mockResolvedValueOnce(nextHtml(epPayload))
    );

    const detail = await fetchReelShortDetail('book123:test-drama');
    expect(detail).toMatchObject({ title: 'Test Drama', episodeCount: 2, synopsis: 'Synopsis here' });

    const episodes = await fetchReelShortEpisodes('book123:test-drama');
    expect(episodes).toEqual([
      expect.objectContaining({ episodeNo: 1, chapterId: 'ch1', isLocked: false }),
      expect.objectContaining({ episodeNo: 2, chapterId: 'ch2', isLocked: true }),
    ]);

    const playback = await getReelShortPlayback('book123:test-drama', '1');
    expect(playback.mimeType).toBe('application/vnd.apple.mpegurl');
    expect(playback.streamUrl).toBe('https://v-mps.crazymaplestudios.com/vod/test.m3u8');
  });
});
