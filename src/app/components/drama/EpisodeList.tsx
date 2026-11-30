'use client';

import Link from 'next/link';
import { Lock } from 'lucide-react';
import type { EpisodeItem } from '@/lib/types';
import { EpisodeDownloadButton } from './EpisodeDownloadButton';

interface EpisodeListProps {
    episodes: EpisodeItem[];
    providerSlug: string;
    providerDramaId: string;
    dramaTitle?: string;
    isPremium: boolean;
    watchedEpisodes?: number[];
}

export function EpisodeList({
    episodes,
    providerSlug,
    providerDramaId,
    dramaTitle,
    isPremium,
    watchedEpisodes = [],
}: EpisodeListProps) {
    const isDramaNova = providerSlug.toLowerCase() === 'dramanova';
    const visibleEpisodes = episodes.filter((ep) => isDramaNova || !ep.isLocked || isPremium);

    return (
        <div className="flex flex-wrap gap-2">
            {visibleEpisodes.map((ep) => {
                const isWatched = watchedEpisodes.includes(ep.episodeNo);

                return (
                    <Link
                        key={ep.episodeId}
                        href={`/play/${providerSlug}/${encodeURIComponent(providerDramaId)}/${ep.episodeNo}`}
                        className={`flex items-center gap-1.5 px-3 py-2 rounded-lg border text-sm transition-all ${isWatched
                                ? 'bg-green-500/10 border-green-500/30 text-green-500 hover:bg-green-500/20'
                                : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-red-500/50 hover:bg-slate-800 hover:text-white'
                            }`}
                    >
                        <span className="font-medium whitespace-nowrap">Ep {ep.episodeNo}</span>
                        <EpisodeDownloadButton episode={ep} provider={providerSlug} dramaId={providerDramaId} dramaTitle={dramaTitle} />
                    </Link>
                );
            })}
        </div>
    );
}

export default EpisodeList;
