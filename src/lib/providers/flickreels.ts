import { createHash } from 'node:crypto';
import type { DramaCard, DramaDetail, EpisodeItem, PlaybackResponse } from '@/lib/types';
import { decodeNuxt } from './stardusttv';

const BASE = 'https://www.flickreels.net';
const API_BASE = 'https://apiweb.flickreels.net';
const UA = 'Mozilla/5.0';
const PAGE_SIZE = 30;
const MAX_PAGES = 100;
const MAX_DECLARED_TITLES = 3000;

type Playlet = { playlet_id?: string | number; title?: string; cover?: string; upload_num?: string | number; introduce?: string; tag_list?: { name?: string }[]; tag_name?: { name?: string }[]; list?: Chapter[] };
type Chapter = { chapter_id?: string; chapter_title?: string; chapter_cover?: string; duration?: string; is_lock?: boolean; hls_url?: string };
type PlayletListResponse = {
  status_code?: number;
  data?: {
    data?: Playlet[];
    page_info?: { total?: number };
  };
};
export type FlickRequestSigner = (body: Record<string, unknown>) => Record<string, string>;

function defaultFlickSigner(): FlickRequestSigner | null {
  const secret = process.env.FLICKREELS_SIGN_SECRET;
  if (!secret) return null;
  return (body) => {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const nonce = Math.random().toString(36).slice(2, 12);
    const sorted = Object.keys(body)
      .sort()
      .map((k) => `${k}=${body[k]}`)
      .join('&');
    const sign = createHash('md5')
      .update(`${sorted}&timestamp=${timestamp}&nonce=${nonce}&signSalt=${secret}`)
      .digest('hex');
    return { timestamp, nonce, sign };
  };
}

async function page(path: string) {
  const source = await sourcePage(path);
  return decodeNuxt(source) as { data?: Record<string, unknown> };
}
async function sourcePage(path: string) {
  const response = await fetch(`${BASE}${path}`, { headers: { 'User-Agent': UA }, cache: 'no-store' });
  if (!response.ok) throw new Error(`FlickReels HTTP ${response.status}`);
  return response.text();
}
function slug(title: string) {
  return title
    .toLowerCase()
    .replace(/[’'‘"`—–.,!?:;()[\]{}]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}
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

export interface FlickCatalogCrawlResult {
  declaredTotal: number;
  uniqueCount: number;
  cards: DramaCard[];
}

export async function fetchFlickPlayletListCatalog(signer: FlickRequestSigner): Promise<FlickCatalogCrawlResult> {
  const fetchPage = async (pageNum: number): Promise<PlayletListResponse> => {
    const body = { category_id: 0, language_id: 1, page: pageNum, page_size: PAGE_SIZE };
    const authHeaders = signer(body);
    const response = await fetch(`${API_BASE}/web/playlet_category/getPlayletList`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Web-System': 'pc',
        'User-Agent': UA,
        ...authHeaders,
      },
      body: JSON.stringify(body),
      cache: 'no-store',
    });
    if (!response.ok) throw new Error(`FlickReels API HTTP ${response.status}`);
    return (await response.json()) as PlayletListResponse;
  };

  const first = await fetchPage(1);
  if (first.status_code !== 1 || !Array.isArray(first.data?.data)) {
    throw new Error('FlickReels API invalid response');
  }
  const total = Number(first.data?.page_info?.total);
  if (!Number.isFinite(total) || total < 0) {
    throw new Error('FlickReels API invalid total');
  }

  const expectedPages = Math.ceil(total / PAGE_SIZE);
  // ponytail: API declares a finite total; cap at 100 pages / 3,000 titles and revisit only when the official catalog exceeds it.
  if (expectedPages > MAX_PAGES || total > MAX_DECLARED_TITLES) {
    throw new Error(`FlickReels catalog ceiling exceeded (${total} titles / ${expectedPages} pages)`);
  }

  const unique = new Map<string, DramaCard>();
  const ingest = (items: Playlet[]): number => {
    let added = 0;
    for (const item of items) {
      if (!item.playlet_id || !item.title) continue;
      const key = String(item.playlet_id);
      const mapped = card(item);
      const existing = unique.get(key);
      if (!existing) {
        unique.set(key, mapped);
        added += 1;
      } else {
        if (!existing.coverUrl && mapped.coverUrl) existing.coverUrl = mapped.coverUrl;
        if (!existing.episodeCount && mapped.episodeCount) existing.episodeCount = mapped.episodeCount;
        if (existing.tags.length === 0 && mapped.tags.length > 0) existing.tags = mapped.tags;
      }
    }
    return added;
  };

  if (first.data.data.length === 0) {
    return { declaredTotal: total, uniqueCount: 0, cards: [] };
  }
  ingest(first.data.data);

  for (let pageNum = 2; pageNum <= expectedPages; pageNum += 1) {
    let payload: PlayletListResponse;
    try {
      payload = await fetchPage(pageNum);
    } catch {
      break;
    }
    if (payload.status_code !== 1 || !Array.isArray(payload.data?.data) || payload.data.data.length === 0) {
      break;
    }
    const added = ingest(payload.data.data);
    if (added === 0) break;
  }

  const cardsList = [...unique.values()];
  return { declaredTotal: total, uniqueCount: cardsList.length, cards: cardsList };
}

export async function fetchFlickCatalog(): Promise<DramaCard[]> {
  const signer = defaultFlickSigner();
  if (signer) {
    try {
      const crawled = await fetchFlickPlayletListCatalog(signer);
      if (crawled.cards.length > 0) return crawled.cards;
    } catch {
      // Fall back to official SSR homepage if signed API is unavailable
    }
  }
  const data = (await page('/')).data?.['home-playletList'] as { playlet_list?: Playlet[] }[] | undefined;
  const unique = new Map<string, DramaCard>();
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
