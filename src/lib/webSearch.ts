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
    id: 'tavily',
    name: 'Tavily',
    badge: '需 Key',
    needsKey: true,
    desc: '专为 AI 对话优化的高质量搜索接口',
  },
  {
    id: 'searxng',
    name: 'SearXNG',
    badge: '自托管',
    needsUrl: true,
    desc: '连接你自己部署的 SearXNG 实例（JSON API）',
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
    } else if (engine === 'tavily') {
      const apiKey = (searchSettings.tavilyApiKey || '').trim();
      if (!apiKey) {
        throw new Error('请先在「设置 → 网络代理 → 联网搜索」中填写 Tavily API Key。');
      }
      const res = await smartFetch(
        'https://api.tavily.com/search',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            api_key: apiKey,
            query,
            max_results: maxResults,
            search_depth: 'basic',
          }),
          signal: controller.signal,
        },
        requestOptions,
      );
      if (!res.ok) throw new Error(`Tavily 搜索返回 HTTP ${res.status}`);
      const json = (await res.json()) as {
        results?: Array<{ title?: string; url?: string; content?: string }>;
      };
      results = (json.results ?? [])
        .map((r) => {
          const safeUrl = r.url ? safeHttpUrl(r.url) : null;
          if (!safeUrl || !r.title) return null;
          return {
            title: r.title.trim(),
            url: safeUrl,
            snippet: (r.content || '').replace(/\s+/g, ' ').trim().slice(0, 260),
            domain: getDomain(safeUrl),
          };
        })
        .filter((x): x is WebSearchResultItem => Boolean(x))
        .slice(0, maxResults);
    } else if (engine === 'searxng') {
      const base = (searchSettings.searxngUrl || '').trim().replace(/\/+$/, '');
      if (!base || !/^https?:\/\//i.test(base)) {
        throw new Error('请先填写有效的 SearXNG 实例地址（以 http:// 或 https:// 开头）。');
      }
      const url = `${base}/search?q=${encodeURIComponent(query)}&format=json`;
      const res = await smartFetch(
        url,
        {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        },
        requestOptions,
      );
      if (!res.ok) throw new Error(`SearXNG 返回 HTTP ${res.status}`);
      const json = (await res.json()) as {
        results?: Array<{ title?: string; url?: string; content?: string }>;
      };
      results = (json.results ?? [])
        .map((r) => {
          const safeUrl = r.url ? safeHttpUrl(r.url) : null;
          if (!safeUrl || !r.title) return null;
          return {
            title: r.title.trim(),
            url: safeUrl,
            snippet: (r.content || '').replace(/\s+/g, ' ').trim().slice(0, 260),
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
      error: results.length === 0 ? '未检索到可用结果（可尝试换用 DuckDuckGo / Tavily 或开启代理）' : undefined,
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
