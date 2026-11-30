import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fetchGoodShortCatalogWithTelemetry,
  fetchGoodShortEpisodes,
  getGoodShortPlayback,
} from '@/lib/providers/goodshort';

const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } });
const stateHtml = (state: Record<string, unknown>) =>
  new Response(
    `<script>window.__INITIAL_STATE__=${JSON.stringify(state)};(function(){})();</script>`,
    { status: 200, headers: { 'content-type': 'text/html' } }
  );

describe('GoodShort direct first-party provider', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('crawls sequential pages, tracks raw/unique/duplicates telemetry, retains richer B, and makes no guessed ID calls', async () => {
    const requestedPages: number[] = [];
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body || '{}')) as { pageNo: number };
      requestedPages.push(body.pageNo);
      if (body.pageNo === 1) {
        return json({
          status: 0,
          success: true,
          data: {
            books: {
              total: 4,
              size: 2,
              records: [
                { bookId: 'A', bookName: 'Book A', bookResourceUrl: 'book-a-1', cover: 'https://img.test/a.jpg', chapterCount: 50 },
                { bookId: 'B', bookName: 'Rich Book B', bookResourceUrl: 'book-b-2', cover: 'https://img.test/b-rich.jpg', chapterCount: 60, genreList: ['Romance'] },
              ],
            },
          },
        });
      }
      if (body.pageNo === 2) {
        return json({
          status: 0,
          success: true,
          data: {
            books: {
              total: 4,
              size: 2,
              records: [
                { bookId: 'B', bookName: 'Sparse Duplicate B', bookResourceUrl: 'book-b-2', cover: '', chapterCount: 0, genreList: [] },
                { bookId: 'C', bookName: 'Book C', bookResourceUrl: 'book-c-3', cover: 'https://img.test/c.jpg', chapterCount: 40 },
              ],
            },
          },
        });
      }
      return json({
        status: 0,
        success: true,
        data: { books: { total: 4, size: 2, records: [] } },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    // Non-strict run with maxPages=3 allows verifying empty page 3 stop when total > raw; strict run stops exactly at raw === declaredTotal
    const result = await fetchGoodShortCatalogWithTelemetry({ pageSize: 2, strictReconcile: true });
    expect(requestedPages).toEqual([1, 2]);
    expect(result.raw).toBe(4);
    expect(result.unique).toBe(3);
    expect(result.duplicates).toBe(1);
    expect(result.cards.map((c) => c.providerDramaId)).toEqual(['book-a-1', 'book-b-2', 'book-c-3']);
    expect(result.cards[1]).toMatchObject({
      title: 'Rich Book B',
      coverUrl: 'https://img.test/b-rich.jpg',
      episodeCount: 60,
      tags: ['Romance'],
    });
  });

  it('rejects locked/positive-price chapters before any episode request and resolves free chapters', async () => {
    const bookResource = 'born-in-dust-31001002357';
    const chaptersState = {
      BookCatalog: {
        chapterList: [
          { id: 12571808, bookId: '31001002357', chapterName: '001', index: 0, price: 0, chapterResourceUrl: '001-12571808' },
          { id: 12571815, bookId: '31001002357', chapterName: '008', index: 7, price: 128, chapterResourceUrl: '008-12571815' },
        ],
      },
    };
    const freeEpState = {
      BookRead: {
        chapterInfo: {
          id: 12571808,
          bookId: '31001002357',
          chapterName: '001',
          price: 0,
          m3u8Path: 'https://v3.goodshort.com/mts/books/test/index.m3u8',
        },
      },
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/episodes/')) return stateHtml(chaptersState);
      if (url.includes('/episode/')) return stateHtml(freeEpState);
      throw new Error(`Unexpected URL: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const episodes = await fetchGoodShortEpisodes(bookResource);
    expect(episodes[0].isLocked).toBe(false);
    expect(episodes[1].isLocked).toBe(true);

    // Locked chapter rejected BEFORE requesting /episode/...
    fetchMock.mockClear();
    await expect(getGoodShortPlayback(bookResource, '008-12571815')).rejects.toThrow(/locked/i);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain('/episodes/');

    // Free chapter resolves HLS manifest
    const playback = await getGoodShortPlayback(bookResource, '001-12571808');
    expect(playback.mimeType).toBe('application/vnd.apple.mpegurl');
    expect(playback.streamUrl).toContain('index.m3u8');
  });
});
