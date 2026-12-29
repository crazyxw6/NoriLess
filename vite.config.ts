import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { execFile } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import {
  fetch as undiciFetch,
  ProxyAgent,
  Socks5ProxyAgent,
  type Dispatcher,
} from 'undici';

const execFileAsync = promisify(execFile);

type ProxyMode = 'system' | 'custom' | 'none';

interface ProxyConfigPayload {
  mode?: ProxyMode;
  url?: string;
  bypass?: string;
}

interface DetectedSystemProxy {
  url: string | null;
  source: 'env' | 'windows-registry' | 'none';
}

const dispatcherCache = new Map<string, Dispatcher>();
let systemProxyCache: { value: DetectedSystemProxy; expiresAt: number } | null = null;

const MAX_PROXY_BODY_BYTES = 25 * 1024 * 1024;
const ALLOWED_PROXY_METHODS = new Set(['GET', 'POST', 'HEAD']);
const MAX_REDIRECTS = 5;

function isLocalHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return h === '127.0.0.1' || h === 'localhost' || h === '::1';
}

function isMetadataOrLoopbackHost(hostname: string): boolean {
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

function parseHttpUrl(raw: string): URL | null {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

async function fetchWithSafeRedirects(
  initialUrl: URL,
  init: {
    method: string;
    headers?: Record<string, string>;
    body?: string;
    dispatcher?: Dispatcher;
    signal?: AbortSignal;
  },
): Promise<Awaited<ReturnType<typeof undiciFetch>>> {
  const initialIsLocal = isMetadataOrLoopbackHost(initialUrl.hostname);
  let currentUrl = initialUrl;
  let method = init.method;
  let body = init.body;
  let headers = init.headers ? { ...init.headers } : undefined;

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
      if (!location || hop === MAX_REDIRECTS) {
        return res;
      }
      let nextUrl: URL;
      try {
        nextUrl = new URL(location, currentUrl);
      } catch {
        throw new Error('上游返回了无效的重定向地址');
      }
      if (nextUrl.protocol !== 'http:' && nextUrl.protocol !== 'https:') {
        throw new Error('已拦截重定向至非 HTTP/HTTPS 协议');
      }
      if (!initialIsLocal && isMetadataOrLoopbackHost(nextUrl.hostname)) {
        throw new Error('已拦截外部服务重定向至本机或元数据地址');
      }
      // Strip auth headers on cross-origin redirect to prevent API key leakage
      if (nextUrl.origin !== currentUrl.origin && headers) {
        delete headers.authorization;
        delete headers.Authorization;
        delete headers['x-api-key'];
        delete headers['X-Api-Key'];
        delete headers['x-goog-api-key'];
        delete headers['X-Goog-Api-Key'];
      }
      // Standard redirect semantics for 301/302/303
      if ((res.status === 303 || ((res.status === 301 || res.status === 302) && method === 'POST'))) {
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

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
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

function normalizeProxyUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^(https?|socks5h?):\/\//i.test(trimmed)) {
    return trimmed.replace(/^socks5h:\/\//i, 'socks5://');
  }
  return `http://${trimmed}`;
}

function parseWindowsProxyServer(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!trimmed.includes('=')) {
    return normalizeProxyUrl(trimmed);
  }
  // Format like: http=127.0.0.1:7890;https=127.0.0.1:7890;socks=127.0.0.1:7891
  const entries = new Map<string, string>();
  for (const part of trimmed.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim().toLowerCase();
    const val = part.slice(eqIdx + 1).trim();
    if (key && val) entries.set(key, val);
  }
  const httpsVal = entries.get('https');
  if (httpsVal) return normalizeProxyUrl(httpsVal);
  const httpVal = entries.get('http');
  if (httpVal) return normalizeProxyUrl(httpVal);
  const socksVal = entries.get('socks');
  if (socksVal) {
    return socksVal.includes('://') ? socksVal : `socks5://${socksVal}`;
  }
  return null;
}

async function detectSystemProxy(forceRefresh = false): Promise<DetectedSystemProxy> {
  if (!forceRefresh && systemProxyCache && Date.now() < systemProxyCache.expiresAt) {
    return systemProxyCache.value;
  }

  let detected: DetectedSystemProxy = { url: null, source: 'none' };

  const envUrl =
    process.env.HTTPS_PROXY ||
    process.env.https_proxy ||
    process.env.HTTP_PROXY ||
    process.env.http_proxy ||
    process.env.ALL_PROXY ||
    process.env.all_proxy;

  if (envUrl) {
    const normalized = normalizeProxyUrl(envUrl);
    if (normalized) {
      detected = { url: normalized, source: 'env' };
    }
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
        if (parsed) {
          detected = { url: parsed, source: 'windows-registry' };
        }
      }
    } catch {
      // registry query unavailable or denied
    }
  }

  systemProxyCache = { value: detected, expiresAt: Date.now() + 5000 };
  return detected;
}

function shouldBypassProxy(targetUrl: string, bypassListRaw?: string): boolean {
  let hostname = '';
  try {
    hostname = new URL(targetUrl).hostname.toLowerCase();
  } catch {
    return true;
  }

  if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1') {
    return true;
  }

  const raw = (bypassListRaw ?? 'localhost,127.0.0.1,::1').trim();
  if (!raw) return false;

  const rules = raw
    .split(/[,;\s]+/)
    .map((r) => r.trim().toLowerCase())
    .filter(Boolean);

  for (const rule of rules) {
    if (rule === '*') return true;
    if (rule === '<local>') {
      if (!hostname.includes('.')) return true;
      continue;
    }
    if (rule.startsWith('*.')) {
      const suffix = rule.slice(1);
      if (hostname.endsWith(suffix)) return true;
    } else if (rule.startsWith('.')) {
      if (hostname.endsWith(rule) || hostname === rule.slice(1)) return true;
    } else if (rule.endsWith('*')) {
      if (hostname.startsWith(rule.slice(0, -1))) return true;
    } else if (hostname === rule) {
      return true;
    }
  }
  return false;
}

function getDispatcherForProxy(proxyUrl: string): Dispatcher {
  const cached = dispatcherCache.get(proxyUrl);
  if (cached) return cached;

  const lower = proxyUrl.toLowerCase();
  const dispatcher: Dispatcher = lower.startsWith('socks5://')
    ? new Socks5ProxyAgent(proxyUrl)
    : new ProxyAgent(proxyUrl);

  dispatcherCache.set(proxyUrl, dispatcher);
  return dispatcher;
}

async function resolveEffectiveProxy(
  targetUrl: string,
  proxyConfig?: ProxyConfigPayload,
): Promise<{ dispatcher?: Dispatcher; effectiveProxyUrl: string | null }> {
  const mode: ProxyMode = proxyConfig?.mode ?? 'system';
  if (mode === 'none') return { effectiveProxyUrl: null };
  if (shouldBypassProxy(targetUrl, proxyConfig?.bypass)) return { effectiveProxyUrl: null };

  let proxyUrl: string | null = null;
  if (mode === 'custom') {
    proxyUrl = normalizeProxyUrl(proxyConfig?.url ?? '');
  } else {
    const sys = await detectSystemProxy();
    proxyUrl = sys.url;
  }

  if (!proxyUrl) return { effectiveProxyUrl: null };
  return {
    dispatcher: getDispatcherForProxy(proxyUrl),
    effectiveProxyUrl: proxyUrl,
  };
}

function localCorsProxyPlugin(): Plugin {
  // Fresh per-server random secret injected into index.html to prevent cross-port local abuse
  const proxySessionToken = randomBytes(32).toString('hex');
  let isBuild = false;

  const isTokenValid = (provided: string | string[] | undefined): boolean => {
    if (typeof provided !== 'string' || !provided) return false;
    const a = Buffer.from(provided, 'utf8');
    const b = Buffer.from(proxySessionToken, 'utf8');
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  };

  const handler = async (
    req: IncomingMessage,
    res: ServerResponse,
    next: () => void,
  ) => {
    if (!req.url) return next();

    const urlPath = req.url.split('?')[0];
    if (!urlPath.startsWith('/api/proxy')) {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('X-Frame-Options', 'DENY');
      return next();
    }

    // Security hardening (anti-DNS rebinding): validate Host header is strictly local
    const hostHeader = req.headers.host;
    let expectedHostPort = '';
    if (hostHeader) {
      let hostValid = false;
      try {
        const parsedHost = new URL(`http://${hostHeader}`);
        hostValid = isLocalHostname(parsedHost.hostname);
        expectedHostPort = parsedHost.host;
      } catch {
        hostValid = false;
      }
      if (!hostValid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: '拒绝非本地 Host 的代理请求。' }));
        return;
      }
    }

    // Security hardening (anti-CSRF / cross-port local abuse): require exact host:port match
    const origin = req.headers.origin;
    if (origin) {
      let allowed = false;
      try {
        const parsedOrigin = new URL(origin);
        allowed =
          isLocalHostname(parsedOrigin.hostname) &&
          (!expectedHostPort || parsedOrigin.host === expectedHostPort);
      } catch {
        allowed = false;
      }
      if (!allowed) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: '拒绝非当前来源的代理请求。' }));
        return;
      }
    }

    // Security hardening: require matching per-session token injected into our own index.html
    if (!isTokenValid(req.headers['x-noriless-token'])) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: '缺少或无效的本地代理会话令牌。' }));
      return;
    }

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');

    if (urlPath === '/api/proxy/health' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    if (urlPath === '/api/proxy/status' && req.method === 'GET') {
      const refresh = req.url.includes('refresh=1');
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
        const raw = await readBody(req);
        const payload = JSON.parse(raw) as {
          url?: string;
          proxy?: ProxyConfigPayload;
        };
        const rawTarget = payload.url?.trim() || 'https://api.openai.com/v1/models';
        const parsedTarget = parseHttpUrl(rawTarget);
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
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10000);
        try {
          const upstream = await fetchWithSafeRedirects(parsedTarget, {
            method: 'HEAD',
            dispatcher,
            signal: controller.signal,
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
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: message }));
      }
      return;
    }

    if (urlPath !== '/api/proxy' || req.method !== 'POST') {
      return next();
    }

    const abortController = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    try {
      const raw = await readBody(req);
      const payload = JSON.parse(raw) as {
        url?: string;
        method?: string;
        headers?: Record<string, string>;
        body?: string;
        proxy?: ProxyConfigPayload;
      };

      const parsedTarget = payload.url ? parseHttpUrl(payload.url) : null;
      if (!parsedTarget) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: '无效的目标 URL，仅支持 http/https。' }));
        return;
      }

      const upstreamHeaders: Record<string, string> = {};
      if (payload.headers && typeof payload.headers === 'object') {
        for (const [k, v] of Object.entries(payload.headers)) {
          const lower = k.toLowerCase();
          // Strip browser/hop-by-hop/privacy-sensitive headers before forwarding
          if (
            lower === 'host' ||
            lower === 'content-length' ||
            lower === 'connection' ||
            lower === 'cookie' ||
            lower === 'origin' ||
            lower === 'referer' ||
            lower === 'sec-fetch-site' ||
            lower === 'sec-fetch-mode' ||
            lower === 'sec-fetch-dest'
          ) {
            continue;
          }
          if (typeof v === 'string' && v.length > 0 && !/[\r\n]/.test(k) && !/[\r\n]/.test(v)) {
            upstreamHeaders[k] = v;
          }
        }
      }

      const method = (payload.method || 'GET').toUpperCase();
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

      const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
      const cacheControl = upstream.headers.get('cache-control') || 'no-cache';

      res.writeHead(upstream.status, {
        'Content-Type': contentType,
        'Cache-Control': cacheControl,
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
        if (value) {
          res.write(Buffer.from(value));
        }
      }
      res.end();
    } catch (err: unknown) {
      if ((err as { name?: string })?.name === 'AbortError') {
        if (!res.headersSent) res.end();
        return;
      }
      const cause = (err as { cause?: { message?: string } })?.cause?.message;
      const baseMessage = err instanceof Error ? err.message : String(err);
      const message = cause ? `${baseMessage} (${cause})` : baseMessage;
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
      }
      res.end(JSON.stringify({ error: `本地代理请求失败: ${message}` }));
    }
  };

  return {
    name: 'noriless-local-cors-proxy',
    configResolved(config) {
      isBuild = config.command === 'build';
    },
    transformIndexHtml() {
      const tags: Array<{
        tag: string;
        attrs: Record<string, string>;
        injectTo: 'head-prepend' | 'head';
      }> = [];

      if (isBuild) {
        // Strict production CSP (blocks XSS script injection, plugins, base hijacking)
        tags.push({
          tag: 'meta',
          attrs: {
            'http-equiv': 'Content-Security-Policy',
            content:
              "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; media-src 'self' data: blob: https:; connect-src 'self' https: http://127.0.0.1:* http://localhost:*; object-src 'none'; base-uri 'self'; form-action 'none'; frame-src 'self' data: blob: http://noriless-preview.localhost noriless-preview:;",
          },
          injectTo: 'head-prepend',
        });
      } else {
        // Dev-mode baseline CSP (compatible with Vite HMR while blocking plugins/base/form hijack)
        tags.push(
          {
            tag: 'meta',
            attrs: {
              'http-equiv': 'Content-Security-Policy',
              content:
                "object-src 'none'; base-uri 'self'; form-action 'none'; frame-src 'self' data: blob: http://noriless-preview.localhost noriless-preview:;",
            },
            injectTo: 'head-prepend',
          },
          {
            tag: 'meta',
            attrs: {
              name: 'noriless-proxy-token',
              content: proxySessionToken,
            },
            injectTo: 'head',
          },
        );
      }

      return tags;
    },
    configureServer(server) {
      server.middlewares.use(handler);
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        const cleanUrl = (req.url || '').split('?')[0];
        if (req.method === 'GET' && (cleanUrl === '/' || cleanUrl === '/index.html')) {
          try {
            const htmlPath = resolve(server.config.root, server.config.build.outDir, 'index.html');
            const html = readFileSync(htmlPath, 'utf8').replace(
              '</head>',
              `<meta name="noriless-proxy-token" content="${proxySessionToken}"></head>`,
            );
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.setHeader('X-Content-Type-Options', 'nosniff');
            res.setHeader('Referrer-Policy', 'no-referrer');
            res.setHeader('X-Frame-Options', 'DENY');
            res.end(html);
            return;
          } catch {
            // fall through to default preview static handler
          }
        }
        return handler(req, res, next);
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), localCorsProxyPlugin()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('katex') || id.includes('rehype-katex') || id.includes('remark-math')) {
              return 'vendor-math';
            }
            if (id.includes('highlight.js') || id.includes('rehype-highlight')) {
              return 'vendor-highlight';
            }
            if (id.includes('jszip')) {
              return 'vendor-zip';
            }
            if (id.includes('@lobehub/icons-static-svg')) {
              return 'vendor-icons';
            }
            if (id.includes('react-markdown') || id.includes('remark-') || id.includes('micromark') || id.includes('mdast') || id.includes('hast') || id.includes('unified')) {
              return 'vendor-markdown';
            }
            if (id.includes('lucide-react')) {
              return 'vendor-lucide';
            }
            if (id.includes('react-dom') || id.includes('/react/')) {
              return 'vendor-react';
            }
          }
          return undefined;
        },
      },
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: false,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
  },
});
