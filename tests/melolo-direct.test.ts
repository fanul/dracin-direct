import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  extractSitemapEntries,
  fetchMeloloCatalogSnapshot,
  fetchMeloloEpisodes,
  getMeloloPlayback,
  parseMeloloDetailSlugs,
  parseMeloloEpisodes,
  resetMeloloSnapshotCache,
  selectOfficialMeloloSitemaps,
} from '@/lib/providers/melolo';

const xmlRes = (body: string, status = 200) => new Response(body, { status, headers: { 'content-type': 'application/xml' } });
const htmlRes = (body: string, status = 200) => new Response(body, { status, headers: { 'content-type': 'text/html' } });

describe('Melolo first-party sitemap & fail-closed provider', () => {
  afterEach(() => {
    resetMeloloSnapshotCache();
    vi.unstubAllGlobals();
  });

  it('filters sitemap index to melolo.com HTTPS movie.xml and movieplay*.xml only', () => {
    const xml = `
      <sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
        <sitemap><loc>https://melolo.com/sitemap/movie.xml</loc><lastmod>2026-11-30</lastmod></sitemap>
        <sitemap><loc>https://melolo.com/sitemap/movieplay.xml</loc></sitemap>
        <sitemap><loc>https://melolo.com/sitemap/movieplay1.xml</loc></sitemap>
        <sitemap><loc>http://melolo.com/sitemap/movieplay2.xml</loc></sitemap>
        <sitemap><loc>https://evil.example/sitemap/movieplay3.xml</loc></sitemap>
        <sitemap><loc>https://melolo.com/sitemap/category.xml</loc></sitemap>
      </sitemapindex>
    `;
    const { detailSitemap, episodeSitemaps } = selectOfficialMeloloSitemaps(extractSitemapEntries(xml));
    expect(detailSitemap?.loc).toBe('https://melolo.com/sitemap/movie.xml');
    expect(episodeSitemaps.map((s) => s.loc)).toEqual([
      'https://melolo.com/sitemap/movieplay.xml',
      'https://melolo.com/sitemap/movieplay1.xml',
    ]);
  });

  it('separates canonical English slugs from locale alternates and marks titles without episodes as pending', async () => {
    const indexXml = `
      <sitemapindex>
        <sitemap><loc>https://melolo.com/sitemap/movie.xml</loc></sitemap>
        <sitemap><loc>https://melolo.com/sitemap/movieplay.xml</loc></sitemap>
      </sitemapindex>
    `;
    const detailXml = `
      <urlset>
        <url><loc>https://melolo.com/dramas/alpha-show</loc></url>
        <url><loc>https://melolo.com/id/dramas/alpha-show</loc></url>
        <url><loc>https://melolo.com/dramas/pending-show</loc></url>
      </urlset>
    `;
    const epXml = `
      <urlset>
        <url><loc>https://melolo.com/dramas/alpha-show/ep1</loc></url>
        <url><loc>https://melolo.com/dramas/alpha-show/ep1</loc></url>
        <url><loc>https://melolo.com/dramas/alpha-show/ep2</loc></url>
        <url><loc>https://melolo.com/es/dramas/alpha-show/ep3</loc></url>
      </urlset>
    `;

    expect(parseMeloloDetailSlugs(detailXml)).toEqual(['alpha-show', 'pending-show']);
    expect(parseMeloloEpisodes(epXml).map((e) => `${e.slug}:${e.episodeNo}`)).toEqual(['alpha-show:1', 'alpha-show:2']);

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/sitemap.xml')) return xmlRes(indexXml);
        if (url.endsWith('/movie.xml')) return xmlRes(detailXml);
        if (url.endsWith('/movieplay.xml')) return xmlRes(epXml);
        throw new Error(`Unexpected URL: ${url}`);
      })
    );

    const snapshot = await fetchMeloloCatalogSnapshot();
    expect(snapshot.detailCount).toBe(2);
    expect(snapshot.coveredTitleCount).toBe(1);
    expect(snapshot.pendingSlugs).toEqual(['pending-show']);
    expect(snapshot.episodeCount).toBe(2);
    expect(snapshot.cards.map((c) => c.providerDramaId)).toEqual(['alpha-show']);
    expect(await fetchMeloloEpisodes('pending-show')).toEqual([]);
  });

  it('fails refresh on orphan episode slug and fails closed when media range probe returns 403', async () => {
    const indexXml = `
      <sitemapindex>
        <sitemap><loc>https://melolo.com/sitemap/movie.xml</loc></sitemap>
        <sitemap><loc>https://melolo.com/sitemap/movieplay.xml</loc></sitemap>
      </sitemapindex>
    `;
    const detailXml = `<urlset><url><loc>https://melolo.com/dramas/valid-show</loc></url></urlset>`;
    const orphanEpXml = `<urlset><url><loc>https://melolo.com/dramas/orphan-show/ep1</loc></url></urlset>`;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/sitemap.xml')) return xmlRes(indexXml);
        if (url.endsWith('/movie.xml')) return xmlRes(detailXml);
        return xmlRes(orphanEpXml);
      })
    );
    await expect(fetchMeloloCatalogSnapshot({ forceRefresh: true })).rejects.toThrow(/orphan episode slug/i);

    // Fail-closed playback test: episode page 200 with signed candidate, but range probe returns 403
    resetMeloloSnapshotCache();
    const validEpXml = `<urlset><url><loc>https://melolo.com/dramas/valid-show/ep1</loc></url></urlset>`;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/sitemap.xml')) return xmlRes(indexXml);
        if (url.endsWith('/movie.xml')) return xmlRes(detailXml);
        if (url.endsWith('/movieplay.xml')) return xmlRes(validEpXml);
        if (url === 'https://melolo.com/dramas/valid-show/ep1') {
          return htmlRes('<video src="https://cdn.melolo.test/video.m3u8?sig=ephemeral"></video>');
        }
        return new Response('Forbidden', { status: 403 });
      })
    );
    await expect(getMeloloPlayback('valid-show', '1')).rejects.toThrow('MELOLO_PLAYBACK_UNAVAILABLE');
  });
});
