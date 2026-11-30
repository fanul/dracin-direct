import type { DramaCard, DramaDetail, EpisodeItem, PlaybackResponse } from '@/lib/types';

const API = 'https://www.dramabite.media/short_video/video_svr';
const VIDEO_CDN = 'https://cdn-video.miniepisode.media/';
const IMAGE_CDN = 'https://cdn-oss.miniepisode.media/';

type Json = Record<string, unknown>;

async function request(path: string, params: Record<string, string> = {}): Promise<Json> {
  const url = new URL(`${API}/${path}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  url.searchParams.set('time', String(Date.now()));
  const response = await fetch(url, { headers: { Accept: 'application/json', Referer: 'https://www.dramabite.media/' } });
  if (!response.ok) throw new Error(`DRAMABITE_${path.toUpperCase()}_${response.status}`);
  return response.json() as Promise<Json>;
}

function cover(value: unknown): string {
  return typeof value === 'string' && value ? `${IMAGE_CDN}${value}` : '';
}

function card(item: Json): DramaCard | null {
  const cid = String(item.cid ?? '');
  if (!cid) return null;
  return {
    id: `dramabite:${cid}`,
    providerSlug: 'dramabite',
    providerDramaId: cid,
    title: String(item.title ?? item.video_title ?? 'Untitled'),
    coverUrl: cover(item.cover_url ?? item.video_cover),
    episodeCount: Number(item.total_episode ?? item.update_episode ?? 0),
    tags: Array.isArray(item.label_list) ? item.label_list.filter((v): v is string => typeof v === 'string') : [],
    isPremium: false,
    providerName: 'DramaBite',
    vipLevel: 'VIP9',
  };
}

export const dramaBiteProvider = { id: 'dramabite', slug: 'dramabite', name: 'DramaBite', rating: 0, dramaCount: 0, episodeCount: 0, status: 'active' as const, websiteUrl: 'https://www.dramabite.media', description: 'DramaBite', logoUrl: undefined };

export async function fetchDramaBiteCatalog(): Promise<DramaCard[]> {
  const data = await request('homepage');
  const modules = Array.isArray(data.module_list) ? data.module_list : [];
  const unique = new Map<string, DramaCard>();
  for (const module of modules) {
    if (!module || typeof module !== 'object') continue;
    const videos = Array.isArray((module as Json).video_list) ? (module as Json).video_list as unknown[] : [];
    for (const video of videos) {
      const mapped = video && typeof video === 'object' ? card(video as Json) : null;
      if (mapped && !unique.has(mapped.providerDramaId)) {
        unique.set(mapped.providerDramaId, mapped);
      }
    }
  }

  // ponytail: cap the first-party infinite feed at 10 pages; raise only if request cost stays acceptable.
  for (let page = 0; page < 10; page += 1) {
    const feed = await request('end_module', { page: String(page) });
    const videos = Array.isArray(feed.video_list) ? feed.video_list : [];
    for (const video of videos) {
      const mapped = video && typeof video === 'object' ? card(video as Json) : null;
      if (mapped && !unique.has(mapped.providerDramaId)) {
        unique.set(mapped.providerDramaId, mapped);
      }
    }
    if (!feed.has_next_page) break;
  }

  return [...unique.values()];
}

export async function fetchDramaBiteEpisodes(cid: string): Promise<EpisodeItem[]> {
  const data = await request('episode_list', { cid });
  const episodes = Array.isArray(data.episode_list) ? data.episode_list : [];
  return episodes.flatMap((value) => {
    if (!value || typeof value !== 'object') return [];
    const episode = value as Json;
    const vid = Number(episode.vid);
    if (!Number.isFinite(vid)) return [];
    return [{ episodeId: `dramabite:${cid}:${vid}`, providerEpisodeId: String(vid), chapterId: String(vid), episodeNo: vid, title: String(episode.title ?? `Episode ${vid}`), durationMs: 0, isLocked: Boolean(episode.status) }];
  });
}

async function detail(cid: string, vid = '1'): Promise<Json> {
  return request('episode_detail', { cid, vid });
}

export async function fetchDramaBiteDetail(cid: string): Promise<DramaDetail | null> {
  const data = await detail(cid);
  const mapped = card({ ...data, cid });
  return mapped ? { ...mapped, synopsis: String(data.desc ?? ''), genres: mapped.tags, language: '', lastUpdated: new Date().toISOString() } : null;
}

export async function getDramaBitePlayback(cid: string, vid: string): Promise<PlaybackResponse> {
  const data = await detail(cid, vid);
  const linkInfo = data.link_info && typeof data.link_info === 'object' ? data.link_info as Json : {};
  const path = typeof linkInfo.video_link_m3u8 === 'string' ? linkInfo.video_link_m3u8 : '';
  if (!path) throw new Error('DRAMABITE_STREAM_NOT_FOUND');
  const validity = Number(linkInfo.validity_period ?? 1800);
  return {
    streamUrl: `${VIDEO_CDN}${path}`,
    mimeType: 'application/vnd.apple.mpegurl',
    expiresAt: new Date(Date.now() + validity * 1000).toISOString(),
  };
}
