import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fetchFlickCatalog,
  fetchFlickDetail,
  fetchFlickEpisodes,
  fetchFlickPlayletListCatalog,
  getFlickPlayback,
} from '@/lib/providers/flickreels';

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

  it('crawls declared multi-page getPlayletList, dedupes across pages, preserves richer first data, stops on empty/zero-new pages, and enforces ceiling', async () => {
    const signer = () => ({ sign: 'test-sign', timestamp: '1700000000' });
    const makeItems = (start: number, count: number) =>
      Array.from({ length: count }, (_, i) => ({
        playlet_id: String(start + i),
        title: `Drama ${start + i}`,
        cover: start + i === 1 ? 'https://img.test/rich-1.jpg' : '',
        upload_num: start + i === 1 ? '60' : '20',
        tag_list: start + i === 1 ? [{ name: 'Romance' }] : [],
      }));

    // Declared total = 62 -> ceil(62 / 30) = 3 pages
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ status_code: 1, data: { data: makeItems(1, 30), page_info: { total: 62 } } }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        status_code: 1,
        data: {
          data: [
            // Cross-page duplicate of ID 1 with sparse fields (should not overwrite richer page 1 card)
            { playlet_id: '1', title: 'Sparse Duplicate 1', cover: '', upload_num: '0', tag_list: [] },
            ...makeItems(31, 29),
          ],
          page_info: { total: 62 },
        },
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ status_code: 1, data: { data: makeItems(60, 2), page_info: { total: 62 } } }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await fetchFlickPlayletListCatalog(signer);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(result.declaredTotal).toBe(62);
    expect(result.uniqueCount).toBe(61);
    expect(result.cards[0]).toMatchObject({
      providerDramaId: '1:drama-1',
      title: 'Drama 1',
      coverUrl: 'https://img.test/rich-1.jpg',
      episodeCount: 60,
      tags: ['Romance'],
    });

    // Stops early when a page contributes zero new IDs
    const zeroNewMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ status_code: 1, data: { data: makeItems(1, 2), page_info: { total: 90 } } }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ status_code: 1, data: { data: makeItems(1, 2), page_info: { total: 90 } } }), { status: 200 }));
    vi.stubGlobal('fetch', zeroNewMock);
    const earlyStop = await fetchFlickPlayletListCatalog(signer);
    expect(zeroNewMock).toHaveBeenCalledTimes(2);
    expect(earlyStop.uniqueCount).toBe(2);

    // Enforces 100-page / 3,000-title ceiling
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ status_code: 1, data: { data: makeItems(1, 1), page_info: { total: 3001 } } }), { status: 200 })
    ));
    await expect(fetchFlickPlayletListCatalog(signer)).rejects.toThrow(/ceiling exceeded/i);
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
