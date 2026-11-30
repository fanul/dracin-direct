import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchStarShortCatalog, fetchStarShortDetail, fetchStarShortEpisodes, getStarShortPlayback, resetStarShortSession } from '@/lib/providers/starshort';

const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200 });
const episode = { id: 91, compilationsId: 12, videoFakeId: 'video-1', title: 'Episode 1', duration: 60 };

describe('StarShort direct provider', () => {
  afterEach(() => { resetStarShortSession(); vi.unstubAllGlobals(); vi.resetModules(); });

  it('logs in with {}, then maps catalog, detail, episodes, and playback', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json({ userToken: 'token', productUserId: 'uid', authUserId: 'auth' }))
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
    expect(String(fetchMock.mock.calls[1][0])).toContain('homeTabId=821');
    expect(fetchMock.mock.calls[6][1]).toMatchObject({ method: 'POST', body: JSON.stringify({ episodicDramaId: 91, compilationsId: 12, videoFakeId: 'video-1' }) });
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
