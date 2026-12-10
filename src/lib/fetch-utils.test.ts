import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchUpstream, fetchWithSafeRedirects, getCache, setCache } from './fetch-utils';

/**
 * 安全跳转测试：mock 全局 fetch，验证 302 跳转到内网地址会被拒绝，
 * 跳转到公网地址则正常跟随。使用字面量公网 IP 避免 DNS 依赖。
 */

const PUBLIC_URL = 'https://93.184.216.34/a';

function mockFetch(handlers: Array<(url: string) => Response>) {
  const fn = vi.fn((url: string | URL) => {
    const handler = handlers.shift();
    if (!handler) throw new Error('意外的额外请求: ' + url);
    return Promise.resolve(handler(String(url)));
  });
  vi.stubGlobal('fetch', fn);
  return fn as unknown as ReturnType<typeof vi.fn> & { mock: { calls: unknown[][] } };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('request lifecycle', () => {
  it('releases redirect bodies even when the destination is rejected', async () => {
    const cancel = vi.fn();
    const body = new ReadableStream({ cancel });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body, {
      status: 302, headers: { location: 'http://127.0.0.1/private' },
    })));
    await expect(fetchUpstream(PUBLIC_URL)).rejects.toThrow('跳转目标被拒绝');
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('does not forward credentials to another origin', async () => {
    const headers: Headers[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
      headers.push(new Headers(init.headers));
      return headers.length === 1
        ? new Response(null, { status: 302, headers: { location: 'https://1.1.1.1/b' } })
        : new Response('ok');
    }));
    await fetchUpstream(PUBLIC_URL, { headers: { Authorization: 'Bearer test-only', Cookie: 'test=1', Accept: 'text/plain' } });
    expect(headers[0].get('authorization')).toBe('Bearer test-only');
    expect(headers[1].has('authorization')).toBe(false);
    expect(headers[1].has('cookie')).toBe(false);
    expect(headers[1].get('accept')).toBe('text/plain');
  });

  it('preserves credentials across same-origin redirects', async () => {
    const headers: Headers[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
      headers.push(new Headers(init.headers));
      return headers.length === 1
        ? new Response(null, { status: 307, headers: { location: '/b' } })
        : new Response('ok');
    }));
    await fetchUpstream(PUBLIC_URL, { headers: { Authorization: 'Bearer test-only' } });
    expect(headers[1].get('authorization')).toBe('Bearer test-only');
  });

  it('follows POST → 303 as GET without the old body or content headers', async () => {
    const requests: RequestInit[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
      requests.push({ ...init, headers: new Headers(init.headers) });
      return requests.length === 1
        ? new Response(null, { status: 303, headers: { location: '/result' } })
        : new Response('ok');
    }));
    await fetchUpstream(PUBLIC_URL, { method: 'POST', body: 'test', headers: { 'Content-Type': 'text/plain' } });
    expect(requests[1].method).toBe('GET');
    expect(requests[1].body).toBeUndefined();
    expect(new Headers(requests[1].headers).has('content-type')).toBe(false);
  });

  it('never opens a connection for an already cancelled request, even with retries', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    await expect(fetchUpstream(PUBLIC_URL, { signal: AbortSignal.abort(), retries: 3 })).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps cancellation connected after response headers for streaming bodies', async () => {
    const controller = new AbortController();
    let signal: AbortSignal;
    vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
      signal = init.signal;
      return new Response('ok');
    }));
    await fetchWithSafeRedirects(PUBLIC_URL, { signal: controller.signal }, { headerTimeoutMs: 50 });
    controller.abort();
    expect(signal!.aborted).toBe(true);
  });
});

describe('bounded metadata cache', () => {
  it('evicts a cold entry instead of clearing every cached poster', () => {
    for (let i = 0; i < 500; i++) setCache(`lru:${i}`, i, 60_000);
    expect(getCache('lru:0')).toBe(0);
    setCache('lru:new', 'new', 60_000);
    expect(getCache('lru:0')).toBe(0);
    expect(getCache('lru:1')).toBeUndefined();
    expect(getCache('lru:499')).toBe(499);
  });

  it('expires at the TTL boundary without extending TTL on reads', () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1000);
    setCache('expiry', 'value', 100);
    now.mockReturnValue(1099);
    expect(getCache('expiry')).toBe('value');
    now.mockReturnValue(1100);
    expect(getCache('expiry')).toBeUndefined();
  });

  it('drops an invalid replacement TTL instead of retaining stale data', () => {
    setCache('invalid-ttl', 'value', 60_000);
    setCache('invalid-ttl', 'stale', 0);
    expect(getCache('invalid-ttl')).toBeUndefined();
    setCache('invalid-ttl', 'stale', NaN);
    expect(getCache('invalid-ttl')).toBeUndefined();
  });
});

describe('fetchUpstream 安全跳转', () => {
  it('302 跳转到内网地址时拒绝，且不发起第二跳请求', async () => {
    const spy = mockFetch([
      () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1:8080/secret' } }),
    ]);
    await expect(fetchUpstream(PUBLIC_URL)).rejects.toThrow(/跳转目标被拒绝/);
    expect(spy.mock.calls.length).toBe(1); // 预检在请求前拦截，内网地址未实际请求
  });

  it('302 跳转到公网地址时正常跟随并返回最终响应', async () => {
    mockFetch([
      () => new Response(null, { status: 302, headers: { location: 'https://93.184.216.34/b' } }),
      () => new Response('ok', { status: 200 }),
    ]);
    const res = await fetchUpstream(PUBLIC_URL);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('ok');
  });

  it('无跳转时直接返回响应', async () => {
    const spy = mockFetch([() => new Response('direct', { status: 200 })]);
    const res = await fetchUpstream(PUBLIC_URL);
    expect(await res.text()).toBe('direct');
    expect(spy.mock.calls.length).toBe(1);
  });

  it('重定向超过上限时抛错', async () => {
    mockFetch(Array.from({ length: 10 }, () => (url: string) =>
      new Response(null, { status: 302, headers: { location: url } })
    ));
    await expect(fetchUpstream(PUBLIC_URL)).rejects.toThrow(/重定向次数过多/);
  });

  it('底层连接解析到私网 IP 时转换抛出友好错误 (连接目标被拒绝)', async () => {
    const err = Object.assign(new Error('fetch failed'), {
      cause: { code: 'ERR_SSRF_BLOCKED', message: '目标地址解析到私有/保留网络 (127.0.0.1)' },
    });
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(err)));
    await expect(fetchUpstream(PUBLIC_URL)).rejects.toThrow(/连接目标被拒绝: 目标地址解析到私有\/保留网络/);
  });

  it('safeRedirects 为 false 时，底层连接解析到私网 IP 也会转换抛出友好错误', async () => {
    const err = Object.assign(new Error('fetch failed'), {
      cause: { code: 'ERR_SSRF_BLOCKED', message: '目标地址解析到私有/保留网络 (127.0.0.1)' },
    });
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(err)));
    await expect(fetchUpstream(PUBLIC_URL, { safeRedirects: false })).rejects.toThrow(
      /连接目标被拒绝: 目标地址解析到私有\/保留网络/
    );
  });
});
