import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchFlickCatalog, fetchFlickDetail, fetchFlickEpisodes, getFlickPlayback } from '@/lib/providers/flickreels';

function nuxt(data: Record<string, unknown>, active?: typeof chapters[number]) { const values: unknown[] = [{ data: 1 }, data]; if (active) values.push({ hls_url: 3 }, active.hls_url); return `<script type="application/json" id="__NUXT_DATA__">${JSON.stringify(values)}</script>`; }
const item = { playlet_id: '10867', title: 'His Private Patient', cover: 'cover.jpg', upload_num: '2', introduce: 'Synopsis', tag_list: [{ name: 'Drama' }] };
const chapters = [{ chapter_id: 'a', chapter_title: 'EP.1', duration: '10', hls_url: 'https://cdn.test/a.m3u8?verify=secret' }, { chapter_id: 'b', chapter_title: 'EP.2', duration: '11', hls_url: 'https://cdn.test/b.m3u8?verify=secret' }];
const response = (body: string) => new Response(body, { status: 200 });

describe('FlickReels direct SSR provider', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('maps official catalog, detail, episodes, and signed playback without Sansekai', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(response(nuxt({ 'home-playletList': [{ playlet_list: [item, item] }] })))
      .mockResolvedValueOnce(response(nuxt({ 'episodesList-10867-1': { kind: 'found', data: { data: chapters, playlet_info: { ...item, tag_name: [{ name: 'Romance' }] } } } })))
      .mockResolvedValueOnce(response(nuxt({ 'episodesList-10867-1': { kind: 'found', data: { data: chapters, playlet_info: item } } })))
      .mockResolvedValueOnce(response(nuxt({ 'chapters-list-10867': { kind: 'found', data: item } }, chapters[1]))));
    expect(await fetchFlickCatalog()).toEqual([expect.objectContaining({ providerDramaId: '10867:his-private-patient', title: item.title })]);
    expect(await fetchFlickDetail('10867:his-private-patient')).toMatchObject({ episodeCount: 2, synopsis: 'Synopsis', genres: ['Romance'] });
    expect(await fetchFlickEpisodes('10867:his-private-patient')).toEqual([expect.objectContaining({ episodeNo: 1, durationMs: 10000 }), expect.objectContaining({ episodeNo: 2 })]);
    expect(await getFlickPlayback('10867:his-private-patient', '2')).toMatchObject({ streamUrl: chapters[1].hls_url });
    expect(vi.mocked(fetch).mock.calls.every(([url]) => String(url).startsWith('https://www.flickreels.net/'))).toBe(true);
  });

  it('serves playback before optional DB, cache, download, or rate-limit backends', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(response(nuxt({ 'chapters-list-10867': { kind: 'found', data: item } }, chapters[0])))
      .mockResolvedValueOnce(new Response('#EXTM3U\n#EXTINF:1\nsegment.ts')));
    const { GET } = await import('@/app/api/v1/playback/route');
    const res = await GET(new Request('http://localhost/api/v1/playback?provider=flickreels&drama=10867%3Ahis-private-patient&episode=1'));
    expect(res.status).toBe(200);
    expect((await res.json()).data.streamUrl).toBe(chapters[0].hls_url);
  });
});
