'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Check, Download, Loader2, Play } from 'lucide-react';
import type { DramaCard as DramaCardType, DramaWithRank, ContinueWatchingItem } from '@/lib/types';
import { enqueueAllSeriesEpisodes, useDramaDownloadStatus } from '@/hooks/useDownloads';

type DramaCardProps = {
    drama: DramaCardType | DramaWithRank;
    variant?: 'default' | 'compact' | 'wide' | 'large';
    showProviderBadge?: boolean;
    showRank?: boolean;
    showProgress?: number;
    showNewBadge?: boolean;
    showPlayOverlay?: boolean;
    showRating?: boolean;
    onClick?: () => void;
};

export function DramaCard({
    drama,
    variant = 'default',
    showProviderBadge = true,
    showRank = false,
    showProgress,
    showNewBadge = false,
    showPlayOverlay = false,
    showRating = false,
    onClick,
}: DramaCardProps) {
    const rank = (drama as DramaWithRank).rank;
    const isTopThree = rank && rank <= 3;
    const [queueing, setQueueing] = useState(false);
    const { isDownloaded, isDownloading, completedCount, activeCount } = useDramaDownloadStatus(
        drama.providerSlug,
        drama.providerDramaId
    );

    const handleDownloadAll = async (event: React.MouseEvent<HTMLButtonElement>) => {
        event.preventDefault();
        event.stopPropagation();
        if (queueing || isDownloading) return;
        setQueueing(true);
        try {
            await enqueueAllSeriesEpisodes({
                providerSlug: drama.providerSlug,
                providerDramaId: drama.providerDramaId,
                title: drama.title,
            });
        } catch (err) {
            console.error('Failed to enqueue series download:', err);
        } finally {
            setQueueing(false);
        }
    };

    const widthClass = 
        variant === 'compact' ? 'w-28' : 
        variant === 'wide' ? 'w-40' : 
        variant === 'large' ? 'w-40 sm:w-44' :
        'w-36';

    return (
        <Link
            href={`/dramas/${drama.id}`}
            className={`${widthClass} shrink-0 group block focus:outline-none`}
            onClick={onClick}
        >
            <div className="relative aspect-2/3 rounded-xl overflow-hidden mb-2 ring-1 ring-white/10 shadow-lg transition-all duration-300 group-hover:ring-red-500/40 group-hover:shadow-[0_12px_30px_-12px_rgba(239,68,68,0.5)] group-focus-visible:ring-red-500/60">
                {/* Cover Image */}
                {drama.coverUrl ? (
                    <img
                        src={drama.coverUrl}
                        alt={drama.title}
                        className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-110"
                        loading="lazy"
                    />
                ) : (
                    <div className="w-full h-full bg-neutral-800 flex items-center justify-center">
                        <span className="text-neutral-600 text-xs">No Image</span>
                    </div>
                )}

                {/* Hover Overlay */}
                <div className="absolute inset-0 bg-black/0 group-hover:bg-black/25 transition-colors duration-300" />

                {/* Play Overlay for Continue Watching */}
                {showPlayOverlay && (
                    <div className="absolute inset-0 flex items-center justify-center bg-black/30 opacity-0 group-hover:opacity-100 transition-opacity duration-300">
                        <div className="w-12 h-12 rounded-full bg-white/20 backdrop-blur flex items-center justify-center">
                            <Play size={20} fill="white" className="text-white ml-1" />
                        </div>
                    </div>
                )}

                {/* Top-Left: Download All Episodes Icon Button */}
                <button
                    type="button"
                    onClick={handleDownloadAll}
                    disabled={queueing || isDownloading}
                    title={
                        isDownloading
                            ? `Mengunduh (${activeCount} antrean)...`
                            : isDownloaded
                                ? `Terdownload (${completedCount} ep) — klik untuk unduh ulang episode lain`
                                : 'Download semua episode'
                    }
                    aria-label={`Download semua episode ${drama.title}`}
                    className={`absolute top-1.5 left-1.5 z-20 w-7 h-7 rounded-full backdrop-blur flex items-center justify-center border transition-all shadow-md ${
                        isDownloaded
                            ? 'bg-emerald-600/90 border-emerald-400/60 text-white hover:bg-emerald-500'
                            : isDownloading || queueing
                                ? 'bg-amber-500/90 border-amber-300/60 text-white cursor-wait'
                                : 'bg-black/75 border-white/20 text-white hover:bg-red-600 hover:border-red-400'
                    }`}
                >
                    {queueing || isDownloading ? (
                        <Loader2 size={13} className="animate-spin" />
                    ) : isDownloaded ? (
                        <Check size={13} />
                    ) : (
                        <Download size={13} />
                    )}
                </button>

                {/* Rank Badge (for Trending) */}
                {showRank && rank && (
                    <div className="absolute top-10 left-1.5 z-10 flex flex-col items-center">
                        <div className={`
              w-7 h-7 rounded-lg flex items-center justify-center font-black text-xs shadow-md
              ${isTopThree ? 'bg-red-600 text-white' : 'bg-black/70 backdrop-blur text-white'}
            `}>
                            {rank === 1 && '🥇'}
                            {rank === 2 && '🥈'}
                            {rank === 3 && '🥉'}
                            {rank > 3 && rank}
                        </div>
                    </div>
                )}

                {/* Top-Right: Direct / Downloaded Status Badge */}
                <div
                    className={`absolute top-1.5 right-1.5 z-20 backdrop-blur px-2 py-0.5 rounded border shadow-sm ${
                        isDownloaded
                            ? 'bg-emerald-600/90 border-emerald-400/50 text-white'
                            : isDownloading
                                ? 'bg-amber-500/90 border-amber-300/50 text-white'
                                : 'bg-sky-600/85 border-sky-400/50 text-white'
                    }`}
                >
                    <span className="text-[10px] font-bold tracking-wide">
                        {isDownloaded ? 'Downloaded' : isDownloading ? 'Downloading' : 'Direct'}
                    </span>
                </div>

                {/* Provider Badge (bottom-right) */}
                {showProviderBadge && (
                    <div className="absolute bottom-1.5 right-1.5 z-10 bg-black/75 backdrop-blur px-2 py-0.5 rounded border border-red-500/40">
                        <span className="text-[10px] text-red-400 font-bold tracking-wide truncate max-w-[80px] block">
                            {drama.providerName}
                        </span>
                    </div>
                )}

                {/* Rating Badge */}
                {showRating && drama.rating && (
                    <div className="absolute bottom-1.5 left-1.5 z-10 bg-amber-500/90 backdrop-blur px-1.5 py-0.5 rounded flex items-center gap-0.5">
                        <span className="text-[10px] text-white font-bold">★</span>
                        <span className="text-[10px] text-white font-bold">{drama.rating.toFixed(1)}</span>
                    </div>
                )}

                {/* New Badge */}
                {showNewBadge && (
                    <div className="absolute top-10 left-1.5 z-10 bg-red-600 text-white text-[10px] font-bold px-1.5 py-0.5 rounded shadow-md">
                        BARU
                    </div>
                )}

                {/* Progress Bar (for Continue Watching) */}
                {showProgress !== undefined && showProgress > 0 && (
                    <>
                        <div className="absolute bottom-0 left-0 right-0 h-1 bg-white/20">
                            <div
                                className="h-full bg-red-600 transition-all duration-300"
                                style={{ width: `${showProgress}%` }}
                            />
                        </div>
                        {/* Progress Percentage */}
                        <div className="absolute bottom-2 right-2 bg-black/70 backdrop-blur px-1.5 py-0.5 rounded text-[9px] text-white font-medium">
                            {Math.round(showProgress)}%
                        </div>
                    </>
                )}
            </div>

            {/* Title */}
            <h3 className="text-xs font-bold truncate text-neutral-100 group-hover:text-white transition-colors">
                {drama.title}
            </h3>

            {/* Episode Count */}
            <p className="text-[10px] text-neutral-500 mt-0.5 font-medium">
                {drama.episodeCount} Eps
            </p>
        </Link>
    );
}

// Continue Watching Card (specialized variant)
type ContinueWatchingCardProps = {
    item: ContinueWatchingItem;
    onContinue?: (providerSlug: string, dramaId: string, episodeNumber: number) => void;
    onRemove?: (dramaId: string) => void;
};

export function ContinueWatchingCard({ item, onContinue, onRemove }: ContinueWatchingCardProps) {
    return (
        <div className="w-36 shrink-0 group relative">
            <Link
                href={`/play/${item.providerSlug}/${item.dramaId}/${item.episodeNumber}`}
                className="block"
                onClick={() => onContinue?.(item.providerSlug, item.dramaId, item.episodeNumber)}
            >
                <div className="relative aspect-2/3 rounded-xl overflow-hidden mb-2 ring-1 ring-white/10 shadow-lg transition-all duration-300 group-hover:ring-red-500/40 group-hover:shadow-[0_12px_30px_-12px_rgba(239,68,68,0.5)]">
                    {/* Cover Image */}
                    <img
                        src={item.coverUrl}
                        alt={item.dramaTitle}
                        className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-110"
                        loading="lazy"
                    />

                    {/* Play Icon Overlay */}
                    <div className="absolute inset-0 flex items-center justify-center bg-black/30 opacity-0 group-hover:opacity-100 transition-opacity duration-300">
                        <div className="w-12 h-12 rounded-full bg-red-600 flex items-center justify-center shadow-lg">
                            <Play size={20} fill="white" className="text-white ml-1" />
                        </div>
                    </div>

                    {/* Progress Bar */}
                    <div className="absolute bottom-0 left-0 right-0 h-1.5 bg-white/20">
                        <div
                            className="h-full bg-red-600 transition-all duration-300"
                            style={{ width: `${item.progressPercent}%` }}
                        />
                    </div>

                    {/* Episode Number Badge */}
                    <div className="absolute top-1.5 right-1.5 bg-black/70 backdrop-blur px-2 py-0.5 rounded text-[10px] text-white font-bold">
                        Ep {item.episodeNumber}
                    </div>
                </div>

                {/* Title */}
                <h3 className="text-xs font-bold truncate text-neutral-100 group-hover:text-white transition-colors">
                    {item.dramaTitle}
                </h3>

                {/* Progress Text */}
                <p className="text-[10px] text-neutral-500 mt-0.5 font-medium">
                    {Math.round(item.progressPercent)}% • {item.provider}
                </p>
            </Link>

            {/* Remove Button */}
            {onRemove && (
                <button
                    onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onRemove(item.dramaId);
                    }}
                    className="absolute top-1 left-1 w-10 h-10 rounded-full bg-black/60 backdrop-blur text-white/70 hover:text-white flex items-center justify-center opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity"
                    aria-label="Remove from continue watching"
                >
                    <span className="text-sm">×</span>
                </button>
            )}
        </div>
    );
}

export default DramaCard;
