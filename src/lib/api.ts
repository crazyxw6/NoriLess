import type {
  AssistantPreset,
  ChatMessage,
  PrivacySettings,
  ProviderConfig,
  ProxySettings,
  ReasoningEffort,
  RedactionDiffSegment,
  RedactionHitRecord,
  RedactionLogEntry,
  TokenUsage,
} from '../types';
import { splitThinkTags } from './thinkParser';
import { getImage, IDB_IMAGE_PREFIX, isIdbImageRef } from './imageStore';
import {
  detectMediaModelKind,
  generateImageViaOpenAI,
  generateVideoViaOpenAI,
} from './mediaGen';
import {
  buildMaskedBeforeText,
  createRedactionContext,
  redactText,
  restoreText,
  trimDiffSnippet,
  type RedactionContext,
} from './privacy';

export interface StreamCallbacks {
  onDelta: (update: { content: string; reasoning: string; isThinking: boolean }) => void;
  onRedactionSummary?: (count: number) => void;
  onRedactedMessages?: (countsByMessageId: Record<string, number>) => void;
  onRedactionLog?: (entry: Omit<RedactionLogEntry, 'id' | 'timestamp' | 'conversationId'>) => void;
  signal: AbortSignal;
}

export interface RequestOptions {
  useLocalProxy: boolean;
  proxy?: ProxySettings;
  privacy?: PrivacySettings;
  reasoningEffort?: ReasoningEffort;
  extraSystemPrompt?: string;
}

export interface LocalProxyStatus {
  ok: boolean;
  platform: string;
  systemProxy: string | null;
  source: 'env' | 'windows-registry' | 'none';
}

export interface ProxyTestResult {
  ok: boolean;
  status?: number;
  latencyMs?: number;
  effectiveProxy?: string | null;
  error?: string;
}

let proxyAvailableCache: boolean | null = null;

function getLocalProxyTokenHeaders(): Record<string, string> {
  if (typeof document === 'undefined') return {};
  const meta = document.querySelector('meta[name="noriless-proxy-token"]');
  const token = meta?.getAttribute('content')?.trim();
  return token ? { 'X-NoriLess-Token': token } : {};
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

let tauriCorePromise: Promise<typeof import('@tauri-apps/api/core')> | null = null;
let tauriEventPromise: Promise<typeof import('@tauri-apps/api/event')> | null = null;

function loadTauriCore() {
  if (!tauriCorePromise) tauriCorePromise = import('@tauri-apps/api/core');
  return tauriCorePromise;
}

function loadTauriEvent() {
  if (!tauriEventPromise) tauriEventPromise = import('@tauri-apps/api/event');
  return tauriEventPromise;
}

async function tauriFetch(
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal },
  proxy?: ProxySettings,
): Promise<Response> {
  const { invoke } = await loadTauriCore();
  const { listen } = await loadTauriEvent();
  const requestId =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

  let settled = false;
  let streamClosed = false;
  let streamController: ReadableStreamDefaultController<Uint8Array> | null = null;

  const cleanupListeners: Array<() => void> = [];
  const cleanup = () => {
    for (const unlisten of cleanupListeners) {
      try {
        unlisten();
      } catch {
        // ignore
      }
    }
    cleanupListeners.length = 0;
  };

  const abortOnRust = () => {
    void invoke('proxy_stream_abort', { requestId }).catch(() => {});
  };

  if (init.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  let resolveResponse!: (res: Response) => void;
  let rejectResponse!: (err: unknown) => void;
  const responsePromise = new Promise<Response>((resolve, reject) => {
    resolveResponse = resolve;
    rejectResponse = reject;
  });

  const onAbort = () => {
    abortOnRust();
    cleanup();
    if (!settled) {
      settled = true;
      rejectResponse(new DOMException('Aborted', 'AbortError'));
    } else if (!streamClosed && streamController) {
      streamClosed = true;
      try {
        streamController.error(new DOMException('Aborted', 'AbortError'));
      } catch {
        // ignore
      }
    }
  };
  init.signal?.addEventListener('abort', onAbort, { once: true });

  const unStart = await listen<{ requestId: string; status: number; contentType: string }>(
    'noriless-stream-start',
    (event) => {
      if (event.payload.requestId !== requestId || settled) return;
      settled = true;
      const bodyStream = new ReadableStream<Uint8Array>({
        start(ctrl) {
          streamController = ctrl;
        },
        cancel() {
          streamClosed = true;
          abortOnRust();
          cleanup();
        },
      });
      resolveResponse(
        new Response(bodyStream, {
          status: event.payload.status,
          headers: { 'Content-Type': event.payload.contentType || 'application/octet-stream' },
        }),
      );
    },
  );
  cleanupListeners.push(unStart);

  const unChunk = await listen<{ requestId: string; chunk: number[] }>(
    'noriless-stream-chunk',
    (event) => {
      if (event.payload.requestId !== requestId || streamClosed || !streamController) return;
      try {
        streamController.enqueue(new Uint8Array(event.payload.chunk));
      } catch {
        // ignore closed stream
      }
    },
  );
  cleanupListeners.push(unChunk);

  const unDone = await listen<{ requestId: string; error?: string | null }>(
    'noriless-stream-done',
    (event) => {
      if (event.payload.requestId !== requestId) return;
      init.signal?.removeEventListener('abort', onAbort);
      cleanup();
      const errMsg = event.payload.error;
      if (!settled) {
        settled = true;
        if (errMsg) {
          rejectResponse(new Error(errMsg));
        } else {
          resolveResponse(new Response('', { status: 200 }));
        }
        return;
      }
      if (!streamClosed && streamController) {
        streamClosed = true;
        if (errMsg) {
          streamController.error(new Error(errMsg));
        } else {
          streamController.close();
        }
      }
    },
  );
  cleanupListeners.push(unDone);

  try {
    await invoke('proxy_stream_start', {
      payload: {
        requestId,
        url,
        method: init.method || 'GET',
        headers: init.headers || {},
        body: init.body,
        proxy,
      },
    });
  } catch (err) {
    init.signal?.removeEventListener('abort', onAbort);
    cleanup();
    if (!settled) {
      settled = true;
      rejectResponse(err instanceof Error ? err : new Error(String(err)));
    }
  }

  return responsePromise;
}

export async function isLocalProxyAvailable(): Promise<boolean> {
  if (isTauriRuntime()) return true;
  if (proxyAvailableCache !== null) return proxyAvailableCache;
  const headers = getLocalProxyTokenHeaders();
  if (!headers['X-NoriLess-Token']) {
    proxyAvailableCache = false;
    return false;
  }
  try {
    const res = await fetch('/api/proxy/health', { method: 'GET', headers });
    proxyAvailableCache = res.ok;
  } catch {
    proxyAvailableCache = false;
  }
  return proxyAvailableCache;
}

export async function fetchLocalProxyStatus(refresh = false): Promise<LocalProxyStatus | null> {
  if (isTauriRuntime()) {
    try {
      const { invoke } = await loadTauriCore();
      return (await invoke('proxy_get_system_proxy')) as LocalProxyStatus;
    } catch {
      return null;
    }
  }
  try {
    const res = await fetch(`/api/proxy/status${refresh ? '?refresh=1' : ''}`, {
      method: 'GET',
      headers: getLocalProxyTokenHeaders(),
    });
    if (!res.ok) return null;
    return (await res.json()) as LocalProxyStatus;
  } catch {
    return null;
  }
}

export async function testProxyConnection(
  proxy: ProxySettings,
  targetUrl = 'https://api.openai.com/v1/models',
): Promise<ProxyTestResult> {
  if (isTauriRuntime()) {
    try {
      const { invoke } = await loadTauriCore();
      return (await invoke('proxy_test', { url: targetUrl, proxy })) as ProxyTestResult;
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }
  try {
    const res = await fetch('/api/proxy/test', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getLocalProxyTokenHeaders(),
      },
      body: JSON.stringify({ url: targetUrl, proxy }),
    });
    return (await res.json()) as ProxyTestResult;
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function smartFetch(
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal },
  options: RequestOptions,
): Promise<Response> {
  if (isTauriRuntime()) {
    return tauriFetch(url, init, options.proxy);
  }
  const canProxy = options.useLocalProxy && (await isLocalProxyAvailable());
  if (canProxy) {
    return fetch('/api/proxy', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getLocalProxyTokenHeaders(),
      },
      body: JSON.stringify({
        url,
        method: init.method || 'GET',
        headers: init.headers || {},
        body: init.body,
        proxy: options.proxy,
      }),
      signal: init.signal,
    });
  }
  return fetch(url, {
    method: init.method || 'GET',
    headers: init.headers,
    body: init.body,
    signal: init.signal,
  });
}

const HEADER_TIMEOUT_MS = 35_000;
const STREAM_IDLE_TIMEOUT_MS = 75_000;
const MAX_TOTAL_IMAGE_BYTES = 18 * 1024 * 1024; // stay safely under 25MB proxy cap

function normalizeBaseUrl(url: string): string {
  const trimmed = url.trim().replace(/\/+$/, '');
  if (!trimmed) return trimmed;
  const schemeMatch = /^([a-z][a-z0-9+.-]*):\/\//i.exec(trimmed);
  if (schemeMatch) {
    return `${schemeMatch[1].toLowerCase()}://${trimmed.slice(schemeMatch[0].length)}`;
  }
  const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])([:/]|$)/i.test(trimmed);
  return `${isLocal ? 'http' : 'https'}://${trimmed}`;
}

export function getOpenAIEndpoint(baseUrl: string, path: string): string {
  const base = normalizeBaseUrl(baseUrl);
  if (base.toLowerCase().endsWith(path.toLowerCase())) return base;
  return `${base}${path}`;
}

function getAnthropicMessagesUrl(baseUrl: string): string {
  const base = normalizeBaseUrl(baseUrl);
  const lower = base.toLowerCase();
  if (lower.endsWith('/v1/messages')) return base;
  if (lower.endsWith('/v1')) return `${base}/messages`;
  return `${base}/v1/messages`;
}

function getGeminiStreamUrl(baseUrl: string, model: string): string {
  const base = normalizeBaseUrl(baseUrl);
  const cleanModel = model.replace(/^models\//i, '');
  const root = /\/v\d+(?:beta)?(\/|$)/i.test(base) ? base : `${base}/v1beta`;
  return `${root}/models/${encodeURIComponent(cleanModel)}:streamGenerateContent?alt=sse`;
}

function getGeminiModelsUrl(baseUrl: string): string {
  const base = normalizeBaseUrl(baseUrl);
  const root = /\/v\d+(?:beta)?(\/|$)/i.test(base) ? base : `${base}/v1beta`;
  return `${root}/models`;
}

function applyCustomHeaders(
  headers: Record<string, string>,
  customHeaders?: Record<string, string>,
) {
  if (!customHeaders) return;
  for (const [k, v] of Object.entries(customHeaders)) {
    const key = k.trim();
    const val = typeof v === 'string' ? v.trim() : '';
    if (!key || !val) continue;
    if (/[\r\n]/.test(key) || /[\r\n]/.test(val)) continue;
    const lower = key.toLowerCase();
    if (lower === 'host' || lower === 'content-length') continue;
    headers[key] = val;
  }
}

async function fetchWithHeaderTimeout(
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal },
  options: RequestOptions,
  timeoutMs = HEADER_TIMEOUT_MS,
): Promise<Response> {
  const combined = new AbortController();
  let timedOut = false;

  const onCallerAbort = () => combined.abort(init.signal?.reason);
  if (init.signal) {
    if (init.signal.aborted) {
      combined.abort(init.signal.reason);
    } else {
      init.signal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }

  const timer = globalThis.setTimeout(() => {
    timedOut = true;
    combined.abort();
  }, timeoutMs);

  try {
    return await smartFetch(url, { ...init, signal: combined.signal }, options);
  } catch (err) {
    if (timedOut) {
      throw new Error(`连接超时：服务器在 ${Math.round(timeoutMs / 1000)} 秒内未响应`);
    }
    throw err;
  } finally {
    globalThis.clearTimeout(timer);
    init.signal?.removeEventListener('abort', onCallerAbort);
  }
}

async function parseErrorResponse(res: Response): Promise<string> {
  const statusInfo = `HTTP ${res.status}`;
  let detail = '';
  try {
    const text = await res.text();
    if (text) {
      try {
        const json = JSON.parse(text) as {
          error?: { message?: string; code?: string; type?: string } | string;
          message?: string;
        };
        if (typeof json.error === 'string') detail = json.error;
        else if (json.error?.message) detail = json.error.message;
        else if (json.message) detail = json.message;
        else detail = text.slice(0, 260);
      } catch {
        detail = text.slice(0, 260);
      }
    }
  } catch {
    // ignore read error
  }

  let hint = '';
  const lowerDetail = detail.toLowerCase();
  if (res.status === 401) {
    hint = '（API Key 无效或已过期，请检查服务商设置）';
  } else if (res.status === 403) {
    hint = '（无权访问该模型或接口，请检查权限或代理区域）';
  } else if (res.status === 404) {
    hint = '（接口地址或模型 ID 不存在，请检查 Base URL 与模型名）';
  } else if (res.status === 429) {
    hint = /quota|insufficient|balance|credit|billing/.test(lowerDetail)
      ? '（账户额度或余额不足）'
      : '（请求过于频繁，请稍后重试）';
  }

  return detail ? `${statusInfo}${hint}: ${detail}` : `${statusInfo}${hint}`;
}

function isUnsupportedParamError(errMsg: string): string | null {
  const lower = errMsg.toLowerCase();
  if (!lower.includes('http 400') && !lower.includes('invalid') && !lower.includes('unknown') && !lower.includes('unsupported')) {
    return null;
  }
  for (const param of ['stream_options', 'reasoning_effort', 'thinking', 'top_p', 'temperature', 'max_tokens']) {
    if (
      lower.includes(param) &&
      /(unsupported|unknown|unrecognized|not allowed|not supported|extra inputs|cannot be set|unexpected|forbidden|invalid parameter)/i.test(lower)
    ) {
      return param;
    }
  }
  if (/temperature.*top_p|top_p.*temperature/i.test(lower)) {
    return 'top_p';
  }
  return null;
}

async function* readSSEEvents(
  res: Response,
  signal?: AbortSignal,
  idleTimeoutMs = STREAM_IDLE_TIMEOUT_MS,
): AsyncGenerator<{ event?: string; data: string }> {
  if (!res.body) return;
  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let currentEvent: string | undefined;
  const dataLines: string[] = [];

  const readWithIdleTimeout = async () => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        reader.read(),
        new Promise<never>((_, reject) => {
          timer = globalThis.setTimeout(() => {
            reject(new Error(`流式响应中断：连续 ${Math.round(idleTimeoutMs / 1000)} 秒未收到新数据`));
          }, idleTimeoutMs);
        }),
      ]);
    } finally {
      if (timer !== undefined) globalThis.clearTimeout(timer);
    }
  };

  try {
    while (true) {
      if (signal?.aborted) break;
      const { done, value } = await readWithIdleTimeout();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        if (line === '') {
          if (dataLines.length > 0) {
            yield { event: currentEvent, data: dataLines.join('\n') };
            dataLines.length = 0;
          }
          currentEvent = undefined;
        } else if (line.startsWith('event:')) {
          currentEvent = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trimStart());
        }
      }
    }

    // Flush any trailing line and pending multi-line event if server closed without blank line
    buffer += decoder.decode();
    if (buffer.trim()) {
      for (const tailLine of buffer.split(/\r?\n/)) {
        if (tailLine.startsWith('event:')) {
          currentEvent = tailLine.slice(6).trim();
        } else if (tailLine.startsWith('data:')) {
          dataLines.push(tailLine.slice(5).trimStart());
        }
      }
    }
    if (dataLines.length > 0) {
      yield { event: currentEvent, data: dataLines.join('\n') };
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // ignore cancel errors
    }
    reader.releaseLock();
  }
}

function extractBase64Parts(dataUrl: string): { mimeType: string; data: string } | null {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) return null;
  return { mimeType: match[1], data: match[2] };
}

function sliceContextMessages(messages: ChatMessage[], maxContextMessages: number): ChatMessage[] {
  const clean = messages.filter((m) => !m.error && (m.content.trim().length > 0 || (m.attachments?.length ?? 0) > 0));
  if (maxContextMessages > 0 && clean.length > maxContextMessages) {
    return clean.slice(clean.length - maxContextMessages);
  }
  return clean;
}

function composeTextWithAttachments(msg: ChatMessage): string {
  const textAtts = (msg.attachments || []).filter(
    (a) => (a.kind === 'text' || a.kind === 'archive') && a.textContent,
  );
  if (textAtts.length === 0) return msg.content;
  const blocks = textAtts.map((a) =>
    a.kind === 'archive'
      ? `\n\n[压缩包/文件夹: ${a.name}（共 ${a.fileCount ?? 0} 个文本文件）]\n${a.textContent}`
      : `\n\n[附件: ${a.name}]\n\`\`\`\n${a.textContent}\n\`\`\``,
  );
  return `${msg.content}${blocks.join('')}`.trim();
}

function isSendableImageUrl(url: string): boolean {
  return /^data:image\/(?:png|jpe?g|gif|webp);base64,/i.test(url) || /^https?:\/\//i.test(url);
}

function getImageAttachments(msg: ChatMessage) {
  return (msg.attachments || []).filter(
    (a) =>
      a.kind !== 'text' &&
      a.kind !== 'archive' &&
      Boolean(a.dataUrl) &&
      (isSendableImageUrl(a.dataUrl) || isIdbImageRef(a.dataUrl)),
  );
}

async function resolveIdbImageAttachments(messages: ChatMessage[]): Promise<ChatMessage[]> {
  let lastUserIdx = -1;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].role === 'user') {
      lastUserIdx = i;
      break;
    }
  }
  let lastUserMissing = false;
  const resolved = await Promise.all(
    messages.map(async (msg, idx) => {
      if (!msg.attachments?.length) return msg;
      const nextAtts = [];
      let changed = false;
      for (const att of msg.attachments) {
        if (isIdbImageRef(att.dataUrl)) {
          changed = true;
          const id = att.dataUrl.slice(IDB_IMAGE_PREFIX.length);
          const real = await getImage(id);
          if (real && isSendableImageUrl(real)) {
            nextAtts.push({ ...att, dataUrl: real });
          } else if (idx === lastUserIdx) {
            lastUserMissing = true;
          }
        } else if (isSendableImageUrl(att.dataUrl)) {
          nextAtts.push(att);
        } else {
          changed = true;
        }
      }
      return changed ? { ...msg, attachments: nextAtts } : msg;
    }),
  );

  // If the latest user message had an unresolved local image ref, abort cleanly instead of sending incomplete context
  if (lastUserMissing) {
    throw new Error('本地图片附件缓存已失效，请重新上传图片后再试。');
  }
  return resolved;
}

function enforceImageBudget(messages: ChatMessage[]): ChatMessage[] {
  // Walk backwards so newest images are always preserved first
  let totalBytes = 0;
  const kept = new Array<ChatMessage>(messages.length);
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    const imgs = msg.attachments || [];
    if (imgs.length === 0) {
      kept[i] = msg;
      continue;
    }
    const keptImgs = [];
    for (let j = imgs.length - 1; j >= 0; j -= 1) {
      const img = imgs[j];
      const approxBytes = img.dataUrl ? img.dataUrl.length : 0;
      if (totalBytes + approxBytes <= MAX_TOTAL_IMAGE_BYTES) {
        totalBytes += approxBytes;
        keptImgs.unshift(img);
      }
    }
    kept[i] =
      keptImgs.length === imgs.length
        ? msg
        : {
            ...msg,
            attachments: keptImgs,
            content: msg.content
              ? `${msg.content}\n[注：较早的历史图片已为控制体积自动省略]`
              : '[较早的历史图片已为控制体积自动省略]',
          };
  }
  return kept;
}

function isLikelyReasoningModel(model: string): boolean {
  return /(^|\/)(o1|o3|o4|gpt-5|deepseek-r1|deepseek-reasoner|qwq|kimi-k1\.5|kimi-k2-thinking|gemini-2\.5-pro|gemini-2\.5-flash-thinking)/i.test(
    model,
  );
}

export async function streamChatCompletion(
  provider: ProviderConfig,
  model: string,
  assistant: AssistantPreset | undefined,
  history: ChatMessage[],
  maxContextMessages: number,
  options: RequestOptions,
  callbacks: StreamCallbacks,
): Promise<{
  content: string;
  reasoning: string;
  redactedCount: number;
  aiReplyRedactedCount: number;
  usage?: TokenUsage;
}> {
  const rawMessages = sliceContextMessages(history, maxContextMessages);
  const privacyCtx: RedactionContext = createRedactionContext();
  const privacy = options.privacy;
  const segments: RedactionDiffSegment[] = [];

  // Build masked copy strictly for outbound network payload — local UI stays untouched!
  const redactedByMsgId: Record<string, number> = {};
  const caps = provider.modelCapabilities?.[model];
  const visionDisabled = caps?.vision === false;
  const maskedMessages: ChatMessage[] = rawMessages.map((msg, idx) => {
    const location = `messages[${idx}].content`;
    const combinedText = composeTextWithAttachments(msg);
    const prevOccurrences = privacyCtx.totalOccurrences;
    const safeText = privacy?.enabled
      ? redactText(combinedText, privacy, privacyCtx, location)
      : combinedText;
    const hitCount = privacyCtx.totalOccurrences - prevOccurrences;
    if (hitCount > 0) {
      redactedByMsgId[msg.id] = hitCount;
      segments.push({
        location,
        role: msg.role,
        beforeMasked: trimDiffSnippet(buildMaskedBeforeText(safeText, privacyCtx)),
        afterRedacted: trimDiffSnippet(safeText),
        hitCount,
      });
    }
    const rawImgs = getImageAttachments(msg);
    return {
      ...msg,
      content:
        visionDisabled && rawImgs.length > 0
          ? `${safeText}\n[注：当前模型已标记为不支持看图，已自动略过 ${rawImgs.length} 张图片]`.trim()
          : safeText,
      attachments: visionDisabled ? [] : rawImgs,
    };
  });

  // Resolve idb:// refs before enforcing byte budget so real image sizes are measured accurately
  const messages = enforceImageBudget(await resolveIdbImageAttachments(maskedMessages));
  const hasOutboundImages = messages.some(
    (m) => m.role === 'user' && Boolean(m.attachments && m.attachments.length > 0),
  );

  const rawSystemPrompt = assistant?.systemPrompt?.trim() || '';
  const rawExtraPrompt = options.extraSystemPrompt?.trim() || '';
  const combinedRawSystem = [rawSystemPrompt, rawExtraPrompt].filter(Boolean).join('\n\n');
  const prevSysHits = privacyCtx.totalOccurrences;
  const systemPrompt = privacy?.enabled
    ? redactText(combinedRawSystem, privacy, privacyCtx, 'system')
    : combinedRawSystem;
  if (privacyCtx.totalOccurrences > prevSysHits) {
    segments.unshift({
      location: 'system',
      role: 'system',
      beforeMasked: trimDiffSnippet(buildMaskedBeforeText(systemPrompt, privacyCtx)),
      afterRedacted: trimDiffSnippet(systemPrompt),
      hitCount: privacyCtx.totalOccurrences - prevSysHits,
    });
  }

  const buildLogPayload = (): Omit<RedactionLogEntry, 'id' | 'timestamp' | 'conversationId'> => {
    const hits: RedactionHitRecord[] = [];
    let restoredValues = 0;
    const categoryCounts: Record<string, number> = {};
    for (const [token, meta] of privacyCtx.tokenMeta.entries()) {
      if (meta.restored) restoredValues += 1;
      categoryCounts[meta.category] = (categoryCounts[meta.category] ?? 0) + meta.count;
      hits.push({
        category: meta.category,
        token,
        preview: meta.preview,
        count: meta.count,
        method: meta.method,
        restored: meta.restored,
        location: meta.location,
      });
    }
    return {
      providerId: provider.id,
      providerName: provider.name,
      model,
      totalHits: privacyCtx.totalOccurrences,
      uniqueValues: privacyCtx.total,
      restoredValues,
      categoryCounts,
      hits,
      segments,
    };
  };

  if (privacy?.enabled && privacyCtx.total > 0) {
    callbacks.onRedactionSummary?.(privacyCtx.total);
    if (Object.keys(redactedByMsgId).length > 0) {
      callbacks.onRedactedMessages?.(redactedByMsgId);
    }
    callbacks.onRedactionLog?.(buildLogPayload());
  }

  const shouldRestore = Boolean(privacy?.enabled && privacy.restoreInReplies && privacyCtx.total > 0);
  const shouldMaskAiOnScreen = Boolean(privacy?.enabled && privacy.maskAiRepliesOnScreen);
  // Single stable screen-mask context per reply so tokens don't flicker/renumber during streaming
  const stableScreenMaskCtx = createRedactionContext();
  let lastScreenMaskAt = 0;
  let cachedMaskedContent = '';
  let cachedMaskedReasoning = '';

  const wrappedCallbacks: StreamCallbacks = shouldRestore || shouldMaskAiOnScreen
    ? {
        signal: callbacks.signal,
        onDelta: ({ content, reasoning, isThinking }) => {
          let nextContent = shouldRestore ? restoreText(content, privacyCtx) : content;
          let nextReasoning = shouldRestore ? restoreText(reasoning, privacyCtx) : reasoning;
          if (shouldMaskAiOnScreen && privacy) {
            const now = Date.now();
            if (now - lastScreenMaskAt >= 120 || !isThinking) {
              lastScreenMaskAt = now;
              cachedMaskedContent = redactText(nextContent, privacy, stableScreenMaskCtx, 'assistant.reply');
              cachedMaskedReasoning = nextReasoning
                ? redactText(nextReasoning, privacy, stableScreenMaskCtx, 'assistant.reasoning')
                : '';
            }
            nextContent = cachedMaskedContent || nextContent;
            nextReasoning = cachedMaskedReasoning || nextReasoning;
          }
          callbacks.onDelta({
            content: nextContent,
            reasoning: nextReasoning,
            isThinking,
          });
        },
      }
    : callbacks;

  const temperature = assistant?.temperature;
  const topP = assistant?.topP;
  const maxTokens = assistant?.maxTokens;

  let result: { content: string; reasoning: string; usage?: TokenUsage };
  const mediaKind = provider.protocol === 'openai' ? detectMediaModelKind(model) : null;
  const lastUserPrompt = [...messages].reverse().find((m) => m.role === 'user')?.content?.trim() || '';

  try {
    if (mediaKind && lastUserPrompt) {
      const onStatus = (statusText: string) => {
        wrappedCallbacks.onDelta({
          content: `__NORILESS_MEDIA_STATUS__:${statusText}`,
          reasoning: '',
          isThinking: false,
        });
      };
      const mediaMd =
        mediaKind === 'video'
          ? await generateVideoViaOpenAI(provider, model, lastUserPrompt, options, callbacks.signal, onStatus)
          : await generateImageViaOpenAI(provider, model, lastUserPrompt, options, callbacks.signal, onStatus);
      wrappedCallbacks.onDelta({ content: mediaMd, reasoning: '', isThinking: false });
      result = { content: mediaMd, reasoning: '' };
    } else if (provider.protocol === 'anthropic') {
      result = await streamAnthropic(provider, model, systemPrompt, temperature, topP, maxTokens, messages, options, wrappedCallbacks);
    } else if (provider.protocol === 'gemini') {
      result = await streamGemini(provider, model, systemPrompt, temperature, topP, maxTokens, messages, options, wrappedCallbacks);
    } else {
      result = await streamOpenAI(provider, model, systemPrompt, temperature, topP, maxTokens, messages, options, wrappedCallbacks);
    }
  } catch (err) {
    if (
      hasOutboundImages &&
      err instanceof Error &&
      /HTTP 400\b/i.test(err.message) &&
      !/不支持看图/.test(err.message)
    ) {
      throw new Error(
        `${err.message}\n提示：当前模型「${model}」可能不支持看图，或图片超出输入限制。可切换到支持视觉的模型，或在设置里关闭该模型的「看图」能力。`,
      );
    }
    throw err;
  }

  let finalContent = shouldRestore ? restoreText(result.content, privacyCtx) : result.content;
  let finalReasoning = shouldRestore ? restoreText(result.reasoning, privacyCtx) : result.reasoning;

  // Scan incoming AI reply & reasoning for sensitive items (magpie-style: both user AND assistant!)
  let aiReplyRedactedCount = 0;
  if (privacy?.enabled && (privacy.redactAiReplies ?? true)) {
    const prevReplyHits = privacyCtx.totalOccurrences;

    const scannedContent = redactText(finalContent, privacy, privacyCtx, 'assistant.reply');
    const contentHits = privacyCtx.totalOccurrences - prevReplyHits;
    if (contentHits > 0) {
      aiReplyRedactedCount += contentHits;
      segments.push({
        location: 'assistant.reply',
        role: 'assistant',
        beforeMasked: trimDiffSnippet(buildMaskedBeforeText(scannedContent, privacyCtx)),
        afterRedacted: trimDiffSnippet(scannedContent),
        hitCount: contentHits,
      });
    }

    const prevReasonHits = privacyCtx.totalOccurrences;
    const scannedReasoning = finalReasoning
      ? redactText(finalReasoning, privacy, privacyCtx, 'assistant.reasoning')
      : '';
    const reasonHits = privacyCtx.totalOccurrences - prevReasonHits;
    if (reasonHits > 0) {
      aiReplyRedactedCount += reasonHits;
      segments.push({
        location: 'assistant.reasoning',
        role: 'assistant',
        beforeMasked: trimDiffSnippet(buildMaskedBeforeText(scannedReasoning, privacyCtx)),
        afterRedacted: trimDiffSnippet(scannedReasoning),
        hitCount: reasonHits,
      });
    }

    if (shouldMaskAiOnScreen && aiReplyRedactedCount > 0) {
      finalContent = scannedContent;
      finalReasoning = scannedReasoning;
    }
  }

  // Update log entry after reply finishes so BOTH restoredValues and AI reply hits are recorded
  if (privacy?.enabled && privacyCtx.total > 0) {
    callbacks.onRedactionLog?.(buildLogPayload());
  }

  return {
    content: finalContent,
    reasoning: finalReasoning,
    redactedCount: privacyCtx.total,
    aiReplyRedactedCount,
    usage: result.usage,
  };
}

async function streamOpenAI(
  provider: ProviderConfig,
  model: string,
  systemPrompt: string,
  temperature: number | undefined,
  topP: number | undefined,
  maxTokens: number | undefined,
  history: ChatMessage[],
  options: RequestOptions,
  callbacks: StreamCallbacks,
): Promise<{ content: string; reasoning: string; usage?: TokenUsage }> {
  const apiMessages: Array<Record<string, unknown>> = [];
  if (systemPrompt) {
    apiMessages.push({ role: 'system', content: systemPrompt });
  }

  for (const msg of history) {
    if (msg.role === 'user' && msg.attachments && msg.attachments.length > 0) {
      const parts: Array<Record<string, unknown>> = [];
      if (msg.content.trim()) {
        parts.push({ type: 'text', text: msg.content });
      }
      for (const att of msg.attachments) {
        if (!isSendableImageUrl(att.dataUrl)) continue;
        parts.push({
          type: 'image_url',
          image_url: { url: att.dataUrl },
        });
      }
      apiMessages.push({
        role: 'user',
        content: parts.length === 1 && parts[0].type === 'text' ? msg.content : parts,
      });
    } else {
      apiMessages.push({ role: msg.role, content: msg.content });
    }
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (provider.apiKey.trim()) {
    headers.Authorization = `Bearer ${provider.apiKey.trim()}`;
  }
  applyCustomHeaders(headers, provider.customHeaders);

  const effort = options.reasoningEffort ?? 'auto';
  const reasoningCap = provider.modelCapabilities?.[model]?.reasoning;
  const isReasoningModel =
    reasoningCap !== undefined ? reasoningCap : isLikelyReasoningModel(model);
  const bodyObj: Record<string, unknown> = {
    model,
    messages: apiMessages,
    stream: true,
    stream_options: { include_usage: true },
  };
  if (typeof temperature === 'number' && !isReasoningModel) {
    bodyObj.temperature = temperature;
  }
  if (typeof topP === 'number' && topP > 0 && topP <= 1 && !isReasoningModel) {
    bodyObj.top_p = topP;
  }
  if (typeof maxTokens === 'number' && maxTokens > 0) {
    bodyObj.max_tokens = Math.round(maxTokens);
  }
  // Only send reasoning_effort to likely/configured reasoning models (avoids 400 on chat-only models/relays)
  if ((effort === 'low' || effort === 'medium' || effort === 'high') && isReasoningModel) {
    bodyObj.reasoning_effort = effort;
  }

  const url = getOpenAIEndpoint(provider.baseUrl, '/chat/completions');
  let res = await fetchWithHeaderTimeout(
    url,
    {
      method: 'POST',
      headers,
      body: JSON.stringify(bodyObj),
      signal: callbacks.signal,
    },
    options,
  );

  // Automatic single retry stripping unsupported parameter on HTTP 400 (inspired by RikkaHub aada027)
  if (!res.ok && res.status === 400) {
    const firstErr = await parseErrorResponse(res);
    const badParam = isUnsupportedParamError(firstErr);
    if (badParam && badParam in bodyObj) {
      delete bodyObj[badParam];
      res = await fetchWithHeaderTimeout(
        url,
        {
          method: 'POST',
          headers,
          body: JSON.stringify(bodyObj),
          signal: callbacks.signal,
        },
        options,
      );
      if (!res.ok) throw new Error(await parseErrorResponse(res));
    } else {
      throw new Error(firstErr);
    }
  } else if (!res.ok) {
    throw new Error(await parseErrorResponse(res));
  }

  let rawContent = '';
  let explicitReasoning = '';
  let usage: TokenUsage | undefined;

  for await (const evt of readSSEEvents(res, callbacks.signal)) {
    if (evt.data === '[DONE]') break;
    let parsed: {
      choices?: Array<{
        delta?: {
          content?: string | Array<{ text?: string; type?: string; image_url?: { url?: string }; video_url?: { url?: string } }>;
          reasoning_content?: string;
          reasoning?: string;
          images?: Array<{ image_url?: { url?: string }; url?: string }>;
          video_url?: string | { url?: string };
          videos?: Array<{ url?: string; video_url?: { url?: string } }>;
        };
        message?: {
          content?: string;
          images?: Array<{ image_url?: { url?: string }; url?: string }>;
          video_url?: string | { url?: string };
        };
      }>;
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        total_tokens?: number;
        prompt_tokens_details?: { cached_tokens?: number };
        prompt_cache_hit_tokens?: number;
      };
      error?: { message?: string };
    };
    try {
      parsed = JSON.parse(evt.data);
    } catch {
      continue;
    }

    if (parsed.error?.message) {
      throw new Error(parsed.error.message);
    }

    if (parsed.usage) {
      const cached =
        parsed.usage.prompt_tokens_details?.cached_tokens ??
        parsed.usage.prompt_cache_hit_tokens;
      usage = {
        promptTokens: parsed.usage.prompt_tokens,
        completionTokens: parsed.usage.completion_tokens,
        cachedTokens: typeof cached === 'number' && cached > 0 ? cached : undefined,
        totalTokens: parsed.usage.total_tokens,
      };
    }

    const delta = parsed.choices?.[0]?.delta;
    const msgFallback = parsed.choices?.[0]?.message;
    const seenUrls = new Set<string>();
    const appendSafeMedia = (url: string | undefined, kind: 'image' | 'video') => {
      if (!url) return;
      const trimmed = url.trim();
      const ok =
        kind === 'image'
          ? /^https?:\/\//i.test(trimmed) ||
            /^data:image\/(?:png|jpe?g|gif|webp);base64,/i.test(trimmed)
          : /^https?:\/\//i.test(trimmed);
      if (!ok || seenUrls.has(trimmed) || rawContent.includes(trimmed)) return;
      seenUrls.add(trimmed);
      rawContent +=
        kind === 'image'
          ? `\n\n![image](${trimmed})\n\n`
          : `\n\n[生成的视频](${trimmed})\n\n`;
    };

    if (delta) {
      if (typeof delta.reasoning_content === 'string') {
        explicitReasoning += delta.reasoning_content;
      } else if (typeof delta.reasoning === 'string') {
        explicitReasoning += delta.reasoning;
      }

      if (typeof delta.content === 'string') {
        rawContent += delta.content;
      } else if (Array.isArray(delta.content)) {
        for (const item of delta.content) {
          if (typeof item.text === 'string') rawContent += item.text;
          if (item.image_url?.url) appendSafeMedia(item.image_url.url, 'image');
          if (item.video_url?.url) appendSafeMedia(item.video_url.url, 'video');
        }
      }

      if (Array.isArray(delta.images)) {
        for (const img of delta.images) {
          appendSafeMedia(img.image_url?.url || img.url, 'image');
        }
      }
      if (typeof delta.video_url === 'string') {
        appendSafeMedia(delta.video_url, 'video');
      } else if (delta.video_url?.url) {
        appendSafeMedia(delta.video_url.url, 'video');
      }
      if (Array.isArray(delta.videos)) {
        for (const v of delta.videos) {
          appendSafeMedia(v.video_url?.url || v.url, 'video');
        }
      }
    } else if (msgFallback) {
      if (typeof msgFallback.content === 'string' && !rawContent) {
        rawContent += msgFallback.content;
      }
      if (Array.isArray(msgFallback.images)) {
        for (const img of msgFallback.images) {
          appendSafeMedia(img.image_url?.url || img.url, 'image');
        }
      }
      if (typeof msgFallback.video_url === 'string') {
        appendSafeMedia(msgFallback.video_url, 'video');
      } else if (msgFallback.video_url?.url) {
        appendSafeMedia(msgFallback.video_url.url, 'video');
      }
    } else {
      continue;
    }

    const split = splitThinkTags(rawContent);
    const mergedReasoning = [explicitReasoning.trim(), split.reasoning].filter(Boolean).join('\n\n');
    const isThinking = split.inThink || (explicitReasoning.length > 0 && split.content.length === 0);

    callbacks.onDelta({
      content: split.content,
      reasoning: mergedReasoning,
      isThinking,
    });
  }

  const finalSplit = splitThinkTags(rawContent);
  const finalReasoning = [explicitReasoning.trim(), finalSplit.reasoning].filter(Boolean).join('\n\n');
  callbacks.onDelta({ content: finalSplit.content, reasoning: finalReasoning, isThinking: false });
  return { content: finalSplit.content, reasoning: finalReasoning, usage };
}

async function streamAnthropic(
  provider: ProviderConfig,
  model: string,
  systemPrompt: string,
  temperature: number | undefined,
  topP: number | undefined,
  maxTokens: number | undefined,
  history: ChatMessage[],
  options: RequestOptions,
  callbacks: StreamCallbacks,
): Promise<{ content: string; reasoning: string; usage?: TokenUsage }> {
  // Anthropic strictly requires alternating user/assistant turns, starting with user, no empty blocks
  const rawAnthropicMsgs: Array<{ role: 'user' | 'assistant'; content: Array<Record<string, unknown>> }> = [];
  for (const msg of history) {
    const blocks: Array<Record<string, unknown>> = [];
    if (msg.role === 'user' && msg.attachments && msg.attachments.length > 0) {
      for (const att of msg.attachments) {
        const b64 = extractBase64Parts(att.dataUrl);
        if (b64) {
          blocks.push({
            type: 'image',
            source: {
              type: 'base64',
              media_type: b64.mimeType,
              data: b64.data,
            },
          });
        }
      }
    }
    if (msg.content.trim()) {
      blocks.push({ type: 'text', text: msg.content });
    }
    if (blocks.length === 0) continue;

    const prev = rawAnthropicMsgs[rawAnthropicMsgs.length - 1];
    if (prev && prev.role === msg.role) {
      prev.content.push(...blocks);
    } else {
      rawAnthropicMsgs.push({ role: msg.role, content: blocks });
    }
  }
  while (rawAnthropicMsgs.length > 0 && rawAnthropicMsgs[0].role !== 'user') {
    rawAnthropicMsgs.shift();
  }
  const apiMessages = rawAnthropicMsgs.map((m) => ({
    role: m.role,
    content:
      m.content.length === 1 && m.content[0].type === 'text'
        ? String(m.content[0].text)
        : m.content,
  }));

  const effort = options.reasoningEffort ?? 'auto';
  const reasoningCap = provider.modelCapabilities?.[model]?.reasoning;
  const allowThinking = reasoningCap !== false;
  const thinkingBudget = allowThinking
    ? effort === 'low' ? 2048 : effort === 'medium' ? 8192 : effort === 'high' ? 16384 : 0
    : 0;
  const baseMaxTokens = typeof maxTokens === 'number' && maxTokens > 0 ? Math.round(maxTokens) : 8192;
  const bodyObj: Record<string, unknown> = {
    model,
    max_tokens: thinkingBudget > 0 ? Math.max(baseMaxTokens, thinkingBudget + 4096) : baseMaxTokens,
    messages: apiMessages,
    stream: true,
  };
  if (systemPrompt) bodyObj.system = systemPrompt;
  if (thinkingBudget > 0) {
    bodyObj.thinking = { type: 'enabled', budget_tokens: thinkingBudget };
  } else {
    // Claude 4.5+ rejects sending BOTH temperature and top_p simultaneously
    if (typeof temperature === 'number') {
      bodyObj.temperature = temperature;
    } else if (typeof topP === 'number' && topP > 0 && topP <= 1) {
      bodyObj.top_p = topP;
    }
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'anthropic-version': '2023-06-01',
    'x-api-key': provider.apiKey.trim(),
  };

  if (!options.useLocalProxy) {
    headers['anthropic-dangerous-direct-browser-access'] = 'true';
  }
  applyCustomHeaders(headers, provider.customHeaders);

  const url = getAnthropicMessagesUrl(provider.baseUrl);
  let res = await fetchWithHeaderTimeout(
    url,
    {
      method: 'POST',
      headers,
      body: JSON.stringify(bodyObj),
      signal: callbacks.signal,
    },
    options,
  );

  if (!res.ok && res.status === 400) {
    const firstErr = await parseErrorResponse(res);
    const badParam = isUnsupportedParamError(firstErr);
    if (badParam && badParam in bodyObj) {
      delete bodyObj[badParam];
      res = await fetchWithHeaderTimeout(
        url,
        {
          method: 'POST',
          headers,
          body: JSON.stringify(bodyObj),
          signal: callbacks.signal,
        },
        options,
      );
      if (!res.ok) throw new Error(await parseErrorResponse(res));
    } else {
      throw new Error(firstErr);
    }
  } else if (!res.ok) {
    throw new Error(await parseErrorResponse(res));
  }

  let content = '';
  let reasoning = '';
  let usage: TokenUsage | undefined;

  for await (const evt of readSSEEvents(res, callbacks.signal)) {
    let parsed: {
      type?: string;
      delta?: { type?: string; text?: string; thinking?: string };
      message?: {
        usage?: {
          input_tokens?: number;
          output_tokens?: number;
          cache_read_input_tokens?: number;
        };
      };
      usage?: {
        input_tokens?: number;
        output_tokens?: number;
        cache_read_input_tokens?: number;
      };
      error?: { message?: string };
    };
    try {
      parsed = JSON.parse(evt.data);
    } catch {
      continue;
    }

    if (parsed.type === 'error' && parsed.error?.message) {
      throw new Error(parsed.error.message);
    }

    if (parsed.type === 'message_start' && parsed.message?.usage) {
      const u = parsed.message.usage;
      usage = {
        promptTokens: u.input_tokens,
        completionTokens: u.output_tokens,
        cachedTokens:
          typeof u.cache_read_input_tokens === 'number' && u.cache_read_input_tokens > 0
            ? u.cache_read_input_tokens
            : undefined,
      };
    } else if (parsed.type === 'message_delta' && parsed.usage) {
      const u = parsed.usage;
      const promptTokens = u.input_tokens ?? usage?.promptTokens;
      const completionTokens = u.output_tokens ?? usage?.completionTokens;
      const cachedTokens =
        typeof u.cache_read_input_tokens === 'number' && u.cache_read_input_tokens > 0
          ? u.cache_read_input_tokens
          : usage?.cachedTokens;
      usage = {
        promptTokens,
        completionTokens,
        cachedTokens,
        totalTokens:
          promptTokens !== undefined || completionTokens !== undefined
            ? (promptTokens ?? 0) + (completionTokens ?? 0)
            : undefined,
      };
    }

    if (parsed.type === 'content_block_delta' && parsed.delta) {
      if (parsed.delta.type === 'thinking_delta' && parsed.delta.thinking) {
        reasoning += parsed.delta.thinking;
      } else if (parsed.delta.type === 'text_delta' && parsed.delta.text) {
        content += parsed.delta.text;
      }
      callbacks.onDelta({
        content,
        reasoning,
        isThinking: reasoning.length > 0 && content.length === 0,
      });
    }
  }

  callbacks.onDelta({ content, reasoning, isThinking: false });
  return { content, reasoning, usage };
}

async function streamGemini(
  provider: ProviderConfig,
  model: string,
  systemPrompt: string,
  temperature: number | undefined,
  topP: number | undefined,
  maxTokens: number | undefined,
  history: ChatMessage[],
  options: RequestOptions,
  callbacks: StreamCallbacks,
): Promise<{ content: string; reasoning: string; usage?: TokenUsage }> {
  // Gemini strictly expects non-empty parts and alternating user/model turns
  const contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> = [];
  for (const msg of history) {
    const parts: Array<Record<string, unknown>> = [];
    if (msg.role === 'user' && msg.attachments && msg.attachments.length > 0) {
      for (const att of msg.attachments) {
        const b64 = extractBase64Parts(att.dataUrl);
        if (b64) {
          parts.push({
            inlineData: {
              mimeType: b64.mimeType,
              data: b64.data,
            },
          });
        }
      }
    }
    if (msg.content.trim()) {
      parts.push({ text: msg.content });
    }
    if (parts.length === 0) continue;
    const role = msg.role === 'assistant' ? 'model' : 'user';
    const prev = contents[contents.length - 1];
    if (prev && prev.role === role) {
      prev.parts.push(...parts);
    } else {
      contents.push({ role, parts });
    }
  }
  while (contents.length > 0 && contents[0].role !== 'user') {
    contents.shift();
  }

  const bodyObj: Record<string, unknown> = { contents };
  if (systemPrompt) {
    bodyObj.systemInstruction = { parts: [{ text: systemPrompt }] };
  }
  const effort = options.reasoningEffort ?? 'auto';
  const reasoningCap = provider.modelCapabilities?.[model]?.reasoning;
  const genConfig: Record<string, unknown> = {};
  if (typeof temperature === 'number') genConfig.temperature = temperature;
  if (typeof topP === 'number' && topP > 0 && topP <= 1) genConfig.topP = topP;
  if (typeof maxTokens === 'number' && maxTokens > 0) genConfig.maxOutputTokens = Math.round(maxTokens);
  if (reasoningCap !== false) {
    if (effort === 'off') {
      genConfig.thinkingConfig = { thinkingBudget: 0 };
    } else if (effort === 'low') {
      genConfig.thinkingConfig = { thinkingBudget: 1024 };
    } else if (effort === 'medium') {
      genConfig.thinkingConfig = { thinkingBudget: 8192 };
    } else if (effort === 'high') {
      genConfig.thinkingConfig = { thinkingBudget: 24576 };
    }
  }
  if (Object.keys(genConfig).length > 0) {
    bodyObj.generationConfig = genConfig;
  }

  // Send Gemini API key in header (never in URL query string, preventing proxy/access log leaks!)
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (provider.apiKey.trim()) {
    headers['x-goog-api-key'] = provider.apiKey.trim();
  }
  applyCustomHeaders(headers, provider.customHeaders);

  const res = await fetchWithHeaderTimeout(
    getGeminiStreamUrl(provider.baseUrl, model),
    {
      method: 'POST',
      headers,
      body: JSON.stringify(bodyObj),
      signal: callbacks.signal,
    },
    options,
  );

  if (!res.ok) {
    throw new Error(await parseErrorResponse(res));
  }

  let content = '';
  let reasoning = '';
  let usage: TokenUsage | undefined;

  for await (const evt of readSSEEvents(res, callbacks.signal)) {
    let parsed: {
      candidates?: Array<{
        content?: {
          parts?: Array<{ text?: string; thought?: boolean }>;
        };
      }>;
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        cachedContentTokenCount?: number;
        totalTokenCount?: number;
      };
      error?: { message?: string };
    };
    try {
      parsed = JSON.parse(evt.data);
    } catch {
      continue;
    }

    if (parsed.error?.message) {
      throw new Error(parsed.error.message);
    }

    if (parsed.usageMetadata) {
      const u = parsed.usageMetadata;
      usage = {
        promptTokens: u.promptTokenCount,
        completionTokens: u.candidatesTokenCount,
        cachedTokens:
          typeof u.cachedContentTokenCount === 'number' && u.cachedContentTokenCount > 0
            ? u.cachedContentTokenCount
            : undefined,
        totalTokens: u.totalTokenCount,
      };
    }

    const parts = parsed.candidates?.[0]?.content?.parts;
    if (!parts) continue;

    for (const part of parts) {
      if (typeof part.text !== 'string') continue;
      if (part.thought) {
        reasoning += part.text;
      } else {
        content += part.text;
      }
    }

    callbacks.onDelta({
      content,
      reasoning,
      isThinking: reasoning.length > 0 && content.length === 0,
    });
  }

  callbacks.onDelta({ content, reasoning, isThinking: false });
  return { content, reasoning, usage };
}

async function readJsonSafely<T>(res: Response, url: string): Promise<T> {
  const text = await res.text();
  if (!text.trim()) {
    throw new Error(`接口返回为空（HTTP ${res.status}），请检查 API 地址是否正确：${url}`);
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    const preview = text.trim().slice(0, 120);
    throw new Error(
      `接口返回的不是 JSON 格式（HTTP ${res.status}），请确认 Base URL 是否正确（通常以 /v1 结尾）。返回片段：${preview}`,
    );
  }
}

export async function fetchProviderModels(
  provider: ProviderConfig,
  options: RequestOptions,
): Promise<string[]> {
  if (provider.protocol === 'anthropic') {
    const base = normalizeBaseUrl(provider.baseUrl);
    const url = base.endsWith('/v1') ? `${base}/models` : `${base}/v1/models`;
    const headers: Record<string, string> = {
      'anthropic-version': '2023-06-01',
      'x-api-key': provider.apiKey.trim(),
    };
    if (!options.useLocalProxy) {
      headers['anthropic-dangerous-direct-browser-access'] = 'true';
    }
    applyCustomHeaders(headers, provider.customHeaders);
    const res = await fetchWithHeaderTimeout(url, { method: 'GET', headers }, options, 20_000);
    if (!res.ok) throw new Error(await parseErrorResponse(res));
    const json = await readJsonSafely<{ data?: Array<{ id?: string }> }>(res, url);
    return (json.data || [])
      .map((item) => item.id)
      .filter((id): id is string => Boolean(id))
      .sort();
  }

  if (provider.protocol === 'gemini') {
    const url = getGeminiModelsUrl(provider.baseUrl);
    const headers: Record<string, string> = {};
    if (provider.apiKey.trim()) {
      headers['x-goog-api-key'] = provider.apiKey.trim();
    }
    applyCustomHeaders(headers, provider.customHeaders);
    const res = await fetchWithHeaderTimeout(url, { method: 'GET', headers }, options, 20_000);
    if (!res.ok) throw new Error(await parseErrorResponse(res));
    const json = await readJsonSafely<{
      models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
    }>(res, url);
    return (json.models || [])
      .filter(
        (m) =>
          !m.supportedGenerationMethods ||
          m.supportedGenerationMethods.includes('generateContent'),
      )
      .map((m) => (m.name || '').replace(/^models\//, ''))
      .filter(Boolean)
      .sort();
  }

  // OpenAI-compatible (with automatic /v1 fallback when Base URL omits it)
  const headers: Record<string, string> = {};
  if (provider.apiKey.trim()) {
    headers.Authorization = `Bearer ${provider.apiKey.trim()}`;
  }
  applyCustomHeaders(headers, provider.customHeaders);
  const base = normalizeBaseUrl(provider.baseUrl);
  const candidates = [getOpenAIEndpoint(base, '/models')];
  if (!/\/v\d+(?:beta)?(\/|$)/i.test(base) && !/\/models$/i.test(base)) {
    candidates.push(`${base}/v1/models`);
  }

  let lastError: Error | null = null;
  for (const url of candidates) {
    const res = await fetchWithHeaderTimeout(url, { method: 'GET', headers }, options, 20_000);
    if (!res.ok) {
      lastError = new Error(await parseErrorResponse(res));
      if (candidates.length > 1 && (res.status === 404 || res.status === 405)) {
        continue;
      }
      throw lastError;
    }
    try {
      const json = await readJsonSafely<{ data?: Array<{ id?: string }> }>(res, url);
      return (json.data || [])
        .map((item) => item.id)
        .filter((id): id is string => Boolean(id))
        .sort();
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if (candidates.length > 1 && url !== candidates[candidates.length - 1]) {
        continue;
      }
      throw lastError;
    }
  }
  throw lastError ?? new Error('获取模型列表失败。');
}

export interface GithubReleaseAsset {
  name: string;
  url: string;
  size: number;
}

export interface GithubUpdateResult {
  status: 'up-to-date' | 'update-available' | 'error';
  latestVersion?: string;
  releaseUrl?: string;
  releaseNotes?: string;
  publishedAt?: string;
  message?: string;
  assets?: {
    portable?: GithubReleaseAsset;
    installer?: GithubReleaseAsset;
    checksums?: GithubReleaseAsset;
  };
}

export async function checkGithubUpdate(
  repo: string,
  currentVersion: string,
  options: RequestOptions,
): Promise<GithubUpdateResult> {
  const cleaned = repo
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/\/+$/, '');
  if (!/^[\w.-]+\/[\w.-]+$/.test(cleaned)) {
    return { status: 'error', message: '仓库格式应为「用户名/仓库名」，例如 alice/NoriLess' };
  }

  const url = `https://api.github.com/repos/${cleaned}/releases/latest`;
  try {
    const res = await smartFetch(
      url,
      {
        method: 'GET',
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'NoriLess-App',
        },
      },
      options,
    );
    if (res.status === 404) {
      return { status: 'error', message: '未找到该仓库或尚未发布任何 Release。' };
    }
    if (!res.ok) {
      return { status: 'error', message: await parseErrorResponse(res) };
    }
    const json = await readJsonSafely<{
      tag_name?: string;
      html_url?: string;
      body?: string;
      published_at?: string;
      assets?: Array<{
        name?: string;
        browser_download_url?: string;
        size?: number;
      }>;
    }>(res, url);

    const latestRaw = (json.tag_name || '').trim();
    if (!latestRaw) {
      return { status: 'error', message: '未读取到最新版本号。' };
    }

    const assetList = Array.isArray(json.assets) ? json.assets : [];
    const pickAsset = (re: RegExp): GithubReleaseAsset | undefined => {
      const hit = assetList.find(
        (a) =>
          typeof a?.name === 'string' &&
          typeof a?.browser_download_url === 'string' &&
          re.test(a.name) &&
          /^https:\/\/github\.com\//i.test(a.browser_download_url),
      );
      if (!hit || !hit.name || !hit.browser_download_url) return undefined;
      return {
        name: hit.name,
        url: hit.browser_download_url,
        size: typeof hit.size === 'number' ? hit.size : 0,
      };
    };

    const assets = {
      portable: pickAsset(/x64-portable\.zip$/i),
      installer: pickAsset(/x64-setup\.exe$/i),
      checksums: pickAsset(/^SHA256SUMS\.txt$/i),
    };

    const cmp = compareSemver(latestRaw, currentVersion);
    if (cmp > 0) {
      return {
        status: 'update-available',
        latestVersion: latestRaw,
        releaseUrl: json.html_url,
        releaseNotes: json.body || '',
        publishedAt: json.published_at,
        assets,
      };
    }
    return {
      status: 'up-to-date',
      latestVersion: latestRaw,
      releaseUrl: json.html_url,
      assets,
    };
  } catch (err) {
    return { status: 'error', message: err instanceof Error ? err.message : String(err) };
  }
}

function compareSemver(a: string, b: string): number {
  const parse = (v: string) =>
    v
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => parseInt(n, 10) || 0);
  const pa = parse(a);
  const pb = parse(b);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i += 1) {
    const na = pa[i] ?? 0;
    const nb = pb[i] ?? 0;
    if (na > nb) return 1;
    if (na < nb) return -1;
  }
  return 0;
}

export async function testProviderConnection(
  provider: ProviderConfig,
  model: string,
  options: RequestOptions,
): Promise<{ ok: boolean; latencyMs: number; message: string }> {
  const start = Date.now();
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 15000);
  try {
    await streamChatCompletion(
      provider,
      model,
      {
        id: 'conn-test',
        name: 'Default',
        description: '',
        systemPrompt: 'You are a helpful and friendly assistant. Please reply briefly in one short sentence.',
        temperature: 0.7,
        maxTokens: 64,
      },
      [
        {
          id: 'greeting',
          role: 'user',
          content: 'Hi there! Could you greet me briefly and confirm you are ready to chat?',
          createdAt: Date.now(),
        },
      ],
      1,
      options,
      {
        signal: controller.signal,
        onDelta: () => {},
      },
    );
    const latencyMs = Date.now() - start;
    return {
      ok: true,
      latencyMs,
      message: `连接正常（${latencyMs}ms）`,
    };
  } catch (err) {
    const latencyMs = Date.now() - start;
    const msg =
      (err as { name?: string })?.name === 'AbortError'
        ? '连接超时（超过 15 秒）'
        : err instanceof Error
          ? err.message
          : String(err);
    return { ok: false, latencyMs, message: msg };
  } finally {
    window.clearTimeout(timer);
  }
}
