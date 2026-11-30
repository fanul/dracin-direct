import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fetchDramaWaveCatalog,
  fetchDramaWaveDetail,
  fetchDramaWaveEpisodes,
  getDramaWavePlayback,
} from '@/lib/providers/dramawave';

const html = (body: string) => new Response(body, { status: 200, headers: { 'content-type': 'text/html' } });

describe('DramaWave direct first-party provider', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('follows literal Next links across 3 pages, dedupes preserving richer first B, and stops without page 4', async () => {
    const requestedUrls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url === 'https://drama-wave.com/') {
        return html(
          '<article class="drama-card"><a href="/dramas/a"><img src="/media/catalog/1/a.jpg" /><h3>Drama A</h3><span>12 Episodes</span></a></article>' +
          '<article class="drama-card"><a href="/dramas/b"><img src="/media/catalog/2/b-rich.jpg" /><h3>Rich Drama B</h3><span>24 Episodes</span></a></article>' +
          '<a href="https://drama-wave.com?page=2">Next</a>'
        );
      }
      if (url === 'https://drama-wave.com/?page=2') {
        return html(
          '<article class="drama-card"><a href="/dramas/b"><h3>Sparse Duplicate B</h3></a></article>' +
          '<article class="drama-card"><a href="/dramas/c"><img src="/media/catalog/3/c.jpg" /><h3>Drama C</h3></a></article>' +
          '<a href="https://drama-wave.com?page=3">Next</a>'
        );
      }
      if (url === 'https://drama-wave.com/?page=3') {
        return html(
          '<article class="drama-card"><a href="/dramas/d"><img src="/media/catalog/4/d.jpg" /><h3>Drama D</h3></a></article>'
        );
      }
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const catalog = await fetchDramaWaveCatalog();
    expect(catalog.map((item) => item.providerDramaId)).toEqual(['a', 'b', 'c', 'd']);
    expect(requestedUrls).toEqual([
      'https://drama-wave.com/',
      'https://drama-wave.com/?page=2',
      'https://drama-wave.com/?page=3',
    ]);
    expect(catalog[1]).toMatchObject({
      providerDramaId: 'b',
      title: 'Rich Drama B',
      coverUrl: 'https://drama-wave.com/media/catalog/2/b-rich.jpg',
      episodeCount: 24,
    });
  });

  it('uses only observed episode/media URLs and rejects cross-origin media', async () => {
    const detailHtml =
      '<h1>Abandoned Wedding</h1>' +
      '<meta property="og:image" content="https://drama-wave.com/media/catalog/369/poster" />' +
      '<a href="https://drama-wave.com/watch/abandoned-wedding/1">Ep 1</a>' +
      '<a href="https://drama-wave.com/watch/abandoned-wedding/2">Ep 2</a>';
    const validWatchHtml = '<script type="application/ld+json">{"@type":"VideoObject","contentUrl":"https://drama-wave.com/media/video/369/21675"}</script>';
    const crossOriginWatchHtml = '<video src="https://evil.example.com/media/video/369/21675"></video>';

    vi.stubGlobal(
      'fetch',
      vi.fn()
        .mockResolvedValueOnce(html(detailHtml))
        .mockResolvedValueOnce(html(detailHtml))
        .mockResolvedValueOnce(html(validWatchHtml))
        .mockResolvedValueOnce(html(crossOriginWatchHtml))
    );

    const detail = await fetchDramaWaveDetail('abandoned-wedding');
    expect(detail).toMatchObject({ title: 'Abandoned Wedding', episodeCount: 2 });

    const episodes = await fetchDramaWaveEpisodes('abandoned-wedding');
    expect(episodes.map((e) => e.episodeNo)).toEqual([1, 2]);

    const playback = await getDramaWavePlayback('abandoned-wedding', '1');
    expect(playback.streamUrl).toBe('https://drama-wave.com/media/video/369/21675');
    expect(playback.mimeType).toBe('video/mp4');

    await expect(getDramaWavePlayback('abandoned-wedding', '2')).rejects.toThrow(/unavailable/i);
  });
});
