import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchStarShortCatalog, fetchStarShortDetail, fetchStarShortEpisodes, getStarShortPlayback, resetStarShortSession } from '@/lib/providers/starshort';

const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200 });
const episode = { id: 91, compilationsId: 12, videoFakeId: 'video-1', title: 'Episode 1', duration: 60 };

describe('StarShort direct provider', () => {
  afterEach(() => { resetStarShortSession(); vi.unstubAllGlobals(); vi.resetModules(); });

  it('logs in with {}, then maps catalog, detail, episodes, and playback', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json({ userToken: 'token', productUserId: 'uid', authUserId: 'auth' }))
      .mockResolvedValueOnce(json([{ id: 821, type: 3 }]))
      .mockResolvedValueOnce(json([{ fakeId: 'fake-1', title: 'Live title', coverImgUrl: 'cover.jpg', uploadOfEpisodes: 68 }]))
      .mockResolvedValueOnce(json({ fakeId: 'fake-1', title: 'Live title', cover: 'cover.jpg', introduce: 'Synopsis' }))
      .mockResolvedValueOnce(json([episode]))
      .mockResolvedValueOnce(json([episode]))
      .mockResolvedValueOnce(json([episode]))
      .mockResolvedValueOnce(json({ videoUrl: 'https://cdn.example/live.m3u8', needUnLock: false }));
    vi.stubGlobal('fetch', fetchMock);

    expect((await fetchStarShortCatalog())[0]).toMatchObject({ id: 'starshort:fake-1', title: 'Live title', episodeCount: 68 });
    expect(await fetchStarShortDetail('fake-1')).toMatchObject({ id: 'starshort:fake-1', synopsis: 'Synopsis', episodeCount: 1 });
    expect((await fetchStarShortEpisodes('fake-1'))[0]).toMatchObject({ providerEpisodeId: '1', chapterId: '91', episodeNo: 1 });
    expect(await getStarShortPlayback('fake-1', '1')).toMatchObject({ streamUrl: 'https://cdn.example/live.m3u8', mimeType: 'application/vnd.apple.mpegurl' });

    expect(fetchMock.mock.calls[0][0]).toBe('https://user.wolftv.online/user/guest/login');
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'POST', body: '{}' });
    expect(String(fetchMock.mock.calls[1][0])).toBe('https://cdp.wolftv.online/cdp/home/tab/list');
    expect(String(fetchMock.mock.calls[2][0])).toContain('homeTabId=821');
    expect(fetchMock.mock.calls[7][1]).toMatchObject({ method: 'POST', body: JSON.stringify({ episodicDramaId: 91, compilationsId: 12, videoFakeId: 'video-1' }) });
  });

  it('discovers content tabs, skips banner tab, dedupes by fakeId, and stops on short pages', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json({ userToken: 'token', productUserId: 'uid', authUserId: 'auth' }))
      .mockResolvedValueOnce(json([
        { id: 100, type: 1 },
        { id: 200, type: 3 },
        { id: 300, type: 4 },
      ]))
      .mockResolvedValueOnce(json([
        { fakeId: 'A', title: 'Richer First A', coverImgUrl: 'a.jpg', uploadOfEpisodes: 60 },
      ]))
      .mockResolvedValueOnce(json([
        { fakeId: 'A', title: 'Duplicate Sparse A', coverImgUrl: '', uploadOfEpisodes: 0 },
        { fakeId: 'B', title: 'Unique B', coverImgUrl: 'b.jpg', uploadOfEpisodes: 40 },
      ]));
    vi.stubGlobal('fetch', fetchMock);

    const catalog = await fetchStarShortCatalog();
    expect(catalog.map((item) => item.providerDramaId)).toEqual(['A', 'B']);
    expect(catalog[0]).toMatchObject({
      providerDramaId: 'A',
      title: 'Richer First A',
      coverUrl: 'a.jpg',
      episodeCount: 60,
    });

    const contentUrls = fetchMock.mock.calls
      .map(([url]) => String(url))
      .filter((url) => url.includes('/cdp/home/tab/content'));
    expect(contentUrls.some((url) => url.includes('homeTabId=100'))).toBe(false);
    expect(contentUrls.some((url) => url.includes('homeTabId=200'))).toBe(true);
    expect(contentUrls.some((url) => url.includes('homeTabId=300'))).toBe(true);
    expect(contentUrls.length).toBe(2);
  });

  it('serves the fast playback route before optional DB and downloads', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(json({ userToken: 'token', productUserId: 'uid', authUserId: 'auth' }))
      .mockResolvedValueOnce(json([episode]))
      .mockResolvedValueOnce(json({ videoUrl: 'https://cdn.example/live.m3u8', needUnLock: false }))
      .mockResolvedValueOnce(new Response('#EXTM3U\n#EXTINF:1\nsegment.ts')));
    const { GET } = await import('@/app/api/v1/playback/route');
    const response = await GET(new Request('http://localhost/api/v1/playback?provider=starshort&drama=fake-1&episode=1'));
    expect(response.status).toBe(200);
    expect((await response.json()).data.streamUrl).toBe('https://cdn.example/live.m3u8');
  });
});
