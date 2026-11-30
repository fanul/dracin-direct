import { NextResponse } from 'next/server';
import {
  clearCatalogCache,
  getCatalogCacheStats,
  saveCacheSettings,
} from '@/lib/cache/catalog-cache';

export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json({
    data: getCatalogCacheStats(),
    error: null,
  });
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { enabled?: boolean; ttlDays?: number };
    saveCacheSettings({
      enabled: body.enabled,
      ttlDays: body.ttlDays,
    });
    return NextResponse.json({
      data: getCatalogCacheStats(),
      error: null,
    });
  } catch (error) {
    return NextResponse.json(
      { data: null, error: { message: error instanceof Error ? error.message : 'Invalid request' } },
      { status: 400 }
    );
  }
}

export async function DELETE() {
  const result = clearCatalogCache();
  return NextResponse.json({
    data: {
      ...getCatalogCacheStats(),
      deletedCount: result.deletedCount,
    },
    error: null,
  });
}
