import { describe, expect, it } from 'vitest';
import { buildHistoryWatchUrl, historyPlaybackState, mergeHistoryEntry } from './history';
import type { HistoryEntry } from './db';

const previous: HistoryEntry = {
  id: 'fixture_1', sourceKey: 'fixture', sourceUrl: 'https://example.com/api?token=test-only',
  sourceDetail: 'https://example.com/detail', vodId: '1', title: '测试剧', pic: '/poster.png',
  episodeIndex: 0, totalEpisodes: 10, playbackPosition: 1200, duration: 2400, timestamp: 1,
};

describe('episode history isolation', () => {
  it('starts a new episode without inheriting the previous time or duration', () => {
    const next = mergeHistoryEntry(previous, { ...previous, episodeIndex: 1, playbackPosition: 0, duration: 0 });
    expect(next.playbackPosition).toBe(0);
    expect(next.duration).toBe(0);
    expect(next.completed).toBe(false);
  });
  it('restores the selected episode from its own progress row', () => {
    const next = mergeHistoryEntry(previous, { ...previous, episodeIndex: 1, playbackPosition: 0, duration: 0 },
      { key: 'fixture_1_1', position: 42, duration: 1800, updatedAt: 2 });
    expect(next.playbackPosition).toBe(42);
    expect(next.duration).toBe(1800);
  });
  it('keeps progress and metadata during a same-episode metadata refresh', () => {
    const next = mergeHistoryEntry(previous, { ...previous, playbackPosition: 0, duration: 0, sourceUrl: undefined, pic: undefined });
    expect(next.playbackPosition).toBe(1200);
    expect(next.duration).toBe(2400);
    expect(next.sourceUrl).toBe(previous.sourceUrl);
    expect(next.pic).toBe(previous.pic);
  });
  it('accepts a real progress update within the first ten seconds', () => {
    expect(mergeHistoryEntry(previous, { ...previous, playbackPosition: 5 }).playbackPosition).toBe(5);
  });
  it('uses progress saved before the history row was first inserted', () => {
    expect(mergeHistoryEntry(undefined, { ...previous, playbackPosition: 0, duration: 0 },
      { key: 'fixture_1_0', position: 30, duration: 60, updatedAt: 2 }).playbackPosition).toBe(30);
  });
});

describe('resume links', () => {
  it('carries the saved source fallback after a configuration is removed', () => {
    const p = new URL(buildHistoryWatchUrl(previous), 'http://localhost').searchParams;
    expect(p.get('sourceUrl')).toBe(previous.sourceUrl);
    expect(p.get('detail')).toBe(previous.sourceDetail);
    expect(p.get('id')).toBe('1');
  });
  it('prefers the current source address after a user edits it', () => {
    const p = new URL(buildHistoryWatchUrl(previous, { key: 'fixture', name: '源', url: 'https://new.example/api' }), 'http://localhost').searchParams;
    expect(p.get('sourceUrl')).toBe('https://new.example/api');
  });
  it.each([false, true])('opens current and legacy direct links as a media URL (legacy=%s)', (legacy) => {
    const media = 'https://example.com/clip.webm?a=1&b=2';
    const entry = { ...previous, totalEpisodes: 0, vodId: legacy ? media : 'direct', directUrl: legacy ? undefined : media };
    const p = new URL(buildHistoryWatchUrl(entry), 'http://localhost').searchParams;
    expect(p.get('url')).toBe(media);
    expect(p.has('id')).toBe(false);
  });
});

describe('honest progress indicators', () => {
  it('does not show a finished bar for an unknown duration', () => {
    expect(historyPlaybackState({ playbackPosition: 300, duration: 0 }).percent).toBeNull();
  });
  it('recognizes completion and clamps invalid imported values', () => {
    expect(historyPlaybackState({ playbackPosition: 0, duration: 0, completed: true }).percent).toBe(100);
    expect(historyPlaybackState({ playbackPosition: Infinity, duration: NaN }).percent).toBeNull();
    expect(historyPlaybackState({ playbackPosition: 200, duration: 100 }).percent).toBe(100);
  });
});
