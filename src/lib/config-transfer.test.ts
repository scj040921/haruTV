import { describe, expect, it } from 'vitest';
import { parseConfigBackup } from './config-transfer';
const key = 'libretv-settings';
const current = { sourceKey: 'source', vodId: '42', title: '测试剧', sourceUrl: 'https://example.com/api', episodeIndex: 2, totalEpisodes: 8, playbackPosition: 120, duration: 300, timestamp: 123, completed: false };
const backup = (data: unknown) => JSON.stringify({ name: 'haruTV-Settings', data });
describe('backup compatibility and resume fidelity', () => {
  it('round-trips current history, source fallback and per-episode progress', () => {
    const progress = [{ key: 'source_42_1', position: 80, duration: 300, updatedAt: 100 }];
    const result = parseConfigBackup(backup({ viewingHistory: JSON.stringify([current]), playbackProgress: JSON.stringify(progress) }), key);
    expect(result.history[0]).toMatchObject(current);
    expect(result.history[0].id).toBe('source_42');
    expect(result.progress).toContainEqual(progress[0]);
    expect(result.progress.find((p) => p.key === 'source_42_2')?.position).toBe(120);
  });
  it('still imports legacy fields and preserves original timestamps', () => {
    const result = parseConfigBackup(JSON.stringify({ name: 'LibreTV-Settings', data: { viewingHistory: JSON.stringify([{ sourceCode: 'old', vod_id: 7, episodes: ['a', 'b'], timestamp: 10 }]) } }), key);
    expect(result.history[0]).toMatchObject({ sourceKey: 'old', vodId: '7', totalEpisodes: 2, timestamp: 10 });
  });
  it('validates malformed history even if settings themselves are valid', () => {
    expect(() => parseConfigBackup(backup({ [key]: JSON.stringify({ state: {} }), viewingHistory: '{}' }), key)).toThrow();
  });
  it('does not create a resume point for completed episodes', () => {
    const result = parseConfigBackup(backup({ viewingHistory: JSON.stringify([{ ...current, completed: true }]) }), key);
    expect(result.progress).toEqual([]);
  });
  it('retains the newest duplicate and caps the imported catalogue', () => {
    const history = Array.from({ length: 105 }, (_, i) => ({ ...current, vodId: String(i), timestamp: i }));
    history.push({ ...current, vodId: '104', timestamp: 200 });
    const result = parseConfigBackup(backup({ viewingHistory: JSON.stringify(history) }), key);
    expect(result.history).toHaveLength(100);
    expect(result.history[0].timestamp).toBe(200);
  });
});
