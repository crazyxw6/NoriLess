import type { Conversation, ExportBackup } from '../types';

function triggerDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

const WINDOWS_RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

export function safeFilename(name: string): string {
  let cleaned = name
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x1f\x7f]+/g, '')
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .trim()
    .slice(0, 60);
  if (!cleaned) return 'conversation';
  if (WINDOWS_RESERVED_RE.test(cleaned)) {
    cleaned = `_${cleaned}`;
  }
  return cleaned;
}

export function buildConversationMarkdown(
  conv: Conversation,
  options?: { includeReasoning?: boolean },
): string {
  const includeReasoning = options?.includeReasoning ?? true;
  const lines: string[] = [
    `# ${conv.title}`,
    '',
    `> 导出时间：${new Date().toLocaleString('zh-CN')}`,
    `> 模型：\`${conv.model}\``,
    '',
    '---',
    '',
  ];

  for (const msg of conv.messages) {
    const label = msg.role === 'user' ? '用户' : msg.model ? `助手 (${msg.model})` : '助手';
    lines.push(`## ${label}`);
    lines.push('');
    if (includeReasoning && msg.reasoning && msg.reasoning.trim()) {
      lines.push('<details><summary>思考过程</summary>');
      lines.push('');
      lines.push(msg.reasoning);
      lines.push('');
      lines.push('</details>');
      lines.push('');
    }
    if (msg.content && !msg.content.startsWith('__NORILESS_MEDIA_STATUS__:')) {
      lines.push(msg.content);
      lines.push('');
    }
    if (msg.error) {
      lines.push(`> 错误：${msg.error}`);
      lines.push('');
    }
    lines.push('---');
    lines.push('');
  }

  return lines.join('\n');
}

export function supportsSaveFilePicker(): boolean {
  return typeof window !== 'undefined' && typeof (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker === 'function';
}

export async function exportConversationMarkdown(
  conv: Conversation,
  options?: {
    filename?: string;
    includeReasoning?: boolean;
    pickLocation?: boolean;
  },
): Promise<{ saved: boolean; filename: string; method: 'picker' | 'download' | 'cancelled' }> {
  const rawName = (options?.filename || safeFilename(conv.title)).trim() || 'conversation';
  const filename = rawName.toLowerCase().endsWith('.md') ? rawName : `${rawName}.md`;
  const markdown = buildConversationMarkdown(conv, {
    includeReasoning: options?.includeReasoning ?? true,
  });

  if (options?.pickLocation && supportsSaveFilePicker()) {
    try {
      const picker = (window as unknown as {
        showSaveFilePicker: (opts: {
          suggestedName: string;
          types: Array<{ description: string; accept: Record<string, string[]> }>;
        }) => Promise<{
          name?: string;
          createWritable: () => Promise<{ write: (data: string) => Promise<void>; close: () => Promise<void> }>;
        }>;
      }).showSaveFilePicker;
      const handle = await picker({
        suggestedName: filename,
        types: [{ description: 'Markdown 文档', accept: { 'text/markdown': ['.md'] } }],
      });
      const writable = await handle.createWritable();
      await writable.write(markdown);
      await writable.close();
      return { saved: true, filename: handle.name || filename, method: 'picker' };
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        return { saved: false, filename, method: 'cancelled' };
      }
      // Fall through to standard browser download if picker fails
    }
  }

  triggerDownload(filename, markdown, 'text/markdown;charset=utf-8');
  return { saved: true, filename, method: 'download' };
}

function stripProxyCredentials(raw: string | undefined): string {
  if (!raw) return '';
  try {
    const u = new URL(raw.includes('://') ? raw : `http://${raw}`);
    if (!u.username && !u.password) return raw;
    u.username = '';
    u.password = '';
    return u.toString().replace(/\/$/, '');
  } catch {
    return raw;
  }
}

export function stripApiKeysFromBackup(backup: ExportBackup): ExportBackup {
  return {
    ...backup,
    providers: backup.providers.map((p) => ({
      ...p,
      apiKey: '',
    })),
    settings: backup.settings
      ? {
          ...backup.settings,
          proxyUrl: stripProxyCredentials(backup.settings.proxyUrl),
          webSearch: backup.settings.webSearch
            ? { ...backup.settings.webSearch, customApiKey: '', tavilyApiKey: '' }
            : backup.settings.webSearch,
        }
      : backup.settings,
  };
}

export async function exportFullBackup(
  backup: ExportBackup,
  options?: { includeApiKeys?: boolean; pickLocation?: boolean },
): Promise<{ saved: boolean; filename: string; method: 'picker' | 'download' | 'cancelled' }> {
  const dateStr = new Date().toISOString().slice(0, 10);
  const filename = `noriless-backup-${dateStr}.json`;
  const payload = options?.includeApiKeys ? backup : stripApiKeysFromBackup(backup);
  const jsonText = JSON.stringify(payload, null, 2);

  if (options?.pickLocation !== false && supportsSaveFilePicker()) {
    try {
      const picker = (window as unknown as {
        showSaveFilePicker: (opts: {
          suggestedName: string;
          types: Array<{ description: string; accept: Record<string, string[]> }>;
        }) => Promise<{
          name?: string;
          createWritable: () => Promise<{ write: (data: string) => Promise<void>; close: () => Promise<void> }>;
        }>;
      }).showSaveFilePicker;
      const handle = await picker({
        suggestedName: filename,
        types: [{ description: 'NoriLess 备份文件 (JSON)', accept: { 'application/json': ['.json'] } }],
      });
      const writable = await handle.createWritable();
      await writable.write(jsonText);
      await writable.close();
      return { saved: true, filename: handle.name || filename, method: 'picker' };
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        return { saved: false, filename, method: 'cancelled' };
      }
      // Fall through to standard download if picker fails
    }
  }

  triggerDownload(filename, jsonText, 'application/json;charset=utf-8');
  return { saved: true, filename, method: 'download' };
}

export function parseBackupFile(raw: string): ExportBackup {
  const data = JSON.parse(raw) as Partial<ExportBackup>;
  if (!data || typeof data !== 'object') {
    throw new Error('备份文件格式无效：不是有效的 JSON 对象。');
  }
  if (data.app && data.app !== 'NoriLess' && data.app !== 'PureChat') {
    throw new Error(`备份文件来源不匹配（${String(data.app)}），已拒绝导入以保护现有数据。`);
  }
  if (!Array.isArray(data.conversations)) {
    throw new Error('备份文件格式无效：未找到有效的会话数据。');
  }
  if (!Array.isArray(data.providers) || !Array.isArray(data.assistants) || !data.settings || typeof data.settings !== 'object') {
    throw new Error('备份文件不完整：缺少服务商、助手或设置字段。');
  }
  const validConvs = data.conversations.every(
    (c) => c && typeof c === 'object' && typeof c.id === 'string' && Array.isArray(c.messages),
  );
  if (!validConvs) {
    throw new Error('备份文件损坏：会话条目结构异常。');
  }
  const validProviders = data.providers.every(
    (p) => p && typeof p === 'object' && typeof p.id === 'string' && Array.isArray(p.models),
  );
  if (!validProviders) {
    throw new Error('备份文件损坏：服务商条目结构异常。');
  }
  return data as ExportBackup;
}
