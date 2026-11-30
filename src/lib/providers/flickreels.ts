import type { DramaCard, DramaDetail, EpisodeItem, PlaybackResponse } from '@/lib/types';
import { decodeNuxt } from './stardusttv';

const BASE = 'https://www.flickreels.net';
const UA = 'Mozilla/5.0';
type Playlet = { playlet_id?: string | number; title?: string; cover?: string; upload_num?: string; introduce?: string; tag_list?: { name?: string }[]; tag_name?: { name?: string }[]; list?: Chapter[] };
type Chapter = { chapter_id?: string; chapter_title?: string; chapter_cover?: string; duration?: string; is_lock?: boolean; hls_url?: string };

async function page(path: string) {
  const source = await sourcePage(path);
  return decodeNuxt(source) as { data?: Record<string, unknown> };
}
async function sourcePage(path: string) {
  const response = await fetch(`${BASE}${path}`, { headers: { 'User-Agent': UA }, cache: 'no-store' });
  if (!response.ok) throw new Error(`FlickReels HTTP ${response.status}`);
  return response.text();
}
function slug(title: string) { return title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); }
function split(value: string) { const [id, ...parts] = value.split(':'); if (!id || !parts.length) throw new Error('Invalid FlickReels id'); return { id, slug: parts.join(':') }; }
function found<T>(data: Record<string, unknown> | undefined, prefix: string): T {
  const value = Object.entries(data || {}).find(([key]) => key.startsWith(prefix))?.[1] as { data?: T } | undefined;
  if (!value?.data) throw new Error('FlickReels SSR payload missing');
  return value.data;
}
function card(item: Playlet): DramaCard {
  const id = String(item.playlet_id); const path = slug(item.title || id); const providerDramaId = `${id}:${path}`;
  return { id: `flickreels:${providerDramaId}`, providerSlug: 'flickreels', providerDramaId, title: item.title || id, coverUrl: item.cover || '', episodeCount: Number(item.upload_num) || 0, tags: (item.tag_list || []).flatMap((tag) => tag.name ? [tag.name] : []), isPremium: false, providerName: 'FlickReels', vipLevel: 'VIP9' };
}
function chapters(playlet: Playlet): Chapter[] { return playlet.list || []; }
async function detail(value: string): Promise<Playlet> {
  const info = split(value); const payload = found<{ data?: Chapter[]; playlet_info?: Playlet }>(await page(`/episodes-list/${info.slug}-${info.id}`).then((x) => x.data), `episodesList-${info.id}-`);
  return { ...payload.playlet_info, list: payload.data || [] };
}
async function playback(value: string, episode: string) {
  const info = split(value); const source = await sourcePage(`/playlist/${info.slug}/${info.id}/episode-${episode}`);
  const raw = source.match(/<script[^>]+id="__NUXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)?.[1];
  const values = raw ? JSON.parse(raw) as unknown[] : [];
  const record = values.find((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item) && 'hls_url' in item));
  const ref = record?.hls_url;
  const streamUrl = typeof ref === 'number' && typeof values[ref] === 'string' ? values[ref] as string : typeof ref === 'string' ? ref : '';
  if (!streamUrl) throw new Error('FlickReels playback unavailable');
  return streamUrl;
}

export async function fetchFlickCatalog(): Promise<DramaCard[]> {
  const data = (await page('/')).data?.['home-playletList'] as { playlet_list?: Playlet[] }[] | undefined; const unique = new Map<string, DramaCard>();
  for (const section of data || []) for (const item of section.playlet_list || []) if (item.playlet_id && item.title) unique.set(String(item.playlet_id), card(item));
  return [...unique.values()];
}
export async function fetchFlickDetail(value: string): Promise<DramaDetail> {
  const drama = await detail(value);
  return { ...card(drama), id: `flickreels:${value}`, providerDramaId: value, episodeCount: chapters(drama).length, synopsis: drama.introduce || '', genres: (drama.tag_name || []).flatMap((tag) => tag.name ? [tag.name] : []), language: '', lastUpdated: new Date().toISOString() };
}
export async function fetchFlickEpisodes(value: string): Promise<EpisodeItem[]> {
  const drama = await detail(value);
  return chapters(drama).map((episode, index) => ({ episodeId: `flickreels:${value}:${index + 1}`, providerEpisodeId: String(index + 1), chapterId: episode.chapter_id, episodeNo: index + 1, title: episode.chapter_title || `Episode ${index + 1}`, durationMs: Number(episode.duration || 0) * 1000, isLocked: episode.is_lock === true }));
}
export async function getFlickPlayback(value: string, episodeId: string): Promise<PlaybackResponse> {
  const streamUrl = await playback(value, episodeId);
  return { streamUrl, mimeType: 'application/vnd.apple.mpegurl', expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString() };
}
export const flickProvider = { id: 'flickreels', slug: 'flickreels', name: 'FlickReels', status: 'active' as const, websiteUrl: BASE, description: 'FlickReels', rating: 0, dramaCount: 0, episodeCount: 0, logoUrl: undefined };
