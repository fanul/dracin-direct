import type { DramaCard, DramaDetail, EpisodeItem, PlaybackResponse } from '@/lib/types';

const BASE = 'https://www.goodshort.com';
const SEARCH_API = `${BASE}/hwycreels/genres/search`;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

type GoodShortRow = {
  bookId?: string | number;
  bookName?: string;
  bookResourceUrl?: string;
  cover?: string;
  introduction?: string;
  chapterCount?: number;
  defaultChapterId?: string | number;
  defaultChapterName?: string;
  chapterResourceUrl?: string;
  genreList?: Array<string | { name?: string; desc?: string }>;
  tagsList?: Array<string | { name?: string; desc?: string }>;
  language?: string;
  writeStatus?: string;
};

type GoodShortSearchResponse = {
  status?: number;
  success?: boolean;
  data?: {
    books?: {
      total?: number;
      size?: number;
      records?: GoodShortRow[];
    };
  };
};

type GoodShortChapter = {
  id?: string | number;
  bookId?: string | number;
  chapterName?: string;
  price?: number;
  index?: number;
  playTime?: number;
  m3u8Path?: string;
  chapterResourceUrl?: string;
};

export interface GoodShortCrawlTelemetry {
  raw: number;
  unique: number;
  duplicates: number;
  pages: number;
  declaredTotal: number;
  cards: DramaCard[];
}

function extractLabels(row: GoodShortRow): string[] {
  const out: string[] = [];
  for (const list of [row.genreList, row.tagsList]) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (typeof item === 'string' && item.trim()) out.push(item.trim());
      else if (item && typeof item === 'object') {
        const label = (item.name || item.desc || '').trim();
        if (label) out.push(label);
      }
    }
  }
  return [...new Set(out)];
}

function mapRowToCard(row: GoodShortRow): DramaCard | null {
  const bookId = row.bookId !== undefined && row.bookId !== null ? String(row.bookId).trim() : '';
  if (!bookId) return null;
  const resourceUrl = (row.bookResourceUrl || '').trim() || bookId;
  const title = (row.bookName || '').trim() || bookId;
  const coverUrl = (row.cover || '').trim();
  const episodeCount = Number(row.chapterCount || 0);
  const tags = extractLabels(row);

  return {
    id: `goodshort:${resourceUrl}`,
    providerSlug: 'goodshort',
    providerDramaId: resourceUrl,
    title,
    coverUrl,
    episodeCount,
    tags,
    isPremium: false,
    providerName: 'GoodShort',
    vipLevel: 'FREE',
  };
}

function extractBookIdFromResource(resourceUrl: string): string {
  const match = resourceUrl.match(/-(\d+)$/) || resourceUrl.match(/^(\d+)$/);
  return match ? match[1] : resourceUrl;
}

export function parseGoodShortInitialState(html: string): Record<string, unknown> {
  const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
  const target = scripts.find((s) => s.includes('window.__INITIAL_STATE__')) || '';
  if (!target) throw new Error('GoodShort __INITIAL_STATE__ missing');

  const marker = 'window.__INITIAL_STATE__=';
  const startIdx = target.indexOf(marker);
  if (startIdx < 0) throw new Error('GoodShort __INITIAL_STATE__ marker missing');

  let jsonSlice = target.slice(startIdx + marker.length).trim();
  const iifeIdx = jsonSlice.indexOf(';(function(');
  if (iifeIdx >= 0) {
    jsonSlice = jsonSlice.slice(0, iifeIdx);
  } else if (jsonSlice.endsWith(';')) {
    jsonSlice = jsonSlice.slice(0, -1);
  }

  return JSON.parse(jsonSlice) as Record<string, unknown>;
}

async function postSearchPage(pageNo: number, pageSize: number): Promise<GoodShortSearchResponse> {
  const response = await fetch(SEARCH_API, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': UA,
      Origin: BASE,
      Referer: `${BASE}/`,
    },
    body: JSON.stringify({ pageNo, pageSize }),
    cache: 'no-store',
  });
  if (!response.ok) throw new Error(`GoodShort search HTTP ${response.status}`);
  return (await response.json()) as GoodShortSearchResponse;
}

export async function fetchGoodShortCatalogWithTelemetry(options?: {
  pageSize?: number;
  maxPages?: number;
  strictReconcile?: boolean;
}): Promise<GoodShortCrawlTelemetry> {
  const requestedPageSize = options?.pageSize ?? 100;
  const maxPages = options?.maxPages;
  const strictReconcile = options?.strictReconcile ?? maxPages === undefined;

  const runOnce = async (): Promise<GoodShortCrawlTelemetry> => {
    const first = await postSearchPage(1, requestedPageSize);
    if (first.status !== 0 || first.success !== true || !Array.isArray(first.data?.books?.records)) {
      throw new Error('GoodShort catalog invalid response');
    }

    const declaredTotal = Number(first.data.books.total);
    if (!Number.isFinite(declaredTotal) || declaredTotal < 0) {
      throw new Error('GoodShort catalog invalid total');
    }

    const effectivePageSize = Number(first.data.books.size) > 0 ? Number(first.data.books.size) : requestedPageSize;
    const uniqueByBookId = new Map<string, DramaCard>();
    let raw = 0;
    let duplicates = 0;
    let pages = 0;

    const ingestRecords = (records: GoodShortRow[]) => {
      raw += records.length;
      for (const row of records) {
        const bookId = row.bookId !== undefined && row.bookId !== null ? String(row.bookId).trim() : '';
        if (!bookId) continue;
        const mapped = mapRowToCard(row);
        if (!mapped) continue;

        const existing = uniqueByBookId.get(bookId);
        if (!existing) {
          uniqueByBookId.set(bookId, mapped);
        } else {
          duplicates += 1;
          if (!existing.coverUrl && mapped.coverUrl) existing.coverUrl = mapped.coverUrl;
          if (!existing.episodeCount && mapped.episodeCount) existing.episodeCount = mapped.episodeCount;
          if (existing.tags.length === 0 && mapped.tags.length > 0) existing.tags = mapped.tags;
        }
      }
    };

    if (first.data.books.records.length > 0) {
      pages = 1;
      ingestRecords(first.data.books.records);
    }

    let pageNo = 2;
    // ponytail: sequential pages make total reconciliation deterministic; add bounded concurrency only if measured crawl time requires it.
    while (raw < declaredTotal && (!maxPages || pageNo <= maxPages)) {
      const next = await postSearchPage(pageNo, effectivePageSize);
      if (next.status !== 0 || next.success !== true || !Array.isArray(next.data?.books?.records)) {
        throw new Error(`GoodShort catalog invalid response on page ${pageNo}`);
      }
      const nextTotal = Number(next.data.books.total);
      if (strictReconcile && nextTotal !== declaredTotal) {
        throw new Error(`GoodShort catalog total drifted (${declaredTotal} -> ${nextTotal})`);
      }

      const records = next.data.books.records;
      if (records.length === 0) {
        if (strictReconcile && raw < declaredTotal) {
          throw new Error(`GoodShort catalog ended early (${raw} / ${declaredTotal})`);
        }
        break;
      }

      pages += 1;
      ingestRecords(records);

      if (strictReconcile && raw > declaredTotal) {
        throw new Error(`GoodShort catalog overshot declared total (${raw} > ${declaredTotal})`);
      }

      pageNo += 1;
    }

    const cards = [...uniqueByBookId.values()];
    return {
      raw,
      unique: cards.length,
      duplicates,
      pages,
      declaredTotal,
      cards,
    };
  };

  try {
    return await runOnce();
  } catch (err) {
    if (!strictReconcile) throw err;
    return runOnce();
  }
}

export async function fetchGoodShortCatalog(options?: { pageSize?: number; maxPages?: number }): Promise<DramaCard[]> {
  const result = await fetchGoodShortCatalogWithTelemetry({
    pageSize: options?.pageSize ?? 100,
    maxPages: options?.maxPages,
    strictReconcile: options?.maxPages === undefined,
  });
  return result.cards;
}

async function fetchHtml(path: string): Promise<string> {
  const response = await fetch(`${BASE}${path}`, {
    headers: { 'User-Agent': UA, Accept: 'text/html' },
    cache: 'no-store',
  });
  if (!response.ok) throw new Error(`GoodShort HTTP ${response.status}`);
  return response.text();
}

async function fetchChaptersFromOfficialPage(bookResourceUrl: string): Promise<{
  chapters: GoodShortChapter[];
  bookInfo?: Record<string, unknown>;
}> {
  const epsHtml = await fetchHtml(`/episodes/${encodeURIComponent(bookResourceUrl)}`);
  try {
    const state = parseGoodShortInitialState(epsHtml);
    const catalog = (state.BookCatalog as { chapterList?: GoodShortChapter[] } | undefined)?.chapterList;
    const readList = (state.BookRead as { chapterList?: GoodShortChapter[]; bookInfo?: Record<string, unknown> } | undefined);
    const detail = (state.BookDetail as { bookInfo?: Record<string, unknown> } | undefined)?.bookInfo;
    const chapters = Array.isArray(catalog) && catalog.length > 0
      ? catalog
      : Array.isArray(readList?.chapterList) && readList.chapterList.length > 0
        ? readList.chapterList
        : [];
    if (chapters.length > 0) {
      return { chapters, bookInfo: detail || readList?.bookInfo };
    }
  } catch {
    // Fall back to parsing canonical /episode/{bookResourceUrl}/{chapterResourceUrl} links
  }

  const escaped = bookResourceUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`href=["']\\/episode\\/${escaped}\\/([^"'?#]+)["']`, 'gi');
  const seen = new Set<string>();
  const chapters: GoodShortChapter[] = [];
  for (const match of epsHtml.matchAll(re)) {
    const chapterResourceUrl = match[1];
    if (seen.has(chapterResourceUrl)) continue;
    seen.add(chapterResourceUrl);
    const parts = chapterResourceUrl.match(/^(\d+)-(\d+)$/);
    chapters.push({
      id: parts ? parts[2] : chapterResourceUrl,
      bookId: extractBookIdFromResource(bookResourceUrl),
      chapterName: parts ? parts[1] : String(chapters.length + 1),
      index: chapters.length,
      price: 0,
      chapterResourceUrl,
    });
  }
  return { chapters };
}

export async function fetchGoodShortDetail(bookResourceUrl: string): Promise<DramaDetail> {
  const dramaHtml = await fetchHtml(`/drama/${encodeURIComponent(bookResourceUrl)}`);
  const state = parseGoodShortInitialState(dramaHtml);
  const bookInfoModule = state.BookInfoModule as { book?: Record<string, unknown> } | undefined;
  const bookDetail = state.BookDetail as { bookInfo?: Record<string, unknown>; book?: Record<string, unknown> } | undefined;
  const info = bookInfoModule?.book || bookDetail?.bookInfo || bookDetail?.book || {};
  const title = String(info.bookName || info.title || bookResourceUrl);
  const coverUrl = String(info.cover || info.coverUrl || '');
  const synopsis = String(info.introduction || info.desc || '');
  const episodeCount = Number(info.chapterCount || 0);
  const tags = extractLabels(info as GoodShortRow);

  return {
    id: `goodshort:${bookResourceUrl}`,
    providerSlug: 'goodshort',
    providerDramaId: bookResourceUrl,
    title,
    coverUrl,
    episodeCount,
    synopsis,
    genres: tags,
    tags,
    isPremium: false,
    providerName: 'GoodShort',
    vipLevel: 'FREE',
    language: String(info.language || 'en'),
    lastUpdated: new Date().toISOString(),
  };
}

export async function fetchGoodShortEpisodes(bookResourceUrl: string): Promise<EpisodeItem[]> {
  const { chapters } = await fetchChaptersFromOfficialPage(bookResourceUrl);
  return chapters.map((ch, idx) => {
    const epNo = Number(ch.index !== undefined ? Number(ch.index) + 1 : Number.parseInt(String(ch.chapterName || idx + 1), 10) || idx + 1);
    const chapterId = String(ch.id || epNo);
    const price = Number(ch.price ?? 0);
    return {
      episodeId: `goodshort:${bookResourceUrl}:${chapterId}`,
      providerEpisodeId: ch.chapterResourceUrl || String(epNo),
      chapterId,
      episodeNo: epNo,
      title: ch.chapterName ? `Episode ${Number.parseInt(ch.chapterName, 10) || epNo}` : `Episode ${epNo}`,
      durationMs: Number(ch.playTime || 0) * 1000,
      isLocked: price > 0,
    };
  });
}

export async function getGoodShortPlayback(bookResourceUrl: string, episodeToken: string): Promise<PlaybackResponse> {
  const { chapters } = await fetchChaptersFromOfficialPage(bookResourceUrl);
  const numericEp = Number.parseInt(episodeToken, 10);
  const selected = chapters.find(
    (ch, idx) =>
      ch.chapterResourceUrl === episodeToken ||
      String(ch.id) === episodeToken ||
      (Number.isFinite(numericEp) && (Number(ch.index !== undefined ? Number(ch.index) + 1 : idx + 1) === numericEp))
  );

  if (!selected || !selected.chapterResourceUrl) {
    throw new Error('GoodShort episode not found');
  }

  // Reject locked or positive-price chapters BEFORE any episode/manifest request
  if (Number(selected.price ?? 0) > 0) {
    throw new Error('GoodShort chapter is locked (paid)');
  }

  const epHtml = await fetchHtml(`/episode/${encodeURIComponent(bookResourceUrl)}/${encodeURIComponent(selected.chapterResourceUrl)}`);
  const state = parseGoodShortInitialState(epHtml);
  const bookRead = state.BookRead as { chapterInfo?: GoodShortChapter; chapterList?: GoodShortChapter[] } | undefined;
  const chapterInfo =
    bookRead?.chapterInfo ||
    bookRead?.chapterList?.find((ch) => String(ch.id) === String(selected.id));

  if (!chapterInfo) {
    throw new Error('GoodShort chapterInfo missing');
  }

  const expectedBookId = extractBookIdFromResource(bookResourceUrl);
  if (chapterInfo.bookId && String(chapterInfo.bookId) !== expectedBookId) {
    throw new Error('GoodShort bookId mismatch');
  }
  if (selected.id && chapterInfo.id && String(chapterInfo.id) !== String(selected.id)) {
    throw new Error('GoodShort chapterId mismatch');
  }
  if (Number(chapterInfo.price ?? 0) > 0) {
    throw new Error('GoodShort chapter is locked (paid)');
  }
  if (!chapterInfo.m3u8Path) {
    throw new Error('GoodShort playback unavailable');
  }

  return {
    streamUrl: chapterInfo.m3u8Path,
    mimeType: 'application/vnd.apple.mpegurl',
    expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
  };
}

export const goodShortProvider = {
  id: 'goodshort',
  slug: 'goodshort',
  name: 'GoodShort',
  status: 'active' as const,
  websiteUrl: BASE,
  description: 'GoodShort',
  rating: 0,
  dramaCount: 0,
  episodeCount: 0,
  logoUrl: undefined,
};
