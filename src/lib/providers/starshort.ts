import type { DramaCard, DramaDetail, EpisodeItem, PlaybackResponse } from '@/lib/types';

const CONTENT = 'https://cdp.wolftv.online';
const USER = 'https://user.wolftv.online';
const HEADERS = { 'client-id': '1059', 'os-type': '5', language: '3', 'version-str': 'beta3', Origin: 'https://starshort.tv', Referer: 'https://starshort.tv/' };
type Obj = Record<string, unknown>;
type Session = { token: string; uid: string; accredit: string; expires: number };
let session: Session | undefined;

async function json(url: string, body?: Obj, query?: Obj): Promise<unknown> {
  if (query) url += `?${new URLSearchParams(Object.entries(query).map(([key, value]) => [key, String(value)])).toString()}`;
  const headers: Record<string, string> = { ...HEADERS };
  if (session) Object.assign(headers, { 'user-token': session.token, uid: session.uid, 'accredit-id': session.accredit });
  if (body) headers['Content-Type'] = 'application/json';
  const response = await fetch(url, { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
  if (!response.ok) throw new Error(`StarShort HTTP ${response.status}`);
  return response.json();
}
async function login() {
  if (session && session.expires > Date.now()) return;
  const user = await json(`${USER}/user/guest/login`, {}) as Obj;
  session = { token: String(user.userToken || ''), uid: String(user.productUserId || ''), accredit: String(user.authUserId || ''), expires: Date.now() + 30 * 60_000 };
  if (!session.token) throw new Error('StarShort guest login failed');
}
async function catalogRaw(): Promise<Obj[]> {
  await login();
  const rawTabs = await json(`${CONTENT}/cdp/home/tab/list`);
  const tabs = Array.isArray(rawTabs) ? (rawTabs as Obj[]) : [];
  const contentTabs = tabs.filter((tab) => {
    const type = Number(tab.type);
    return (type === 3 || type === 4) && tab.id !== undefined && tab.id !== null;
  });

  const unique = new Map<string, Obj>();
  for (const tab of contentTabs) {
    // ponytail: official tabs currently fit one 50-item page; cap at 5 pages for future growth.
    for (let pageNum = 1; pageNum <= 5; pageNum += 1) {
      const pageItems = await json(`${CONTENT}/cdp/home/tab/content`, undefined, {
        pageNum,
        pageSize: 50,
        homeTabId: tab.id,
        clientId: 1057,
        osType: 5,
        language: 3,
      });
      const list = Array.isArray(pageItems) ? (pageItems as Obj[]) : [];
      for (const item of list) {
        const fakeId = item?.fakeId ? String(item.fakeId) : '';
        if (fakeId && !unique.has(fakeId)) {
          unique.set(fakeId, item);
        }
      }
      if (list.length < 50) break;
    }
  }

  return [...unique.values()];
}
function card(item: Obj): DramaCard { const id = String(item.fakeId); return { id: `starshort:${id}`, providerSlug: 'starshort', providerDramaId: id, title: String(item.title || id), coverUrl: String(item.coverImgUrl || ''), episodeCount: Number(item.uploadOfEpisodes || 0), tags: [], isPremium: false, providerName: 'StarShort', vipLevel: 'VIP9' }; }
export async function fetchStarShortCatalog() { return (await catalogRaw()).map(card); }
async function detailRaw(id: string) { await login(); return json(`${CONTENT}/content/compilations/v2/${encodeURIComponent(id)}`) as Promise<Obj>; }
async function episodesRaw(id: string) { await login(); return json(`${CONTENT}/content/state_res/episodic_movie/movies/${encodeURIComponent(id)}`) as Promise<Obj[]>; }
export async function fetchStarShortDetail(id: string): Promise<DramaDetail> { const [item, episodes] = await Promise.all([detailRaw(id), episodesRaw(id)]); return { ...card(item), id: `starshort:${id}`, providerDramaId: id, episodeCount: episodes.length, synopsis: String(item.introduce || item.description || ''), genres: [], language: '', lastUpdated: new Date().toISOString() }; }
export async function fetchStarShortEpisodes(id: string): Promise<EpisodeItem[]> { return (await episodesRaw(id)).map((episode, index) => ({ episodeId: `starshort:${id}:${index + 1}`, providerEpisodeId: String(index + 1), chapterId: String(episode.id || index + 1), episodeNo: index + 1, title: String(episode.title || `Episode ${index + 1}`), durationMs: Number(episode.duration || 0) * 1000, isLocked: Boolean(episode.lock) })); }
export async function getStarShortPlayback(id: string, episodeId: string): Promise<PlaybackResponse> { const episode = (await episodesRaw(id))[Number(episodeId) - 1]; if (!episode) throw new Error('StarShort episode missing'); const play = await json(`${CONTENT}/cdp/episodic_drama_video/play_info`, { episodicDramaId: episode.id, compilationsId: episode.compilationsId, videoFakeId: episode.videoFakeId }) as Obj; if (!play.videoUrl || play.needUnLock) throw new Error('StarShort playback unavailable'); return { streamUrl: String(play.videoUrl), mimeType: 'application/vnd.apple.mpegurl', expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(), headers: { 'User-Agent': 'Mozilla/5.0', Origin: 'https://starshort.tv', Referer: 'https://starshort.tv/' } }; }
export const starShortProvider = { id: 'starshort', slug: 'starshort', name: 'StarShort', status: 'active' as const, websiteUrl: 'https://starshort.tv', description: 'StarShort', rating: 0, dramaCount: 0, episodeCount: 0, logoUrl: undefined };
export function resetStarShortSession() { session = undefined; }
