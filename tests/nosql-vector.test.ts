import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  LocalNoSqlVectorStore,
  cosineSimilarity,
  createNoSqlVectorClient,
  embedText,
} from '@/lib/db/nosql-vector';
import { getSupabaseClient, isNoSqlVectorDriver, resetDbClient } from '@/lib/db/client';

describe('LocalNoSqlVectorStore', () => {
  const tempDirs: string[] = [];

  function makeTempDir() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dracin-nosql-vector-'));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    delete process.env.DB_DRIVER;
    delete process.env.NOSQL_VECTOR_DIR;
    resetDbClient();
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('produces normalized embeddings with high similarity for related text', () => {
    const a = embedText('CEO Billionaire Secret Romance');
    const b = embedText('Secret Romance with CEO Billionaire');
    const c = embedText('Ancient Martial Arts Sword Cultivation');

    expect(cosineSimilarity(a, b)).toBeGreaterThan(0.8);
    expect(cosineSimilarity(a, b)).toBeGreaterThan(cosineSimilarity(a, c));
  });

  it('seeds providers automatically and supports CRUD, upsert, joins, and vector textSearch', async () => {
    const dir = makeTempDir();
    const store = new LocalNoSqlVectorStore(dir);
    const db = createNoSqlVectorClient(store);

    // Auto-seeded providers from catalog.json
    const { data: seededProviders, error: providerErr } = await db
      .from('providers')
      .select('slug, name')
      .eq('status', 'active');
    expect(providerErr).toBeNull();
    expect(Array.isArray(seededProviders)).toBe(true);
    expect((seededProviders as unknown[]).length).toBeGreaterThan(0);

    const firstProvider = (seededProviders as Array<{ slug: string; name: string }>)[0];

    // Upsert dramas with composite onConflict
    const { data: upserted, error: upsertErr } = await db
      .from('dramas')
      .upsert(
        [
          {
            provider_slug: firstProvider.slug,
            provider_drama_id: 'd-1',
            title: 'Flash Marriage with the Hidden CEO',
            synopsis: 'A sudden contract marriage turns into true love.',
            genres: ['Romance', 'CEO'],
            popularity_score: 98,
          },
          {
            provider_slug: firstProvider.slug,
            provider_drama_id: 'd-2',
            title: 'Dragon King Returns to the City',
            synopsis: 'An immortal warrior returns to protect his family.',
            genres: ['Action', 'Urban'],
            popularity_score: 85,
          },
        ],
        { onConflict: 'provider_slug,provider_drama_id' }
      )
      .select('*');
    expect(upsertErr).toBeNull();
    expect((upserted as unknown[]).length).toBe(2);

    // Upsert again with same composite key updates instead of duplicating
    await db
      .from('dramas')
      .upsert(
        {
          provider_slug: firstProvider.slug,
          provider_drama_id: 'd-1',
          title: 'Flash Marriage with the Hidden CEO',
          popularity_score: 99,
        },
        { onConflict: 'provider_slug,provider_drama_id' }
      );

    const { count } = await db.from('dramas').select('*', { count: 'exact', head: true });
    expect(count).toBe(2);

    // Vector-powered textSearch + inner join with providers
    const { data: searchHits, error: searchErr } = await db
      .from('dramas')
      .select('*, providers!inner(name)')
      .textSearch('title', 'hidden ceo marriage')
      .limit(5);
    expect(searchErr).toBeNull();
    const hits = searchHits as Array<{ title: string; providers: { name: string } }>;
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].title).toBe('Flash Marriage with the Hidden CEO');
    expect(hits[0].providers.name).toBe(firstProvider.name);

    // Verify persistence on disk
    expect(fs.existsSync(path.join(dir, 'dramas.json'))).toBe(true);
    const reloadedStore = new LocalNoSqlVectorStore(dir);
    expect(reloadedStore.getAll('dramas').length).toBe(2);
  });

  it('activates NoSQL-Vector driver when DB_DRIVER=nosql-vector', async () => {
    const dir = makeTempDir();
    process.env.DB_DRIVER = 'nosql-vector';
    process.env.NOSQL_VECTOR_DIR = dir;
    resetDbClient();

    expect(isNoSqlVectorDriver()).toBe(true);
    const client = getSupabaseClient();
    const { data, error } = await client.from('providers').select('slug').limit(3);
    expect(error).toBeNull();
    expect((data as unknown[]).length).toBeGreaterThan(0);
  });
});
