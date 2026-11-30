#!/usr/bin/env node
const api = 'https://www.dramabite.media/short_video/video_svr';
const get = async (path, params = {}) => {
  const url = new URL(`${api}/${path}`);
  Object.entries({ ...params, time: Date.now() }).forEach(([key, value]) => url.searchParams.set(key, String(value)));
  const response = await fetch(url, { headers: { referer: 'https://www.dramabite.media/' } });
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return response.json();
};

const home = await get('homepage');
const show = home.module_list?.flatMap((module) => module.video_list || []).find((item) => item.cid);
if (!show) throw new Error('homepage: no drama');
const list = await get('episode_list', { cid: show.cid });
const episode = list.episode_list?.find((item) => item.vid);
if (!episode) throw new Error('episode_list: empty');
const detail = await get('episode_detail', { cid: show.cid, vid: episode.vid });
const manifestUrl = `https://cdn-video.miniepisode.media/${detail.link_info?.video_link_m3u8 || ''}`;
const manifest = await (await fetch(manifestUrl)).text();
const line = manifest.split(/\r?\n/).find((value) => value && !value.startsWith('#'));
if (!line) throw new Error('manifest: no segment');
const segmentUrl = new URL(line, manifestUrl);
const segment = await fetch(segmentUrl, { headers: { Range: 'bytes=0-0' } });
const firstByte = new Uint8Array(await segment.arrayBuffer())[0];
if (firstByte !== 0x47) throw new Error(`TS sync byte: expected 0x47, got 0x${firstByte?.toString(16)}`);
console.log(`OK cid=${show.cid} vid=${episode.vid} manifest=${manifestUrl} firstByte=0x47`);
