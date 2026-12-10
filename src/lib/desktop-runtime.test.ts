import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { readDesktopSettings, restoreWindowBounds, assertPortAvailable, validPort } from '../../desktop/runtime.cjs';

const profiles: string[] = [];
function profile() {
  const dir = mkdtempSync(path.join(tmpdir(), 'harutv-runtime-'));
  profiles.push(dir);
  return path.join(dir, 'desktop.json');
}
afterEach(() => {
  for (const dir of profiles.splice(0)) {
    unlinkSync(path.join(dir, 'desktop.json'));
    rmdirSync(dir);
  }
});

describe('desktop startup recovery', () => {
  it('recovers a corrupt profile with a persistent random credential', () => {
    const file = profile();
    writeFileSync(file, '{invalid');
    const settings = readDesktopSettings(file);
    expect(settings.password).toMatch(/^[a-f0-9]{64}$/);
    expect(settings.port).toBe(17834);
    expect(readDesktopSettings(file)).toEqual(settings);
  });

  it('repairs an invalid port while preserving a valid existing credential', () => {
    const file = profile();
    const password = 'test-only-existing-credential';
    writeFileSync(file, JSON.stringify({ password, port: 'invalid' }));
    expect(readDesktopSettings(file)).toEqual({ password, port: 17834 });
    expect(JSON.parse(readFileSync(file, 'utf8')).password).toBe(password);
  });

  it('validates runtime ports', () => {
    expect([0, -1, 1023, 65536, NaN, 1234.5].some(validPort)).toBe(false);
    expect([1024, 17834, 65535].every(validPort)).toBe(true);
  });

  it('reports an occupied loopback port before starting another server', async () => {
    const server = net.createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as net.AddressInfo).port;
    try {
      await expect(assertPortAvailable(port)).rejects.toThrow('已被占用');
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
    await expect(assertPortAvailable(port)).resolves.toBeUndefined();
  });
});

describe('window bounds', () => {
  it('fits a small work area instead of forcing a window beyond the screen', () => {
    expect(restoreWindowBounds({ width: 1600, height: 900 }, { width: 800, height: 560 }))
      .toEqual({ width: 800, height: 560 });
  });

  it('handles malformed saved sizes and restores usable defaults', () => {
    expect(restoreWindowBounds({ width: 'huge', height: -100 }, { width: 1920, height: 1080 }))
      .toEqual({ width: 1360, height: 600 });
    expect(restoreWindowBounds(null, { width: 1280, height: 720 }))
      .toEqual({ width: 1280, height: 720 });
  });
});
