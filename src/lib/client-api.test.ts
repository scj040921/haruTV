import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, request, onUnauthorized } from './client-api';
import { loadDiscovery } from './discovery-client';
import type { SearchResultItem } from './types';

const sources = [{ key: 'fixture', name: '测试源', url: 'https://example.com/api.php/provide/vod' }];
const item: SearchResultItem = { sourceKey: 'fixture', sourceName: '测试源', vodId: '1', name: '测试影片', pic: '' };
const source = { type: 'source', sourceKey: 'fixture', ok: true, list: [item] };
afterEach(() => vi.unstubAllGlobals());

describe('streamed search recovery', () => {
  it('propagates consumer errors and cancels the reader instead of silently swallowing them', async () => {
    const cancel = vi.fn();
    const stream = new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode(JSON.stringify(source) + '\n')); }, cancel });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(stream)));
    await expect(api.search('测试', sources, false, { onSource: () => { throw new Error('consumer failure'); } })).rejects.toThrow('consumer failure');
    expect(cancel).toHaveBeenCalledOnce();
  });
  it('reports a truncated stream without discarding source callbacks', async () => {
    const onSource = vi.fn();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(source) + '\n')));
    await expect(api.search('测试', sources, false, { onSource })).rejects.toThrow('搜索连接中断');
    expect(onSource).toHaveBeenCalledWith(source);
  });

  it('returns the final results, ignores malformed lines and accepts no trailing newline', async () => {
    const onSource = vi.fn();
    const done = { type: 'done', list: [item], failures: [] };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(
      [JSON.stringify(source), 'invalid-json', JSON.stringify(done)].join('\n'),
    )));
    expect(await api.search('测试', sources, false, { onSource })).toEqual({ list: [item], failures: [] });
    expect(onSource).toHaveBeenCalledOnce();
  });

  it('keeps a genuinely empty completed search as a success', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ type: 'done', list: [], failures: [] }))));
    expect(await api.search('测试', sources, false, { onSource: vi.fn() })).toEqual({ list: [], failures: [] });
  });
});

describe('shared JSON request recovery', () => {
  it('opens re-authentication when discovery receives an expired session', async () => {
    vi.stubGlobal('window', new EventTarget());
    const handler = vi.fn();
    const remove = onUnauthorized(handler);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 401 })));
    await expect(loadDiscovery('kind=movie', new AbortController().signal)).rejects.toThrow('需要登录');
    expect(handler).toHaveBeenCalledOnce();
    remove();
  });
  it('keeps the abort reason when a caller cancels with an ordinary Error', async () => {
    const controller = new AbortController();
    const reason = new Error('navigation cancelled');
    controller.abort(reason);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(reason));
    await expect(request('/api/test', { signal: controller.signal })).rejects.toBe(reason);
  });
  it('turns an HTML gateway response into an actionable error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>gateway</html>')));
    await expect(request('/api/test')).rejects.toThrow('服务返回了无法识别的数据');
  });
});
