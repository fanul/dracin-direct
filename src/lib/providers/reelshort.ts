import type { DramaCard, DramaDetail, EpisodeItem, PlaybackResponse } from '@/lib/types';

const BASE = 'https://www.reelshort.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

type ReelShortBook = {
  book_id?: string | number;
  book_title?: string;
  book_pic?: string;
  default_pic?: string;
  chapter_count?: number;
  special_desc?: string;
  theme?: string[];
  theme_list?: Array<{ name?: string; text?: string } | string>;
  tag?: string[];
  tag_list?: Array<{ name?: string; text?: string } | string>;
  paid_start?: number;
  online_base?: ReelShortChapter[];
  video_url?: string;
  duration?: number;
};

type ReelShortChapter = {
  chapter_id?: string;
  serial_number?: number;
  is_preview?: number;
  chapter_type?: number;
  video_pic?: string;
};

type WebInfoPayload = {
  banners?: Array<{ jump_param?: ReelShortBook }>;
  bookShelfList?: Array<{ books?: ReelShortBook[] }>;
};

function slugify(title: string): string {
  return title
    .toLowerCase()
    .replace(/[’'‘"`.,!?:;()[\]{}]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'drama';
}

function parseNextData(html: string): Record<string, unknown> {
  const raw = html.match(/<script[^>]+id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i)?.[1];
  if (!raw) throw new Error('ReelShort __NEXT_DATA__ missing');
  return JSON.parse(raw) as Record<string, unknown>;
}

async function fetchHtml(path: string): Promise<string> {
  const url = path.startsWith('http') ? path : `${BASE}${path}`;
  const response = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'text/html' },
    cache: 'no-store',
  });
  if (!response.ok) throw new Error(`ReelShort HTTP ${response.status}`);
  return response.text();
}

function extractTags(book: ReelShortBook): string[] {
  const out: string[] = [];
  if (Array.isArray(book.theme)) out.push(...book.theme.filter((t): t is string => typeof t === 'string' && Boolean(t)));
  if (Array.isArray(book.tag)) out.push(...book.tag.filter((t): t is string => typeof t === 'string' && Boolean(t)));
  for (const list of [book.theme_list, book.tag_list]) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (typeof item === 'string' && item) out.push(item);
      else if (item && typeof item === 'object') {
        const label = item.name || item.text || '';
        if (label) out.push(label);
      }
    }
  }
  return [...new Set(out)];
}

function extractEmittedSlugs(html: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const match of html.matchAll(/href=["']\/episodes\/episode-\d+-([a-z0-9-]+)-([a-f0-9]{16,})-[a-z0-9]+/gi)) {
    const slug = match[1];
    const bookId = match[2];
    if (bookId && slug && !map.has(bookId)) {
      map.set(bookId, slug);
    }
  }
  for (const match of html.matchAll(/href=["']\/movie\/([a-z0-9-]+)-([a-f0-9]{16,})["'?#]/gi)) {
    const slug = match[1];
    const bookId = match[2];
    if (bookId && slug && !map.has(bookId)) {
      map.set(bookId, slug);
    }
  }
  return map;
}

function splitReelShortId(value: string): { bookId: string; slug: string } {
  const [bookId, ...rest] = value.split(':');
  if (!bookId) throw new Error('Invalid ReelShort id');
  return { bookId, slug: rest.join(':') || 'drama' };
}

export async function fetchReelShortCatalog(): Promise<DramaCard[]> {
  // ponytail: one finite official homepage hydration response; add pagination only when first-party state exposes it.
  const html = await fetchHtml('/');
  const nextData = parseNextData(html);
  const props = (nextData.props as Record<string, unknown> | undefined)?.pageProps as Record<string, unknown> | undefined;
  const fallback = props?.fallback as Record<string, unknown> | undefined;
  const webInfo = fallback?.['/api/ms/hall/webInfo'] as WebInfoPayload | undefined;
  if (!webInfo) throw new Error('ReelShort webInfo payload missing');

  const emittedSlugs = extractEmittedSlugs(html);
  const unique = new Map<string, DramaCard>();

  const ingest = (book?: ReelShortBook) => {
    if (!book || !book.book_id) return;
    const bookId = String(book.book_id).trim();
    if (!bookId) return;

    const title = String(book.book_title || '').trim();
    const coverUrl = String(book.book_pic || book.default_pic || '').trim();
    const episodeCount = Number(book.chapter_count || 0);
    const tags = extractTags(book);
    const slug = emittedSlugs.get(bookId) || slugify(title || bookId);
    const providerDramaId = `${bookId}:${slug}`;

    const existing = unique.get(bookId);
    if (!existing) {
      unique.set(bookId, {
        id: `reelshort:${providerDramaId}`,
        providerSlug: 'reelshort',
        providerDramaId,
        title: title || bookId,
        coverUrl,
        episodeCount,
        tags,
        isPremium: false,
        providerName: 'ReelShort',
        vipLevel: 'FREE',
      });
    } else {
      if ((!existing.title || existing.title === bookId) && title) existing.title = title;
      if (!existing.coverUrl && coverUrl) existing.coverUrl = coverUrl;
      if (!existing.episodeCount && episodeCount) existing.episodeCount = episodeCount;
      if (existing.tags.length === 0 && tags.length > 0) existing.tags = tags;
    }
  };

  for (const shelf of webInfo.bookShelfList || []) {
    for (const book of shelf.books || []) {
      ingest(book);
    }
  }
  for (const banner of webInfo.banners || []) {
    ingest(banner.jump_param);
  }

  return [...unique.values()];
}

async function fetchMovieData(value: string): Promise<{ bookId: string; slug: string; data: ReelShortBook }> {
  const { bookId, slug } = splitReelShortId(value);
  const html = await fetchHtml(`/movie/${encodeURIComponent(slug)}-${encodeURIComponent(bookId)}`);
  const nextData = parseNextData(html);
  const pageProps = (nextData.props as Record<string, unknown> | undefined)?.pageProps as Record<string, unknown> | undefined;
  const data = pageProps?.data as ReelShortBook | undefined;
  if (!data) throw new Error('ReelShort movie payload missing');
  return { bookId, slug, data };
}

export async function fetchReelShortDetail(value: string): Promise<DramaDetail> {
  const { bookId, data } = await fetchMovieData(value);
  const chapters = (data.online_base || []).filter((ch) => Number(ch.serial_number || 0) >= 1);
  const tags = extractTags(data);

  return {
    id: `reelshort:${value}`,
    providerSlug: 'reelshort',
    providerDramaId: value,
    title: data.book_title || bookId,
    coverUrl: data.book_pic || data.default_pic || '',
    episodeCount: chapters.length || Number(data.chapter_count || 0),
    synopsis: data.special_desc || '',
    genres: tags,
    tags,
    isPremium: false,
    providerName: 'ReelShort',
    vipLevel: 'FREE',
    language: 'en',
    lastUpdated: new Date().toISOString(),
  };
}

export async function fetchReelShortEpisodes(value: string): Promise<EpisodeItem[]> {
  const { bookId, data } = await fetchMovieData(value);
  const paidStart = Number(data.paid_start || 0);
  const chapters = (data.online_base || []).filter((ch) => Number(ch.serial_number || 0) >= 1);

  return chapters.map((chapter, index) => {
    const epNo = Number(chapter.serial_number || index + 1);
    const chapterId = String(chapter.chapter_id || epNo);
    return {
      episodeId: `reelshort:${bookId}:${chapterId}`,
      providerEpisodeId: String(epNo),
      chapterId,
      episodeNo: epNo,
      title: `Episode ${epNo}`,
      durationMs: 0,
      isLocked: paidStart > 0 && epNo >= paidStart,
    };
  });
}

export async function getReelShortPlayback(value: string, episodeId: string): Promise<PlaybackResponse> {
  const { bookId, slug, data } = await fetchMovieData(value);
  const chapters = (data.online_base || []).filter((ch) => Number(ch.serial_number || 0) >= 1);
  const epNo = Number.parseInt(episodeId, 10);
  const chapter = chapters.find(
    (ch) => String(ch.chapter_id) === episodeId || (Number.isFinite(epNo) && Number(ch.serial_number) === epNo)
  );
  if (!chapter?.chapter_id) throw new Error('ReelShort chapter not found');

  const serialNo = Number(chapter.serial_number || epNo || 1);
  const epHtml = await fetchHtml(
    `/episodes/episode-${serialNo}-${encodeURIComponent(slug)}-${encodeURIComponent(bookId)}-${encodeURIComponent(chapter.chapter_id)}`
  );
  const nextData = parseNextData(epHtml);
  const pageProps = (nextData.props as Record<string, unknown> | undefined)?.pageProps as Record<string, unknown> | undefined;
  const epData = pageProps?.data as ReelShortBook | undefined;
  const streamUrl = epData?.video_url || '';
  if (!streamUrl) throw new Error('ReelShort playback unavailable');

  return {
    streamUrl,
    mimeType: streamUrl.includes('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp4',
    expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
  };
}

export const reelShortProvider = {
  id: 'reelshort',
  slug: 'reelshort',
  name: 'ReelShort',
  status: 'active' as const,
  websiteUrl: BASE,
  description: 'ReelShort',
  rating: 0,
  dramaCount: 0,
  episodeCount: 0,
  logoUrl: undefined,
};
