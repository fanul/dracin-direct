import type { DramaCard, DramaDetail, EpisodeItem, PlaybackResponse } from '@/lib/types';

const BASE = 'https://www.stardusttv.net';
const UA = 'Mozilla/5.0';

type StardustEpisode = { id?: number; vid?: number; name?: string; filepath?: string; subtitle_url?: string; snapshot_url?: string };

async function html(path: string): Promise<string> {
  const response = await fetch(path.startsWith('http') ? path : `${BASE}${path}`, { headers: { 'User-Agent': UA }, cache: 'no-store' });
  if (!response.ok) throw new Error(`StardustTV HTTP ${response.status}`);
  return response.text();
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

function pathInfo(path: string) {
  const match = path.match(/\/episodes\/\d+-([^-].*)-(\d+)$/);
  if (!match) throw new Error('Invalid StardustTV path');
  return { slug: match[1], id: match[2] };
}

function titleFromPath(path: string) { return pathInfo(path).slug.split('-').map((part) => part ? part[0].toUpperCase() + part.slice(1) : '').join(' '); }

function episodePayload(source: string): { path: string; episodes: StardustEpisode[] } {
  const payload = decodeNuxt(source) as { data?: Record<string, unknown>; path?: string };
  const data = payload.data || {};
  const key = Object.keys(data).find((name) => name.startsWith('episodes-data-'));
  const episodes = key ? (data[key] as { list?: StardustEpisode[] })?.list : undefined;
  if (!payload.path || !episodes?.length) throw new Error('StardustTV episode payload missing');
  return { path: payload.path, episodes };
}

export async function fetchStardustCatalog(): Promise<DramaCard[]> {
  const source = await html('/videos');
  const cards = new Map<string, string>();
  for (const match of source.matchAll(/<a[^>]+href="([^"]*\/episodes\/[^"?#]+)"[\s\S]*?<\/a>/g)) {
    const path = match[1].replaceAll('&amp;', '&');
    const cover = match[0].match(/<img[^>]+(?:src|data-src)="([^"]+)"/)?.[1]?.replaceAll('&amp;', '&') || '';
    if (!cards.has(path) || cover) cards.set(path, cover);
  }
  return [...cards].map(([path, coverUrl]) => { const { id } = pathInfo(path); return { id: `stardusttv:${id}:${encodeURIComponent(path)}`, providerSlug: 'stardusttv', providerDramaId: `${id}:${encodeURIComponent(path)}`, title: titleFromPath(path), coverUrl, episodeCount: 0, tags: [], isPremium: false, providerName: 'StardustTV', vipLevel: 'VIP9' }; });
}

function splitProviderId(value: string) { const [, encoded = ''] = value.split(':', 2); return decodeURIComponent(encoded); }

export async function fetchStardustDetail(value: string): Promise<DramaDetail> {
  const path = splitProviderId(value); const { episodes } = episodePayload(await html(path)); const { id } = pathInfo(path);
  return { id: `stardusttv:${value}`, providerSlug: 'stardusttv', providerDramaId: value, title: titleFromPath(path), coverUrl: episodes[0]?.snapshot_url || '', episodeCount: episodes.length, synopsis: '', genres: [], tags: [], isPremium: false, providerName: 'StardustTV', vipLevel: 'VIP9', language: '', lastUpdated: new Date().toISOString() };
}

export async function fetchStardustEpisodes(value: string): Promise<EpisodeItem[]> {
  const { episodes } = episodePayload(await html(splitProviderId(value)));
  return episodes.map((episode, index) => ({ episodeId: `stardusttv:${value}:${index + 1}`, providerEpisodeId: String(index + 1), chapterId: String(index + 1), episodeNo: index + 1, title: episode.name || `Episode ${index + 1}`, durationMs: 0, isLocked: !episode.filepath }));
}

export async function getStardustPlayback(value: string, episodeId: string): Promise<PlaybackResponse> {
  const { episodes } = episodePayload(await html(splitProviderId(value))); const episode = episodes[Number(episodeId) - 1];
  if (!episode?.filepath) throw new Error('StardustTV playback unavailable');
  return { streamUrl: episode.filepath, mimeType: 'application/vnd.apple.mpegurl', expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(), subtitles: episode.subtitle_url ? [{ src: episode.subtitle_url, srclang: 'en', label: 'English', default: true }] : undefined };
}

export const stardustProvider = { id: 'stardusttv', slug: 'stardusttv', name: 'StardustTV', status: 'active' as const, websiteUrl: BASE, description: 'StardustTV', rating: 0, dramaCount: 0, episodeCount: 0, logoUrl: undefined };
export { decodeNuxt };
