/**
 * Standalone lightweight local server for NoriLess prebuilt Windows ZIP releases.
 * Serves ./dist static files with full security headers + runtime session token
 * and provides the hardened /api/proxy endpoints (Windows system / custom HTTP / SOCKS5).
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { fetch as undiciFetch, ProxyAgent, Socks5ProxyAgent } from 'undici';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.join(__dirname, 'dist');
const HOST = '127.0.0.1';
const BASE_PORT = Number(process.env.PORT || 5173);

const MAX_PROXY_BODY_BYTES = 25 * 1024 * 1024;
const ALLOWED_PROXY_METHODS = new Set(['GET', 'POST', 'HEAD']);
const MAX_REDIRECTS = 5;
const proxySessionToken = randomBytes(32).toString('hex');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

const dispatcherCache = new Map();
let systemProxyCache = null;

function isLocalHostname(hostname) {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return h === '127.0.0.1' || h === 'localhost' || h === '::1';
}

function isMetadataOrLoopbackHost(hostname) {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return (
    h === '127.0.0.1' ||
    h === 'localhost' ||
    h === '::1' ||
    h === '0.0.0.0' ||
    h === '169.254.169.254' ||
    h.startsWith('127.') ||
    h.startsWith('169.254.')
  );
}

function isTokenValid(provided) {
  if (typeof provided !== 'string' || !provided) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(proxySessionToken, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function parseHttpUrl(raw) {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed;
  } catch {
    return null;
  }
}

function normalizeProxyUrl(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  if (/^(https?|socks5h?):\/\//i.test(trimmed)) {
    return trimmed.replace(/^socks5h:\/\//i, 'socks5://');
  }
  return `http://${trimmed}`;
}

function parseWindowsProxyServer(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  if (!trimmed.includes('=')) return normalizeProxyUrl(trimmed);
  const entries = new Map();
  for (const part of trimmed.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim().toLowerCase();
    const val = part.slice(eqIdx + 1).trim();
    if (key && val) entries.set(key, val);
  }
  if (entries.get('https')) return normalizeProxyUrl(entries.get('https'));
  if (entries.get('http')) return normalizeProxyUrl(entries.get('http'));
  const socksVal = entries.get('socks');
  if (socksVal) return socksVal.includes('://') ? socksVal : `socks5://${socksVal}`;
  return null;
}

async function detectSystemProxy(forceRefresh = false) {
  if (!forceRefresh && systemProxyCache && Date.now() < systemProxyCache.expiresAt) {
    return systemProxyCache.value;
  }
  let detected = { url: null, source: 'none' };
  const envUrl =
    process.env.HTTPS_PROXY ||
    process.env.https_proxy ||
    process.env.HTTP_PROXY ||
    process.env.http_proxy ||
    process.env.ALL_PROXY ||
    process.env.all_proxy;

  if (envUrl) {
    const normalized = normalizeProxyUrl(envUrl);
    if (normalized) detected = { url: normalized, source: 'env' };
  } else if (process.platform === 'win32') {
    try {
      const { stdout } = await execFileAsync('reg', [
        'query',
        'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings',
      ]);
      const enableMatch = stdout.match(/ProxyEnable\s+REG_DWORD\s+(0x[0-9a-fA-F]+)/i);
      const serverMatch = stdout.match(/ProxyServer\s+REG_SZ\s+(.+)/i);
      const enabled = enableMatch ? parseInt(enableMatch[1], 16) === 1 : false;
      if (enabled && serverMatch?.[1]) {
        const parsed = parseWindowsProxyServer(serverMatch[1]);
        if (parsed) detected = { url: parsed, source: 'windows-registry' };
      }
    } catch {
      // ignore registry read error
    }
  }
  systemProxyCache = { value: detected, expiresAt: Date.now() + 5000 };
  return detected;
}

function shouldBypassProxy(targetUrl, bypassListRaw) {
  let hostname = '';
  try {
    hostname = new URL(targetUrl).hostname.toLowerCase();
  } catch {
    return true;
  }
  if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1') return true;
  const raw = String(bypassListRaw ?? 'localhost,127.0.0.1,::1').trim();
  if (!raw) return false;
  for (const rule of raw.split(/[,;\s]+/).map((r) => r.trim().toLowerCase()).filter(Boolean)) {
    if (rule === '*') return true;
    if (rule === '<local>' && !hostname.includes('.')) return true;
    if (rule.startsWith('*.') && hostname.endsWith(rule.slice(1))) return true;
    if (rule.startsWith('.') && (hostname.endsWith(rule) || hostname === rule.slice(1))) return true;
    if (rule.endsWith('*') && hostname.startsWith(rule.slice(0, -1))) return true;
    if (hostname === rule) return true;
  }
  return false;
}

function getDispatcher(proxyUrl) {
  const cached = dispatcherCache.get(proxyUrl);
  if (cached) return cached;
  const dispatcher = proxyUrl.toLowerCase().startsWith('socks5://')
    ? new Socks5ProxyAgent(proxyUrl)
    : new ProxyAgent(proxyUrl);
  dispatcherCache.set(proxyUrl, dispatcher);
  return dispatcher;
}

async function resolveEffectiveProxy(targetUrl, proxyConfig) {
  const mode = proxyConfig?.mode ?? 'system';
  if (mode === 'none' || shouldBypassProxy(targetUrl, proxyConfig?.bypass)) {
    return { effectiveProxyUrl: null };
  }
  const proxyUrl =
    mode === 'custom'
      ? normalizeProxyUrl(proxyConfig?.url ?? '')
      : (await detectSystemProxy()).url;
  if (!proxyUrl) return { effectiveProxyUrl: null };
  return { dispatcher: getDispatcher(proxyUrl), effectiveProxyUrl: proxyUrl };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_PROXY_BODY_BYTES) {
        reject(new Error('请求体超过本地安全限制 (25MB)'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function fetchWithSafeRedirects(initialUrl, init) {
  const initialIsLocal = isMetadataOrLoopbackHost(initialUrl.hostname);
  let currentUrl = initialUrl;
  let method = init.method;
  let body = init.body;
  const headers = init.headers ? { ...init.headers } : undefined;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const res = await undiciFetch(currentUrl.toString(), {
      method,
      headers,
      body: method === 'GET' || method === 'HEAD' ? undefined : body,
      dispatcher: init.dispatcher,
      signal: init.signal,
      redirect: 'manual',
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location || hop === MAX_REDIRECTS) return res;
      const nextUrl = new URL(location, currentUrl);
      if (nextUrl.protocol !== 'http:' && nextUrl.protocol !== 'https:') {
        throw new Error('已拦截重定向至非 HTTP/HTTPS 协议');
      }
      if (!initialIsLocal && isMetadataOrLoopbackHost(nextUrl.hostname)) {
        throw new Error('已拦截外部服务重定向至本机或元数据地址');
      }
      if (nextUrl.origin !== currentUrl.origin && headers) {
        delete headers.authorization;
        delete headers.Authorization;
        delete headers['x-api-key'];
        delete headers['X-Api-Key'];
        delete headers['x-goog-api-key'];
        delete headers['X-Goog-Api-Key'];
      }
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === 'POST')) {
        method = 'GET';
        body = undefined;
      }
      try {
        await res.body?.cancel();
      } catch {
        // ignore
      }
      currentUrl = nextUrl;
      continue;
    }
    return res;
  }
  throw new Error('重定向次数过多');
}

function setBaseHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
}

async function handleProxy(req, res, urlPath) {
  const hostHeader = req.headers.host;
  let expectedHostPort = '';
  if (hostHeader) {
    let valid = false;
    try {
      const parsed = new URL(`http://${hostHeader}`);
      valid = isLocalHostname(parsed.hostname);
      expectedHostPort = parsed.host;
    } catch {
      valid = false;
    }
    if (!valid) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: '拒绝非本地 Host 的代理请求。' }));
      return;
    }
  }

  const origin = req.headers.origin;
  if (origin) {
    let allowed = false;
    try {
      const parsed = new URL(origin);
      allowed =
        isLocalHostname(parsed.hostname) &&
        (!expectedHostPort || parsed.host === expectedHostPort);
    } catch {
      allowed = false;
    }
    if (!allowed) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: '拒绝非当前来源的代理请求。' }));
      return;
    }
  }

  if (!isTokenValid(req.headers['x-noriless-token'])) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: '缺少或无效的本地代理会话令牌。' }));
    return;
  }

  if (urlPath === '/api/proxy/health' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  if (urlPath === '/api/proxy/status' && req.method === 'GET') {
    const refresh = (req.url || '').includes('refresh=1');
    const detected = await detectSystemProxy(refresh);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        ok: true,
        platform: process.platform,
        systemProxy: detected.url,
        source: detected.source,
      }),
    );
    return;
  }

  if (urlPath === '/api/proxy/test' && req.method === 'POST') {
    try {
      const payload = JSON.parse(await readBody(req));
      const parsedTarget = parseHttpUrl(payload.url?.trim() || 'https://api.openai.com/v1/models');
      if (!parsedTarget) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: '测试地址必须以 http:// 或 https:// 开头' }));
        return;
      }
      const { dispatcher, effectiveProxyUrl } = await resolveEffectiveProxy(
        parsedTarget.toString(),
        payload.proxy,
      );
      const start = Date.now();
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 10000);
      try {
        const upstream = await fetchWithSafeRedirects(parsedTarget, {
          method: 'HEAD',
          dispatcher,
          signal: ctrl.signal,
        });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            ok: true,
            status: upstream.status,
            latencyMs: Date.now() - start,
            effectiveProxy: effectiveProxyUrl,
          }),
        );
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
    }
    return;
  }

  if (urlPath !== '/api/proxy' || req.method !== 'POST') {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
    return;
  }

  const abortController = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) abortController.abort();
  });

  try {
    const payload = JSON.parse(await readBody(req));
    const parsedTarget = payload.url ? parseHttpUrl(payload.url) : null;
    if (!parsedTarget) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: '无效的目标 URL，仅支持 http/https。' }));
      return;
    }

    const upstreamHeaders = {};
    if (payload.headers && typeof payload.headers === 'object') {
      for (const [k, v] of Object.entries(payload.headers)) {
        const lower = k.toLowerCase();
        if (
          [
            'host',
            'content-length',
            'connection',
            'cookie',
            'origin',
            'referer',
            'sec-fetch-site',
            'sec-fetch-mode',
            'sec-fetch-dest',
          ].includes(lower)
        ) {
          continue;
        }
        if (typeof v === 'string' && v.length > 0 && !/[\r\n]/.test(k) && !/[\r\n]/.test(v)) {
          upstreamHeaders[k] = v;
        }
      }
    }

    const method = String(payload.method || 'GET').toUpperCase();
    if (!ALLOWED_PROXY_METHODS.has(method)) {
      res.writeHead(405, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: `不支持的请求方法: ${method}` }));
      return;
    }

    const { dispatcher } = await resolveEffectiveProxy(parsedTarget.toString(), payload.proxy);
    const upstream = await fetchWithSafeRedirects(parsedTarget, {
      method,
      headers: upstreamHeaders,
      body: method === 'GET' || method === 'HEAD' ? undefined : payload.body,
      dispatcher,
      signal: abortController.signal,
    });

    res.writeHead(upstream.status, {
      'Content-Type': upstream.headers.get('content-type') || 'application/octet-stream',
      'Cache-Control': upstream.headers.get('cache-control') || 'no-cache',
      'X-Accel-Buffering': 'no',
    });

    if (!upstream.body) {
      res.end();
      return;
    }
    const reader = upstream.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) res.write(Buffer.from(value));
    }
    res.end();
  } catch (err) {
    if (err?.name === 'AbortError') {
      if (!res.headersSent) res.end();
      return;
    }
    const cause = err?.cause?.message;
    const baseMsg = err instanceof Error ? err.message : String(err);
    if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: `本地代理请求失败: ${cause ? `${baseMsg} (${cause})` : baseMsg}` }));
  }
}

function serveStatic(req, res, urlPath) {
  let decoded = '/';
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    res.writeHead(400);
    res.end('Bad Request');
    return;
  }

  const relPath = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const resolved = path.resolve(DIST_DIR, relPath);
  if (!resolved.startsWith(DIST_DIR + path.sep) && resolved !== path.join(DIST_DIR, 'index.html')) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  const target =
    fs.existsSync(resolved) && fs.statSync(resolved).isFile()
      ? resolved
      : path.join(DIST_DIR, 'index.html');

  const ext = path.extname(target).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';

  if (target.endsWith('index.html')) {
    const html = fs
      .readFileSync(target, 'utf8')
      .replace(
        '</head>',
        `<meta name="noriless-proxy-token" content="${proxySessionToken}"></head>`,
      );
    res.writeHead(200, { 'Content-Type': contentType });
    res.end(html);
    return;
  }

  res.writeHead(200, {
    'Content-Type': contentType,
    'Cache-Control': target.includes(`${path.sep}assets${path.sep}`)
      ? 'public, max-age=31536000, immutable'
      : 'public, max-age=3600',
  });
  fs.createReadStream(target).pipe(res);
}

const server = http.createServer(async (req, res) => {
  setBaseHeaders(res);
  const urlPath = (req.url || '/').split('?')[0];
  if (urlPath.startsWith('/api/proxy')) {
    await handleProxy(req, res, urlPath);
    return;
  }
  serveStatic(req, res, urlPath);
});

function startListening(port) {
  server.once('error', (err) => {
    if (err?.code === 'EADDRINUSE' && port < BASE_PORT + 20) {
      startListening(port + 1);
      return;
    }
    console.error('启动失败:', err);
    process.exit(1);
  });
  server.listen(port, HOST, () => {
    const url = `http://${HOST}:${port}`;
    console.log('');
    console.log('  NoriLess 已启动 — 薄而纯粹，少即是多');
    console.log(`  本地地址: ${url}`);
    console.log('  保持此窗口打开即可使用，关闭窗口即退出。');
    console.log('');
    if (!process.env.NORILESS_NO_OPEN && process.platform === 'win32') {
      execFile('cmd', ['/c', 'start', '', url], () => {});
    }
  });
}

startListening(BASE_PORT);
