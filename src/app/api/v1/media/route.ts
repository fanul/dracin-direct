import { downloads } from '@/lib/downloads';
import { mediaResponse } from '@/lib/downloads/media';

export const dynamic = 'force-dynamic';

const PROXY_REFERERS: Record<string, { suffix: string; referer: string; origin: string }> = {
  moboreels: { suffix: '.cdreader.com', referer: 'https://www.moboreels.com/', origin: 'https://www.moboreels.com' },
  dramawave: { suffix: 'drama-wave.com', referer: 'https://drama-wave.com/', origin: 'https://drama-wave.com' },
};

export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const proxyUrl = params.get('proxy');
    if (proxyUrl) {
      const provider = (params.get('provider') || '').toLowerCase();
      const rule = PROXY_REFERERS[provider];
      const parsed = new URL(proxyUrl);
      if (!rule || parsed.protocol !== 'https:' || !(parsed.hostname === rule.suffix || parsed.hostname.endsWith(rule.suffix))) {
        return new Response('Forbidden proxy target', { status: 403 });
      }
      const headers: Record<string, string> = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Referer: rule.referer,
        Origin: rule.origin,
      };
      const range = request.headers.get('range');
      if (range) headers.Range = range;

      const upstream = await fetch(proxyUrl, { headers, cache: 'no-store' });
      if (!upstream.ok && upstream.status !== 206) {
        return new Response('Upstream media unavailable', { status: upstream.status });
      }
      const outHeaders = new Headers();
      outHeaders.set('Content-Type', upstream.headers.get('content-type')?.includes('video') ? upstream.headers.get('content-type')! : 'video/mp4');
      outHeaders.set('Accept-Ranges', upstream.headers.get('accept-ranges') || 'bytes');
      const contentLength = upstream.headers.get('content-length');
      if (contentLength) outHeaders.set('Content-Length', contentLength);
      const contentRange = upstream.headers.get('content-range');
      if (contentRange) outHeaders.set('Content-Range', contentRange);
      return new Response(upstream.body, { status: upstream.status, headers: outHeaders });
    }

    const episode = Number(params.get('episode'));
    if (!Number.isInteger(episode) || episode < 1) throw new Error('Invalid episode');
    await downloads.ready();
    const file = downloads.local(params.get('provider') || '', params.get('drama') || '', episode);
    if (!file) return new Response('Not found', { status: 404 });
    return mediaResponse(file, request.headers.get('range'));
  } catch (error) { return new Response(error instanceof Error ? error.message : 'Invalid request', { status: 400 }); }
}
