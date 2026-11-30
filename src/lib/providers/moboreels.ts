import type { DramaCard, DramaDetail, EpisodeItem, PlaybackResponse } from '@/lib/types';

const BASE = 'https://www.moboreels.com';
const DETAIL_API = 'https://videoapi-hk.cdreader.com/video/h5/series/homeSeriesDetail';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
const MAX_PAGES = 100;

type SeriesVO = {
  seriesId?: number | string;
  seriesName?: string;
  coverUrl?: string;
  description?: string;
  allEpis?: number;
  payEpisFrom?: number;
  language?: string;
  types?: string[];
  typeItemVOList?: Array<{ name?: string; typeName?: string }>;
};

type EpisVO = {
  episId?: number | string;
  episNum?: number;
  mediaUrl?: string;
  m3u8Url?: string;
  isFree?: boolean;
  isLock?: boolean;
  duration?: number;
  subtitles?: Array<{ url?: string; lang?: string; language?: string; name?: string }>;
};

function decodeEntities(value: string): string {
  return value
    .replaceAll('&amp;', '&')
    .replaceAll('&#39;', "'")
    .replaceAll('&quot;', '"')
    .trim();
}

function normalizeDramaPath(rawHref: string): { canonicalPath: string; seriesId: string; slug: string } | null {
  try {
    const resolved = new URL(decodeEntities(rawHref), BASE);
    if (resolved.origin !== BASE) return null;
    const pathname = resolved.pathname.replace(/\/+$/, '');
    const match = pathname.match(/^\/drama\/([^/?#]+)-(\d+)$/);
    if (!match) return null;
    return { canonicalPath: pathname, slug: match[1], seriesId: match[2] };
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

function extractSeriesId(value: string): string {
  if (/^\d+$/.test(value)) return value;
  const match = value.match(/(\d+)(?:$|:)/) || value.match(/-(\d+)$/);
  if (!match) throw new Error('Invalid MoboReels id');
  return match[1];
}

function parseCatalogCards(html: string): DramaCard[] {
  const cards: DramaCard[] = [];
  for (const match of html.matchAll(/<a[^>]+href=["']([^"']*\/drama\/[^"'?#]+)["'][\s\S]*?<\/a>/gi)) {
    const info = normalizeDramaPath(match[1]);
    if (!info) continue;

    const anchor = match[0];
    const imgMatch = anchor.match(/<img[^>]+(?:src|data-src)=["']([^"']+)["']/i);
    const coverUrl = imgMatch?.[1] && !imgMatch[1].startsWith('data:') ? decodeEntities(imgMatch[1]) : '';
    const altMatch = anchor.match(/<img[^>]+alt=["']([^"']+)["']/i);
    const titleAttr = anchor.match(/\btitle=["']([^"']+)["']/i);
    const textContent = decodeEntities(anchor.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
    const title = (altMatch?.[1] ? decodeEntities(altMatch[1]) : '')
      || (titleAttr?.[1] ? decodeEntities(titleAttr[1]) : '')
      || textContent
      || titleFromSlug(info.slug);

    const providerDramaId = `${info.seriesId}:${info.slug}`;
    cards.push({
      id: `moboreels:${providerDramaId}`,
      providerSlug: 'moboreels',
      providerDramaId,
      title,
      coverUrl,
      episodeCount: 0,
      tags: [],
      isPremium: false,
      providerName: 'MoboReels',
      vipLevel: 'FREE',
    });
  }
  return cards;
}

export async function fetchMoboReelsCatalog(options?: { maxPages?: number }): Promise<DramaCard[]> {
  const limitPages = Math.min(MAX_PAGES, Math.max(1, options?.maxPages ?? MAX_PAGES));
  const unique = new Map<string, DramaCard>();

  // ponytail: cap the official SSR crawl at 100 pages; raise only if page 100 still contributes new IDs.
  for (let page = 1; page <= limitPages; page += 1) {
    const url = page === 1 ? `${BASE}/dramas` : `${BASE}/dramas/page/${page}`;
    let response: Response;
    try {
      response = await fetch(url, {
        headers: { 'User-Agent': UA, Accept: 'text/html' },
        cache: 'no-store',
      });
    } catch {
      break;
    }
    if (!response.ok) break;

    const html = await response.text();
    const pageCards = parseCatalogCards(html);
    if (pageCards.length === 0) break;

    let added = 0;
    for (const item of pageCards) {
      const seriesId = item.providerDramaId.split(':', 1)[0];
      const existing = unique.get(seriesId);
      if (!existing) {
        unique.set(seriesId, item);
        added += 1;
      } else {
        if (!existing.coverUrl && item.coverUrl) existing.coverUrl = item.coverUrl;
        if (!existing.episodeCount && item.episodeCount) existing.episodeCount = item.episodeCount;
        if (existing.title === titleFromSlug(item.providerDramaId.split(':')[1] || '') && item.title) {
          existing.title = item.title;
        }
      }
    }

    if (added === 0) break;
  }

  return [...unique.values()];
}

async function fetchSeriesDetailApi(seriesId: string, episNum = 1): Promise<{ seriesVO: SeriesVO; episVO?: EpisVO }> {
  const response = await fetch(DETAIL_API, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': UA,
      Origin: BASE,
      Referer: `${BASE}/`,
    },
    body: JSON.stringify({ seriesId: Number(seriesId), episNum }),
    cache: 'no-store',
  });
  if (!response.ok) throw new Error(`MoboReels API HTTP ${response.status}`);
  const payload = (await response.json()) as { data?: { seriesVO?: SeriesVO; episVO?: EpisVO } };
  if (!payload.data?.seriesVO) throw new Error('MoboReels series detail missing');
  return { seriesVO: payload.data.seriesVO, episVO: payload.data.episVO };
}

export async function fetchMoboReelsDetail(value: string): Promise<DramaDetail> {
  const seriesId = extractSeriesId(value);
  const { seriesVO } = await fetchSeriesDetailApi(seriesId, 1);
  const genres = [
    ...(Array.isArray(seriesVO.types) ? seriesVO.types : []),
    ...(Array.isArray(seriesVO.typeItemVOList)
      ? seriesVO.typeItemVOList.map((t) => t.name || t.typeName || '').filter(Boolean)
      : []),
  ];
  const uniqueGenres = [...new Set(genres)];

  return {
    id: `moboreels:${value}`,
    providerSlug: 'moboreels',
    providerDramaId: value,
    title: seriesVO.seriesName || `Series ${seriesId}`,
    coverUrl: seriesVO.coverUrl || '',
    episodeCount: Number(seriesVO.allEpis || 0),
    synopsis: seriesVO.description || '',
    genres: uniqueGenres,
    tags: uniqueGenres,
    isPremium: false,
    providerName: 'MoboReels',
    vipLevel: 'FREE',
    language: seriesVO.language || 'en',
    lastUpdated: new Date().toISOString(),
  };
}

export async function fetchMoboReelsEpisodes(value: string): Promise<EpisodeItem[]> {
  const seriesId = extractSeriesId(value);
  const { seriesVO } = await fetchSeriesDetailApi(seriesId, 1);
  const total = Number(seriesVO.allEpis || 0);
  const payFrom = Number(seriesVO.payEpisFrom || 0);

  return Array.from({ length: total }, (_, index) => {
    const epNo = index + 1;
    return {
      episodeId: `moboreels:${seriesId}:${epNo}`,
      providerEpisodeId: String(epNo),
      chapterId: String(epNo),
      episodeNo: epNo,
      title: `Episode ${epNo}`,
      durationMs: 0,
      isLocked: payFrom > 0 && epNo >= payFrom,
    };
  });
}

export async function getMoboReelsPlayback(value: string, episodeId: string): Promise<PlaybackResponse> {
  const seriesId = extractSeriesId(value);
  const epNo = Number.parseInt(episodeId, 10) || 1;
  const { episVO } = await fetchSeriesDetailApi(seriesId, epNo);
  if (!episVO || episVO.isLock || episVO.isFree === false) {
    throw new Error('MoboReels episode is locked');
  }
  const streamUrl = episVO.mediaUrl || episVO.m3u8Url || '';
  if (!streamUrl) {
    throw new Error('MoboReels playback unavailable');
  }

  return {
    streamUrl,
    mimeType: streamUrl.includes('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp4',
    expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
    headers: { Origin: BASE, Referer: `${BASE}/` },
  };
}

export const moboReelsProvider = {
  id: 'moboreels',
  slug: 'moboreels',
  name: 'MoboReels',
  status: 'active' as const,
  websiteUrl: BASE,
  description: 'MoboReels',
  rating: 0,
  dramaCount: 0,
  episodeCount: 0,
  logoUrl: undefined,
};
