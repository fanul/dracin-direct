import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  STARDUST_CATALOG_ROUTES,
  decodeNuxt,
  fetchStardustCatalog,
  fetchStardustDetail,
  fetchStardustEpisodes,
  getStardustPlayback,
} from '@/lib/providers/stardusttv';

const path = '/episodes/123-my-drama-456';
const providerId = `456:${encodeURIComponent(path)}`;
const nuxt = JSON.stringify([
  { data: 1, path: 2 },
  { 'episodes-data-456': 3 },
  path,
  { list: 4 },
  [5, 6],
  { name: 7, filepath: 8, subtitle_url: 9, snapshot_url: 10 },
  { name: 11, filepath: 12 },
  'Episode 1', 'https://cdn.test/1/index.m3u8', 'https://cdn.test/1.vtt', 'https://cdn.test/cover.jpg',
  'Episode 2', 'https://cdn.test/2/index.m3u8',
]);
const page = `<script type="application/json" id="__NUXT_DATA__">${nuxt}</script>`;
const html = (body: string) => new Response(body, { status: 200, headers: { 'content-type': 'text/html' } });

describe('StardustTV direct provider', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('decodes Nuxt payload and maps catalog, detail, episodes, and playback', async () => {
    const decoded = decodeNuxt(page) as { path: string };
    expect(decoded.path).toBe(path);

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === 'https://www.stardusttv.net/') {
        return html(`<a href="${path}">Drama</a><a href="${path}">Duplicate</a>`);
      }
      if (url.endsWith(path)) {
        return html(page);
      }
      return html('<html></html>');
    });
    vi.stubGlobal('fetch', fetchMock);

    expect(await fetchStardustCatalog()).toEqual([
      expect.objectContaining({ id: `stardusttv:${providerId}`, providerDramaId: providerId, title: 'My Drama' }),
    ]);
    expect(await fetchStardustDetail(providerId)).toMatchObject({ id: `stardusttv:${providerId}`, title: 'My Drama', episodeCount: 2, coverUrl: 'https://cdn.test/cover.jpg' });
    expect(await fetchStardustEpisodes(providerId)).toEqual([
      expect.objectContaining({ providerEpisodeId: '1', episodeNo: 1, title: 'Episode 1' }),
      expect.objectContaining({ providerEpisodeId: '2', episodeNo: 2, title: 'Episode 2' }),
    ]);
    expect(await getStardustPlayback(providerId, '1')).toEqual(expect.objectContaining({ streamUrl: 'https://cdn.test/1/index.m3u8', mimeType: 'application/vnd.apple.mpegurl' }));
  });

  it('crawls exactly the 14 finite locale routes, dedupes by video ID, preserves first path, and fills empty cover', async () => {
    const requestedUrls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url === 'https://www.stardusttv.net/') {
        return html(
          '<a href="/episodes/01-first-title-101">A</a>' +
          '<a href="/episodes/01-second-title-202"><img src="https://cdn.test/b.jpg" /></a>'
        );
      }
      if (url === 'https://www.stardusttv.net/ja/') {
        return html(
          '<a href="/ja/episodes/01-jp-duplicate-101"><img src="https://cdn.test/a-filled.jpg" /></a>' +
          '<a href="/ja/episodes/01-third-title-303"><img src="https://cdn.test/c.jpg" /></a>'
        );
      }
      return html('<html></html>');
    });
    vi.stubGlobal('fetch', fetchMock);

    const catalog = await fetchStardustCatalog();
    expect(requestedUrls.length).toBe(STARDUST_CATALOG_ROUTES.length);
    expect(new Set(requestedUrls)).toEqual(
      new Set(STARDUST_CATALOG_ROUTES.map((route) => `https://www.stardusttv.net${route}`))
    );
    expect(requestedUrls.some((url) => url.includes('/en/'))).toBe(false);

    const ids = catalog.map((item) => item.providerDramaId.split(':', 1)[0]);
    expect(ids).toEqual(['101', '202', '303']);
    expect(catalog[0]).toMatchObject({
      providerDramaId: `101:${encodeURIComponent('/episodes/01-first-title-101')}`,
      coverUrl: 'https://cdn.test/a-filled.jpg',
    });
  });

  it('serves playback before optional DB, cache, download, or rate-limit backends', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(html(page)).mockResolvedValueOnce(new Response('#EXTM3U\n#EXTINF:1\nsegment.ts')));
    const { GET } = await import('@/app/api/v1/playback/route');
    const response = await GET(new Request(`http://localhost/api/v1/playback?provider=stardusttv&drama=${encodeURIComponent(providerId)}&episode=1`));
    expect(response.status).toBe(200);
    expect((await response.json()).data.streamUrl).toBe('https://cdn.test/1/index.m3u8');
  });
});
