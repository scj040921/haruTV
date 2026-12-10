const fs = require('node:fs');
const net = require('node:net');
const { randomBytes } = require('node:crypto');

function validPort(value) {
  return Number.isInteger(value) && value >= 1024 && value <= 65535;
}

function readDesktopSettings(file) {
  let stored = {};
  try { stored = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch {}
  const settings = {
    password: typeof stored.password === 'string' && stored.password.length >= 16
      ? stored.password : randomBytes(32).toString('hex'),
    port: validPort(stored.port) ? stored.port : 17834,
  };
  if (settings.password !== stored.password || settings.port !== stored.port)
    fs.writeFileSync(file, JSON.stringify(settings), { mode: 0o600 });
  return settings;
}

function assertPortAvailable(port) {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', (err) => reject(new Error(err.code === 'EADDRINUSE'
      ? `本地服务端口 ${port} 已被占用，请关闭占用该端口的程序后重试。`
      : '无法启动本地服务，请检查系统网络设置。')));
    probe.listen({ host: '127.0.0.1', port, exclusive: true }, () => probe.close(resolve));
  });
}

function restoreWindowBounds(saved, workArea) {
  const dimension = (value, fallback, min, max) =>
    Math.min(max, Math.max(Math.min(min, max), Number.isFinite(value) ? Math.round(value) : fallback));
  return {
    width: dimension(saved?.width, 1360, 860, workArea.width),
    height: dimension(saved?.height, 900, 600, workArea.height),
  };
}

module.exports = { readDesktopSettings, assertPortAvailable, restoreWindowBounds, validPort };
