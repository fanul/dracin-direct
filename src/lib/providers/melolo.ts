import crypto from 'node:crypto';
import type { DramaCard, DramaDetail, EpisodeItem, PlaybackResponse } from '@/lib/types';

const BASE = 'https://melolo.com';
const SITEMAP_INDEX_URL = `${BASE}/sitemap.xml`;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

export interface MeloloSitemapEntry {
  loc: string;
  lastmod?: string;
}

export interface MeloloEpisodeRef {
  slug: string;
  episodeNo: number;
  url: string;
}

export interface MeloloCatalogSnapshot {
  fetchedAt: string;
  sitemaps: MeloloSitemapEntry[];
  detailCount: number;
  coveredTitleCount: number;
  pendingSlugs: string[];
  episodeCount: number;
  digest: string;
  cards: DramaCard[];
  episodesBySlug: Map<string, MeloloEpisodeRef[]>;
}

function decodeXmlEntities(value: string): string {
  return value
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .trim();
}

function titleFromSlug(slug: string): string {
  return slug
    .split('-')
    .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : ''))
    .join(' ');
}

function assertFirstPartyHttpsUrl(raw: string): URL | null {
  try {
    const parsed = new URL(decodeXmlEntities(raw));
    if (parsed.protocol !== 'https:' || parsed.hostname !== 'melolo.com') {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Namespace-aware <loc> extraction from sitemap XML (supports <loc> and <ns:loc>).
 */
export function extractSitemapEntries(xml: string): MeloloSitemapEntry[] {
  const entries: MeloloSitemapEntry[] = [];
  const blockRe = /<(?:\w+:)?(?:sitemap|url)\b[^>]*>([\s\S]*?)<\/(?:\w+:)?(?:sitemap|url)>/gi;
  for (const match of xml.matchAll(blockRe)) {
    const block = match[1];
    const locMatch = block.match(/<(?:\w+:)?loc\b[^>]*>([\s\S]*?)<\/(?:\w+:)?loc>/i);
    if (!locMatch?.[1]) continue;
    const parsed = assertFirstPartyHttpsUrl(locMatch[1]);
    if (!parsed) continue;
    const lastmodMatch = block.match(/<(?:\w+:)?lastmod\b[^>]*>([\s\S]*?)<\/(?:\w+:)?lastmod>/i);
    entries.push({
      loc: parsed.toString(),
      lastmod: lastmodMatch?.[1] ? decodeXmlEntities(lastmodMatch[1]) : undefined,
    });
  }
  return entries;
}

export function selectOfficialMeloloSitemaps(entries: MeloloSitemapEntry[]): {
  detailSitemap: MeloloSitemapEntry | null;
  episodeSitemaps: MeloloSitemapEntry[];
} {
  let detailSitemap: MeloloSitemapEntry | null = null;
  const episodeSitemaps: MeloloSitemapEntry[] = [];
  const seen = new Set<string>();

  for (const entry of entries) {
    const parsed = assertFirstPartyHttpsUrl(entry.loc);
    if (!parsed || seen.has(parsed.toString())) continue;
    seen.add(parsed.toString());

    const filename = parsed.pathname.split('/').pop() || '';
    if (filename === 'movie.xml') {
      detailSitemap = { loc: parsed.toString(), lastmod: entry.lastmod };
    } else if (/^movieplay\d*\.xml$/.test(filename)) {
      episodeSitemaps.push({ loc: parsed.toString(), lastmod: entry.lastmod });
    }
  }

  return { detailSitemap, episodeSitemaps };
}

/**
 * Extract ONLY canonical English `/dramas/{slug}` paths; ignore locale alternates.
 */
export function parseMeloloDetailSlugs(xml: string): string[] {
  const slugs = new Set<string>();
  for (const entry of extractSitemapEntries(xml)) {
    const parsed = assertFirstPartyHttpsUrl(entry.loc);
    if (!parsed) continue;
    const match = parsed.pathname.match(/^\/dramas\/([^/?#]+)$/);
    if (match?.[1]) {
      slugs.add(match[1]);
    }
  }
  return [...slugs];
}

/**
 * Extract ONLY canonical `/dramas/{slug}/ep{positive-integer}` paths; dedupe by (slug, episodeNo).
 */
export function parseMeloloEpisodes(xml: string): MeloloEpisodeRef[] {
  const unique = new Map<string, MeloloEpisodeRef>();
  for (const entry of extractSitemapEntries(xml)) {
    const parsed = assertFirstPartyHttpsUrl(entry.loc);
    if (!parsed) continue;
    const match = parsed.pathname.match(/^\/dramas\/([^/?#]+)\/ep([1-9]\d*)$/);
    if (!match) continue;
    const slug = match[1];
    const episodeNo = Number(match[2]);
    const key = `${slug}::${episodeNo}`;
    if (!unique.has(key)) {
      unique.set(key, { slug, episodeNo, url: parsed.toString() });
    }
  }
  return [...unique.values()];
}

async function fetchText(url: string): Promise<{ status: number; text: string }> {
  const response = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'application/xml,text/html,*/*' },
    cache: 'no-store',
  });
  return { status: response.status, text: await response.text() };
}

let inMemorySnapshot: { data: MeloloCatalogSnapshot; expiresAt: number } | null = null;

export function resetMeloloSnapshotCache(): void {
  inMemorySnapshot = null;
}

export async function fetchMeloloCatalogSnapshot(options?: { forceRefresh?: boolean }): Promise<MeloloCatalogSnapshot> {
  if (!options?.forceRefresh && inMemorySnapshot && Date.now() < inMemorySnapshot.expiresAt) {
    return inMemorySnapshot.data;
  }

  const indexRes = await fetchText(SITEMAP_INDEX_URL);
  if (indexRes.status !== 200) throw new Error(`Melolo sitemap index HTTP ${indexRes.status}`);

  const allIndexEntries = extractSitemapEntries(indexRes.text);
  const { detailSitemap, episodeSitemaps } = selectOfficialMeloloSitemaps(allIndexEntries);
  if (!detailSitemap) throw new Error('Melolo movie.xml missing from sitemap index');

  const detailRes = await fetchText(detailSitemap.loc);
  if (detailRes.status !== 200) throw new Error(`Melolo detail sitemap HTTP ${detailRes.status}`);
  const detailSlugs = parseMeloloDetailSlugs(detailRes.text);
  const detailSlugSet = new Set(detailSlugs);

  const episodeResults = await Promise.all(
    episodeSitemaps.map(async (sm) => {
      const res = await fetchText(sm.loc);
      if (res.status !== 200) throw new Error(`Melolo episode sitemap HTTP ${res.status}`);
      return parseMeloloEpisodes(res.text);
    })
  );

  const episodesBySlug = new Map<string, MeloloEpisodeRef[]>();
  const globalEpKeys = new Set<string>();

  for (const list of episodeResults) {
    for (const ep of list) {
      if (!detailSlugSet.has(ep.slug)) {
        throw new Error(`Melolo orphan episode slug without detail row: ${ep.slug}`);
      }
      const key = `${ep.slug}::${ep.episodeNo}`;
      if (globalEpKeys.has(key)) continue;
      globalEpKeys.add(key);
      const bucket = episodesBySlug.get(ep.slug) || [];
      bucket.push(ep);
      episodesBySlug.set(ep.slug, bucket);
    }
  }

  for (const bucket of episodesBySlug.values()) {
    bucket.sort((a, b) => a.episodeNo - b.episodeNo);
  }

  const pendingSlugs: string[] = [];
  const cards: DramaCard[] = [];

  for (const slug of detailSlugs) {
    const eps = episodesBySlug.get(slug) || [];
    if (eps.length === 0) {
      pendingSlugs.push(slug);
      continue;
    }
    cards.push({
      id: `melolo:${slug}`,
      providerSlug: 'melolo',
      providerDramaId: slug,
      title: titleFromSlug(slug),
      coverUrl: '',
      episodeCount: eps.length,
      tags: [],
      isPremium: false,
      providerName: 'Melolo',
      vipLevel: 'FREE',
    });
  }

  const digest = crypto
    .createHash('sha256')
    .update(`${detailSlugs.length}:${globalEpKeys.size}:${detailSlugs.join(',')}`)
    .digest('hex')
    .slice(0, 16);

  const snapshot: MeloloCatalogSnapshot = {
    fetchedAt: new Date().toISOString(),
    sitemaps: [detailSitemap, ...episodeSitemaps],
    detailCount: detailSlugs.length,
    coveredTitleCount: episodesBySlug.size,
    pendingSlugs,
    episodeCount: globalEpKeys.size,
    digest,
    cards,
    episodesBySlug,
  };

  inMemorySnapshot = { data: snapshot, expiresAt: Date.now() + 60 * 60_000 };
  return snapshot;
}

export async function fetchMeloloCatalog(options?: { limit?: number }): Promise<DramaCard[]> {
  const snapshot = await fetchMeloloCatalogSnapshot();
  return options?.limit ? snapshot.cards.slice(0, options.limit) : snapshot.cards;
}

function extractJsonLd(html: string): Record<string, unknown> | null {
  for (const match of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const parsed = JSON.parse(match[1]) as Record<string, unknown> | Array<Record<string, unknown>>;
      const items = Array.isArray(parsed) ? parsed : [parsed];
      const hit = items.find((item) =>
        ['TVSeries', 'Movie', 'VideoObject', 'CreativeWork'].includes(String(item?.['@type'] || ''))
      );
      if (hit) return hit;
    } catch {
      continue;
    }
  }
  return null;
}

export async function fetchMeloloDetail(slug: string): Promise<DramaDetail> {
  const detailUrl = `${BASE}/dramas/${encodeURIComponent(slug)}`;
  const res = await fetchText(detailUrl);
  if (res.status !== 200) throw new Error(`Melolo detail HTTP ${res.status}`);

  const ld = extractJsonLd(res.text);
  const ogTitle = res.text.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)?.[1];
  const ogImage = res.text.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)?.[1];
  const ogDesc = res.text.match(/<meta[^>]+(?:property=["']og:description["']|name=["']description["'])[^>]+content=["']([^"']+)["']/i)?.[1];

  const ldImage = typeof ld?.image === 'string'
    ? ld.image
    : Array.isArray(ld?.image) && typeof ld.image[0] === 'string'
      ? ld.image[0]
      : '';
  const ldGenres = Array.isArray(ld?.genre)
    ? ld.genre.filter((g): g is string => typeof g === 'string' && Boolean(g))
    : typeof ld?.genre === 'string' && ld.genre
      ? [ld.genre]
      : [];

  return {
    id: `melolo:${slug}`,
    providerSlug: 'melolo',
    providerDramaId: slug,
    title: String(ld?.name || (ogTitle ? decodeXmlEntities(ogTitle) : '') || titleFromSlug(slug)),
    coverUrl: String(ldImage || (ogImage ? decodeXmlEntities(ogImage) : '')),
    episodeCount: Number(ld?.numberOfEpisodes || 0),
    synopsis: String(ld?.description || (ogDesc ? decodeXmlEntities(ogDesc) : '')),
    genres: ldGenres,
    tags: ldGenres,
    isPremium: false,
    providerName: 'Melolo',
    vipLevel: 'FREE',
    language: 'en',
    lastUpdated: new Date().toISOString(),
  };
}

export async function fetchMeloloEpisodes(slug: string): Promise<EpisodeItem[]> {
  const snapshot = await fetchMeloloCatalogSnapshot();
  const listed = snapshot.episodesBySlug.get(slug) || [];
  // Never synthesize episodes for pending/unlisted titles
  return listed.map((ep) => ({
    episodeId: `melolo:${slug}:${ep.episodeNo}`,
    providerEpisodeId: String(ep.episodeNo),
    chapterId: `ep${ep.episodeNo}`,
    episodeNo: ep.episodeNo,
    title: `Episode ${ep.episodeNo}`,
    durationMs: 0,
    isLocked: false,
  }));
}

function extractEphemeralMediaCandidates(html: string): string[] {
  const candidates = new Set<string>();
  for (const m of html.matchAll(/https?:\/\/[^"'\\\s<>]+?\.(?:m3u8|mp4)(?:\?[^"'\\\s<>]*)?/gi)) {
    candidates.add(m[0].replace(/\\u0026/g, '&').replace(/\\\//g, '/'));
  }
  for (const m of html.matchAll(/"(?:contentUrl|videoUrl|playUrl|streamUrl|src)"\s*:\s*"(https?:[^"]+)"/gi)) {
    candidates.add(m[1].replace(/\\u0026/g, '&').replace(/\\\//g, '/'));
  }
  return [...candidates];
}

/**
 * Fail-closed playback resolver:
 * 1. Only resolves episode URLs listed by the official episode sitemap.
 * 2. Requires episode page HTTP 200.
 * 3. Extracts ephemeral signed URL in-memory only (never logs/persists).
 * 4. Validates a bounded byte range; treats 401/403/404/5xx as unavailable.
 */
export async function getMeloloPlayback(slug: string, episodeToken: string): Promise<PlaybackResponse> {
  const epNo = Number.parseInt(episodeToken.replace(/^ep/i, ''), 10);
  if (!Number.isFinite(epNo) || epNo < 1) {
    throw new Error('MELOLO_INVALID_EPISODE');
  }

  const snapshot = await fetchMeloloCatalogSnapshot();
  const listed = snapshot.episodesBySlug.get(slug) || [];
  const episodeRef = listed.find((ep) => ep.episodeNo === epNo);
  if (!episodeRef) {
    throw new Error('MELOLO_EPISODE_NOT_IN_SITEMAP');
  }

  const pageRes = await fetchText(episodeRef.url);
  if (pageRes.status !== 200) {
    throw new Error(`MELOLO_EPISODE_PAGE_HTTP_${pageRes.status}`);
  }

  const candidates = extractEphemeralMediaCandidates(pageRes.text);
  for (const candidateUrl of candidates) {
    try {
      const probe = await fetch(candidateUrl, {
        headers: {
          'User-Agent': UA,
          Referer: episodeRef.url,
          Origin: BASE,
          Range: 'bytes=0-1023',
        },
        cache: 'no-store',
      });
      if (probe.status !== 200 && probe.status !== 206) {
        continue;
      }
      const contentType = (probe.headers.get('content-type') || '').toLowerCase();
      const bytes = Buffer.from(await probe.arrayBuffer());
      const looksMedia =
        bytes.length > 0 &&
        (contentType.includes('video') ||
          contentType.includes('mpegurl') ||
          contentType.includes('octet-stream') ||
          bytes.subarray(0, 7).toString('utf8') === '#EXTM3U');

      if (looksMedia) {
        return {
          streamUrl: candidateUrl,
          mimeType: candidateUrl.includes('.m3u8') || contentType.includes('mpegurl')
            ? 'application/vnd.apple.mpegurl'
            : 'video/mp4',
          expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
        };
      }
    } catch {
      continue;
    }
  }

  throw new Error('MELOLO_PLAYBACK_UNAVAILABLE');
}

export const meloloProvider = {
  id: 'melolo',
  slug: 'melolo',
  name: 'Melolo',
  status: 'active' as const,
  websiteUrl: BASE,
  description: 'Melolo',
  rating: 0,
  dramaCount: 0,
  episodeCount: 0,
  logoUrl: undefined,
};
