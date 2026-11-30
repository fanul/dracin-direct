import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface CatalogCacheSettings {
  enabled: boolean;
  ttlDays: number;
  updatedAt: string;
}

export interface CatalogCacheStats {
  enabled: boolean;
  ttlDays: number;
  entryCount: number;
  totalSizeBytes: number;
  newestEntryAt: string | null;
  updatedAt: string;
}

interface CacheEnvelope<T> {
  key: string;
  createdAt: string;
  expiresAt: number;
  data: T;
}

const DEFAULT_TTL_DAYS = 7; // Default 1 minggu sekali baru call API lagi
const DAY_MS = 24 * 60 * 60 * 1000;

function getCacheRoot(): string {
  return path.resolve(process.env.CATALOG_CACHE_DIR || path.join(process.cwd(), '.data', 'catalog-cache'));
}

function getEntriesDir(): string {
  return path.join(getCacheRoot(), 'entries');
}

function getSettingsPath(): string {
  return path.join(getCacheRoot(), 'settings.json');
}

function ensureDirs(): void {
  const entriesDir = getEntriesDir();
  if (!fs.existsSync(entriesDir)) {
    fs.mkdirSync(entriesDir, { recursive: true });
  }
}

function entryFilePath(key: string): string {
  const hash = crypto.createHash('sha1').update(key).digest('hex');
  return path.join(getEntriesDir(), `${hash}.json`);
}

function atomicWriteJson(target: string, payload: unknown): void {
  ensureDirs();
  const serialized = JSON.stringify(payload);
  const temp = `${target}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(temp, serialized, 'utf8');
    fs.renameSync(temp, target);
  } catch {
    fs.writeFileSync(target, serialized, 'utf8');
    try {
      if (fs.existsSync(temp)) fs.unlinkSync(temp);
    } catch {
      // ignore cleanup error
    }
  }
}

export function getCacheSettings(): CatalogCacheSettings {
  const fallback: CatalogCacheSettings = {
    enabled: true,
    ttlDays: DEFAULT_TTL_DAYS,
    updatedAt: new Date(0).toISOString(),
  };

  try {
    const file = getSettingsPath();
    if (!fs.existsSync(file)) return fallback;
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<CatalogCacheSettings>;
    const ttlDays = Number(parsed.ttlDays);
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : true,
      ttlDays: Number.isFinite(ttlDays) && ttlDays >= 1 && ttlDays <= 30 ? Math.round(ttlDays) : DEFAULT_TTL_DAYS,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : fallback.updatedAt,
    };
  } catch {
    return fallback;
  }
}

export function saveCacheSettings(input: { enabled?: boolean; ttlDays?: number }): CatalogCacheSettings {
  const current = getCacheSettings();
  const ttlDaysRaw = input.ttlDays !== undefined ? Number(input.ttlDays) : current.ttlDays;
  const ttlDays = Number.isFinite(ttlDaysRaw) ? Math.min(30, Math.max(1, Math.round(ttlDaysRaw))) : current.ttlDays;

  const next: CatalogCacheSettings = {
    enabled: typeof input.enabled === 'boolean' ? input.enabled : current.enabled,
    ttlDays,
    updatedAt: new Date().toISOString(),
  };

  atomicWriteJson(getSettingsPath(), next);
  return next;
}

export function readCatalogCache<T>(key: string): T | null {
  const settings = getCacheSettings();
  if (!settings.enabled) return null;

  try {
    const file = entryFilePath(key);
    if (!fs.existsSync(file)) return null;
    const envelope = JSON.parse(fs.readFileSync(file, 'utf8')) as CacheEnvelope<T>;
    if (!envelope || typeof envelope.expiresAt !== 'number') return null;
    if (Date.now() > envelope.expiresAt) {
      return null;
    }
    return envelope.data;
  } catch {
    return null;
  }
}

export function writeCatalogCache<T>(key: string, data: T): void {
  const settings = getCacheSettings();
  if (!settings.enabled) return;

  try {
    const now = Date.now();
    const envelope: CacheEnvelope<T> = {
      key,
      createdAt: new Date(now).toISOString(),
      expiresAt: now + settings.ttlDays * DAY_MS,
      data,
    };
    atomicWriteJson(entryFilePath(key), envelope);
  } catch {
    // Non-fatal disk cache write error
  }
}

export async function getOrFetchCatalogCache<T>(
  key: string,
  fetcher: () => Promise<T>,
  options?: { forceRefresh?: boolean; skipCache?: boolean }
): Promise<{ data: T; cache: 'hit' | 'miss' }> {
  const bypass = options?.skipCache || process.env.NODE_ENV === 'test';
  if (!bypass && !options?.forceRefresh) {
    const cached = readCatalogCache<T>(key);
    if (cached !== null) {
      return { data: cached, cache: 'hit' };
    }
  }

  const fresh = await fetcher();
  if (!bypass) {
    writeCatalogCache(key, fresh);
  }
  return { data: fresh, cache: 'miss' };
}

export function clearCatalogCache(): { deletedCount: number } {
  let deletedCount = 0;
  try {
    const dir = getEntriesDir();
    if (!fs.existsSync(dir)) return { deletedCount: 0 };
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith('.json')) continue;
      try {
        fs.unlinkSync(path.join(dir, name));
        deletedCount += 1;
      } catch {
        // ignore individual delete error
      }
    }
  } catch {
    // ignore
  }
  return { deletedCount };
}

export function getCatalogCacheStats(): CatalogCacheStats {
  const settings = getCacheSettings();
  let entryCount = 0;
  let totalSizeBytes = 0;
  let newestMs = 0;

  try {
    const dir = getEntriesDir();
    if (fs.existsSync(dir)) {
      for (const name of fs.readdirSync(dir)) {
        if (!name.endsWith('.json')) continue;
        try {
          const stat = fs.statSync(path.join(dir, name));
          entryCount += 1;
          totalSizeBytes += stat.size;
          if (stat.mtimeMs > newestMs) newestMs = stat.mtimeMs;
        } catch {
          // ignore
        }
      }
    }
  } catch {
    // ignore
  }

  return {
    enabled: settings.enabled,
    ttlDays: settings.ttlDays,
    entryCount,
    totalSizeBytes,
    newestEntryAt: newestMs > 0 ? new Date(newestMs).toISOString() : null,
    updatedAt: settings.updatedAt,
  };
}
