import type { HistoryEntry, ProgressEntry } from './db';
import type { SourceConfig } from './types';
import { buildWatchUrl } from './utils';

export function finiteSeconds(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/** Metadata refreshes preserve this episode's progress, never another episode's. */
export function mergeHistoryEntry(
  existing: HistoryEntry | undefined,
  entry: Omit<HistoryEntry, 'id'>,
  saved?: ProgressEntry,
): HistoryEntry {
  const sameEpisode = existing?.episodeIndex === entry.episodeIndex;
  const position = finiteSeconds(entry.playbackPosition) || finiteSeconds(saved?.position ?? 0) ||
    (sameEpisode ? finiteSeconds(existing.playbackPosition) : 0);
  const duration = finiteSeconds(entry.duration) || finiteSeconds(saved?.duration ?? 0) ||
    (sameEpisode ? finiteSeconds(existing.duration) : 0);
  return {
    ...existing, ...entry, id: `${entry.sourceKey}_${entry.vodId}`,
    sourceUrl: entry.sourceUrl || existing?.sourceUrl,
    sourceDetail: entry.sourceDetail || existing?.sourceDetail,
    directUrl: entry.directUrl || existing?.directUrl,
    pic: entry.pic || existing?.pic,
    playbackPosition: duration ? Math.min(position, duration) : position,
    duration,
    completed: entry.completed ?? (sameEpisode ? existing?.completed : false) ?? false,
    timestamp: Date.now(),
  };
}

export function buildHistoryWatchUrl(entry: HistoryEntry, source?: SourceConfig): string {
  // Old direct-link history stored the media URL as vodId, without a separate field.
  const directUrl = entry.directUrl || (!entry.totalEpisodes && /^https?:\/\//.test(entry.vodId) ? entry.vodId : '');
  return buildWatchUrl({
    sourceKey: entry.sourceKey, vodId: directUrl ? undefined : entry.vodId,
    episodeUrl: directUrl || undefined, index: entry.episodeIndex, title: entry.title,
    sourceUrl: source?.url || entry.sourceUrl, detail: source?.detail || entry.sourceDetail,
  });
}

/** Unknown durations cannot truthfully be presented as 100% watched. */
export function historyPlaybackState(entry: Pick<HistoryEntry, 'playbackPosition' | 'duration' | 'completed'>) {
  const duration = finiteSeconds(entry.duration);
  const position = finiteSeconds(entry.playbackPosition);
  return {
    position,
    duration,
    percent: entry.completed ? 100 : duration ? Math.min(100, Math.round(position / duration * 100)) : null,
    completed: Boolean(entry.completed),
  };
}
