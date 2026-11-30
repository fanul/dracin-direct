import type { DramaCard, DramaDetail, EpisodeItem, PlaybackResponse } from '@/lib/types';

const BASE = 'https://www.stardusttv.net';
const UA = 'Mozilla/5.0';

// ponytail: one finite request per exposed locale (14 max); add routes only when first-party navigation exposes them.
export const STARDUST_CATALOG_ROUTES = [
  '/', '/ja/', '/ko/', '/id/', '/es/', '/pt/', '/ar/',
  '/fr/', '/de/', '/th/', '/zh-Hant/', '/tr/', '/vi/', '/ru/',
] as const;

type StardustEpisode = { id?: number; vid?: number; name?: string; filepath?: string; subtitle_url?: string; snapshot_url?: string };
type StardustVideoInfo = { title?: string; name?: string; cover?: string; cover_url?: string; img?: string; intro?: string; description?: string; synopsis?: string; labels?: Array<string | { name?: string }>; tags?: Array<string | { name?: string }> };

async function html(path: string, retries = 1): Promise<string> {
  const target = path.startsWith('http') ? path : `${BASE}${path}`;
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const response = await fetch(target, { headers: { 'User-Agent': UA }, cache: 'no-store' });
      if (response.status === 403) {
        throw new Error('StardustTV HTTP 403');
      }
      if (!response.ok) {
        if (response.status >= 500 && attempt < retries) {
          lastError = new Error(`StardustTV HTTP ${response.status}`);
          continue;
        }
        throw new Error(`StardustTV HTTP ${response.status}`);
      }
      return await response.text();
    } catch (error) {
      if (error instanceof Error && error.message === 'StardustTV HTTP 403') throw error;
      lastError = error;
      if (attempt >= retries) throw error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('StardustTV fetch failed');
}

function decodeNuxt(source: string): unknown {
  const raw = source.match(/<script[^>]+id="__NUXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)?.[1];
  if (!raw) throw new Error('StardustTV Nuxt payload missing');
  const values = JSON.parse(raw) as unknown[];
  const decode = (value: unknown, seen = new Set<number>()): unknown => {
    if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < values.length) {
      if (seen.has(value)) return null;
      const next = new Set(seen); next.add(value); return decode(values[value], next);
    }
    if (Array.isArray(value)) {
      if (['ShallowReactive', 'Reactive', 'Ref'].includes(String(value[0]))) return decode(value[1], seen);
      return value.map((item) => decode(item, seen));
    }
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, decode(item, seen)]));
    return value;
  };
  return decode(0);
}

function pagePath(source: string): string | undefined {
  return source.match(/href="([^"]*\/episodes\/[^"?#]+)"/)?.[1]?.replaceAll('&amp;', '&');
}

function normalizeCanonicalPath(rawHref: string): string | null {
  const decoded = rawHref
    .replaceAll('&amp;', '&')
    .replaceAll('&#x2F;', '/')
    .replaceAll('&#47;', '/')
    .trim();
  if (!decoded) return null;
  try {
    const resolved = new URL(decoded, BASE);
    if (resolved.origin !== new URL(BASE).origin) return null;
    const pathname = resolved.pathname.replace(/\/+$/, '');
    if (!/\/episodes\/[^/?#]+-\d+$/.test(pathname)) return null;
    return pathname;
  } catch {
    return null;
  }
}

function pathInfo(path: string) {
  const match = path.match(/\/episodes\/(?:\d+-)?(.+)-(\d+)$/);
  if (!match) throw new Error('Invalid StardustTV path');
  return { slug: match[1], id: match[2] };
}

function titleFromPath(path: string) {
  let slug = pathInfo(path).slug;
  try {
    slug = decodeURIComponent(slug);
  } catch {
    // keep raw slug if malformed percent-encoding
  }
  return slug.split('-').map((part) => (part ? part[0].toUpperCase() + part.slice(1) : '')).join(' ');
}

function episodePayload(source: string): { path: string; episodes: StardustEpisode[]; videoInfo?: StardustVideoInfo } {
  const payload = decodeNuxt(source) as { data?: Record<string, unknown>; path?: string };
  const data = payload.data || {};
  const key = Object.keys(data).find((name) => name.startsWith('episodes-data-'));
  const entry = key ? (data[key] as { list?: StardustEpisode[]; video_info?: StardustVideoInfo }) : undefined;
  const episodes = entry?.list;
  if (!payload.path || !episodes?.length) throw new Error('StardustTV episode payload missing');
  return { path: payload.path, episodes, videoInfo: entry?.video_info };
}

function extractCoverUrl(anchorHtml: string): string {
  const posterMatch = anchorHtml.match(/<img[^>]+class="[^"]*\bposter\b[^"]*"[^>]+(?:src|data-src)="([^"]+)"/i)
    || anchorHtml.match(/<img[^>]+(?:src|data-src)="([^"]+)"[^>]+class="[^"]*\bposter\b[^"]*"/i);
  if (posterMatch?.[1] && !posterMatch[1].startsWith('data:')) {
    return posterMatch[1].replaceAll('&amp;', '&');
  }
  for (const imgMatch of anchorHtml.matchAll(/<img[^>]+(?:src|data-src)="([^"]+)"/gi)) {
    const candidate = imgMatch[1]?.replaceAll('&amp;', '&') || '';
    if (candidate && !candidate.startsWith('data:')) {
      return candidate;
    }
  }
  return '';
}

function extractAnchorTitle(anchorHtml: string): string {
  const titleMatch = anchorHtml.match(/^<a[^>]+title="([^"]+)"/i);
  if (!titleMatch?.[1]) return '';
  return titleMatch[1]
    .replaceAll('&amp;', '&')
    .replaceAll('&#39;', "'")
    .replaceAll('&quot;', '"')
    .trim();
}

export async function fetchStardustCatalog(): Promise<DramaCard[]> {
  const unique = new Map<string, { path: string; coverUrl: string; title: string }>();
  const concurrency = 4;
  let cursor = 0;

  async function worker() {
    while (cursor < STARDUST_CATALOG_ROUTES.length) {
      const route = STARDUST_CATALOG_ROUTES[cursor];
      cursor += 1;
      let source: string;
      try {
        source = await html(route, 1);
      } catch {
        continue;
      }
      for (const match of source.matchAll(/<a[^>]+href="([^"]*\/episodes\/[^"?#]+)"[\s\S]*?<\/a>/g)) {
        const canonicalPath = normalizeCanonicalPath(match[1]);
        if (!canonicalPath) continue;
        let id: string;
        try {
          id = pathInfo(canonicalPath).id;
        } catch {
          continue;
        }
        const coverUrl = extractCoverUrl(match[0]);
        const title = extractAnchorTitle(match[0]) || titleFromPath(canonicalPath);
        const existing = unique.get(id);
        if (!existing) {
          unique.set(id, { path: canonicalPath, coverUrl, title });
        } else {
          if (!existing.coverUrl && coverUrl) existing.coverUrl = coverUrl;
        }
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, STARDUST_CATALOG_ROUTES.length) }, () => worker()));

  return [...unique.entries()].map(([id, entry]) => ({
    id: `stardusttv:${id}:${encodeURIComponent(entry.path)}`,
    providerSlug: 'stardusttv',
    providerDramaId: `${id}:${encodeURIComponent(entry.path)}`,
    title: entry.title,
    coverUrl: entry.coverUrl,
    episodeCount: 0,
    tags: [],
    isPremium: false,
    providerName: 'StardustTV',
    vipLevel: 'VIP9',
  }));
}

function splitProviderId(value: string) { const [, encoded = ''] = value.split(':', 2); return decodeURIComponent(encoded); }

function extractLabels(info?: StardustVideoInfo): string[] {
  const raw = info?.labels || info?.tags || [];
  return raw
    .map((item) => (typeof item === 'string' ? item : item?.name || ''))
    .filter((item): item is string => Boolean(item));
}

export async function fetchStardustDetail(value: string): Promise<DramaDetail> {
  const path = splitProviderId(value);
  const { episodes, videoInfo } = episodePayload(await html(path));
  const labels = extractLabels(videoInfo);
  return {
    id: `stardusttv:${value}`,
    providerSlug: 'stardusttv',
    providerDramaId: value,
    title: videoInfo?.title || videoInfo?.name || titleFromPath(path),
    coverUrl: videoInfo?.cover || videoInfo?.cover_url || videoInfo?.img || episodes[0]?.snapshot_url || '',
    episodeCount: episodes.length,
    synopsis: videoInfo?.intro || videoInfo?.description || videoInfo?.synopsis || '',
    genres: labels,
    tags: labels,
    isPremium: false,
    providerName: 'StardustTV',
    vipLevel: 'VIP9',
    language: '',
    lastUpdated: new Date().toISOString(),
  };
}

export async function fetchStardustEpisodes(value: string): Promise<EpisodeItem[]> {
  const { episodes } = episodePayload(await html(splitProviderId(value)));
  return episodes.map((episode, index) => ({
    episodeId: episode.id !== undefined ? String(episode.id) : `stardusttv:${value}:${index + 1}`,
    providerEpisodeId: String(index + 1),
    chapterId: episode.id !== undefined ? String(episode.id) : String(index + 1),
    episodeNo: index + 1,
    title: episode.name || `Episode ${index + 1}`,
    durationMs: 0,
    isLocked: !episode.filepath,
  }));
}

export async function getStardustPlayback(value: string, episodeId: string): Promise<PlaybackResponse> {
  const { episodes } = episodePayload(await html(splitProviderId(value))); const episode = episodes[Number(episodeId) - 1];
  if (!episode?.filepath) throw new Error('StardustTV playback unavailable');
  return { streamUrl: episode.filepath, mimeType: 'application/vnd.apple.mpegurl', expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(), subtitles: episode.subtitle_url ? [{ src: episode.subtitle_url, srclang: 'en', label: 'English', default: true }] : undefined };
}

export const stardustProvider = { id: 'stardusttv', slug: 'stardusttv', name: 'StardustTV', status: 'active' as const, websiteUrl: BASE, description: 'StardustTV', rating: 0, dramaCount: 0, episodeCount: 0, logoUrl: undefined };
export { decodeNuxt };
