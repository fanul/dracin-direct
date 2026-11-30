import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fetchMoboReelsCatalog,
  fetchMoboReelsDetail,
  fetchMoboReelsEpisodes,
  getMoboReelsPlayback,
} from '@/lib/providers/moboreels';

const html = (body: string) => new Response(body, { status: 200, headers: { 'content-type': 'text/html' } });
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

describe('MoboReels direct first-party provider', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('crawls sequential SSR pages, dedupes [A, B, C], preserves richer B, and stops on empty page 3', async () => {
    const requestedUrls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url === 'https://www.moboreels.com/dramas') {
        return html(
          '<a href="/drama/alpha-101"><img src="https://cdn.test/a.webp" alt="Drama A" /></a>' +
          '<a href="/drama/beta-202"><img src="https://cdn.test/b-rich.webp" alt="Rich Drama B" /></a>'
        );
      }
      if (url === 'https://www.moboreels.com/dramas/page/2') {
        return html(
          '<a href="/drama/beta-202">Duplicate B</a>' +
          '<a href="/drama/gamma-303"><img src="https://cdn.test/c.webp" alt="Drama C" /></a>'
        );
      }
      if (url === 'https://www.moboreels.com/dramas/page/3') {
        return html('<div>No more dramas</div>');
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const catalog = await fetchMoboReelsCatalog();
    expect(requestedUrls).toEqual([
      'https://www.moboreels.com/dramas',
      'https://www.moboreels.com/dramas/page/2',
      'https://www.moboreels.com/dramas/page/3',
    ]);
    expect(catalog.map((item) => item.providerDramaId)).toEqual(['101:alpha', '202:beta', '303:gamma']);
    expect(catalog[1]).toMatchObject({
      title: 'Rich Drama B',
      coverUrl: 'https://cdn.test/b-rich.webp',
    });
  });

  it('fetches detail, episodes with payEpisFrom lock state, and just-in-time MP4 playback', async () => {
    const apiPayload = {
      code: 0,
      data: {
        seriesVO: {
          seriesId: 101,
          seriesName: 'Drama A',
          coverUrl: 'https://cdn.test/a.webp',
          description: 'A great synopsis',
          allEpis: 5,
          payEpisFrom: 4,
          language: 'en',
          types: ['Romance'],
        },
        episVO: {
          episId: 9001,
          episNum: 1,
          mediaUrl: 'https://cdn.test/video/f0.mp4?sign=temp',
          isFree: true,
          isLock: false,
        },
      },
    };
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => json(apiPayload)));

    const detail = await fetchMoboReelsDetail('101:alpha');
    expect(detail).toMatchObject({ title: 'Drama A', episodeCount: 5, synopsis: 'A great synopsis' });

    const episodes = await fetchMoboReelsEpisodes('101:alpha');
    expect(episodes.length).toBe(5);
    expect(episodes[2].isLocked).toBe(false);
    expect(episodes[3].isLocked).toBe(true);

    const playback = await getMoboReelsPlayback('101:alpha', '1');
    expect(playback.mimeType).toBe('video/mp4');
    expect(playback.streamUrl).toContain('f0.mp4');
  });
});
