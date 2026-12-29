import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
} from 'react';
import JSZip from 'jszip';
import {
  AlertTriangle,
  ArrowUp,
  Bot,
  Brain,
  Check,
  ChevronDown,
  FileArchive,
  FileText,
  FolderOpen,
  Gauge,
  Globe,
  Image as ImageIcon,
  MessageSquarePlus,
  Plus,
  Settings,
  ShieldCheck,
  ShieldOff,
  Square,
  X,
} from 'lucide-react';
import type { MessageAttachment, ReasoningEffort, WebSearchEngine } from '../types';
import { createId, DEFAULT_SETTINGS, REASONING_LEVELS } from '../lib/defaults';
import { useChatStore } from '../store/useChatStore';
import { Select } from './Select';
import { useI18n } from '../lib/i18n';
import { isImeComposing } from '../lib/ime';
import { putImage } from '../lib/imageStore';
import {
  estimateTokensFromText,
  formatCompactTokens,
  guessContextLimit,
} from '../lib/contextWindow';
import { WEB_SEARCH_ENGINES } from '../lib/webSearch';
import { DEFAULT_MEMORY_SETTINGS, getActiveMemories } from '../lib/memory';

const TEXT_EXTENSIONS =
  /\.(txt|md|markdown|json|csv|tsv|log|js|jsx|ts|tsx|mjs|cjs|py|go|rs|java|c|cpp|h|hpp|cs|rb|php|sh|bat|ps1|sql|html|htm|css|scss|xml|svg|yaml|yml|toml|ini|env|conf|vue|svelte|astro|proto|graphql)$/i;

const IGNORED_PATH_SEGMENTS =
  /(^|\/)(node_modules|\.git|dist|build|\.next|\.nuxt|target|__pycache__|\.venv|venv|\.cache)(\/|$)/i;

const SAFE_RASTER_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const MAX_ARCHIVE_FILES = 30;
const MAX_SINGLE_TEXT_BYTES = 200 * 1024;
const MAX_ARCHIVE_TOTAL_BYTES = 600 * 1024;
const MAX_ZIP_ENTRY_UNCOMPRESSED_BYTES = 2 * 1024 * 1024;
const MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES = 15 * 1024 * 1024;
const LONG_PASTE_THRESHOLD = 6000;

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsText(file, 'utf-8');
  });
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

async function extractZipAttachment(file: File): Promise<MessageAttachment | null> {
  if (file.size > 20 * 1024 * 1024) return null; // safety cap against huge zips
  const buf = await file.arrayBuffer();
  const zip = await JSZip.loadAsync(buf);

  const chunks: string[] = [];
  let totalBytes = 0;
  let fileCount = 0;
  let skipped = 0;

  const entries = Object.values(zip.files).sort((a, b) => a.name.localeCompare(b.name));
  let totalUncompressedRead = 0;
  for (const entry of entries) {
    if (entry.dir) continue;
    if (IGNORED_PATH_SEGMENTS.test(entry.name)) continue;
    if (!TEXT_EXTENSIONS.test(entry.name)) continue;
    if (fileCount >= MAX_ARCHIVE_FILES || totalBytes >= MAX_ARCHIVE_TOTAL_BYTES) {
      skipped += 1;
      continue;
    }
    // ZIP bomb protection: inspect declared uncompressed size before inflating
    const declaredSize = (entry as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0;
    if (
      declaredSize > MAX_ZIP_ENTRY_UNCOMPRESSED_BYTES ||
      totalUncompressedRead + declaredSize > MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES
    ) {
      skipped += 1;
      continue;
    }
    const content = await entry.async('string');
    totalUncompressedRead += content.length;
    if (totalUncompressedRead > MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES) {
      skipped += 1;
      break;
    }
    if (content.includes('\u0000')) continue; // skip disguised binary
    const clipped =
      content.length > MAX_SINGLE_TEXT_BYTES
        ? `${content.slice(0, MAX_SINGLE_TEXT_BYTES)}\n... (文件过大已截断)`
        : content;
    totalBytes += clipped.length;
    fileCount += 1;
    chunks.push(`### ${entry.name}\n\`\`\`\n${clipped}\n\`\`\``);
  }

  if (fileCount === 0) return null;
  if (skipped > 0) {
    chunks.push(`\n（注：为控制上下文大小，其余 ${skipped} 个文件已略过）`);
  }

  return {
    id: createId(),
    name: file.name,
    mimeType: 'application/zip',
    dataUrl: '',
    kind: 'archive',
    textContent: chunks.join('\n\n'),
    fileCount,
    size: totalBytes,
  };
}

async function extractFolderAttachment(files: File[]): Promise<MessageAttachment | null> {
  if (files.length === 0) return null;
  const firstRel = (files[0] as File & { webkitRelativePath?: string }).webkitRelativePath || '';
  const folderName = firstRel.split('/')[0] || '文件夹';

  const chunks: string[] = [];
  let totalBytes = 0;
  let fileCount = 0;
  let skipped = 0;

  const sorted = [...files].sort((a, b) => {
    const pa = (a as File & { webkitRelativePath?: string }).webkitRelativePath || a.name;
    const pb = (b as File & { webkitRelativePath?: string }).webkitRelativePath || b.name;
    return pa.localeCompare(pb);
  });

  for (const file of sorted) {
    const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    if (IGNORED_PATH_SEGMENTS.test(rel)) continue;
    if (!TEXT_EXTENSIONS.test(file.name)) continue;
    if (fileCount >= MAX_ARCHIVE_FILES || totalBytes >= MAX_ARCHIVE_TOTAL_BYTES) {
      skipped += 1;
      continue;
    }
    if (file.size > MAX_SINGLE_TEXT_BYTES * 2) {
      skipped += 1;
      continue;
    }
    const content = await readFileAsText(file);
    if (content.includes('\u0000')) continue;
    const clipped =
      content.length > MAX_SINGLE_TEXT_BYTES
        ? `${content.slice(0, MAX_SINGLE_TEXT_BYTES)}\n... (文件过大已截断)`
        : content;
    totalBytes += clipped.length;
    fileCount += 1;
    chunks.push(`### ${rel}\n\`\`\`\n${clipped}\n\`\`\``);
  }

  if (fileCount === 0) return null;
  if (skipped > 0) {
    chunks.push(`\n（注：为控制上下文大小，其余 ${skipped} 个文件已略过）`);
  }

  return {
    id: createId(),
    name: `${folderName}/`,
    mimeType: 'inode/directory',
    dataUrl: '',
    kind: 'archive',
    textContent: chunks.join('\n\n'),
    fileCount,
    size: totalBytes,
  };
}

export function Composer() {
  const [attachments, setAttachments] = useState<MessageAttachment[]>([]);
  const [dragging, setDragging] = useState(false);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [reasoningOpen, setReasoningOpen] = useState(false);
  const [searchMenuOpen, setSearchMenuOpen] = useState(false);
  const [memoryMenuOpen, setMemoryMenuOpen] = useState(false);
  const [ctxMenuOpen, setCtxMenuOpen] = useState(false);
  const [confirmDisablePrivacy, setConfirmDisablePrivacy] = useState(false);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  const [longPasteCandidate, setLongPasteCandidate] = useState<string | null>(null);

  const { t, lang } = useI18n();
  const isEn = lang === 'en';
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const zipInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const attachMenuRef = useRef<HTMLDivElement>(null);
  const reasoningMenuRef = useRef<HTMLDivElement>(null);
  const searchMenuRef = useRef<HTMLDivElement>(null);
  const memoryMenuRef = useRef<HTMLDivElement>(null);
  const ctxMenuRef = useRef<HTMLDivElement>(null);

  const settings = useChatStore((s) => s.settings);
  const providers = useChatStore((s) => s.providers);
  const assistants = useChatStore((s) => s.assistants);
  const memories = useChatStore((s) => s.memories);
  const activeConversationId = useChatStore((s) => s.activeConversationId);
  const activeConv = useChatStore((s) =>
    s.conversations.find((c) => c.id === s.activeConversationId),
  );
  const currentProviderId = activeConv?.providerId ?? settings.activeProviderId;
  const currentModelId = activeConv?.model ?? settings.activeModel;
  const currentProvider = providers.find((p) => p.id === currentProviderId);
  const modelVisionDisabled =
    currentProvider?.modelCapabilities?.[currentModelId]?.vision === false;
  const hasImageAttachment = attachments.some((a) => a.kind !== 'text' && a.kind !== 'archive');
  const draftKey = activeConversationId ?? '__new__';
  const storedDraft = useChatStore((s) => s.drafts[activeConversationId ?? '__new__'] ?? '');
  const setDraft = useChatStore((s) => s.setDraft);
  const [text, setText] = useState(storedDraft);

  const isStreaming = useChatStore((s) =>
    s.activeConversationId ? Boolean(s.streamingConversationIds[s.activeConversationId]) : false,
  );
  const sendMessage = useChatStore((s) => s.sendMessage);
  const stopStreaming = useChatStore((s) => s.stopStreaming);
  const selectAssistant = useChatStore((s) => s.selectAssistant);
  const updateSettings = useChatStore((s) => s.updateSettings);
  const setSettingsOpen = useChatStore((s) => s.setSettingsOpen);
  const createConversation = useChatStore((s) => s.createConversation);

  // Sync draft cleanly when switching conversations
  useEffect(() => {
    setText(storedDraft);
    setLongPasteCandidate(null);
  }, [draftKey]);

  const updateComposerText = (next: string) => {
    setText(next);
    setDraft(draftKey, next);
  };

  const privacy = { ...DEFAULT_SETTINGS.privacy, ...(settings.privacy ?? {}) };
  const webSearch = {
    ...(DEFAULT_SETTINGS.webSearch ?? {
      enabled: false,
      engine: 'bing' as WebSearchEngine,
      maxResults: 6,
      customUrl: '',
      customApiKey: '',
      customAuthHeader: 'bearer' as const,
    }),
    ...(settings.webSearch ?? {}),
  };
  const updateWebSearch = (patch: Partial<typeof webSearch>) => {
    updateSettings({ webSearch: { ...webSearch, ...patch } });
  };

  // Context window usage calculation (exact API usage when available, else CJK-aware estimate)
  const ctxLimit = guessContextLimit(currentModelId);
  const lastUsageMsg = activeConv
    ? [...activeConv.messages].reverse().find((m) => m.role === 'assistant' && m.usage)
    : undefined;
  const estHistoryTokens = (activeConv?.messages ?? []).reduce(
    (sum, m) => sum + estimateTokensFromText(m.content) + estimateTokensFromText(m.reasoning || ''),
    0,
  );
  const estDraftTokens = estimateTokensFromText(text);
  const exactIn = lastUsageMsg?.usage?.promptTokens;
  const exactOut = lastUsageMsg?.usage?.completionTokens;
  const exactCached = lastUsageMsg?.usage?.cachedTokens ?? 0;
  const hasExactUsage = exactIn !== undefined || exactOut !== undefined;
  const totalCtxTokens = hasExactUsage
    ? (exactIn ?? 0) + (exactOut ?? 0) + estDraftTokens
    : estHistoryTokens + estDraftTokens;
  const ctxPct = Math.min(100, Math.round((totalCtxTokens / ctxLimit) * 100));
  const ctxColor =
    ctxPct >= 90 ? '#ef4444' : ctxPct >= 70 ? '#f59e0b' : 'var(--accent)';
  const ringR = 6.5;
  const ringCirc = 2 * Math.PI * ringR;
  const ringDash = ringCirc * (1 - Math.min(1, totalCtxTokens / ctxLimit));
  const effort: ReasoningEffort = settings.reasoningEffort ?? 'auto';
  const effortIndex = Math.max(
    0,
    REASONING_LEVELS.findIndex((l) => l.value === effort),
  );
  const currentLevel = REASONING_LEVELS[effortIndex];
  const REASONING_SHORT_EN: Record<string, string> = {
    auto: 'Auto',
    off: 'Off',
    low: 'Low',
    medium: 'Med',
    high: 'High',
  };
  const effortShort = isEn ? (REASONING_SHORT_EN[effort] || currentLevel.shortLabel) : currentLevel.shortLabel;
  const activeAssistantId = activeConv?.assistantId ?? settings.activeAssistantId;
  const memCfg = { ...DEFAULT_MEMORY_SETTINGS, ...(settings.memory ?? {}) };
  const activeMemoriesList = getActiveMemories(memories, memCfg, activeAssistantId);
  const activeMemoryCount = activeMemoriesList.length;
  const memoryAnyEnabled = memCfg.globalEnabled || memCfg.assistantEnabled;
  const updateMemorySettings = (patch: Partial<typeof memCfg>) => {
    updateSettings({ memory: { ...memCfg, ...patch } });
  };

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [text]);

  useEffect(() => {
    if (!attachMenuOpen && !reasoningOpen && !searchMenuOpen && !memoryMenuOpen && !ctxMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (attachMenuRef.current && !attachMenuRef.current.contains(e.target as Node)) {
        setAttachMenuOpen(false);
      }
      if (reasoningMenuRef.current && !reasoningMenuRef.current.contains(e.target as Node)) {
        setReasoningOpen(false);
      }
      if (searchMenuRef.current && !searchMenuRef.current.contains(e.target as Node)) {
        setSearchMenuOpen(false);
      }
      if (memoryMenuRef.current && !memoryMenuRef.current.contains(e.target as Node)) {
        setMemoryMenuOpen(false);
      }
      if (ctxMenuRef.current && !ctxMenuRef.current.contains(e.target as Node)) {
        setCtxMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAttachMenuOpen(false);
        setReasoningOpen(false);
        setSearchMenuOpen(false);
        setMemoryMenuOpen(false);
        setCtxMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey as unknown as EventListener);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey as unknown as EventListener);
    };
  }, [attachMenuOpen, reasoningOpen, searchMenuOpen, memoryMenuOpen, ctxMenuOpen]);

  const showTempNotice = (msg: string) => {
    setUploadNotice(msg);
    window.setTimeout(() => setUploadNotice(null), 3200);
  };

  const addFiles = async (files: File[]) => {
    const added: MessageAttachment[] = [];
    for (const file of files.slice(0, 8)) {
      if (/\.zip$/i.test(file.name) || file.type === 'application/zip') {
        try {
          const zipAtt = await extractZipAttachment(file);
          if (zipAtt) added.push(zipAtt);
          else showTempNotice(`未在 ${file.name} 中找到可读取的文本/代码文件`);
        } catch {
          showTempNotice(`无法解压 ${file.name}，请确认 ZIP 格式有效`);
        }
      } else if (
        SAFE_RASTER_IMAGE_TYPES.has(file.type.toLowerCase()) ||
        (!file.type && /\.(png|jpe?g|gif|webp)$/i.test(file.name))
      ) {
        if (file.size > 8 * 1024 * 1024) {
          showTempNotice(`图片 ${file.name} 超过 8MB 上限`);
          continue;
        }
        const dataUrl = await readFileAsDataUrl(file);
        const imgId = createId();
        await putImage(imgId, dataUrl);
        const inferredMime =
          file.type ||
          (/\.webp$/i.test(file.name)
            ? 'image/webp'
            : /\.gif$/i.test(file.name)
              ? 'image/gif'
              : /\.jpe?g$/i.test(file.name)
                ? 'image/jpeg'
                : 'image/png');
        added.push({
          id: imgId,
          name: file.name || 'image.png',
          mimeType: inferredMime,
          dataUrl,
          kind: 'image',
          size: file.size,
        });
      } else if (
        file.type.startsWith('text/') ||
        file.type === 'application/json' ||
        file.type === 'application/xml' ||
        TEXT_EXTENSIONS.test(file.name)
      ) {
        if (file.size > MAX_SINGLE_TEXT_BYTES) {
          showTempNotice(`文件 ${file.name} 超过 200KB 上限`);
          continue;
        }
        const textContent = await readFileAsText(file);
        added.push({
          id: createId(),
          name: file.name || 'file.txt',
          mimeType: file.type || 'text/plain',
          dataUrl: '',
          kind: 'text',
          textContent,
          size: file.size,
        });
      } else if (file.name) {
        showTempNotice(`暂不支持的文件类型：${file.name}（支持 PNG/JPG/WEBP/GIF、文本/代码、ZIP）`);
      }
    }
    if (added.length > 0) {
      setAttachments((prev) => [...prev, ...added].slice(0, 10));
    }
  };

  const handleFolderPick = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    try {
      const folderAtt = await extractFolderAttachment(Array.from(fileList));
      if (folderAtt) {
        setAttachments((prev) => [...prev, folderAtt].slice(0, 10));
      } else {
        showTempNotice('所选文件夹中没有可读取的文本/代码文件');
      }
    } catch {
      showTempNotice('读取文件夹失败，请重试');
    }
  };

  const handleSubmit = async () => {
    if (isStreaming) {
      stopStreaming();
      return;
    }
    if (!text.trim() && attachments.length === 0) return;

    const outgoingText = text;
    const outgoingAtts = attachments;
    const sent = await sendMessage(outgoingText, outgoingAtts);
    if (sent) {
      updateComposerText('');
      setAttachments([]);
      setLongPasteCandidate(null);
      if (textareaRef.current) textareaRef.current.style.height = 'auto';
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (isImeComposing(e)) return;
    const wantSend =
      settings.sendShortcut === 'enter'
        ? e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey
        : e.key === 'Enter' && (e.ctrlKey || e.metaKey);

    if (wantSend) {
      e.preventDefault();
      void handleSubmit();
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData.items);
    const files = items
      .filter((item) => item.kind === 'file')
      .map((item) => item.getAsFile())
      .filter((f): f is File => f !== null);
    if (files.length > 0) {
      e.preventDefault();
      void addFiles(files);
      return;
    }
    const pastedText = e.clipboardData.getData('text/plain');
    if (pastedText && pastedText.length >= LONG_PASTE_THRESHOLD) {
      setLongPasteCandidate(pastedText);
    }
  };

  const convertLongPasteToFile = () => {
    if (!longPasteCandidate) return;
    const content = longPasteCandidate;
    const clipped =
      content.length > MAX_SINGLE_TEXT_BYTES
        ? `${content.slice(0, MAX_SINGLE_TEXT_BYTES)}\n... (文本过大已截断)`
        : content;
    const att: MessageAttachment = {
      id: createId(),
      name: `pasted-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}.txt`,
      mimeType: 'text/plain',
      dataUrl: '',
      kind: 'text',
      textContent: clipped,
      size: clipped.length,
    };
    setAttachments((prev) => [...prev, att].slice(0, 10));
    if (text.includes(content)) {
      updateComposerText(text.replace(content, '').trim());
    }
    setLongPasteCandidate(null);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragging(false);
    const files = Array.from(e.dataTransfer.files);
    if (files.length > 0) void addFiles(files);
  };

  // Prevent accidentally dropped files anywhere in the window from navigating WebView2 away,
  // and let users drop images/files comfortably into the chat area too.
  useEffect(() => {
    const hasFiles = (e: globalThis.DragEvent) =>
      Boolean(e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files'));
    const onWinDragOver = (e: globalThis.DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      setDragging(true);
    };
    const onWinDragLeave = (e: globalThis.DragEvent) => {
      if (!e.relatedTarget) setDragging(false);
    };
    const onWinDrop = (e: globalThis.DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setDragging(false);
      if (useChatStore.getState().settingsOpen) return;
      const files = e.dataTransfer ? Array.from(e.dataTransfer.files) : [];
      if (files.length > 0) void addFiles(files);
    };
    window.addEventListener('dragover', onWinDragOver);
    window.addEventListener('dragleave', onWinDragLeave);
    window.addEventListener('drop', onWinDrop);
    return () => {
      window.removeEventListener('dragover', onWinDragOver);
      window.removeEventListener('dragleave', onWinDragLeave);
      window.removeEventListener('drop', onWinDrop);
    };
  });

  const handleShieldClick = () => {
    if (privacy.enabled) {
      setConfirmDisablePrivacy(true);
    } else {
      updateSettings({ privacy: { ...privacy, enabled: true } });
    }
  };

  const canSend = text.trim().length > 0 || attachments.length > 0;
  const chatWidthClass = settings.chatWidth === 'wide' ? 'max-w-5xl' : 'max-w-3xl';
  const fillPercent = (effortIndex / (REASONING_LEVELS.length - 1)) * 100;

  return (
    <div className={`mx-auto w-full ${chatWidthClass} px-4 pb-4 pt-2`}>
      {modelVisionDisabled && hasImageAttachment && (
        <div
          className="mb-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-1.5 text-center text-xs text-amber-700 dark:text-amber-300"
        >
          当前模型已标记为「不支持看图」，发送时将自动忽略图片（可在设置 → 模型编辑中调整）。
        </div>
      )}

      {uploadNotice && (
        <div
          className="mb-2 rounded-xl border px-3 py-1.5 text-center text-xs"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-secondary)',
          }}
        >
          {uploadNotice}
        </div>
      )}

      {longPasteCandidate && (
        <div
          className="mb-2 flex items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-xs"
          style={{
            backgroundColor: 'var(--accent-soft)',
            borderColor: 'var(--accent)',
            color: 'var(--text-primary)',
          }}
        >
          <span>检测到刚粘贴了超长文本（{longPasteCandidate.length} 字符），是否转为文件附件保持聊天整洁？</span>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={convertLongPasteToFile}
              className="cursor-pointer rounded-lg px-2 py-1 text-[11px] font-medium text-white transition hover:opacity-90"
              style={{ backgroundColor: 'var(--accent)' }}
            >
              转为附件
            </button>
            <button
              type="button"
              onClick={() => setLongPasteCandidate(null)}
              className="cursor-pointer rounded-lg p-1 opacity-70 hover:opacity-100"
              aria-label="忽略"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      <div
        onDragOver={(e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
          setDragging(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setDragging(false);
          }
        }}
        onDrop={handleDrop}
        className="noriless-composer rounded-2xl border p-2.5"
        style={dragging ? { borderColor: 'var(--accent)', boxShadow: 'var(--shadow-composer), 0 0 0 3px var(--accent-soft)' } : undefined}
      >
        {/* Attachment thumbnails & file/archive chips (scrollable cap so composer never gets squeezed) */}
        {attachments.length > 0 && (
          <div className="mb-2 flex max-h-28 flex-wrap gap-2 overflow-y-auto px-1">
            {attachments.map((att) =>
              att.kind === 'text' || att.kind === 'archive' ? (
                <div
                  key={att.id}
                  className="flex max-w-[240px] items-center gap-2 rounded-xl border px-2.5 py-1.5 text-xs"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                >
                  {att.kind === 'archive' ? (
                    <FileArchive className="h-4 w-4 shrink-0" style={{ color: 'var(--accent)' }} />
                  ) : (
                    <FileText className="h-4 w-4 shrink-0" style={{ color: 'var(--accent)' }} />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{att.name}</div>
                    <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                      {att.kind === 'archive' && att.fileCount ? `${att.fileCount} 个文件 · ` : ''}
                      {typeof att.size === 'number' ? formatSize(att.size) : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setAttachments((prev) => prev.filter((item) => item.id !== att.id))
                    }
                    className="shrink-0 cursor-pointer rounded-full p-0.5 opacity-60 transition hover:opacity-100"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <div
                  key={att.id}
                  className="group relative overflow-hidden rounded-xl border"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <img
                    src={att.dataUrl}
                    alt={att.name}
                    className="h-16 w-16 object-cover"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setAttachments((prev) => prev.filter((item) => item.id !== att.id))
                    }
                    className="absolute top-1 right-1 cursor-pointer rounded-full bg-black/65 p-0.5 text-white transition hover:bg-black/85"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ),
            )}
          </div>
        )}

        <textarea
          ref={textareaRef}
          rows={1}
          value={text}
          onChange={(e) => updateComposerText(e.target.value)}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          placeholder={t.composerPlaceholder}
          className="max-h-[220px] min-h-[42px] w-full resize-none bg-transparent px-1.5 py-1 text-sm leading-relaxed outline-none"
          style={{ color: 'var(--text-primary)' }}
        />

        {/* Hidden file inputs */}
        <input
          ref={imageInputRef}
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files) void addFiles(Array.from(e.target.files));
            e.target.value = '';
          }}
        />
        <input
          ref={fileInputRef}
          type="file"
          accept=".txt,.md,.markdown,.json,.csv,.tsv,.log,.js,.jsx,.ts,.tsx,.mjs,.cjs,.py,.go,.rs,.java,.c,.cpp,.h,.hpp,.cs,.rb,.php,.sh,.bat,.ps1,.sql,.html,.htm,.css,.scss,.xml,.yaml,.yml,.toml,.ini,.env,.conf,.vue,.svelte"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files) void addFiles(Array.from(e.target.files));
            e.target.value = '';
          }}
        />
        <input
          ref={zipInputRef}
          type="file"
          accept=".zip,application/zip"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files) void addFiles(Array.from(e.target.files));
            e.target.value = '';
          }}
        />
        <input
          ref={folderInputRef}
          type="file"
          multiple
          className="hidden"
          {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
          onChange={(e) => {
            void handleFolderPick(e.target.files);
            e.target.value = '';
          }}
        />

        {/* Toolbar */}
        <div className="mt-1.5 flex items-center justify-between gap-2 px-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {/* + Attach Menu */}
            <div ref={attachMenuRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setAttachMenuOpen((v) => !v);
                  setReasoningOpen(false);
                  setSearchMenuOpen(false);
                  setMemoryMenuOpen(false);
                  setCtxMenuOpen(false);
                }}
                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg transition hover:bg-[var(--bg-hover)]"
                style={{
                  color: attachMenuOpen ? 'var(--accent)' : 'var(--text-secondary)',
                  backgroundColor: attachMenuOpen ? 'var(--accent-soft)' : 'transparent',
                }}
                title="添加图片、文件、ZIP 或文件夹"
                aria-label="添加附件"
              >
                <Plus className={`h-4 w-4 transition-transform ${attachMenuOpen ? 'rotate-45' : ''}`} />
              </button>

              {attachMenuOpen && (
                <div
                  className="animate-modal-in absolute bottom-full left-0 z-40 mb-2 w-48 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border p-1.5 shadow-xl"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-strong)',
                  }}
                >
                  {[
                    {
                      icon: ImageIcon,
                      label: '添加图片',
                      sub: 'PNG / JPG / WEBP',
                      onClick: () => imageInputRef.current?.click(),
                    },
                    {
                      icon: FileText,
                      label: '添加文件',
                      sub: 'TXT / MD / 代码等',
                      onClick: () => fileInputRef.current?.click(),
                    },
                    {
                      icon: FileArchive,
                      label: '导入 ZIP 压缩包',
                      sub: '自动读取内含文本',
                      onClick: () => zipInputRef.current?.click(),
                    },
                    {
                      icon: FolderOpen,
                      label: '导入文件夹',
                      sub: '跳过 node_modules 等',
                      onClick: () => folderInputRef.current?.click(),
                    },
                  ].map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.label}
                        type="button"
                        onClick={() => {
                          setAttachMenuOpen(false);
                          item.onClick();
                        }}
                        className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs transition hover:bg-[var(--bg-hover)]"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        <Icon className="h-4 w-4 shrink-0" style={{ color: 'var(--text-secondary)' }} />
                        <div className="min-w-0">
                          <div className="font-medium leading-tight">{item.label}</div>
                          <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                            {item.sub}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Web Search toggle + quick engine picker popover */}
            <div ref={searchMenuRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setSearchMenuOpen((v) => !v);
                  setMemoryMenuOpen(false);
                  setAttachMenuOpen(false);
                  setReasoningOpen(false);
                  setCtxMenuOpen(false);
                }}
                className="inline-flex h-7 cursor-pointer items-center gap-0.5 rounded-lg px-1.5 transition hover:bg-[var(--bg-hover)]"
                style={{
                  color: webSearch.enabled ? 'var(--accent)' : 'var(--text-muted)',
                  backgroundColor:
                    webSearch.enabled || searchMenuOpen ? 'var(--accent-soft)' : 'transparent',
                }}
                title={
                  webSearch.enabled
                    ? `联网搜索已开启（${webSearch.engine}）`
                    : '联网搜索已关闭'
                }
                aria-label="联网搜索开关"
              >
                <Globe className="h-3.5 w-3.5" />
                <ChevronDown className="h-2.5 w-2.5 opacity-70" />
              </button>

              {searchMenuOpen && (
                <div
                  className="animate-modal-in absolute bottom-full left-0 z-40 mb-2 w-56 max-w-[calc(100vw-2rem)] rounded-2xl border p-2 shadow-xl"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-strong)',
                  }}
                >
                  <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs font-medium hover:bg-[var(--bg-hover)]">
                    <span className="inline-flex items-center gap-2">
                      <Globe className="h-3.5 w-3.5" style={{ color: webSearch.enabled ? 'var(--accent)' : 'var(--text-secondary)' }} />
                      <span>联网搜索</span>
                    </span>
                    <span className="relative inline-flex shrink-0 items-center">
                      <input
                        type="checkbox"
                        checked={webSearch.enabled}
                        onChange={(e) => updateWebSearch({ enabled: e.target.checked })}
                        className="peer sr-only"
                      />
                      <span className="h-4 w-7 rounded-full bg-zinc-400/40 transition-colors duration-200 peer-checked:bg-[var(--accent)]" />
                      <span className="absolute top-0.5 left-0.5 h-3 w-3 rounded-full bg-white shadow-sm transition-transform duration-200 peer-checked:translate-x-3" />
                    </span>
                  </label>

                  <div className="my-1 border-t" style={{ borderColor: 'var(--border-subtle)' }} />

                  <div className="space-y-0.5">
                    {WEB_SEARCH_ENGINES.map((eng) => {
                      const active = webSearch.engine === eng.id;
                      return (
                        <button
                          key={eng.id}
                          type="button"
                          onClick={() => updateWebSearch({ engine: eng.id })}
                          className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition hover:bg-[var(--bg-hover)]"
                          style={{
                            color: active ? 'var(--accent)' : 'var(--text-primary)',
                            fontWeight: active ? 600 : 400,
                          }}
                        >
                          <span className="truncate">
                            {eng.name}{' '}
                            <span className="text-[10px] opacity-65">{eng.badge}</span>
                          </span>
                          {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>

                  <div className="my-1 border-t" style={{ borderColor: 'var(--border-subtle)' }} />

                  <button
                    type="button"
                    onClick={() => {
                      setSearchMenuOpen(false);
                      setSettingsOpen(true, 'proxy');
                    }}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11.5px] transition hover:bg-[var(--bg-hover)]"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    <Settings className="h-3.5 w-3.5 shrink-0" />
                    <span>管理搜索引擎</span>
                  </button>
                </div>
              )}
            </div>

            {/* Memory Quick Toggle Popover */}
            <div ref={memoryMenuRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setMemoryMenuOpen((v) => !v);
                  setSearchMenuOpen(false);
                  setAttachMenuOpen(false);
                  setReasoningOpen(false);
                  setCtxMenuOpen(false);
                }}
                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg px-1.5 transition hover:bg-[var(--bg-hover)]"
                style={{
                  color: activeMemoryCount > 0 || memoryMenuOpen ? 'var(--accent)' : 'var(--text-muted)',
                  backgroundColor:
                    activeMemoryCount > 0 || memoryMenuOpen ? 'var(--accent-soft)' : 'transparent',
                }}
                title={
                  activeMemoryCount > 0
                    ? `长期记忆已生效（${activeMemoryCount} 条）`
                    : memoryAnyEnabled
                      ? '长期记忆（暂无生效条目）'
                      : '长期记忆已关闭'
                }
                aria-label="长期记忆开关"
              >
                <Brain className="h-3.5 w-3.5" />
                {activeMemoryCount > 0 && (
                  <span className="font-mono text-[10px] font-semibold leading-none">
                    {activeMemoryCount}
                  </span>
                )}
              </button>

              {memoryMenuOpen && (
                <div
                  className="animate-modal-in absolute bottom-full left-0 z-40 mb-2 w-60 max-w-[calc(100vw-2rem)] rounded-2xl border p-2 shadow-xl"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-strong)',
                  }}
                >
                  <div className="flex items-center justify-between px-2.5 py-1.5">
                    <span className="text-xs font-semibold">长期记忆</span>
                    <span className="font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                      {memories.length} 条
                    </span>
                  </div>

                  <div className="my-1 border-t" style={{ borderColor: 'var(--border-subtle)' }} />

                  <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-2 hover:bg-[var(--bg-hover)]">
                    <div className="min-w-0">
                      <div className="text-xs font-medium">助手专属记忆</div>
                      <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                        仅在当前助手对话中生效
                      </div>
                    </div>
                    <span className="relative inline-flex shrink-0 items-center">
                      <input
                        type="checkbox"
                        checked={memCfg.assistantEnabled}
                        onChange={(e) => updateMemorySettings({ assistantEnabled: e.target.checked })}
                        className="peer sr-only"
                      />
                      <span className="h-4 w-7 rounded-full bg-zinc-400/40 transition-colors duration-200 peer-checked:bg-[var(--accent)]" />
                      <span className="absolute top-0.5 left-0.5 h-3 w-3 rounded-full bg-white shadow-sm transition-transform duration-200 peer-checked:translate-x-3" />
                    </span>
                  </label>

                  <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-2 hover:bg-[var(--bg-hover)]">
                    <div className="min-w-0">
                      <div className="text-xs font-medium">全局记忆</div>
                      <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                        所有对话共享的长期偏好
                      </div>
                    </div>
                    <span className="relative inline-flex shrink-0 items-center">
                      <input
                        type="checkbox"
                        checked={memCfg.globalEnabled}
                        onChange={(e) => updateMemorySettings({ globalEnabled: e.target.checked })}
                        className="peer sr-only"
                      />
                      <span className="h-4 w-7 rounded-full bg-zinc-400/40 transition-colors duration-200 peer-checked:bg-[var(--accent)]" />
                      <span className="absolute top-0.5 left-0.5 h-3 w-3 rounded-full bg-white shadow-sm transition-transform duration-200 peer-checked:translate-x-3" />
                    </span>
                  </label>

                  <div className="my-1 border-t" style={{ borderColor: 'var(--border-subtle)' }} />

                  <div className="flex items-center justify-between gap-2 px-2.5 py-1.5">
                    <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      已保存 {memories.length} 条
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setMemoryMenuOpen(false);
                        setSettingsOpen(true, 'memory');
                      }}
                      className="cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-medium transition hover:opacity-90"
                      style={{
                        backgroundColor: 'var(--accent-soft)',
                        color: 'var(--accent)',
                      }}
                    >
                      管理记忆
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Privacy Shield Toggle (asks confirmation before disabling!) */}
            <button
              type="button"
              onClick={handleShieldClick}
              className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg transition hover:bg-[var(--bg-hover)]"
              style={{
                color: privacy.enabled ? 'var(--accent)' : 'var(--text-muted)',
                backgroundColor: privacy.enabled ? 'var(--accent-soft)' : 'transparent',
              }}
              title={
                privacy.enabled
                  ? '隐私脱敏已开启（点击将弹出确认提示）'
                  : '隐私脱敏已关闭（点击重新开启）'
              }
              aria-label="隐私脱敏开关"
            >
              {privacy.enabled ? (
                <ShieldCheck className="h-4 w-4" />
              ) : (
                <ShieldOff className="h-4 w-4" />
              )}
            </button>

            {/* Assistant preset selector */}
            <Select
              size="sm"
              placement="top"
              ariaLabel={t.switchAssistant}
              value={activeAssistantId}
              onChange={selectAssistant}
              icon={<Bot className="h-3.5 w-3.5" />}
              options={assistants.map((a) => ({
                value: a.id,
                label: a.name,
                description: a.description,
              }))}
            />
          </div>

          <div className="flex items-center gap-1.5">
            {/* Context Window Circular Progress Ring Popover */}
            <div ref={ctxMenuRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setCtxMenuOpen((v) => !v);
                  setReasoningOpen(false);
                  setAttachMenuOpen(false);
                  setSearchMenuOpen(false);
                  setMemoryMenuOpen(false);
                }}
                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg transition hover:bg-[var(--bg-hover)]"
                title={`上下文窗口占用约 ${ctxPct}%（${formatCompactTokens(totalCtxTokens)} / ${formatCompactTokens(ctxLimit)}）`}
                aria-label="上下文窗口"
              >
                <svg className="h-4.5 w-4.5 -rotate-90" viewBox="0 0 18 18">
                  <circle
                    cx="9"
                    cy="9"
                    r={ringR}
                    fill="none"
                    stroke="var(--border-strong)"
                    strokeWidth="2"
                  />
                  <circle
                    cx="9"
                    cy="9"
                    r={ringR}
                    fill="none"
                    stroke={ctxColor}
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeDasharray={ringCirc}
                    strokeDashoffset={ringDash}
                    style={{ transition: 'stroke-dashoffset 220ms ease' }}
                  />
                </svg>
              </button>

              {ctxMenuOpen && (
                <div
                  className="animate-modal-in absolute right-0 bottom-full z-40 mb-2 w-60 max-w-[calc(100vw-2rem)] rounded-2xl border p-3.5 shadow-xl"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-strong)',
                  }}
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium" style={{ color: 'var(--text-primary)' }}>
                      上下文窗口
                    </span>
                    <span className="font-mono font-semibold" style={{ color: ctxColor }}>
                      {ctxPct}%
                    </span>
                  </div>
                  <div
                    className="mt-2 h-1.5 w-full overflow-hidden rounded-full"
                    style={{ backgroundColor: 'var(--bg-elevated)' }}
                  >
                    <div
                      className="h-full rounded-full transition-all duration-200"
                      style={{
                        width: `${Math.max(ctxPct > 0 ? 3 : 0, ctxPct)}%`,
                        backgroundColor: ctxColor,
                      }}
                    />
                  </div>

                  <div className="mt-3 space-y-1.5 text-[11.5px]">
                    <div className="flex items-center justify-between">
                      <span style={{ color: 'var(--text-muted)' }}>
                        当前占用{hasExactUsage ? '' : '（估算）'}
                      </span>
                      <span className="font-mono" style={{ color: 'var(--text-primary)' }}>
                        {formatCompactTokens(totalCtxTokens)} / {formatCompactTokens(ctxLimit)}
                      </span>
                    </div>
                    {hasExactUsage && (
                      <div className="flex items-center justify-between">
                        <span style={{ color: 'var(--text-muted)' }}>输入 / 输出</span>
                        <span className="font-mono" style={{ color: 'var(--text-secondary)' }}>
                          {formatCompactTokens(exactIn ?? 0)} / {formatCompactTokens(exactOut ?? 0)}
                        </span>
                      </div>
                    )}
                    {exactCached > 0 && (
                      <div className="flex items-center justify-between">
                        <span style={{ color: 'var(--text-muted)' }}>缓存命中</span>
                        <span className="font-mono" style={{ color: 'var(--accent)' }}>
                          {formatCompactTokens(exactCached)}
                        </span>
                      </div>
                    )}
                  </div>

                  {ctxPct >= 30 && (
                    <>
                      <div className="my-2.5 border-t" style={{ borderColor: 'var(--border-subtle)' }} />
                      <button
                        type="button"
                        onClick={() => {
                          setCtxMenuOpen(false);
                          createConversation();
                        }}
                        className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[11.5px] transition hover:bg-[var(--bg-hover)]"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        <MessageSquarePlus className="h-3.5 w-3.5 shrink-0" />
                        <span>新开对话以释放上下文</span>
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Reasoning Effort Slider Popover */}
            <div ref={reasoningMenuRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setReasoningOpen((v) => !v);
                  setAttachMenuOpen(false);
                  setCtxMenuOpen(false);
                  setSearchMenuOpen(false);
                  setMemoryMenuOpen(false);
                }}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1 text-xs transition hover:bg-[var(--bg-hover)]"
                style={{
                  backgroundColor:
                    reasoningOpen || (effort !== 'auto' && effort !== 'off')
                      ? 'var(--accent-soft)'
                      : 'var(--bg-elevated)',
                  color:
                    effort !== 'auto' && effort !== 'off'
                      ? 'var(--accent)'
                      : 'var(--text-secondary)',
                }}
                title={`推理强度：${currentLevel.label}（${currentLevel.desc}）`}
              >
                <Gauge className="h-3.5 w-3.5 shrink-0" />
                <span>{effortShort}</span>
              </button>

              {reasoningOpen && (
                <div
                  className="animate-modal-in absolute right-0 bottom-full z-40 mb-2 w-64 max-w-[calc(100vw-2rem)] rounded-2xl border p-3.5 shadow-xl"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-strong)',
                  }}
                >
                  <div className="mb-3 flex items-center justify-between text-xs">
                    <span className="inline-flex items-center gap-1.5 font-medium" style={{ color: 'var(--text-primary)' }}>
                      <Gauge className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
                      <span>推理强度</span>
                    </span>
                    <span className="font-semibold" style={{ color: 'var(--accent)' }}>
                      {currentLevel.label}
                    </span>
                  </div>

                  {/* Capsule track slider */}
                  <div className="relative py-2">
                    <div
                      className="relative h-5 w-full overflow-hidden rounded-full border"
                      style={{
                        backgroundColor: 'var(--bg-elevated)',
                        borderColor: 'var(--border-subtle)',
                      }}
                    >
                      <div
                        className="h-full rounded-full transition-all duration-150"
                        style={{
                          width: `${Math.max(10, fillPercent)}%`,
                          backgroundColor: 'var(--accent)',
                          opacity: effort === 'off' ? 0.35 : 1,
                        }}
                      />
                    </div>

                    {/* Step dots */}
                    <div className="pointer-events-none absolute inset-x-2.5 top-1/2 flex -translate-y-1/2 justify-between">
                      {REASONING_LEVELS.map((lvl, idx) => (
                        <span
                          key={lvl.value}
                          className="h-1.5 w-1.5 rounded-full"
                          style={{
                            backgroundColor:
                              idx <= effortIndex ? 'rgba(255,255,255,0.65)' : 'var(--border-strong)',
                          }}
                        />
                      ))}
                    </div>

                    {/* Thumb */}
                    <div
                      className="pointer-events-none absolute top-1/2 h-6 w-6 -translate-y-1/2 rounded-full border-2 bg-white shadow-md transition-all duration-150"
                      style={{
                        left: `calc(${fillPercent}% - ${fillPercent * 0.24}px)`,
                        borderColor: 'var(--accent)',
                      }}
                    />

                    {/* Accessible native range input overlay */}
                    <input
                      type="range"
                      min={0}
                      max={REASONING_LEVELS.length - 1}
                      step={1}
                      value={effortIndex}
                      onChange={(e) => {
                        const lvl = REASONING_LEVELS[Number(e.target.value)];
                        if (lvl) updateSettings({ reasoningEffort: lvl.value });
                      }}
                      aria-label="推理强度"
                      className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                    />
                  </div>

                  {/* Labels row */}
                  <div className="mt-1 flex justify-between text-[10px]">
                    {REASONING_LEVELS.map((lvl) => {
                      const active = lvl.value === effort;
                      return (
                        <button
                          key={lvl.value}
                          type="button"
                          onClick={() => updateSettings({ reasoningEffort: lvl.value })}
                          className="cursor-pointer transition"
                          style={{
                            color: active ? 'var(--accent)' : 'var(--text-muted)',
                            fontWeight: active ? 600 : 400,
                          }}
                        >
                          {lvl.shortLabel}
                        </button>
                      );
                    })}
                  </div>

                  <div className="mt-2.5 text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                    {currentLevel.desc}
                  </div>
                </div>
              )}
            </div>

            <span className="ml-1 hidden text-[11px] lg:inline" style={{ color: 'var(--text-muted)' }}>
              {settings.sendShortcut === 'enter'
                ? t.shortcutEnterHint
                : t.shortcutCtrlEnterHint}
            </span>
            <button
              type="button"
              onClick={() => void handleSubmit()}
              disabled={!isStreaming && !canSend}
              className="ml-1 flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl text-white transition disabled:cursor-not-allowed disabled:opacity-35"
              style={{
                backgroundColor: isStreaming ? '#ef4444' : 'var(--accent)',
              }}
              title={isStreaming ? t.stop : t.send}
            >
              {isStreaming ? (
                <Square className="h-3.5 w-3.5 fill-current" />
              ) : (
                <ArrowUp className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Confirmation dialog before disabling Privacy Redaction */}
      {confirmDisablePrivacy && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
          onClick={() => setConfirmDisablePrivacy(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="确认关闭隐私脱敏"
            className="animate-modal-in w-full max-w-sm rounded-2xl border p-5 shadow-2xl"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-strong)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-500">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold">是否关闭隐私脱敏？</h3>
                <p
                  className="mt-1.5 text-xs leading-relaxed"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  关闭后，你发送的手机号、邮箱、API 密钥、UUID、实体地址和文件内容将<strong>不再脱敏</strong>，会直接发送给模型厂商。
                </p>
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDisablePrivacy(false)}
                className="cursor-pointer rounded-xl px-3.5 py-2 text-xs font-medium text-white transition hover:opacity-90"
                style={{ backgroundColor: 'var(--accent)' }}
              >
                继续保持开启
              </button>
              <button
                type="button"
                onClick={() => {
                  updateSettings({ privacy: { ...privacy, enabled: false } });
                  setConfirmDisablePrivacy(false);
                }}
                className="cursor-pointer rounded-xl border border-red-500/35 px-3.5 py-2 text-xs font-medium text-red-500 transition hover:bg-red-500/10"
              >
                确认关闭
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
