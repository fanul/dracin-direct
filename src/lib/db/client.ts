import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { getServerEnv } from '../config/env';
import { createNoSqlVectorClient } from './nosql-vector';

let supabaseClient: SupabaseClient | null = null;

/**
 * Determine whether to use the local embedded NoSQL-Vector store.
 * Active when DB_DRIVER=nosql-vector, or in development when Supabase credentials are not configured.
 */
export function isNoSqlVectorDriver(): boolean {
  const driver = process.env.DB_DRIVER?.toLowerCase();
  if (driver === 'nosql-vector') {
    return true;
  }
  if (driver === 'supabase') {
    return false;
  }
  if (process.env.NODE_ENV === 'development') {
    return !process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY;
  }
  return false;
}

export function resetDbClient(): void {
  supabaseClient = null;
}

/**
 * Get the database client singleton.
 * Uses local NoSQL-Vector store in development (or when DB_DRIVER=nosql-vector),
 * otherwise uses Supabase client with validated environment variables.
 */
export function getSupabaseClient(): SupabaseClient {
  if (!supabaseClient) {
    if (isNoSqlVectorDriver()) {
      supabaseClient = createNoSqlVectorClient();
      return supabaseClient;
    }

    // This will throw with clear error messages if env vars are missing
    const env = getServerEnv();

    supabaseClient = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: {
        persistSession: false,
      },
    });
  }

  return supabaseClient;
}
