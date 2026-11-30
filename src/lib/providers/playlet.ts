import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { DramaCard, DramaDetail, EpisodeItem, PlaybackResponse } from '@/lib/types';

const API = 'https://api2.playlet.com/v2/8000/600001/';
type Obj = Record<string, unknown>;
type Session = { appkey: string; session?: string; uid?: number; deviceid?: string; deviceMark?: string; sessionId?: string };

export function playletEnvelope(appkey: string) {
  const key = createHash('md5').update(appkey).digest('hex').slice(0, 16), iv = [...key].reverse().join('');
  return {
    encrypt(value: unknown) { const c = createCipheriv('aes-128-cbc', key, iv); return Buffer.concat([c.update(JSON.stringify(value)), c.final()]).toString('base64'); },
    decrypt(value: string) { const c = createDecipheriv('aes-128-cbc', key, iv); let out: unknown = JSON.parse(Buffer.concat([c.update(value, 'base64'), c.final()]).toString()); if (typeof out === 'string') out = JSON.parse(out); return out; },
  };
}

function deviceToken() {
  const key = createHash('sha256').update('2u4h43p3I8Ub2Z2e').digest(), iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from('v1'));
  const data = Buffer.from(JSON.stringify({ t: Math.floor(Date.now() / 1000), n: randomBytes(15).toString('base64url') }));
  return `v1.${Buffer.concat([iv, cipher.update(data), cipher.final(), cipher.getAuthTag()]).toString('base64url')}`;
}
function objects(value: unknown): Obj[] { if (!value || typeof value !== 'object') return []; if (Array.isArray(value)) return value.flatMap(objects); return [value as Obj, ...Object.values(value).flatMap(objects)]; }
function field(o: Obj, ...names: string[]) { for (const name of names) if (o[name] !== undefined && o[name] !== null) return o[name]; }

export class PlayletAdapter {
  private state: Session;
  constructor(state: Session) {
    const deviceid = state.deviceid || deviceToken();
    this.state = { ...state, deviceid, deviceMark: state.deviceMark || createHash('md5').update(deviceid).digest('hex'), sessionId: state.sessionId || createHash('md5').update(deviceid + Date.now()).digest('hex') };
  }
  private async post(path: string, data: Obj = {}) {
    const codec = playletEnvelope(this.state.appkey);
    const body = { ...data, language: 'EN', deviceMark: this.state.deviceMark, platform: 'pc', timestamp: Date.now(), deviceid: this.state.deviceid, os_version: '10', model: 'Firefox', deviceMarkType: '1', session: this.state.session || '', uid: this.state.uid || 0, idfv: '', idfa: '', session_id: this.state.sessionId };
    const response = await fetch(API + path, { method: 'POST', headers: { 'content-type': 'application/json', 'app-version': '1.0.29', timezone: '480', Language: 'EN', language: 'OTHER', session: this.state.session || '', Origin: 'https://playlet.com', Referer: 'https://playlet.com/', 'User-Agent': 'Mozilla/5.0' }, body: JSON.stringify({ payload: codec.encrypt(body) }), cache: 'no-store' });
    if (!response.ok) throw new Error(`Playlet HTTP ${response.status}`);
    const json = await response.json() as { payload?: string } & Obj;
    const result = json.payload ? codec.decrypt(json.payload) as Obj : json;
    if (![1, 200].includes(Number((result as Obj).code))) throw new Error(`Playlet API ${String((result as Obj).code || 'error')}`);
    return result;
  }
  async login() { const result = await this.post('user/deviceLogin', { s: 'acdx1' }); const user = objects(result).find(o => field(o, 'session') && field(o, 'uid')); if (!user) throw new Error('Playlet login failed'); this.state.session = String(user.session); this.state.uid = Number(user.uid); return result; }
  private async ready() { if (!this.state.session) await this.login(); }
  async catalog() { await this.ready(); return this.post('column/zoneColumnListNew'); }
  async detail(theaterId: number) { await this.ready(); return this.post('theater/theaterDetailNew', { theater_id: theaterId, video_type: 'encrypt_pure', deep_link_value: `theater_${theaterId}_1`, is_multi_audio: 1, finish_theater_plan: 1, first_source_page: 'home' }); }
  async ticket(theaterId: number, chapterId: number, videoType = 'encrypt_pure') { await this.ready(); return this.post('theater/issuePlayTicket', { theater_id: theaterId, chapter_id: chapterId, video_type: videoType, reason: 'switch', device_id: this.state.deviceid }); }
}

function adapter() { const appkey = process.env.PLAYLET_APPKEY; if (!appkey) throw new Error('PLAYLET_APPKEY missing'); return new PlayletAdapter({ appkey }); }
function cards(raw: unknown): DramaCard[] {
  const unique = new Map<string, DramaCard>();
  for (const o of objects(raw)) {
    const idVal = field(o, 'theater_id', 'theaterId');
    const titleVal = field(o, 'title', 'theater_name', 'name');
    const id = idVal !== undefined && idVal !== null ? String(idVal).trim() : '';
    const title = titleVal !== undefined && titleVal !== null ? String(titleVal).trim() : '';
    if (!id || !title) continue;

    const coverUrl = String(field(o, 'cover', 'cover_url', 'coverUrl') || '');
    const episodeCount = Number(field(o, 'chapter_count', 'episode_count', 'upload_num') || 0);
    const existing = unique.get(id);
    if (!existing) {
      unique.set(id, {
        id: `playlet:${id}`,
        providerSlug: 'playlet',
        providerDramaId: id,
        title,
        coverUrl,
        episodeCount,
        tags: [],
        isPremium: false,
        providerName: 'Playlet',
        vipLevel: 'VIP9',
      });
    } else {
      if (!existing.coverUrl && coverUrl) existing.coverUrl = coverUrl;
      if (!existing.episodeCount && episodeCount) existing.episodeCount = episodeCount;
    }
  }
  return [...unique.values()];
}

export async function fetchPlayletCatalog() {
  // ponytail: one complete official-column response; add pagination only when the API exposes an explicit cursor/page field.
  return cards(await adapter().catalog());
}
export async function fetchPlayletDetail(id: string): Promise<DramaDetail> { const raw = await adapter().detail(Number(id)), item = cards(raw).find(x => x.providerDramaId === id) || cards(raw)[0]; if (!item) throw new Error('Playlet detail missing'); return { ...item, id: `playlet:${id}`, providerDramaId: id, synopsis: String(field(objects(raw).find(o => field(o, 'theater_id', 'theaterId')) || {}, 'introduce', 'description') || ''), genres: [], language: '', lastUpdated: new Date().toISOString() }; }
export async function fetchPlayletEpisodes(id: string): Promise<EpisodeItem[]> { const raw = await adapter().detail(Number(id)); return objects(raw).filter(o => field(o, 'chapter_id', 'chapterId')).map((o, i) => ({ episodeId: `playlet:${id}:${String(field(o, 'chapter_id', 'chapterId'))}`, providerEpisodeId: String(field(o, 'chapter_id', 'chapterId')), chapterId: String(field(o, 'chapter_id', 'chapterId')), episodeNo: Number(field(o, 'chapter_num', 'episode_no') || i + 1), title: String(field(o, 'title', 'chapter_name') || `Episode ${i + 1}`), durationMs: Number(field(o, 'duration') || 0) * 1000, isLocked: Boolean(field(o, 'is_lock', 'lock')) })); }
export async function getPlayletPlayback(id: string, episodeId: string): Promise<PlaybackResponse> { const raw = await adapter().ticket(Number(id), Number(episodeId)), item = objects(raw).find(o => field(o, 'video_url', 'videoUrl')); if (!item) throw new Error('Playlet playback unavailable'); let url = String(field(item, 'video_url', 'videoUrl')); const token = field(item, 'encrypt_token', 'encryptToken'); if (token && !url.includes('encrypt_token=')) url += `${url.includes('?') ? '&' : '?'}encrypt_token=${encodeURIComponent(String(token))}`; return { streamUrl: url, mimeType: url.includes('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp4', expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(), headers: { Origin: 'https://playlet.com', Referer: 'https://playlet.com/' } }; }
export const playletProvider = { id: 'playlet', slug: 'playlet', name: 'Playlet', status: 'active' as const, websiteUrl: 'https://playlet.com', description: 'Playlet', rating: 0, dramaCount: 0, episodeCount: 0, logoUrl: undefined };
