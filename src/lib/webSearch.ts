import type {
  PrivacySettings,
  WebSearchEngine,
  WebSearchMeta,
  WebSearchResultItem,
  WebSearchSettings,
} from '../types';
import { smartFetch, type RequestOptions } from './api';
import { createRedactionContext, redactText } from './privacy';

export const WEB_SEARCH_ENGINES: Array<{
  id: WebSearchEngine;
  name: string;
  badge: string;
  needsKey?: boolean;
  needsUrl?: boolean;
  desc: string;
}> = [
  {
    id: 'bing',
    name: 'Bing',
    badge: '免 Key',
    desc: '直接检索微软必应网页结果，开箱即用',
  },
  {
    id: 'duckduckgo',
    name: 'DuckDuckGo',
    badge: '免 Key',
    desc: '隐私友好的免 Key 网页搜索（海外网络更稳）',
  },
  {
    id: 'custom',
    name: '自定义搜索',
    badge: 'API',
    needsKey: true,
    needsUrl: true,
    desc: '支持 Keenable、Tavily、SearXNG 等 JSON 搜索接口',
  },
];

function safeHttpUrl(raw: string): string | null {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return u.toString();
  } catch {
    return null;
  }
}

function getDomain(urlStr: string): string {
  try {
    return new URL(urlStr).hostname.replace(/^www\./i, '');
  } catch {
    return urlStr;
  }
}

function parseBingHtml(html: string, maxResults: number): WebSearchResultItem[] {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const items: WebSearchResultItem[] = [];
  const seen = new Set<string>();

  const nodes = doc.querySelectorAll('li.b_algo');
  for (const li of nodes) {
    if (items.length >= maxResults) break;
    const anchor = li.querySelector('h2 a');
    const href = anchor?.getAttribute('href') || '';
    const safeUrl = safeHttpUrl(href);
    const title = (anchor?.textContent || '').replace(/\s+/g, ' ').trim();
    if (!safeUrl || !title || seen.has(safeUrl)) continue;
    seen.add(safeUrl);

    const snippetEl = li.querySelector('.b_caption p, .b_lineclamp2, .b_lineclamp3, p');
    const snippet = (snippetEl?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 260);
    items.push({
      title,
      url: safeUrl,
      snippet,
      domain: getDomain(safeUrl),
    });
  }
  return items;
}

function unwrapDdgUrl(rawHref: string): string {
  try {
    const abs = rawHref.startsWith('//') ? `https:${rawHref}` : rawHref;
    const u = new URL(abs, 'https://html.duckduckgo.com');
    const target = u.searchParams.get('uddg');
    if (target) return target;
    return u.toString();
  } catch {
    return rawHref;
  }
}

function parseDuckDuckGoHtml(html: string, maxResults: number): WebSearchResultItem[] {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const items: WebSearchResultItem[] = [];
  const seen = new Set<string>();

  const nodes = doc.querySelectorAll('.result');
  for (const node of nodes) {
    if (items.length >= maxResults) break;
    const anchor = node.querySelector('a.result__a');
    if (!anchor) continue;
    const rawHref = anchor.getAttribute('href') || '';
    const safeUrl = safeHttpUrl(unwrapDdgUrl(rawHref));
    const title = (anchor.textContent || '').replace(/\s+/g, ' ').trim();
    if (!safeUrl || !title || seen.has(safeUrl)) continue;
    seen.add(safeUrl);

    const snippetEl = node.querySelector('.result__snippet');
    const snippet = (snippetEl?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 260);
    items.push({
      title,
      url: safeUrl,
      snippet,
      domain: getDomain(safeUrl),
    });
  }
  return items;
}

export function buildSearchQuery(rawUserPrompt: string): string {
  // Trim very long prompts / pasted code blocks so search queries stay focused and fast
  const cleaned = rawUserPrompt
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.slice(0, 160);
}

export async function performWebSearch(
  rawQuery: string,
  searchSettings: WebSearchSettings,
  requestOptions: RequestOptions,
  privacy?: PrivacySettings,
  signal?: AbortSignal,
): Promise<WebSearchMeta> {
  const startedAt = Date.now();
  const baseQuery = buildSearchQuery(rawQuery);
  const engine = searchSettings.engine || 'bing';
  const maxResults = Math.min(10, Math.max(1, Math.round(searchSettings.maxResults || 6)));

  if (!baseQuery) {
    return {
      query: '',
      engine,
      durationMs: 0,
      results: [],
      error: '搜索关键词为空',
    };
  }

  // NoriLess Privacy Guard: redact sensitive info BEFORE sending query to any search engine!
  let query = baseQuery;
  let redactedQuery = false;
  if (privacy?.enabled) {
    const ctx = createRedactionContext();
    const masked = redactText(baseQuery, privacy, ctx, 'web_search.query');
    if (ctx.total > 0) {
      query = masked;
      redactedQuery = true;
    }
  }

  const controller = new AbortController();
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  const timeout = window.setTimeout(() => controller.abort(), 14000);

  try {
    let results: WebSearchResultItem[] = [];

    if (engine === 'bing') {
      const url = `https://www.bing.com/search?q=${encodeURIComponent(query)}&count=${Math.min(12, maxResults + 4)}`;
      const res = await smartFetch(
        url,
        {
          method: 'GET',
          headers: {
            Accept: 'text/html,application/xhtml+xml',
            'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          },
          signal: controller.signal,
        },
        requestOptions,
      );
      if (!res.ok) throw new Error(`Bing 搜索返回 HTTP ${res.status}`);
      const html = await res.text();
      results = parseBingHtml(html, maxResults);
    } else if (engine === 'duckduckgo') {
      const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
      const res = await smartFetch(
        url,
        {
          method: 'GET',
          headers: {
            Accept: 'text/html,application/xhtml+xml',
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          },
          signal: controller.signal,
        },
        requestOptions,
      );
      if (!res.ok) throw new Error(`DuckDuckGo 搜索返回 HTTP ${res.status}`);
      const html = await res.text();
      results = parseDuckDuckGoHtml(html, maxResults);
    } else if (engine === 'custom') {
      const rawCustomUrl = (searchSettings.customUrl || '').trim().replace(/\/+$/, '');
      if (!rawCustomUrl || !/^https?:\/\//i.test(rawCustomUrl)) {
        throw new Error('请先在「设置 → 网络代理 → 联网搜索」填写有效的自定义搜索接口地址（http:// 或 https://）。');
      }
      // Friendly auto-path if user pastes bare origin like https://api.keenable.ai
      let endpoint = rawCustomUrl;
      try {
        const parsed = new URL(rawCustomUrl);
        if (parsed.hostname.toLowerCase().includes('keenable.ai') && parsed.pathname === '/') {
          endpoint = `${rawCustomUrl}/v1/search`;
        }
      } catch {
        // keep rawCustomUrl
      }

      const apiKey = (searchSettings.customApiKey || '').trim();
      const authMode = searchSettings.customAuthHeader || 'bearer';
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      };
      if (apiKey) {
        if (authMode === 'x-api-key') {
          headers['X-API-Key'] = apiKey;
        } else {
          headers.Authorization = `Bearer ${apiKey}`;
        }
      } else if (endpoint.toLowerCase().includes('keenable.ai')) {
        headers['X-Keenable-Title'] = 'NoriLess';
      }

      let res = await smartFetch(
        endpoint,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            query,
            max_results: maxResults,
          }),
          signal: controller.signal,
        },
        requestOptions,
      );

      // Gracefully fall back to GET ?q=...&format=json for GET-only endpoints (e.g. SearXNG)
      if (res.status === 405 || res.status === 404) {
        const getSep = endpoint.includes('?') ? '&' : '?';
        const getUrl = `${endpoint}${getSep}q=${encodeURIComponent(query)}&format=json`;
        const getHeaders: Record<string, string> = { Accept: 'application/json' };
        if (apiKey) {
          if (authMode === 'x-api-key') getHeaders['X-API-Key'] = apiKey;
          else getHeaders.Authorization = `Bearer ${apiKey}`;
        }
        res = await smartFetch(
          getUrl,
          { method: 'GET', headers: getHeaders, signal: controller.signal },
          requestOptions,
        );
      }

      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        const hint = errBody.trim() ? `：${errBody.trim().slice(0, 160)}` : '';
        throw new Error(`自定义搜索返回 HTTP ${res.status}${hint}`);
      }

      type GenericSearchItem = {
        title?: string;
        url?: string;
        link?: string;
        snippet?: string;
        content?: string;
        description?: string;
        summary?: string;
      };
      const json = (await res.json()) as {
        results?: GenericSearchItem[];
        data?: GenericSearchItem[];
        organic?: GenericSearchItem[];
      };
      const rawList = json.results ?? json.data ?? json.organic ?? [];
      results = rawList
        .map((r) => {
          const safeUrl = safeHttpUrl(r.url || r.link || '');
          if (!safeUrl || !r.title) return null;
          const desc = r.snippet || r.content || r.description || r.summary || '';
          return {
            title: r.title.trim(),
            url: safeUrl,
            snippet: desc.replace(/\s+/g, ' ').trim().slice(0, 260),
            domain: getDomain(safeUrl),
          };
        })
        .filter((x): x is WebSearchResultItem => Boolean(x))
        .slice(0, maxResults);
    }

    return {
      query,
      engine,
      durationMs: Date.now() - startedAt,
      results,
      redactedQuery: redactedQuery || undefined,
      error: results.length === 0 ? '未检索到可用结果（可尝试切换免 Key 引擎、检查自定义搜索配置或开启代理）' : undefined,
    };
  } catch (err) {
    const msg =
      (err as { name?: string })?.name === 'AbortError'
        ? '搜索超时（14 秒）'
        : err instanceof Error
          ? err.message
          : String(err);
    return {
      query,
      engine,
      durationMs: Date.now() - startedAt,
      results: [],
      redactedQuery: redactedQuery || undefined,
      error: msg,
    };
  } finally {
    window.clearTimeout(timeout);
    signal?.removeEventListener('abort', onAbort);
  }
}

export function formatSearchContextForPrompt(meta: WebSearchMeta): string {
  if (!meta.results || meta.results.length === 0) return '';
  const today = new Date().toISOString().slice(0, 10);
  const lines = meta.results.map(
    (r, idx) => `[${idx + 1}] ${r.title}\nURL: ${r.url}\n${r.snippet ? `摘要: ${r.snippet}` : ''}`,
  );
  return `以下是通过联网搜索（${meta.engine}，查询词：“${meta.query}”，日期：${today}）获得的最新参考资料。请优先结合这些资料准确回答，并在相关处用 Markdown 链接（如 [来源](URL)）简洁标注来源；若资料不足请如实说明：\n\n${lines.join('\n\n')}`;
}
