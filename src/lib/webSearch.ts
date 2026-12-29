import type {
  PrivacySettings,
  WebSearchEngine,
  WebSearchMeta,
  WebSearchResultItem,
  WebSearchSettings,
} from '../types';
import { isTauriRuntime, smartFetch, type RequestOptions } from './api';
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
    id: 'exa',
    name: 'Exa',
    badge: '免 Key',
    desc: '语义 AI 检索，开箱即用，支持网页版与桌面端直连',
  },
  {
    id: 'bing',
    name: 'Bing',
    badge: '免 Key',
    desc: '微软必应免 Key 网页搜索（含严格安全过滤与 RSS/备用域名回退）',
  },
  {
    id: 'custom',
    name: '自定义搜索',
    badge: 'API',
    needsKey: true,
    needsUrl: true,
    desc: '接入任意兼容 JSON 的搜索 API（POST 优先，自动回退 GET）',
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

function unwrapBingUrl(rawHref: string): string {
  try {
    const u = new URL(rawHref);
    if (u.hostname.toLowerCase().endsWith('bing.com') && u.pathname.startsWith('/ck/')) {
      const enc = u.searchParams.get('u');
      if (enc && enc.startsWith('a1')) {
        const b64 = enc.slice(2).replace(/-/g, '+').replace(/_/g, '/');
        const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
        const bin = atob(padded);
        const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
        const decoded = new TextDecoder().decode(bytes);
        if (safeHttpUrl(decoded)) return decoded;
      }
    }
  } catch {
    // keep original href
  }
  return rawHref;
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
    const safeUrl = safeHttpUrl(unwrapBingUrl(href));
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

function parseBingRss(xml: string, maxResults: number): WebSearchResultItem[] {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.querySelector('parsererror')) return [];
  const items: WebSearchResultItem[] = [];
  const seen = new Set<string>();

  const nodes = doc.querySelectorAll('item');
  for (const item of nodes) {
    if (items.length >= maxResults) break;
    const rawLink = (item.querySelector('link')?.textContent || '').trim();
    const safeUrl = safeHttpUrl(unwrapBingUrl(rawLink));
    const title = (item.querySelector('title')?.textContent || '').replace(/\s+/g, ' ').trim();
    if (!safeUrl || !title || seen.has(safeUrl)) continue;
    seen.add(safeUrl);

    const snippet = (item.querySelector('description')?.textContent || '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 260);
    items.push({
      title,
      url: safeUrl,
      snippet,
      domain: getDomain(safeUrl),
    });
  }
  return items;
}

function isBingChallenge(html: string): boolean {
  return html.includes('b_captcha') || html.includes('turnstile') || /are you a robot/i.test(html);
}

const FOLLOW_UP_PURE_RE =
  /^(请|麻烦|帮我|那|再|继续|接着|还是|重新)?\s*(查不到|搜不到|找不到|没查到|没搜到|没找到|查不出来|搜不出来|不行|不对|查|搜|搜索|找|看看|查一下|搜一下|找一下|查查看|查询|试试|试下|再来一次|再试一次|重查|继续查|再查|接着查|再搜|继续搜|接着搜|展开|展开说说|详细说说|说说|详细|补充|更多|还有吗|然后呢|了|呢|吧|啊|呀|吗|[？?!！。.,，\s])+$/i;

const FOLLOW_UP_HINT_RE =
  /^(继续|接着|再查|再搜|再找|再试|还是|刚才|上面|这个|那个|那明天|那后天|那昨天|那北京|那上海|那它|明天呢|后天呢|昨天呢|现在呢|最新呢|然后呢)/i;

function stripFollowUpPrefix(text: string): string {
  return text
    .replace(
      /^(请|麻烦|帮我|那|再|继续|接着|还是|重新)?\s*(查一下|搜一下|找一下|查查看|查询一下|查询|搜索|继续查|再查|接着查|再搜|继续搜|接着搜|查|搜|找)\s*/i,
      '',
    )
    .replace(/[？?!！。.,，\s]+$/g, '')
    .trim();
}

function stripConversationalFillers(query: string): string {
  // Only apply Chinese conversational cleanup when the query contains Han characters
  if (!/[\u4e00-\u9fff]/.test(query)) return query;
  const simplified = query
    .replace(/[，,。！？!?；;：:]+/g, ' ')
    .replace(
      /^(请问|麻烦|帮我|给我|你能|可以)?\s*(查一下|搜一下|找一下|问一下|看看|说说|介绍下|介绍一下)?\s*(有没有什么|有没有|有没用|有木有|有啥)?/i,
      '',
    )
    .replace(/\s+(有没有什么|有没有|有没用|有木有|有啥)/g, ' ')
    .replace(/(好看的|好用的|好玩的|推荐几[个本部篇款]|推荐一下|推荐下)/g, ' ')
    .replace(/\s+(的|吗|呢|啊|吧|呀|嘛)(?=\s|$)/g, ' ')
    .replace(/(吗|呢|啊|吧|呀|嘛|的)$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return simplified.length >= 2 ? simplified : query;
}

export function buildSearchQuery(rawUserPrompt: string): string {
  // Trim very long prompts / pasted code blocks so search queries stay focused and fast
  return rawUserPrompt
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
}

/**
 * Resolves short follow-up prompts like "继续查" / "明天呢" using the most recent
 * substantive user message in the conversation so web search stays on topic.
 */
export function buildContextualSearchQuery(
  rawUserPrompt: string,
  previousUserPrompts: string[] = [],
): string {
  const current = buildSearchQuery(rawUserPrompt);
  if (!current) return '';

  const isPureFollowUp = current.length <= 16 && FOLLOW_UP_PURE_RE.test(current);
  const isContextualFollowUp =
    isPureFollowUp || (current.length <= 12 && FOLLOW_UP_HINT_RE.test(current));

  if (!isContextualFollowUp || previousUserPrompts.length === 0) {
    return current;
  }

  let anchor = '';
  for (let i = previousUserPrompts.length - 1; i >= 0; i--) {
    const candidate = buildSearchQuery(previousUserPrompts[i]);
    if (!candidate) continue;
    if (candidate.length <= 16 && FOLLOW_UP_PURE_RE.test(candidate)) continue;
    anchor = candidate;
    break;
  }

  if (!anchor) return current;
  if (isPureFollowUp) return anchor;

  const extra = stripFollowUpPrefix(current).replace(/呢$/g, '').trim();
  if (!extra) return anchor;
  return `${anchor} ${extra}`.slice(0, 160);
}

function parseExaMcpResponse(rawText: string, maxResults: number): WebSearchResultItem[] {
  let payloadText = '';
  const dataLines = rawText
    .split(/\r?\n/)
    .filter((l) => l.startsWith('data:'))
    .map((l) => l.slice(5).trim())
    .filter(Boolean);
  const candidates = dataLines.length > 0 ? dataLines : [rawText.trim()];

  for (const line of candidates) {
    try {
      const json = JSON.parse(line) as {
        result?: { content?: Array<{ type?: string; text?: string }> };
      };
      const block = json.result?.content?.find((c) => typeof c.text === 'string')?.text;
      if (block) {
        payloadText = block;
        break;
      }
    } catch {
      // skip non-JSON SSE lines
    }
  }
  if (!payloadText) return [];

  const sections = payloadText.split(/\n-{3,}\n/);
  const items: WebSearchResultItem[] = [];
  const seen = new Set<string>();

  for (const sec of sections) {
    if (items.length >= maxResults) break;
    const titleMatch = sec.match(/^Title:\s*(.+)$/m);
    const urlMatch = sec.match(/^URL:\s*(\S+)$/m);
    const rawUrl = urlMatch?.[1]?.trim() || '';
    const safeUrl = safeHttpUrl(rawUrl);
    const title = (titleMatch?.[1] || '').replace(/\s+/g, ' ').trim();
    if (!safeUrl || !title || seen.has(safeUrl)) continue;
    seen.add(safeUrl);

    const hlIdx = sec.search(/^Highlights:\s*/m);
    const rawSnippet =
      hlIdx >= 0
        ? sec.slice(hlIdx).replace(/^Highlights:\s*/m, '')
        : sec.replace(/^(Title|URL|Published|Author):.*$/gm, '');
    const snippet = rawSnippet
      .replace(/[#>*`]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 260);
    items.push({
      title,
      url: safeUrl,
      snippet,
      domain: getDomain(safeUrl),
    });
  }
  return items;
}

function anchorRelativeDateQuery(query: string): string {
  if (!/(今天|今日|昨天|昨日|明天|明日|后天|今年|本月)/.test(query)) return query;
  if (/\b20\d{2}\b|20\d{2}年/.test(query)) return query;
  const now = new Date();
  const dateLabel = `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日`;
  return `${dateLabel} ${query}`.slice(0, 160);
}

export async function performWebSearch(
  rawQuery: string,
  searchSettings: WebSearchSettings,
  requestOptions: RequestOptions,
  privacy?: PrivacySettings,
  signal?: AbortSignal,
): Promise<WebSearchMeta> {
  const startedAt = Date.now();
  const cleanedBase = stripConversationalFillers(buildSearchQuery(rawQuery));
  const baseQuery = anchorRelativeDateQuery(cleanedBase);
  const engine = searchSettings.engine || 'exa';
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
    let failed = false;
    let specificError: string | undefined;

    if (engine === 'exa') {
      const res = await smartFetch(
        'https://mcp.exa.ai/mcp',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream',
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: {
              name: 'web_search_exa',
              arguments: { query, numResults: maxResults },
            },
          }),
          signal: controller.signal,
        },
        requestOptions,
      );
      if (!res.ok) throw new Error(`Exa 免 Key 搜索返回 HTTP ${res.status}`);
      const rawText = await res.text();
      results = parseExaMcpResponse(rawText, maxResults);
    } else if (engine === 'bing') {
      const hasCjk = /[\u4e00-\u9fff]/.test(query);
      const countParam = Math.min(12, maxResults + 4);
      const primaryHost = hasCjk ? 'https://cn.bing.com' : 'https://www.bing.com';
      const fallbackHost = hasCjk ? 'https://www.bing.com' : 'https://cn.bing.com';
      const langParam = hasCjk ? '&ensearch=0' : '';
      const ua =
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
      const acceptLang = hasCjk ? 'zh-CN,zh;q=0.9,en;q=0.8' : 'en-US,en;q=0.9,zh-CN;q=0.8';
      const lastStatuses: number[] = [];
      let sawChallenge = false;

      const tryBingHost = async (host: string): Promise<WebSearchResultItem[]> => {
        const htmlUrl = `${host}/search?q=${encodeURIComponent(query)}${langParam}&adlt=strict&count=${countParam}`;
        const htmlRes = await smartFetch(
          htmlUrl,
          {
            method: 'GET',
            headers: {
              Accept: 'text/html,application/xhtml+xml',
              'Accept-Language': acceptLang,
              'User-Agent': ua,
            },
            signal: controller.signal,
          },
          requestOptions,
        ).catch(() => null);

        if (htmlRes) {
          lastStatuses.push(htmlRes.status);
          if (htmlRes.ok) {
            const html = await htmlRes.text();
            const parsed = parseBingHtml(html, maxResults);
            if (parsed.length > 0) return parsed;
            if (isBingChallenge(html)) {
              sawChallenge = true;
              return [];
            }
          }
        }

        if (controller.signal.aborted) return [];

        // Fallback to Bing RSS on the same host when HTML returns no parseable cards
        const rssUrl = `${host}/search?format=rss&q=${encodeURIComponent(query)}${langParam}&adlt=strict&count=${countParam}`;
        const rssRes = await smartFetch(
          rssUrl,
          {
            method: 'GET',
            headers: {
              Accept: 'application/rss+xml,application/xml,text/xml;q=0.9,*/*;q=0.8',
              'Accept-Language': acceptLang,
              'User-Agent': ua,
            },
            signal: controller.signal,
          },
          requestOptions,
        ).catch(() => null);

        if (rssRes) {
          lastStatuses.push(rssRes.status);
          if (rssRes.ok) {
            const xml = await rssRes.text();
            const parsedRss = parseBingRss(xml, maxResults);
            if (parsedRss.length > 0) return parsedRss;
          }
        }
        return [];
      };

      results = await tryBingHost(primaryHost);
      if (results.length === 0 && !sawChallenge && !controller.signal.aborted) {
        results = await tryBingHost(fallbackHost);
      }

      if (controller.signal.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }

      if (results.length === 0) {
        if (sawChallenge) {
          failed = true;
          specificError = 'Bing 当前触发了人机验证，请稍后重试、切换网络节点或配置自定义搜索 API。';
        } else if (lastStatuses.length === 0) {
          if (!isTauriRuntime()) {
            throw new TypeError('Failed to fetch');
          }
          failed = true;
          specificError = '无法连接 Bing 搜索服务，请检查网络或代理设置。';
        } else {
          const uniqStatuses = [...new Set(lastStatuses)].join('/');
          specificError = `Bing 未返回可解析结果（HTTP ${uniqStatuses}，HTML/RSS 均为空；可切换网络节点或配置自定义搜索 API）`;
        }
      }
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
      failed: failed || undefined,
      error:
        results.length === 0
          ? specificError || '未检索到可用结果（可尝试切换引擎、检查自定义搜索配置或开启代理）'
          : undefined,
    };
  } catch (err) {
    const isAbort = (err as { name?: string })?.name === 'AbortError';
    const rawMsg = err instanceof Error ? err.message : String(err);
    const isBrowserCors =
      !isTauriRuntime() &&
      engine === 'bing' &&
      /failed to fetch|networkerror|load failed|cors/i.test(rawMsg);
    const msg = isAbort
      ? '搜索超时（14 秒）'
      : isBrowserCors
        ? '网页版受浏览器跨域（CORS）限制，无法直连 Bing；请切换为 Exa（免 Key，支持网页版直连）、使用 Windows 客户端或配置支持 CORS 的自定义搜索 API。'
        : rawMsg;
    return {
      query,
      engine,
      durationMs: Date.now() - startedAt,
      results: [],
      redactedQuery: redactedQuery || undefined,
      failed: true,
      error: msg,
    };
  } finally {
    window.clearTimeout(timeout);
    signal?.removeEventListener('abort', onAbort);
  }
}

export function formatCurrentLocalDateTime(now = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const hours = String(now.getHours()).padStart(2, '0');
  const minutes = String(now.getMinutes()).padStart(2, '0');
  const weekdays = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
  const weekday = weekdays[now.getDay()];
  const tzOffsetMin = -now.getTimezoneOffset();
  const tzSign = tzOffsetMin >= 0 ? '+' : '-';
  const tzAbs = Math.abs(tzOffsetMin);
  const tzHours = Math.floor(tzAbs / 60);
  const tzMins = tzAbs % 60;
  const tzLabel = tzMins ? `UTC${tzSign}${tzHours}:${String(tzMins).padStart(2, '0')}` : `UTC${tzSign}${tzHours}`;
  return `${year}年${month}月${day}日（${weekday}）${hours}:${minutes}（${tzLabel}）`;
}

export function formatSearchContextForPrompt(meta: WebSearchMeta): string {
  const nowText = formatCurrentLocalDateTime();
  if (!meta.results || meta.results.length === 0) {
    const reason = meta.error ? `：${meta.error}` : '';
    return `系统已尝试联网搜索（${meta.engine}，查询词：“${meta.query}”，当前本机时间：${nowText}），但本次未获取到可用网页结果${reason}。请如实向用户说明本次联网检索未返回结果，不要编造实时网页内容或无法点击的“点这里”链接；若问题仅涉及当前公历日期或星期，可直接使用上述本机时间。`;
  }
  const lines = meta.results.map(
    (r, idx) => `[${idx + 1}] ${r.title}\nURL: ${r.url}\n${r.snippet ? `摘要: ${r.snippet}` : ''}`,
  );
  return `以下是通过联网搜索（${meta.engine}，查询词：“${meta.query}”，当前本机时间：${nowText}）获得的最新参考资料。请优先结合这些资料准确回答，并在相关处用 Markdown 链接（如 [来源](URL)）简洁标注来源；若资料不足请如实说明：\n\n${lines.join('\n\n')}`;
}
