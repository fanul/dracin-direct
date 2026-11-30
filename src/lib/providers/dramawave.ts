import type { DramaCard, DramaDetail, EpisodeItem, PlaybackResponse } from '@/lib/types';

const BASE = 'https://drama-wave.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
const MAX_PAGES = 100;

export const DRAMAWAVE_CATEGORIES = [
  'romance', 'billionaires-ceos', 'revenge-comebacks', 'werewolves', 'mafia',
  'marriage', 'family', 'hidden-identities', 'fantasy-supernatural',
  'historical-royal', 'time-travel-rebirth', 'action', 'thriller-suspense',
  'workplace', 'comedy', 'sci-fi-apocalypse', 'power-struggles',
] as const;

function decodeHtmlEntities(value: string): string {
  return value
    .replaceAll('&amp;', '&')
    .replaceAll('&#39;', "'")
    .replaceAll('&#x27;', "'")
    .replaceAll('&quot;', '"')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .trim();
}

function stripTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
}

function normalizeSlug(rawHref: string): string | null {
  try {
    const resolved = new URL(decodeHtmlEntities(rawHref), BASE);
    if (resolved.origin !== BASE) return null;
    const match = resolved.pathname.match(/^\/dramas\/([^/?#]+)\/?$/);
    return match ? match[1].toLowerCase() : null;
  } catch {
    return null;
  }
}

function titleFromSlug(slug: string): string {
  return slug
    .split('-')
    .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : ''))
    .join(' ');
}

function resolveUrl(raw: string): string {
  if (!raw) return '';
  try {
    return new URL(decodeHtmlEntities(raw), BASE).toString();
  } catch {
    return '';
  }
}

async function fetchHtml(url: string): Promise<string> {
  const response = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'text/html' },
    cache: 'no-store',
  });
  if (!response.ok) throw new Error(`DramaWave HTTP ${response.status}`);
  return response.text();
}

function parseNextPageUrl(html: string, currentUrl: string): string | null {
  // Match literal Next link (text "Next" or rel="next")
  for (const match of html.matchAll(/<a([^>]+)>([\s\S]*?)<\/a>/gi)) {
    const attrs = match[1];
    const inner = stripTags(match[2]);
    const isRelNext = /\brel=["'][^"']*\bnext\b[^"']*["']/i.test(attrs);
    const isTextNext = /^next(?:\s*[»›→])?$/i.test(inner);
    if (!isRelNext && !isTextNext) continue;
    const hrefMatch = attrs.match(/\bhref=["']([^"']+)["']/i);
    if (!hrefMatch?.[1]) continue;
    const href = decodeHtmlEntities(hrefMatch[1]);
    if (href.startsWith('#')) continue;
    try {
      const resolved = new URL(href, currentUrl);
      if (resolved.origin === BASE) return resolved.toString();
    } catch {
      continue;
    }
  }
  return null;
}

function parseCardsFromHtml(html: string): DramaCard[] {
  const results: DramaCard[] = [];
  const blocks = [...html.matchAll(/<article[^>]*>[\s\S]*?<\/article>/gi)].map((m) => m[0]);
  const sources = blocks.length > 0
    ? blocks
    : [...html.matchAll(/<a[^>]+href=["']((?:https:\/\/drama-wave\.com)?\/dramas\/[^"'?#]+)["'][\s\S]*?<\/a>/gi)].map((m) => m[0]);

  for (const block of sources) {
    const hrefMatch = block.match(/href=["']((?:https:\/\/drama-wave\.com)?\/dramas\/[^"'?#]+)["']/i);
    if (!hrefMatch?.[1]) continue;
    const slug = normalizeSlug(hrefMatch[1]);
    if (!slug) continue;

    const imgMatch = block.match(/<img[^>]+(?:src|data-src)=["']([^"']+)["']/i);
    const coverUrl = imgMatch?.[1] && !imgMatch[1].startsWith('data:') ? resolveUrl(imgMatch[1]) : '';

    const headingMatch = block.match(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/i);
    const titleAttrMatch = block.match(/\btitle=["']([^"']+)["']/i);
    const altMatch = block.match(/<img[^>]+alt=["']([^"']+)["']/i);
    const title = (headingMatch ? stripTags(headingMatch[1]) : '')
      || (titleAttrMatch ? decodeHtmlEntities(titleAttrMatch[1]) : '')
      || (altMatch ? decodeHtmlEntities(altMatch[1]) : '')
      || titleFromSlug(slug);

    const epsMatch = block.match(/(\d+)\s*(?:eps?|episodes?)/i);
    const episodeCount = epsMatch ? Number(epsMatch[1]) : 0;

    results.push({
      id: `dramawave:${slug}`,
      providerSlug: 'dramawave',
      providerDramaId: slug,
      title,
      coverUrl,
      episodeCount,
      tags: [],
      isPremium: false,
      providerName: 'DramaWave',
      vipLevel: 'FREE',
    });
  }

  return results;
}

export async function fetchDramaWaveCatalog(options?: { categorySlug?: string; maxPages?: number }): Promise<DramaCard[]> {
  const limitPages = Math.min(MAX_PAGES, Math.max(1, options?.maxPages ?? MAX_PAGES));
  const startUrl = options?.categorySlug
    ? `${BASE}/categories/${encodeURIComponent(options.categorySlug)}`
    : `${BASE}/`;

  const unique = new Map<string, DramaCard>();
  const visited = new Set<string>();
  let nextUrl: string | null = startUrl;

  // ponytail: 100-page circuit breaker; normal completion follows the site's literal Next link.
  for (let pageIndex = 0; pageIndex < limitPages && nextUrl; pageIndex += 1) {
    if (visited.has(nextUrl)) break;
    visited.add(nextUrl);

    const html = await fetchHtml(nextUrl);
    const pageCards = parseCardsFromHtml(html);

    for (const item of pageCards) {
      const existing = unique.get(item.providerDramaId);
      if (!existing) {
        unique.set(item.providerDramaId, item);
      } else {
        if (!existing.coverUrl && item.coverUrl) existing.coverUrl = item.coverUrl;
        if (!existing.episodeCount && item.episodeCount) existing.episodeCount = item.episodeCount;
        if (existing.tags.length === 0 && item.tags.length > 0) existing.tags = item.tags;
      }
    }

    nextUrl = parseNextPageUrl(html, nextUrl);
  }

  return [...unique.values()];
}

function parseWatchLinks(html: string, slug: string): EpisodeItem[] {
  const seen = new Map<number, EpisodeItem>();
  const escapedSlug = slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`href=["']((?:https:\\/\\/drama-wave\\.com)?\\/watch\\/${escapedSlug}\\/(\\d+)\\/?)["']`, 'gi');

  for (const match of html.matchAll(re)) {
    const epNo = Number(match[2]);
    if (!Number.isFinite(epNo) || epNo < 1 || seen.has(epNo)) continue;
    seen.set(epNo, {
      episodeId: `dramawave:${slug}:${epNo}`,
      providerEpisodeId: String(epNo),
      chapterId: String(epNo),
      episodeNo: epNo,
      title: `Episode ${epNo}`,
      durationMs: 0,
      isLocked: false,
    });
  }

  return [...seen.values()].sort((a, b) => a.episodeNo - b.episodeNo);
}

export async function fetchDramaWaveDetail(slug: string): Promise<DramaDetail> {
  const normalized = slug.toLowerCase();
  const html = await fetchHtml(`${BASE}/dramas/${encodeURIComponent(normalized)}`);
  const episodes = parseWatchLinks(html, normalized);

  const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const ogTitle = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)?.[1];
  const title = (h1Match ? stripTags(h1Match[1]) : '')
    || (ogTitle ? decodeHtmlEntities(ogTitle) : '')
    || titleFromSlug(normalized);

  const ogImage = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)?.[1];
  const imgSrc = html.match(/<img[^>]+src=["']((?:https:\/\/drama-wave\.com)?\/media\/catalog\/[^"']+)["']/i)?.[1];
  const coverUrl = resolveUrl(ogImage || imgSrc || '');

  const ogDesc = html.match(/<meta[^>]+(?:property=["']og:description["']|name=["']description["'])[^>]+content=["']([^"']+)["']/i)?.[1];
  const synopsis = ogDesc ? decodeHtmlEntities(ogDesc) : '';

  return {
    id: `dramawave:${normalized}`,
    providerSlug: 'dramawave',
    providerDramaId: normalized,
    title,
    coverUrl,
    episodeCount: episodes.length,
    synopsis,
    genres: [],
    tags: [],
    isPremium: false,
    providerName: 'DramaWave',
    vipLevel: 'FREE',
    language: 'en',
    lastUpdated: new Date().toISOString(),
  };
}

export async function fetchDramaWaveEpisodes(slug: string): Promise<EpisodeItem[]> {
  const normalized = slug.toLowerCase();
  const html = await fetchHtml(`${BASE}/dramas/${encodeURIComponent(normalized)}`);
  return parseWatchLinks(html, normalized);
}

function extractSameOriginMediaUrl(html: string): string | null {
  const candidates: string[] = [];
  const videoTagSrc = html.match(/<video[^>]+src=["']([^"']+)["']/i)?.[1];
  if (videoTagSrc) candidates.push(videoTagSrc);
  const sourceTagSrc = html.match(/<source[^>]+src=["']([^"']+)["']/i)?.[1];
  if (sourceTagSrc) candidates.push(sourceTagSrc);
  const contentUrl = html.match(/"contentUrl"\s*:\s*"([^"]+)"/)?.[1];
  if (contentUrl) candidates.push(contentUrl.replace(/\\\//g, '/'));

  for (const candidate of candidates) {
    try {
      const resolved = new URL(decodeHtmlEntities(candidate), BASE);
      if (resolved.origin === BASE && resolved.pathname.startsWith('/media/video/')) {
        return resolved.toString();
      }
    } catch {
      continue;
    }
  }
  return null;
}

export async function getDramaWavePlayback(slug: string, episodeId: string): Promise<PlaybackResponse> {
  const normalized = slug.toLowerCase();
  const watchUrl = `${BASE}/watch/${encodeURIComponent(normalized)}/${encodeURIComponent(episodeId)}`;
  const html = await fetchHtml(watchUrl);
  const mediaUrl = extractSameOriginMediaUrl(html);
  if (!mediaUrl) {
    throw new Error('DramaWave playback unavailable');
  }
  return {
    streamUrl: mediaUrl,
    mimeType: mediaUrl.includes('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp4',
    expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
    headers: { Referer: watchUrl, 'User-Agent': UA },
  };
}

export const dramaWaveProvider = {
  id: 'dramawave',
  slug: 'dramawave',
  name: 'DramaWave',
  status: 'active' as const,
  websiteUrl: BASE,
  description: 'DramaWave',
  rating: 0,
  dramaCount: 0,
  episodeCount: 0,
  logoUrl: undefined,
};
