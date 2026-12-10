import type { HistoryEntry, ProgressEntry } from './db';

function rows(value: unknown): Record<string, unknown>[] {
  const parsed = typeof value === 'string' ? JSON.parse(value) : value;
  if (!Array.isArray(parsed) || parsed.some((row) => !row || typeof row !== 'object' || Array.isArray(row)))
    throw new Error('备份记录格式不正确');
  return parsed;
}
const seconds = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
const scalar = (value: unknown) => typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value)) ? String(value) : '';
const optional = (value: unknown) => typeof value === 'string' ? value : undefined;

/** Parse the complete backup before making any persistent changes. */
export function parseConfigBackup(content: string, settingsKey: string) {
  const config = JSON.parse(content);
  if (!config || !['haruTV-Settings', 'LibreTV-Settings'].includes(config.name) ||
      !config.data || typeof config.data !== 'object' || Array.isArray(config.data))
    throw new Error('配置文件格式不正确');
  const data = config.data;
  let settings: string | undefined;
  if (data[settingsKey] !== undefined) {
    if (typeof data[settingsKey] !== 'string') throw new Error('备份设置格式不正确');
    const value = JSON.parse(data[settingsKey]);
    if (!value || typeof value !== 'object' || !value.state || typeof value.state !== 'object' || Array.isArray(value.state))
      throw new Error('备份设置格式不正确');
    settings = data[settingsKey];
  }
  const histories = new Map<string, HistoryEntry>();
  if (data.viewingHistory !== undefined) for (const item of rows(data.viewingHistory)) {
    const sourceKey = scalar(item.sourceKey ?? item.sourceCode ?? item.sourceName);
    const vodId = scalar(item.vodId ?? item.vod_id);
    if (!sourceKey || !vodId) continue;
    const id = `${sourceKey}_${vodId}`;
    const entry: HistoryEntry = {
      id, sourceKey, vodId, title: scalar(item.title) || '未知视频',
      sourceUrl: optional(item.sourceUrl), sourceDetail: optional(item.sourceDetail), directUrl: optional(item.directUrl), pic: optional(item.pic),
      episodeIndex: Math.floor(seconds(item.episodeIndex)),
      totalEpisodes: Array.isArray(item.episodes) ? item.episodes.length : Math.floor(seconds(item.totalEpisodes)),
      playbackPosition: seconds(item.playbackPosition), duration: seconds(item.duration),
      timestamp: seconds(item.timestamp), completed: item.completed === true,
    };
    if (!histories.has(id) || histories.get(id)!.timestamp < entry.timestamp) histories.set(id, entry);
  }
  const history = [...histories.values()].sort((a, b) => b.timestamp - a.timestamp).slice(0, 100);
  const progress = new Map<string, ProgressEntry>();
  if (data.playbackProgress !== undefined) for (const item of rows(data.playbackProgress).slice(0, 1000)) {
    if (typeof item.key !== 'string' || !item.key || !seconds(item.duration)) continue;
    progress.set(item.key, { key: item.key, position: Math.min(seconds(item.position), seconds(item.duration)), duration: seconds(item.duration), updatedAt: seconds(item.updatedAt) });
  }
  // Older exports had no separate per-episode table; restore the visible resume
  // point from history as a fallback, including direct links.
  for (const item of history) {
    const key = `${item.sourceKey}_${item.vodId}_${item.episodeIndex}`;
    if (!progress.has(key) && !item.completed && item.duration > 0 && item.playbackPosition > 0)
      progress.set(key, { key, position: Math.min(item.playbackPosition, item.duration), duration: item.duration, updatedAt: item.timestamp });
  }
  return { settings, history, progress: [...progress.values()], replaceHistory: data.viewingHistory !== undefined, replaceProgress: data.playbackProgress !== undefined || data.viewingHistory !== undefined };
}
