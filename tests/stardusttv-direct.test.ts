import { afterEach, describe, expect, it, vi } from 'vitest';
import { decodeNuxt, fetchStardustCatalog, fetchStardustDetail, fetchStardustEpisodes, getStardustPlayback } from '@/lib/providers/stardusttv';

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

    const fetchMock = vi.fn()
      .mockResolvedValueOnce(html(`<a href="${path}">Drama</a><a href="${path}">Duplicate</a>`))
      .mockResolvedValueOnce(html(page))
      .mockResolvedValueOnce(html(page))
      .mockResolvedValueOnce(html(page));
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

  it('serves playback before optional DB, cache, download, or rate-limit backends', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(html(page)).mockResolvedValueOnce(new Response('#EXTM3U\n#EXTINF:1\nsegment.ts')));
    const { GET } = await import('@/app/api/v1/playback/route');
    const response = await GET(new Request(`http://localhost/api/v1/playback?provider=stardusttv&drama=${encodeURIComponent(providerId)}&episode=1`));
    expect(response.status).toBe(200);
    expect((await response.json()).data.streamUrl).toBe('https://cdn.test/1/index.m3u8');
  });
});
