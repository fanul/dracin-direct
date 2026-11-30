'use client';

import { useEffect, useState } from 'react';
import { getDramaEpisodes } from '@/lib/api-client';

export interface DownloadJobSummary {
  key: string;
  provider: string;
  dramaId: string;
  dramaTitle?: string;
  episodeNo: number;
  status: 'queued' | 'downloading' | 'completed' | 'failed' | 'cancelled';
  progress: number;
}

type Listener = (jobs: DownloadJobSummary[]) => void;

let cachedJobs: DownloadJobSummary[] = [];
const listeners = new Set<Listener>();
let pollTimer: ReturnType<typeof setInterval> | null = null;
let inflight: Promise<void> | null = null;
let hasFetchedOnce = false;

function hasActiveJobs(jobs: DownloadJobSummary[]): boolean {
  return jobs.some((job) => job.status === 'queued' || job.status === 'downloading');
}

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

function syncPolling() {
  if (listeners.size === 0 || !hasActiveJobs(cachedJobs)) {
    stopPolling();
    return;
  }
  if (!pollTimer) {
    pollTimer = setInterval(() => {
      void refreshDownloadsState();
    }, 3000);
  }
}

function notify() {
  for (const listener of listeners) {
    listener(cachedJobs);
  }
}

export async function refreshDownloadsState(): Promise<void> {
  if (inflight) return inflight;
  inflight = fetch('/api/v1/downloads', { cache: 'no-store' })
    .then(async (res) => {
      if (!res.ok) return;
      const json = (await res.json()) as { jobs?: DownloadJobSummary[] };
      if (Array.isArray(json.jobs)) {
        cachedJobs = json.jobs;
        hasFetchedOnce = true;
        notify();
        syncPolling();
      }
    })
    .catch(() => {
      // Best-effort status polling
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  listener(cachedJobs);

  if (!hasFetchedOnce) {
    void refreshDownloadsState();
  } else {
    syncPolling();
  }

  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      stopPolling();
    }
  };
}

function normalizeSegmentForCompare(value: string): string {
  try {
    return decodeURIComponent(value)
      .trim()
      .replace(/[^\p{L}\p{N}._-]+/gu, '_')
      .replace(/^\.+|\.+$/g, '')
      .replace(/_+/g, '_');
  } catch {
    return value;
  }
}

export function useDramaDownloadStatus(provider: string, dramaId: string) {
  const [jobs, setJobs] = useState<DownloadJobSummary[]>(cachedJobs);

  useEffect(() => subscribe(setJobs), []);

  const normProvider = normalizeSegmentForCompare(provider);
  const normDramaId = normalizeSegmentForCompare(dramaId);
  const seriesJobs = jobs.filter(
    (job) =>
      (job.provider === provider || job.provider === normProvider) &&
      (job.dramaId === dramaId || job.dramaId === normDramaId)
  );

  const completedCount = seriesJobs.filter((job) => job.status === 'completed').length;
  const activeJobs = seriesJobs.filter((job) => job.status === 'queued' || job.status === 'downloading');
  const activeCount = activeJobs.length;
  const isDownloading = activeCount > 0;
  const isDownloaded = completedCount > 0 && !isDownloading;

  return {
    completedCount,
    activeCount,
    totalJobs: seriesJobs.length,
    isDownloading,
    isDownloaded,
    jobs: seriesJobs,
  };
}

export async function enqueueAllSeriesEpisodes(params: {
  providerSlug: string;
  providerDramaId: string;
  title: string;
}): Promise<{ queued: number }> {
  const episodes = await getDramaEpisodes(`${params.providerSlug}:${params.providerDramaId}`);
  const unlocked = episodes.filter((ep) => !ep.isLocked);
  const targets = unlocked.length > 0 ? unlocked : episodes;
  if (targets.length === 0) {
    return { queued: 0 };
  }

  const payload = {
    episodes: targets.map((ep) => ({
      provider: params.providerSlug,
      dramaId: params.providerDramaId,
      dramaTitle: params.title,
      episodeId: ep.providerEpisodeId || ep.chapterId || ep.episodeId,
      episodeNo: ep.episodeNo,
    })),
  };

  const res = await fetch('/api/v1/downloads', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    throw new Error('Gagal memulai download');
  }

  await refreshDownloadsState();
  return { queued: targets.length };
}
