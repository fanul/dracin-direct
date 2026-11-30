import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchDramaBiteCatalog, fetchDramaBiteDetail, fetchDramaBiteEpisodes, getDramaBitePlayback } from '@/lib/providers/dramabite';

const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200 });

describe('DramaBite direct provider', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('maps homepage, episode list, detail, and preserves the signed manifest query', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json({ module_list: [{ module_name: 'Trending', video_list: [{ cid: '11775', title: 'The Forbidden Study', cover_url: 'episode/cover', desc: 'Synopsis', total_episode: 60, label_list: ['Family'] }] }] }))
      .mockResolvedValueOnce(json({ video_list: [], has_next_page: false }))
      .mockResolvedValueOnce(json({ episode_list: [{ title: 'The Forbidden Study-1', vid: 1 }, { title: 'The Forbidden Study-10', vid: 10, status: 1 }] }))
      .mockResolvedValueOnce(json({ video_title: 'The Forbidden Study', title: 'The Forbidden Study-1', desc: 'Synopsis', total_episode: 60, video_cover: 'episode/cover', label_list: ['Family'], link_info: { video_link_m3u8: 'video/11775/1/index.m3u8?wsSecret=a%2Bb&wsTime=123', validity_period: 1800 }, next_video: { vid: 2 } }))
      .mockResolvedValueOnce(json({ video_title: 'The Forbidden Study', title: 'The Forbidden Study-1', desc: 'Synopsis', total_episode: 60, video_cover: 'episode/cover', label_list: [], link_info: { video_link_m3u8: 'video/11775/1/index.m3u8?wsSecret=a%2Bb&wsTime=123', validity_period: 1800 } }));
    vi.stubGlobal('fetch', fetchMock);

    const catalog = await fetchDramaBiteCatalog();
    expect(catalog[0]).toMatchObject({ id: 'dramabite:11775', providerDramaId: '11775', title: 'The Forbidden Study', episodeCount: 60 });
    expect(await fetchDramaBiteEpisodes('11775')).toEqual([
      expect.objectContaining({ providerEpisodeId: '1', episodeNo: 1, isLocked: false }),
      expect.objectContaining({ providerEpisodeId: '10', episodeNo: 10, isLocked: true }),
    ]);
    expect(await fetchDramaBiteDetail('11775')).toMatchObject({ id: 'dramabite:11775', synopsis: 'Synopsis', genres: ['Family'] });
    expect(await getDramaBitePlayback('11775', '1')).toMatchObject({ streamUrl: 'https://cdn-video.miniepisode.media/video/11775/1/index.m3u8?wsSecret=a%2Bb&wsTime=123', mimeType: 'application/vnd.apple.mpegurl' });

    for (const [url] of fetchMock.mock.calls) {
      expect(String(url)).toMatch(/^https:\/\/www\.dramabite\.media\/short_video\/video_svr\/(homepage|end_module|episode_list|episode_detail)\?/);
      expect(new URL(String(url)).searchParams.has('time')).toBe(true);
    }
  });

  it('expands catalog via end_module pages without overwriting richer homepage cards', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json({
        module_list: [{
          module_name: 'Featured',
          video_list: [{ cid: 'A', title: 'Rich Drama A', cover_url: 'cover/a.jpg', total_episode: 60, label_list: ['Romance', 'CEO'] }],
        }],
      }))
      .mockResolvedValueOnce(json({
        video_list: [
          { cid: 'A', title: 'Sparse Duplicate A', total_episode: 0, label_list: [] },
          { cid: 'B', title: 'Drama B', cover_url: 'cover/b.jpg', total_episode: 45, label_list: ['Action'] },
        ],
        has_next_page: true,
      }))
      .mockResolvedValueOnce(json({
        video_list: [
          { cid: 'C', title: 'Drama C', cover_url: 'cover/c.jpg', total_episode: 30, label_list: ['Comedy'] },
        ],
        has_next_page: false,
      }));
    vi.stubGlobal('fetch', fetchMock);

    const catalog = await fetchDramaBiteCatalog();
    expect(catalog.map((item) => item.providerDramaId)).toEqual(['A', 'B', 'C']);

    const endModulePages = fetchMock.mock.calls
      .map(([url]) => new URL(String(url)))
      .filter((url) => url.pathname.endsWith('/end_module'))
      .map((url) => url.searchParams.get('page'));
    expect(endModulePages).toEqual(['0', '1']);

    expect(catalog[0]).toMatchObject({
      providerDramaId: 'A',
      title: 'Rich Drama A',
      episodeCount: 60,
      tags: ['Romance', 'CEO'],
    });
  });

  it('serves playback without optional DB, cache, or download backends', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(json({ link_info: { video_link_m3u8: 'video/11775/1/index.m3u8?wsSecret=x&wsTime=123' } })).mockResolvedValueOnce(new Response('#EXTM3U\n#EXTINF:1\nsegment.ts')));
    const { GET } = await import('@/app/api/v1/playback/route');
    const response = await GET(new Request('http://localhost/api/v1/playback?provider=dramabite&drama=11775&episode=1'));
    expect(response.status).toBe(200);
    expect((await response.json()).data.streamUrl).toContain('cdn-video.miniepisode.media');
  });
});
