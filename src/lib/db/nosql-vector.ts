import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import catalogData from '../providers/catalog.json';

export const VECTOR_DIMENSIONS = 128;

export interface VectorSearchHit<T = Record<string, unknown>> {
  document: T;
  score: number;
}

interface CollectionFile {
  documents: Record<string, Record<string, unknown>>;
  vectors: Record<string, number[]>;
}

type FilterFn = (row: Record<string, unknown>) => boolean;

interface OrderSpec {
  column: string;
  ascending: boolean;
  nullsFirst?: boolean;
}

interface SelectOptions {
  count?: 'exact' | 'planned' | 'estimated';
  head?: boolean;
}

interface UpsertOptions {
  onConflict?: string;
  ignoreDuplicates?: boolean;
}

/**
 * Deterministic 128-dim L2-normalized hashed n-gram + token embedding.
 * Zero external API/server dependencies for fast local development vector search.
 */
export function embedText(text: string, dimensions: number = VECTOR_DIMENSIONS): number[] {
  const vec = new Array<number>(dimensions).fill(0);
  const normalized = text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!normalized) {
    return vec;
  }

  const tokens = normalized.split(' ').filter(Boolean);
  const addFeature = (feature: string, weight: number) => {
    let hash = 2166136261;
    for (let i = 0; i < feature.length; i++) {
      hash ^= feature.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const idx = Math.abs(hash) % dimensions;
    const sign = (hash & 1) === 0 ? 1 : -1;
    vec[idx] += sign * weight;
  };

  for (const token of tokens) {
    addFeature(`w:${token}`, 2.0);
    if (token.length >= 3) {
      const padded = `_${token}_`;
      for (let i = 0; i <= padded.length - 3; i++) {
        addFeature(`g:${padded.slice(i, i + 3)}`, 1.0);
      }
    }
  }

  // Bigrams for phrase similarity
  for (let i = 0; i < tokens.length - 1; i++) {
    addFeature(`b:${tokens[i]}_${tokens[i + 1]}`, 1.5);
  }

  let normSq = 0;
  for (let i = 0; i < dimensions; i++) {
    normSq += vec[i] * vec[i];
  }
  const norm = Math.sqrt(normSq);
  if (norm > 0) {
    for (let i = 0; i < dimensions; i++) {
      vec[i] = Number((vec[i] / norm).toFixed(6));
    }
  }

  return vec;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom === 0 ? 0 : dot / denom;
}

function extractDocumentText(doc: Record<string, unknown>): string {
  const parts: string[] = [];
  const textFields = ['title', 'name', 'synopsis', 'slug', 'provider_slug', 'reason', 'notes'];
  for (const field of textFields) {
    const value = doc[field];
    if (typeof value === 'string' && value.trim()) {
      parts.push(value);
    }
  }
  const arrayFields = ['genres', 'tags'];
  for (const field of arrayFields) {
    const value = doc[field];
    if (Array.isArray(value)) {
      for (const item of value) {
        if (typeof item === 'string' && item.trim()) {
          parts.push(item);
        }
      }
    }
  }
  return parts.join(' ');
}

function getDefaultDataDir(): string {
  return path.resolve(process.env.NOSQL_VECTOR_DIR || path.join(process.cwd(), '.data', 'nosql-vector'));
}

export class LocalNoSqlVectorStore {
  readonly dataDir: string;
  private cache = new Map<string, CollectionFile>();
  private seededProviders = false;

  constructor(dataDir?: string) {
    this.dataDir = path.resolve(dataDir || getDefaultDataDir());
  }

  private ensureDir(): void {
    if (!fs.existsSync(this.dataDir)) {
      fs.mkdirSync(this.dataDir, { recursive: true });
    }
  }

  private filePath(table: string): string {
    const safeTable = table.replace(/[^a-zA-Z0-9_-]/g, '_');
    return path.join(this.dataDir, `${safeTable}.json`);
  }

  private loadCollection(table: string): CollectionFile {
    const cached = this.cache.get(table);
    if (cached) {
      return cached;
    }

    this.ensureDir();
    const target = this.filePath(table);
    let col: CollectionFile = { documents: {}, vectors: {} };

    if (fs.existsSync(target)) {
      try {
        const raw = JSON.parse(fs.readFileSync(target, 'utf8')) as Partial<CollectionFile>;
        col = {
          documents: raw.documents && typeof raw.documents === 'object' ? raw.documents : {},
          vectors: raw.vectors && typeof raw.vectors === 'object' ? raw.vectors : {},
        };
      } catch {
        col = { documents: {}, vectors: {} };
      }
    }

    this.cache.set(table, col);

    if (table === 'providers' && !this.seededProviders && Object.keys(col.documents).length === 0) {
      this.seededProviders = true;
      this.seedProviders(col);
    }

    return col;
  }

  private persistCollection(table: string, col: CollectionFile): void {
    this.ensureDir();
    const target = this.filePath(table);
    const temp = `${target}.${process.pid}.tmp`;
    const serialized = JSON.stringify(col, null, 2);
    try {
      fs.writeFileSync(temp, serialized, 'utf8');
      fs.renameSync(temp, target);
    } catch {
      fs.writeFileSync(target, serialized, 'utf8');
      try {
        if (fs.existsSync(temp)) fs.unlinkSync(temp);
      } catch {
        // ignore cleanup failure
      }
    }
  }

  private seedProviders(col: CollectionFile): void {
    const providersList = Array.isArray((catalogData as { providers?: unknown[] }).providers)
      ? (catalogData as { providers: Array<Record<string, unknown>> }).providers
      : [];

    const now = new Date().toISOString();
    for (const p of providersList) {
      const slug = typeof p.slug === 'string' ? p.slug : '';
      if (!slug) continue;
      const id = crypto.randomUUID();
      const doc: Record<string, unknown> = {
        id,
        slug,
        name: typeof p.provider === 'string' ? p.provider : slug,
        vip_group: typeof p.vip === 'string' ? p.vip : null,
        status: 'active',
        endpoints: p.endpoints ?? null,
        capabilities: p.capabilities ?? null,
        last_synced_at: now,
        created_at: now,
        updated_at: now,
      };
      col.documents[id] = doc;
      col.vectors[id] = embedText(extractDocumentText(doc));
    }

    if (Object.keys(col.documents).length > 0) {
      this.persistCollection('providers', col);
    }
  }

  getAll(table: string): Record<string, unknown>[] {
    const col = this.loadCollection(table);
    return Object.values(col.documents).map((doc) => structuredClone(doc));
  }

  insert(table: string, rows: Record<string, unknown>[]): Record<string, unknown>[] {
    const col = this.loadCollection(table);
    const now = new Date().toISOString();
    const inserted: Record<string, unknown>[] = [];

    for (const raw of rows) {
      const id = typeof raw.id === 'string' && raw.id ? raw.id : crypto.randomUUID();
      const doc: Record<string, unknown> = {
        created_at: now,
        updated_at: now,
        ...structuredClone(raw),
        id,
      };
      col.documents[id] = doc;
      col.vectors[id] = embedText(extractDocumentText(doc));
      inserted.push(structuredClone(doc));
    }

    this.persistCollection(table, col);
    return inserted;
  }

  upsert(
    table: string,
    rows: Record<string, unknown>[],
    options?: UpsertOptions
  ): Record<string, unknown>[] {
    const col = this.loadCollection(table);
    const now = new Date().toISOString();
    const conflictCols = options?.onConflict
      ? options.onConflict.split(',').map((s) => s.trim()).filter(Boolean)
      : ['id'];

    const results: Record<string, unknown>[] = [];

    for (const raw of rows) {
      const matchEntry = Object.entries(col.documents).find(([, existing]) =>
        conflictCols.every((c) => raw[c] !== undefined && existing[c] === raw[c])
      );

      if (matchEntry) {
        const [existingId, existingDoc] = matchEntry;
        if (options?.ignoreDuplicates) {
          results.push(structuredClone(existingDoc));
          continue;
        }
        const merged: Record<string, unknown> = {
          ...existingDoc,
          ...structuredClone(raw),
          id: existingId,
          updated_at: now,
        };
        col.documents[existingId] = merged;
        col.vectors[existingId] = embedText(extractDocumentText(merged));
        results.push(structuredClone(merged));
      } else {
        const id = typeof raw.id === 'string' && raw.id ? raw.id : crypto.randomUUID();
        const doc: Record<string, unknown> = {
          created_at: now,
          updated_at: now,
          ...structuredClone(raw),
          id,
        };
        col.documents[id] = doc;
        col.vectors[id] = embedText(extractDocumentText(doc));
        results.push(structuredClone(doc));
      }
    }

    this.persistCollection(table, col);
    return results;
  }

  update(
    table: string,
    patch: Record<string, unknown>,
    predicate: FilterFn
  ): Record<string, unknown>[] {
    const col = this.loadCollection(table);
    const now = new Date().toISOString();
    const updated: Record<string, unknown>[] = [];

    for (const [id, existing] of Object.entries(col.documents)) {
      if (!predicate(existing)) continue;
      const merged: Record<string, unknown> = {
        ...existing,
        ...structuredClone(patch),
        id,
        updated_at: now,
      };
      col.documents[id] = merged;
      col.vectors[id] = embedText(extractDocumentText(merged));
      updated.push(structuredClone(merged));
    }

    if (updated.length > 0) {
      this.persistCollection(table, col);
    }
    return updated;
  }

  delete(table: string, predicate: FilterFn): Record<string, unknown>[] {
    const col = this.loadCollection(table);
    const removed: Record<string, unknown>[] = [];

    for (const [id, existing] of Object.entries(col.documents)) {
      if (!predicate(existing)) continue;
      removed.push(structuredClone(existing));
      delete col.documents[id];
      delete col.vectors[id];
    }

    if (removed.length > 0) {
      this.persistCollection(table, col);
    }
    return removed;
  }

  vectorSearch(
    table: string,
    query: string,
    options?: { limit?: number; minScore?: number; field?: string }
  ): VectorSearchHit[] {
    const col = this.loadCollection(table);
    const queryVec = embedText(query);
    const qLower = query.toLowerCase().trim();
    const limit = options?.limit ?? 20;
    const minScore = options?.minScore ?? 0.05;

    const hits: VectorSearchHit[] = [];

    for (const [id, doc] of Object.entries(col.documents)) {
      const docVec = col.vectors[id] ?? embedText(extractDocumentText(doc));
      let score = cosineSimilarity(queryVec, docVec);

      // Lexical boost for exact/substring match on target field or title
      const targetVal = options?.field ? doc[options.field] : doc.title ?? doc.name;
      if (typeof targetVal === 'string' && qLower) {
        const valLower = targetVal.toLowerCase();
        if (valLower === qLower) score += 1.0;
        else if (valLower.includes(qLower)) score += 0.5;
      }

      if (score >= minScore) {
        hits.push({ document: structuredClone(doc), score });
      }
    }

    hits.sort((a, b) => b.score - a.score);
    return hits.slice(0, limit);
  }
}

function compareValues(a: unknown, b: unknown, ascending: boolean, nullsFirst?: boolean): number {
  const aNull = a === null || a === undefined;
  const bNull = b === null || b === undefined;
  if (aNull && bNull) return 0;
  if (aNull) return nullsFirst ? -1 : 1;
  if (bNull) return nullsFirst ? 1 : -1;

  let cmp = 0;
  if (typeof a === 'number' && typeof b === 'number') {
    cmp = a - b;
  } else {
    const aNum = Number(a);
    const bNum = Number(b);
    if (!Number.isNaN(aNum) && !Number.isNaN(bNum) && String(a).trim() !== '' && String(b).trim() !== '') {
      cmp = aNum - bNum;
    } else {
      cmp = String(a).localeCompare(String(b));
    }
  }
  return ascending ? cmp : -cmp;
}

class NoSqlVectorQueryBuilder implements PromiseLike<{ data: unknown; error: { code?: string; message: string } | null; count?: number | null }> {
  private operation: 'select' | 'insert' | 'upsert' | 'update' | 'delete' = 'select';
  private selectCols: string = '*';
  private selectOpts?: SelectOptions;
  private payload: Record<string, unknown>[] = [];
  private updatePatch: Record<string, unknown> = {};
  private upsertOpts?: UpsertOptions;
  private filters: FilterFn[] = [];
  private orders: OrderSpec[] = [];
  private rangeSpec?: { from: number; to: number };
  private limitCount?: number;
  private expectSingle: 'none' | 'single' | 'maybeSingle' = 'none';
  private textSearchSpec?: { column: string; query: string };

  constructor(private store: LocalNoSqlVectorStore, private table: string) {}

  select(columns: string = '*', options?: SelectOptions): this {
    if (this.operation === 'select') {
      this.selectCols = columns;
      this.selectOpts = options;
    } else {
      // Returning clause after insert/upsert/update/delete
      this.selectCols = columns;
      this.selectOpts = options;
    }
    return this;
  }

  insert(rows: Record<string, unknown> | Record<string, unknown>[]): this {
    this.operation = 'insert';
    this.payload = Array.isArray(rows) ? rows : [rows];
    return this;
  }

  upsert(rows: Record<string, unknown> | Record<string, unknown>[], options?: UpsertOptions): this {
    this.operation = 'upsert';
    this.payload = Array.isArray(rows) ? rows : [rows];
    this.upsertOpts = options;
    return this;
  }

  update(patch: Record<string, unknown>): this {
    this.operation = 'update';
    this.updatePatch = patch;
    return this;
  }

  delete(): this {
    this.operation = 'delete';
    return this;
  }

  eq(column: string, value: unknown): this {
    this.filters.push((row) => row[column] === value);
    return this;
  }

  neq(column: string, value: unknown): this {
    this.filters.push((row) => row[column] !== value);
    return this;
  }

  gt(column: string, value: unknown): this {
    this.filters.push((row) => compareValues(row[column], value, true) > 0);
    return this;
  }

  gte(column: string, value: unknown): this {
    this.filters.push((row) => compareValues(row[column], value, true) >= 0);
    return this;
  }

  lt(column: string, value: unknown): this {
    this.filters.push((row) => compareValues(row[column], value, true) < 0);
    return this;
  }

  lte(column: string, value: unknown): this {
    this.filters.push((row) => compareValues(row[column], value, true) <= 0);
    return this;
  }

  in(column: string, values: unknown[]): this {
    const set = new Set(values);
    this.filters.push((row) => set.has(row[column]));
    return this;
  }

  is(column: string, value: unknown): this {
    this.filters.push((row) => (value === null ? row[column] === null || row[column] === undefined : row[column] === value));
    return this;
  }

  ilike(column: string, pattern: string): this {
    const regex = new RegExp('^' + pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.') + '$', 'i');
    this.filters.push((row) => typeof row[column] === 'string' && regex.test(row[column] as string));
    return this;
  }

  like(column: string, pattern: string): this {
    const regex = new RegExp('^' + pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.') + '$');
    this.filters.push((row) => typeof row[column] === 'string' && regex.test(row[column] as string));
    return this;
  }

  contains(column: string, value: unknown): this {
    this.filters.push((row) => {
      const target = row[column];
      if (Array.isArray(target) && Array.isArray(value)) {
        return value.every((v) => target.includes(v));
      }
      if (typeof target === 'string' && typeof value === 'string') {
        return target.includes(value);
      }
      return false;
    });
    return this;
  }

  not(column: string, operator: string, value: unknown): this {
    this.filters.push((row) => {
      const fieldVal = row[column];
      if (operator === 'is') {
        return value === null ? fieldVal !== null && fieldVal !== undefined : fieldVal !== value;
      }
      if (operator === 'eq') {
        return fieldVal !== value;
      }
      if (operator === 'in') {
        const list = Array.isArray(value)
          ? value
          : String(value)
              .replace(/^\(|\)$/g, '')
              .split(',')
              .map((s) => s.trim().replace(/^['"]|['"]$/g, ''));
        return !list.includes(fieldVal as string);
      }
      return true;
    });
    return this;
  }

  or(expression: string): this {
    const clauses = expression.split(',').map((s) => s.trim()).filter(Boolean);
    this.filters.push((row) =>
      clauses.some((clause) => {
        const parts = clause.split('.');
        if (parts.length < 3) return false;
        const [col, op, ...rest] = parts;
        const val = rest.join('.');
        if (op === 'eq') return String(row[col]) === val;
        if (op === 'ilike') {
          const rx = new RegExp(val.replace(/%/g, '.*'), 'i');
          return typeof row[col] === 'string' && rx.test(row[col] as string);
        }
        return false;
      })
    );
    return this;
  }

  textSearch(column: string, query: string): this {
    this.textSearchSpec = { column, query };
    return this;
  }

  order(column: string, options?: { ascending?: boolean; nullsFirst?: boolean }): this {
    this.orders.push({
      column,
      ascending: options?.ascending ?? true,
      nullsFirst: options?.nullsFirst,
    });
    return this;
  }

  range(from: number, to: number): this {
    this.rangeSpec = { from, to };
    return this;
  }

  limit(count: number): this {
    this.limitCount = count;
    return this;
  }

  single(): this {
    this.expectSingle = 'single';
    return this;
  }

  maybeSingle(): this {
    this.expectSingle = 'maybeSingle';
    return this;
  }

  private matchesAll(row: Record<string, unknown>): boolean {
    return this.filters.every((fn) => fn(row));
  }

  private enrichJoins(rows: Record<string, unknown>[]): Record<string, unknown>[] {
    const sel = this.selectCols || '*';
    const wantsProviders = /\bproviders(?:!inner)?\s*\(/i.test(sel);
    const innerProviders = /\bproviders!inner\s*\(/i.test(sel);
    const wantsDramas = /\bdramas(?:!inner)?\s*\(/i.test(sel);
    const innerDramas = /\bdramas!inner\s*\(/i.test(sel);
    const wantsEpisodes = /\bepisodes(?:!inner)?\s*\(/i.test(sel);

    if (!wantsProviders && !wantsDramas && !wantsEpisodes) {
      return rows;
    }

    const providersMap = wantsProviders
      ? new Map(this.store.getAll('providers').map((p) => [String(p.slug), p]))
      : null;
    const dramasMap = wantsDramas
      ? new Map(this.store.getAll('dramas').map((d) => [String(d.id), d]))
      : null;
    const episodesMap = wantsEpisodes
      ? new Map(this.store.getAll('episodes').map((e) => [String(e.id), e]))
      : null;

    const result: Record<string, unknown>[] = [];
    for (const row of rows) {
      const enriched = { ...row };

      if (wantsProviders && providersMap && !wantsDramas) {
        const provider = providersMap.get(String(row.provider_slug ?? '')) ?? null;
        if (innerProviders && !provider) continue;
        enriched.providers = provider ? { name: provider.name, slug: provider.slug, status: provider.status } : null;
      }

      if (wantsDramas && dramasMap) {
        const drama = dramasMap.get(String(row.drama_id ?? '')) ?? null;
        if (innerDramas && !drama) continue;
        if (drama && wantsProviders && providersMap) {
          const provider = providersMap.get(String(drama.provider_slug ?? '')) ?? null;
          enriched.dramas = {
            ...drama,
            providers: provider ? { name: provider.name, slug: provider.slug } : null,
          };
        } else {
          enriched.dramas = drama;
        }
      }

      if (wantsEpisodes && episodesMap) {
        enriched.episodes = episodesMap.get(String(row.episode_id ?? '')) ?? null;
      }

      result.push(enriched);
    }

    return result;
  }

  private execute(): { data: unknown; error: { code?: string; message: string } | null; count?: number | null } {
    try {
      let rows: Record<string, unknown>[] = [];

      if (this.operation === 'insert') {
        rows = this.store.insert(this.table, this.payload);
      } else if (this.operation === 'upsert') {
        rows = this.store.upsert(this.table, this.payload, this.upsertOpts);
      } else if (this.operation === 'update') {
        rows = this.store.update(this.table, this.updatePatch, (r) => this.matchesAll(r));
      } else if (this.operation === 'delete') {
        rows = this.store.delete(this.table, (r) => this.matchesAll(r));
      } else {
        // SELECT (optionally powered by vector search when textSearch is used)
        if (this.textSearchSpec) {
          const hits = this.store.vectorSearch(this.table, this.textSearchSpec.query, {
            field: this.textSearchSpec.column,
            limit: this.limitCount ? Math.max(this.limitCount * 3, 50) : 100,
          });
          rows = hits.map((h) => h.document).filter((r) => this.matchesAll(r));
        } else {
          rows = this.store.getAll(this.table).filter((r) => this.matchesAll(r));
        }
      }

      rows = this.enrichJoins(rows);

      const totalCount = rows.length;

      if (this.orders.length > 0) {
        rows.sort((a, b) => {
          for (const spec of this.orders) {
            const cmp = compareValues(a[spec.column], b[spec.column], spec.ascending, spec.nullsFirst);
            if (cmp !== 0) return cmp;
          }
          return 0;
        });
      }

      if (this.rangeSpec) {
        rows = rows.slice(this.rangeSpec.from, this.rangeSpec.to + 1);
      } else if (this.limitCount !== undefined) {
        rows = rows.slice(0, this.limitCount);
      }

      const count = this.selectOpts?.count ? totalCount : null;

      if (this.selectOpts?.head) {
        return { data: null, error: null, count };
      }

      if (this.expectSingle === 'single') {
        if (rows.length === 0) {
          return { data: null, error: { code: 'PGRST116', message: 'Row not found' }, count };
        }
        return { data: rows[0], error: null, count };
      }

      if (this.expectSingle === 'maybeSingle') {
        return { data: rows[0] ?? null, error: null, count };
      }

      return { data: rows, error: null, count };
    } catch (error) {
      return {
        data: null,
        error: { message: error instanceof Error ? error.message : 'LocalNoSqlVectorStore error' },
        count: null,
      };
    }
  }

  then<TResult1 = { data: unknown; error: { code?: string; message: string } | null; count?: number | null }, TResult2 = never>(
    onfulfilled?: ((value: { data: unknown; error: { code?: string; message: string } | null; count?: number | null }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ): Promise<TResult1 | TResult2> {
    return Promise.resolve(this.execute()).then(onfulfilled, onrejected);
  }
}

let defaultStore: LocalNoSqlVectorStore | null = null;

export function getLocalNoSqlVectorStore(dataDir?: string): LocalNoSqlVectorStore {
  if (dataDir) {
    return new LocalNoSqlVectorStore(dataDir);
  }
  if (!defaultStore) {
    defaultStore = new LocalNoSqlVectorStore();
  }
  return defaultStore;
}

export function createNoSqlVectorClient(store?: LocalNoSqlVectorStore): SupabaseClient {
  const activeStore = store || getLocalNoSqlVectorStore();
  const client = {
    from(table: string) {
      return new NoSqlVectorQueryBuilder(activeStore, table);
    },
    vectorSearch(table: string, query: string, options?: { limit?: number; minScore?: number; field?: string }) {
      return activeStore.vectorSearch(table, query, options);
    },
  };
  return client as unknown as SupabaseClient;
}
