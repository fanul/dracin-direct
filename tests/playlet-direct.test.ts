import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlayletAdapter, playletEnvelope } from '@/lib/providers/playlet';

const appkey = 'public-test-key';
const response = (value: unknown) => new Response(JSON.stringify({ payload: playletEnvelope(appkey).encrypt(JSON.stringify(value)) }), { status: 200 });

describe('Playlet direct provider', () => {
  afterEach(() => { delete process.env.PLAYLET_APPKEY; vi.unstubAllGlobals(); vi.resetModules(); });
  it('matches the official fresh deviceLogin request exactly', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response({ code: 200, msg: 'Success', data: { uid: 7, session: 'new-session' } }));
    vi.stubGlobal('fetch', fetchMock);
    await new PlayletAdapter({ appkey, deviceid: 'v1.device', deviceMark: 'mark', sessionId: 'sid' }).login();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = playletEnvelope(appkey).decrypt(JSON.parse(String(init.body)).payload) as Record<string, unknown>;
    expect(url.endsWith('/user/deviceLogin')).toBe(true);
    expect(init.headers).toEqual({ 'content-type': 'application/json', 'app-version': '1.0.29', timezone: '480', Language: 'EN', language: 'OTHER', session: '', Origin: 'https://playlet.com', Referer: 'https://playlet.com/', 'User-Agent': 'Mozilla/5.0' });
    expect(body).toMatchObject({ s: 'acdx1', language: 'EN', deviceMark: 'mark', platform: 'pc', deviceid: 'v1.device', os_version: '10', model: 'Firefox', deviceMarkType: '1', session: '', uid: 0, idfv: '', idfa: '', session_id: 'sid' });
    expect(typeof body.timestamp).toBe('number');
  });

  it('sends renewable session into catalog', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(response({ code: 200, data: { uid: 7, session: 'new-session' } })).mockResolvedValueOnce(response({ code: 200, data: [] }));
    vi.stubGlobal('fetch', fetchMock);
    const client = new PlayletAdapter({ appkey, deviceid: 'v1.device', deviceMark: 'mark', sessionId: 'sid' });
    await client.login(); await client.catalog();
    const body = playletEnvelope(appkey).decrypt(JSON.parse(String(fetchMock.mock.calls[1][1].body)).payload) as Record<string, unknown>;
    expect(fetchMock.mock.calls[1][0]).toContain('/column/zoneColumnListNew');
    expect(body).toMatchObject({ session: 'new-session', uid: 7 });
  });

  it('serves playback before optional DB and downloads', async () => {
    process.env.PLAYLET_APPKEY = appkey;
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ code: 200, data: { uid: 7, session: 'new-session' } }))
      .mockResolvedValueOnce(response({ code: 200, data: { video_url: 'https://cdn.example/live.m3u8' } }))
      .mockResolvedValueOnce(new Response('#EXTM3U\n#EXTINF:1\nsegment.ts'));
    vi.stubGlobal('fetch', fetchMock);
    const { GET } = await import('@/app/api/v1/playback/route');
    const result = await GET(new Request('http://localhost/api/v1/playback?provider=playlet&drama=1&episode=2'));
    expect(result.status).toBe(200);
    expect((await result.json()).data.streamUrl).toBe('https://cdn.example/live.m3u8');
  });
});
