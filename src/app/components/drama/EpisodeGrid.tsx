'use client';

import Link from 'next/link';
import { Lock } from 'lucide-react';
import type { EpisodeItem } from '@/lib/types';
import { EpisodeDownloadButton } from './EpisodeDownloadButton';

interface EpisodeGridProps {
    episodes: EpisodeItem[];
    providerSlug: string;
    providerDramaId: string;
    dramaTitle?: string;
    isPremium: boolean;
    watchedEpisodes?: number[];
}

export function EpisodeGrid({
    episodes,
    providerSlug,
    providerDramaId,
    dramaTitle,
    isPremium,
    watchedEpisodes = [],
}: EpisodeGridProps) {
    const isDramaNova = providerSlug.toLowerCase() === 'dramanova';
    const visibleEpisodes = episodes.filter((ep) => isDramaNova || !ep.isLocked || isPremium);

    return (
        <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 lg:grid-cols-10 gap-2">
            {visibleEpisodes.map((ep) => {
                const isWatched = watchedEpisodes.includes(ep.episodeNo);

                return (
                    <Link
                        key={ep.episodeId}
                        href={`/play/${providerSlug}/${encodeURIComponent(providerDramaId)}/${ep.episodeNo}`}
                        className={`aspect-square flex flex-col items-center justify-center rounded-xl border transition-all ${isWatched
                                ? 'bg-green-500/10 border-green-500/30 text-green-500 hover:bg-green-500/20'
                                : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-red-500/50 hover:bg-slate-800 hover:text-white hover:-translate-y-0.5'
                            }`}
                    >
                        <span className="text-sm font-bold">{ep.episodeNo}</span>
                        <EpisodeDownloadButton episode={ep} provider={providerSlug} dramaId={providerDramaId} dramaTitle={dramaTitle} />
                    </Link>
                );
            })}
        </div>
    );
}

export default EpisodeGrid;
