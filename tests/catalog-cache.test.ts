import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  clearCatalogCache,
  getCacheSettings,
  getCatalogCacheStats,
  readCatalogCache,
  saveCacheSettings,
  writeCatalogCache,
} from '@/lib/cache/catalog-cache';

describe('Persistent Catalog Disk Cache', () => {
  const dirs: string[] = [];

  function useTempCacheDir() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dracin-catalog-cache-'));
    dirs.push(dir);
    process.env.CATALOG_CACHE_DIR = dir;
    return dir;
  }

  afterEach(() => {
    delete process.env.CATALOG_CACHE_DIR;
    for (const dir of dirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('defaults to enabled with 7-day (1 week) TTL and persists settings & entries on disk', () => {
    useTempCacheDir();
    const initial = getCacheSettings();
    expect(initial.enabled).toBe(true);
    expect(initial.ttlDays).toBe(7);

    writeCatalogCache('home:test', { count: 42 });
    expect(readCatalogCache<{ count: number }>('home:test')).toEqual({ count: 42 });

    const stats = getCatalogCacheStats();
    expect(stats.entryCount).toBe(1);
    expect(stats.totalSizeBytes).toBeGreaterThan(0);

    saveCacheSettings({ enabled: true, ttlDays: 14 });
    expect(getCacheSettings().ttlDays).toBe(14);

    // Disabling cache bypasses reads
    saveCacheSettings({ enabled: false });
    expect(readCatalogCache('home:test')).toBeNull();

    // Clearing cache removes all entries
    saveCacheSettings({ enabled: true });
    const cleared = clearCatalogCache();
    expect(cleared.deletedCount).toBe(1);
    expect(getCatalogCacheStats().entryCount).toBe(0);
  });
});
