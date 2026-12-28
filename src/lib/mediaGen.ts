import type { ProviderConfig } from '../types';
import { getOpenAIEndpoint, smartFetch, type RequestOptions } from './api';

export type MediaModelKind = 'image' | 'video' | null;

/**
 * Detect standard image-generation and video-generation models by model ID.
 * Keeps normal chat models untouched while routing OpenAI-style media models
 * to /v1/images/generations and /v1/videos -> GET /v1/videos/{id}.
 */
export function detectMediaModelKind(model: string): MediaModelKind {
  const m = (model || '').toLowerCase();
  if (!m) return null;
  if (
    /(^|[/:_\-])(muse-video|sora|veo|kling|vidu|luma|runway|hunyuan-video|wan-?video|wanx-?video|cogvideo|seedance|minimax-?video|video-?gen)([/:_\-.]|$)|-video$|-video-/.test(
      m,
    )
  ) {
    return 'video';
  }
  if (
    /(^|[/:_\-])(muse-image|dall-e|gpt-image|flux|imagen|ideogram|sdxl|stable-diffusion|midjourney|kolors|image-?gen)([/:_\-.]|$)|-image$|-image-/.test(
      m,
    )
  ) {
    return 'image';
  }
  return null;
}

function resolveMediaUrl(rawUrl: string, baseUrl: string): string | null {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return null;
  if (/^data:image\/(?:png|jpe?g|gif|webp);base64,/i.test(trimmed)) return trimmed;
  try {
    const base = new URL(baseUrl.startsWith('http') ? baseUrl : `https://${baseUrl}`);
    const resolved = new URL(trimmed, base.origin);
    if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') return null;
    return resolved.toString();
  } catch {
    return null;
  }
}

function buildAuthHeaders(provider: ProviderConfig): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (provider.apiKey.trim()) {
    headers.Authorization = `Bearer ${provider.apiKey.trim()}`;
  }
  if (provider.customHeaders) {
    for (const [k, v] of Object.entries(provider.customHeaders)) {
      if (k.trim() && v.trim()) headers[k.trim()] = v.trim();
    }
  }
  return headers;
}

function extractErrorMessage(text: string, status: number): string {
  try {
    const j = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
    if (typeof j.error === 'string' && j.error) return `HTTP ${status}: ${j.error}`;
    if (typeof j.error === 'object' && j.error?.message) return `HTTP ${status}: ${j.error.message}`;
    if (j.message) return `HTTP ${status}: ${j.message}`;
  } catch {
    // ignore JSON parse error
  }
  return text.trim() ? `HTTP ${status}: ${text.trim().slice(0, 240)}` : `HTTP ${status}`;
}

async function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export async function generateImageViaOpenAI(
  provider: ProviderConfig,
  model: string,
  prompt: string,
  options: RequestOptions,
  signal: AbortSignal,
  onStatus: (text: string) => void,
): Promise<string> {
  const url = getOpenAIEndpoint(provider.baseUrl, '/images/generations');
  const headers = buildAuthHeaders(provider);
  onStatus('正在生成图片...');

  let res = await smartFetch(
    url,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ model, prompt, response_format: 'url' }),
      signal,
    },
    options,
  );

  // Retry cleanly without response_format if relay rejects it
  if (!res.ok && res.status === 400) {
    res = await smartFetch(
      url,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ model, prompt }),
        signal,
      },
      options,
    );
  }

  const text = await res.text();
  if (!res.ok) throw new Error(extractErrorMessage(text, res.status));

  let json: {
    data?: Array<{ url?: string; b64_json?: string; revised_prompt?: string }>;
    url?: string;
  };
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('图片接口返回了无效的 JSON 响应');
  }

  const first = json.data?.[0];
  let mdParts: string[] = [];

  if (first?.b64_json) {
    mdParts.push(`![generated-image](data:image/png;base64,${first.b64_json})`);
  } else {
    const rawUrl = first?.url || json.url;
    const safeUrl = rawUrl ? resolveMediaUrl(rawUrl, provider.baseUrl) : null;
    if (!safeUrl) throw new Error('图片接口未返回可用的图片地址');
    mdParts.push(`![generated-image](${safeUrl})`);
  }

  return mdParts.join('\n\n');
}

export async function generateVideoViaOpenAI(
  provider: ProviderConfig,
  model: string,
  prompt: string,
  options: RequestOptions,
  signal: AbortSignal,
  onStatus: (text: string) => void,
): Promise<string> {
  const createUrl = getOpenAIEndpoint(provider.baseUrl, '/videos');
  const headers = buildAuthHeaders(provider);
  const startedAt = Date.now();

  onStatus('正在创建视频生成任务...');

  const createRes = await smartFetch(
    createUrl,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ model, prompt }),
      signal,
    },
    options,
  );

  const createText = await createRes.text();
  if (!createRes.ok) {
    throw new Error(extractErrorMessage(createText, createRes.status));
  }

  let taskJson: {
    id?: string;
    task_id?: string;
    status?: string;
    progress?: number;
    created_at?: number;
    updated_at?: number;
    url?: string;
    video_url?: string;
    video?: { url?: string };
    result?: { url?: string; video_url?: string };
    output?: { url?: string; video_url?: string };
    data?: Array<{ url?: string }>;
  };
  try {
    taskJson = JSON.parse(createText);
  } catch {
    throw new Error('视频接口返回了无效的 JSON 响应');
  }

  const immediateUrl =
    taskJson.result?.url ||
    taskJson.result?.video_url ||
    taskJson.video?.url ||
    taskJson.video_url ||
    taskJson.url ||
    taskJson.output?.url ||
    taskJson.output?.video_url ||
    taskJson.data?.[0]?.url;

  if (immediateUrl) {
    const safe = resolveMediaUrl(immediateUrl, provider.baseUrl);
    if (safe) return `[生成的视频](${safe})`;
  }

  const taskId = (taskJson.id || taskJson.task_id || '').trim();
  if (!taskId) {
    throw new Error('视频接口未返回任务 ID 或视频地址');
  }

  const pollUrl = getOpenAIEndpoint(
    provider.baseUrl,
    `/videos/${encodeURIComponent(taskId)}`,
  );

  // Poll up to 10 minutes (every 3 seconds), tolerating transient 502/network drops
  // and immediately cancellable via the Stop button.
  const maxPolls = 200;
  let consecutiveErrors = 0;
  let currentProgress: number | null =
    typeof taskJson.progress === 'number' ? taskJson.progress : null;
  let unchangedQueued = false;

  for (let i = 0; i < maxPolls; i += 1) {
    const elapsedSec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
    const currentStatus = taskJson.status || 'queued';
    const progressPart =
      currentProgress !== null && Number.isFinite(currentProgress)
        ? ` · ${Math.round(currentProgress)}%`
        : '';
    const queueHint =
      unchangedQueued && elapsedSec >= 45
        ? ` · 服务端暂未开始处理，任务 ID：${taskId}`
        : '';
    onStatus(`视频生成中（${currentStatus}${progressPart}，已等待 ${elapsedSec}s${queueHint}）...`);

    await sleepWithAbort(3000, signal);

    let pollRes: Response;
    let pollText = '';
    try {
      pollRes = await smartFetch(
        pollUrl,
        { method: 'GET', headers, signal },
        options,
      );
      pollText = await pollRes.text();
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') throw err;
      consecutiveErrors += 1;
      if (consecutiveErrors >= 5) {
        throw new Error(
          `轮询视频状态连续失败（${err instanceof Error ? err.message : String(err)}），任务 ID：${taskId}`,
        );
      }
      onStatus(`网络抖动，正在重试查询任务状态（${consecutiveErrors}/5，已等待 ${elapsedSec}s）...`);
      continue;
    }

    if (!pollRes.ok) {
      if ([429, 502, 503, 504].includes(pollRes.status) && consecutiveErrors < 5) {
        consecutiveErrors += 1;
        onStatus(`服务繁忙（HTTP ${pollRes.status}），正在重试查询（${consecutiveErrors}/5）...`);
        continue;
      }
      throw new Error(extractErrorMessage(pollText, pollRes.status));
    }
    consecutiveErrors = 0;

    let pollJson: {
      status?: string;
      progress?: number;
      created_at?: number;
      updated_at?: number;
      queue_elapsed?: number;
      error?: { message?: string } | string;
      message?: string;
      url?: string;
      video_url?: string;
      video?: { url?: string };
      result?: { url?: string; video_url?: string };
      output?: { url?: string; video_url?: string };
      data?: Array<{ url?: string }>;
    };
    try {
      pollJson = JSON.parse(pollText);
    } catch {
      continue;
    }

    taskJson.status = pollJson.status || taskJson.status;
    if (typeof pollJson.progress === 'number' && Number.isFinite(pollJson.progress)) {
      currentProgress = pollJson.progress;
    }
    const st = (pollJson.status || '').toLowerCase();
    const createdAt =
      typeof pollJson.created_at === 'number' ? pollJson.created_at : taskJson.created_at;
    const updatedAt =
      typeof pollJson.updated_at === 'number' ? pollJson.updated_at : taskJson.updated_at;
    const queueElapsed = typeof pollJson.queue_elapsed === 'number' ? pollJson.queue_elapsed : null;
    unchangedQueued =
      st === 'queued' &&
      ((createdAt !== undefined && updatedAt !== undefined && updatedAt <= createdAt) ||
        queueElapsed === 0);

    const foundUrl =
      pollJson.result?.url ||
      pollJson.result?.video_url ||
      pollJson.video?.url ||
      pollJson.video_url ||
      pollJson.url ||
      pollJson.output?.url ||
      pollJson.output?.video_url ||
      pollJson.data?.[0]?.url;

    if (foundUrl && (!st || ['succeeded', 'completed', 'done', 'success'].includes(st))) {
      const safe = resolveMediaUrl(foundUrl, provider.baseUrl);
      if (!safe) throw new Error('视频生成完成，但返回的视频地址协议不安全');
      return `[生成的视频](${safe})`;
    }

    if (['failed', 'error', 'cancelled', 'canceled'].includes(st)) {
      const errDetail =
        typeof pollJson.error === 'string'
          ? pollJson.error
          : pollJson.error?.message || pollJson.message || '未知错误';
      throw new Error(`视频生成失败：${errDetail}`);
    }
  }

  throw new Error(`视频生成超时（超过 10 分钟），任务 ID：${taskId}`);
}
