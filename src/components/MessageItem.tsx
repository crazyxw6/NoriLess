import { memo, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileArchive,
  FileText,
  GitBranch,
  Globe,
  Languages,
  Pencil,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
  Zap,
  Clock,
} from 'lucide-react';
import type { ChatMessage, ModelOption } from '../types';
import { MarkdownRenderer } from './MarkdownRenderer';
import { ModelIcon } from './ModelIcon';
import { useI18n } from '../lib/i18n';
import { Tooltip } from './Tooltip';
import { confirmDialog } from './ConfirmDialog';
import { getImage, IDB_IMAGE_PREFIX, isIdbImageRef } from '../lib/imageStore';
import { isImeComposing } from '../lib/ime';
import { safeFilename } from '../lib/export';
import { formatExactTokens } from '../lib/contextWindow';
import { getTranslateLangLabel, translateMessageText } from '../lib/translate';
import { useChatStore } from '../store/useChatStore';

interface MessageItemProps {
  conversationId: string;
  message: ChatMessage;
  isStreaming: boolean;
  isThinking: boolean;
  expandReasoningByDefault?: boolean;
  showMessageMeta?: boolean;
  codeWrap?: boolean;
  preserveLineBreaks?: boolean;
  isSearchMatch?: boolean;
  isActiveSearchMatch?: boolean;
  availableModels?: ModelOption[];
  onRegenerate: (conversationId: string, id: string, override?: { providerId: string; model: string }) => void;
  onEditAndResend: (conversationId: string, id: string, newContent: string) => void;
  onSaveEditOnly?: (conversationId: string, id: string, newContent: string) => void;
  onFork?: (conversationId: string, id: string) => void;
  onDelete: (conversationId: string, id: string) => void;
}

function UserImageAttachment({
  dataUrl,
  name,
  onPreview,
}: {
  dataUrl: string;
  name: string;
  onPreview: (url: string) => void;
}) {
  const isRef = isIdbImageRef(dataUrl);
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(isRef ? null : dataUrl);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    if (!isRef) {
      setResolvedUrl(dataUrl);
      setMissing(false);
      return;
    }
    let active = true;
    setResolvedUrl(null);
    setMissing(false);
    const id = dataUrl.slice(IDB_IMAGE_PREFIX.length);
    void getImage(id).then((val) => {
      if (!active) return;
      if (val) {
        setResolvedUrl(val);
      } else {
        setMissing(true);
      }
    });
    return () => {
      active = false;
    };
  }, [dataUrl, isRef]);

  if (missing) {
    return (
      <div
        className="inline-flex max-w-[260px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-muted)',
        }}
        title="本地图片缓存已失效"
      >
        <span className="truncate">图片缓存已失效 · {name}</span>
      </div>
    );
  }

  if (!resolvedUrl) {
    return (
      <div
        className="h-24 w-28 animate-pulse rounded-xl border"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-subtle)',
        }}
      />
    );
  }

  return (
    <button
      type="button"
      onClick={() => onPreview(resolvedUrl)}
      className="cursor-zoom-in overflow-hidden rounded-xl border transition hover:opacity-90"
      style={{ borderColor: 'var(--border-strong)' }}
    >
      <img
        src={resolvedUrl}
        alt={name}
        className="max-h-40 max-w-52 object-cover"
      />
    </button>
  );
}

export const MessageItem = memo(function MessageItem({
  conversationId,
  message,
  isStreaming,
  isThinking,
  expandReasoningByDefault = false,
  showMessageMeta = true,
  codeWrap = false,
  preserveLineBreaks = true,
  isSearchMatch = false,
  isActiveSearchMatch = false,
  availableModels = [],
  onRegenerate,
  onEditAndResend,
  onSaveEditOnly,
  onFork,
  onDelete,
}: MessageItemProps) {
  const [copied, setCopied] = useState(false);
  const [errCopied, setErrCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.content);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [reasoningOpen, setReasoningOpen] = useState(isThinking || expandReasoningByDefault);
  const [reasoningExpandedFull, setReasoningExpandedFull] = useState(false);
  const [liveThinkingSec, setLiveThinkingSec] = useState('0.0');
  const [reasoningCopied, setReasoningCopied] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [previewImg, setPreviewImg] = useState<string | null>(null);
  const [translationOpen, setTranslationOpen] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [translatedText, setTranslatedText] = useState('');
  const [translationErr, setTranslationErr] = useState<string | null>(null);
  const [translationCopied, setTranslationCopied] = useState(false);
  const [translationPairLabel, setTranslationPairLabel] = useState('');
  const translateAbortRef = useRef<AbortController | null>(null);

  const translateFrom = useChatStore((s) => s.settings.translateFrom ?? 'en');
  const translateTo = useChatStore((s) => s.settings.translateTo ?? 'zh-CN');

  useEffect(() => {
    return () => {
      translateAbortRef.current?.abort();
    };
  }, []);

  const runTranslate = async (force = false) => {
    if (!force && translationOpen) {
      setTranslationOpen(false);
      return;
    }
    if (!force && translatedText && translationPairLabel === `${getTranslateLangLabel(translateFrom)} → ${getTranslateLangLabel(translateTo)}`) {
      setTranslationOpen(true);
      return;
    }
    const rawText = message.content?.trim() || '';
    if (!rawText || rawText.startsWith('__NORILESS_MEDIA_STATUS__:')) return;
    // Strip Markdown image/video links so raw media URLs are never sent for translation
    const cleanText = rawText
      .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
      .replace(/\[[^\]]*\]\(https?:\/\/[^)]+\.(?:mp4|webm|mov)(?:\?[^)]*)?\)/gi, '')
      .trim();
    if (!cleanText) return;

    translateAbortRef.current?.abort();
    const controller = new AbortController();
    translateAbortRef.current = controller;

    setTranslationOpen(true);
    setTranslating(true);
    setTranslationErr(null);
    setTranslatedText('');
    setTranslationPairLabel(
      `${getTranslateLangLabel(translateFrom)} → ${getTranslateLangLabel(translateTo)}`,
    );

    try {
      const out = await translateMessageText(
        cleanText,
        translateFrom,
        translateTo,
        controller.signal,
        (partial) => setTranslatedText(partial),
      );
      setTranslatedText(out);
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        setTranslationErr(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setTranslating(false);
    }
  };

  const renderTranslationCard = (alignRight = false) => {
    if (!translationOpen) return null;
    return (
      <div
        className={`mt-1.5 w-full max-w-[85%] overflow-hidden rounded-xl border text-xs ${
          alignRight ? 'self-end' : ''
        }`}
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-primary)',
        }}
      >
        <div
          className="flex items-center justify-between gap-2 border-b px-3 py-1.5 text-[11px]"
          style={{
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-muted)',
          }}
        >
          <span className="inline-flex items-center gap-1.5 font-medium">
            <Languages className="h-3 w-3" style={{ color: 'var(--accent)' }} />
            <span>译文 · {translationPairLabel}</span>
          </span>
          <div className="flex items-center gap-1">
            {translatedText && !translating && (
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(translatedText);
                  setTranslationCopied(true);
                  window.setTimeout(() => setTranslationCopied(false), 1400);
                }}
                className="cursor-pointer rounded p-1 transition hover:bg-[var(--bg-hover)]"
                title="复制译文"
              >
                {translationCopied ? (
                  <Check className="h-3 w-3 text-emerald-500" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() => void runTranslate(true)}
              disabled={translating}
              className="cursor-pointer rounded p-1 transition hover:bg-[var(--bg-hover)] disabled:opacity-40"
              title="重新翻译"
            >
              <RotateCcw className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => {
                translateAbortRef.current?.abort();
                setTranslationOpen(false);
              }}
              className="cursor-pointer rounded p-1 transition hover:bg-[var(--bg-hover)]"
              title="收起译文"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        </div>
        <div className="px-3 py-2 text-xs leading-relaxed">
          {translationErr ? (
            <div className="text-red-500">{translationErr}</div>
          ) : translatedText ? (
            <div className="whitespace-pre-wrap break-words">{translatedText}</div>
          ) : translating ? (
            <div className="flex items-center gap-2 py-0.5">
              <img
                src="/noriless-mascot.png"
                alt=""
                aria-hidden="true"
                className="animate-mascot-bob h-5 w-5 shrink-0 object-contain"
                draggable={false}
              />
              <span className="shimmer-text font-medium">正在翻译...</span>
            </div>
          ) : null}
        </div>
      </div>
    );
  };
  const { t, lang } = useI18n();
  const isEn = lang === 'en';
  const userToggledReasoningRef = useRef(false);
  const thinkingScrollRef = useRef<HTMLDivElement>(null);
  const thinkingStartRef = useRef<number | null>(null);
  const modelPickerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!modelPickerOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (modelPickerRef.current && !modelPickerRef.current.contains(e.target as Node)) {
        setModelPickerOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [modelPickerOpen]);

  // Auto-open while actively thinking, auto-collapse once the final answer starts streaming
  // (unless the user manually toggled it or enabled "默认展开思考过程").
  useEffect(() => {
    if (isThinking) {
      if (thinkingStartRef.current === null) thinkingStartRef.current = Date.now();
      if (!userToggledReasoningRef.current) setReasoningOpen(true);
    } else {
      thinkingStartRef.current = null;
      if (!userToggledReasoningRef.current && !expandReasoningByDefault && message.reasoning) {
        setReasoningOpen(false);
      }
    }
  }, [isThinking, expandReasoningByDefault, Boolean(message.reasoning)]);

  // Live elapsed timer while thinking
  useEffect(() => {
    if (!isThinking) return;
    const timer = window.setInterval(() => {
      if (thinkingStartRef.current !== null) {
        setLiveThinkingSec(((Date.now() - thinkingStartRef.current) / 1000).toFixed(1));
      }
    }, 100);
    return () => window.clearInterval(timer);
  }, [isThinking]);

  // Keep the inner thinking box scrolled to the latest line while streaming
  useEffect(() => {
    if (isThinking && reasoningOpen && thinkingScrollRef.current) {
      const el = thinkingScrollRef.current;
      el.scrollTop = el.scrollHeight;
    }
  }, [isThinking, reasoningOpen, message.reasoning]);

  const handleCopyReasoning = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!message.reasoning) return;
    try {
      await navigator.clipboard.writeText(message.reasoning);
      setReasoningCopied(true);
      window.setTimeout(() => setReasoningCopied(false), 1500);
    } catch {
      // ignore
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore
    }
  };

  const handleDelete = () => {
    const isUser = message.role === 'user';
    void (async () => {
      const ok = await confirmDialog({
        title: isUser ? '删除消息' : '删除回复',
        message: isUser
          ? '确定删除你发送的这条消息吗？删除后无法恢复。'
          : '确定删除 AI 的这条回复吗？删除后无法恢复。',
        confirmText: t.delete,
        cancelText: t.cancel,
        danger: true,
      });
      if (ok) onDelete(conversationId, message.id);
    })();
  };

  const handleSaveEdit = () => {
    if (draft.trim()) {
      onEditAndResend(conversationId, message.id, draft);
    }
    setEditing(false);
  };

  const handleSaveEditOnly = () => {
    if (draft.trim() && onSaveEditOnly) {
      onSaveEditOnly(conversationId, message.id, draft);
    }
    setEditing(false);
  };

  const handleExportSingle = () => {
    const parts: string[] = [];
    if (message.model) parts.push(`> 模型：\`${message.model}\`\n`);
    if (message.reasoning?.trim()) {
      parts.push(`<details><summary>思考过程</summary>\n\n${message.reasoning}\n\n</details>\n`);
    }
    parts.push(message.content || '');
    const blob = new Blob([parts.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeFilename((message.content || 'reply').slice(0, 28))}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const highlightRingClass = isActiveSearchMatch
    ? 'rounded-2xl ring-2 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--bg-app)]'
    : isSearchMatch
      ? 'rounded-2xl ring-1 ring-[var(--accent)]/50'
      : '';

  if (message.role === 'user') {
    return (
      <div
        id={`msg-${message.id}`}
        className={`group flex flex-col items-end gap-1.5 transition-shadow ${highlightRingClass}`}
      >
        {message.attachments && message.attachments.length > 0 && (
          <div className="flex max-w-[82%] flex-wrap justify-end gap-2">
            {message.attachments.map((att) =>
              att.kind === 'text' || att.kind === 'archive' ? (
                <div
                  key={att.id}
                  className="inline-flex max-w-[260px] items-center gap-2 rounded-xl border px-3 py-1.5 text-xs"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  {att.kind === 'archive' ? (
                    <FileArchive className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                  ) : (
                    <FileText className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                  )}
                  <span className="truncate font-medium">
                    {att.name}
                    {att.kind === 'archive' && att.fileCount ? ` (${att.fileCount})` : ''}
                  </span>
                </div>
              ) : (
                <UserImageAttachment
                  key={att.id}
                  dataUrl={att.dataUrl}
                  name={att.name}
                  onPreview={setPreviewImg}
                />
              ),
            )}
          </div>
        )}

        {editing ? (
          <div
            className="w-full max-w-[85%] rounded-2xl border p-3"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--accent)',
            }}
          >
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              rows={3}
              autoFocus
              className="w-full resize-y bg-transparent text-sm outline-none"
              style={{ color: 'var(--text-primary)' }}
              onKeyDown={(e) => {
                if (isImeComposing(e)) return;
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                  handleSaveEdit();
                }
                if (e.key === 'Escape') {
                  setDraft(message.content);
                  setEditing(false);
                }
              }}
            />
            <div className="mt-2 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setDraft(message.content);
                  setEditing(false);
                }}
                className="cursor-pointer rounded-lg px-2.5 py-1 text-xs transition hover:bg-[var(--bg-hover)]"
                style={{ color: 'var(--text-secondary)' }}
              >
                {t.cancel}
              </button>
              {onSaveEditOnly && (
                <button
                  type="button"
                  onClick={handleSaveEditOnly}
                  className="cursor-pointer rounded-lg border px-2.5 py-1 text-xs font-medium transition hover:bg-[var(--bg-hover)]"
                  style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
                  title="仅修改这条文字，保留后续对话"
                >
                  仅保存
                </button>
              )}
              <button
                type="button"
                onClick={handleSaveEdit}
                className="cursor-pointer rounded-lg px-3 py-1 text-xs font-medium text-white transition hover:opacity-90"
                style={{ backgroundColor: 'var(--accent)' }}
              >
                {t.saveAndResend}
              </button>
            </div>
          </div>
        ) : (
          message.content && (
            <div
              className="max-w-[84%] rounded-2xl rounded-tr-md px-4 py-2.5 whitespace-pre-wrap break-words leading-relaxed"
              style={{
                backgroundColor: 'var(--bg-user-bubble)',
                color: 'var(--text-user-bubble)',
              }}
            >
              {message.content}
            </div>
          )
        )}

        {!editing && (
          <div className="flex items-center gap-1">
            {Boolean(message.redactedCount && message.redactedCount > 0) && (
              <span
                className="mr-1 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium"
                style={{
                  backgroundColor: 'var(--accent-soft)',
                  color: 'var(--accent)',
                }}
                title="发送给模型厂商前已在本地自动脱敏敏感信息"
              >
                <ShieldCheck className="h-3 w-3" />
                <span>{isEn ? `${message.redactedCount} masked` : `已脱敏 ${message.redactedCount} 项`}</span>
              </span>
            )}
            <div className="flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
              <Tooltip label={copied ? t.copied : t.copy} position="bottom">
                <button
                  type="button"
                  onClick={handleCopy}
                  className="cursor-pointer rounded-md p-1.5 transition hover:bg-[var(--bg-hover)]"
                  style={{ color: 'var(--text-muted)' }}
                  aria-label={t.copy}
                >
                  {copied ? (
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </button>
              </Tooltip>
              {message.content && (
                <Tooltip label={translationOpen ? '收起译文' : '翻译'} position="bottom">
                  <button
                    type="button"
                    onClick={() => void runTranslate()}
                    className="cursor-pointer rounded-md p-1.5 transition hover:bg-[var(--bg-hover)]"
                    style={{
                      color: translationOpen ? 'var(--accent)' : 'var(--text-muted)',
                    }}
                    aria-label="翻译"
                  >
                    <Languages className="h-3.5 w-3.5" />
                  </button>
                </Tooltip>
              )}
              <Tooltip label={t.editAndResend} position="bottom">
                <button
                  type="button"
                  onClick={() => {
                    setDraft(message.content);
                    setEditing(true);
                  }}
                  className="cursor-pointer rounded-md p-1.5 transition hover:bg-[var(--bg-hover)]"
                  style={{ color: 'var(--text-muted)' }}
                  aria-label={t.editAndResend}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
              </Tooltip>
              <Tooltip label={t.delete} position="bottom">
                <button
                  type="button"
                  onClick={handleDelete}
                  className="cursor-pointer rounded-md p-1.5 transition hover:bg-red-500/10 hover:text-red-500"
                  style={{ color: 'var(--text-muted)' }}
                  aria-label={t.delete}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </Tooltip>
            </div>
            {renderTranslationCard(true)}
          </div>
        )}

        {previewImg && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
            onClick={() => setPreviewImg(null)}
          >
            <button
              type="button"
              onClick={() => setPreviewImg(null)}
              className="absolute top-4 right-4 cursor-pointer rounded-full bg-black/50 p-2 text-white hover:bg-black/70"
            >
              <X className="h-5 w-5" />
            </button>
            <img
              src={previewImg}
              alt="preview"
              className="max-h-[90vh] max-w-[92vw] rounded-xl object-contain shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            />
          </div>
        )}
      </div>
    );
  }

  // Assistant message
  const thinkingSeconds = message.reasoningDurationMs
    ? (message.reasoningDurationMs / 1000).toFixed(1)
    : null;
  const totalSeconds = message.durationMs ? (message.durationMs / 1000).toFixed(1) : null;
  const isMediaStatusOnly = Boolean(
    message.content && message.content.startsWith('__NORILESS_MEDIA_STATUS__:'),
  );
  const hasVisibleContent = Boolean(message.content && !isMediaStatusOnly);
  const isMediaOnlyReply = Boolean(
    hasVisibleContent &&
      /^(!\[[^\]]*\]\([^)]+\)|\[[^\]]*\]\(https?:\/\/[^)]+\.(mp4|webm|mov)(\?[^)]*)?\))\s*$/i.test(
        message.content.trim(),
      ),
  );
  const hasTokenUsage = Boolean(
    message.usage &&
      ((message.usage.promptTokens ?? 0) > 0 || (message.usage.completionTokens ?? 0) > 0),
  );

  return (
    <div id={`msg-${message.id}`} className={`group flex items-start gap-3 transition-shadow ${highlightRingClass}`}>
      <div className="mt-0.5 shrink-0">
        <ModelIcon
          name={message.model || 'AI'}
          fallbackName={message.providerName}
          size={28}
        />
      </div>

      <div className="min-w-0 flex-1 space-y-2">
        {/* Header line */}
        <div
          className="flex flex-wrap items-center gap-2 text-xs"
          style={{ color: 'var(--text-muted)' }}
        >
          <span className="font-medium" style={{ color: 'var(--text-secondary)' }}>
            {message.model || 'AI 助手'}
          </span>
          {message.providerName && (
            <span className="opacity-70">{message.providerName}</span>
          )}
          {showMessageMeta && totalSeconds && !isStreaming && (
            <span className="opacity-65">
              {totalSeconds}s
              {hasVisibleContent && !isMediaOnlyReply
                ? ` · ${message.content.length} ${t.chars}`
                : ''}
            </span>
          )}
          {Boolean(message.redactedCount && message.redactedCount > 0) && !isStreaming && (
            <span
              className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium"
              style={{
                backgroundColor: 'var(--accent-soft)',
                color: 'var(--accent)',
              }}
              title="此回复或历史转发中已触发本地隐私脱敏（可在「脱敏记录」查看详情）"
            >
              <ShieldCheck className="h-3 w-3" />
              <span>{isEn ? `${message.redactedCount} masked` : `已脱敏 ${message.redactedCount} 项`}</span>
            </span>
          )}
        </div>

        {/* Reasoning collapsible block (Cherry Studio / RikkaHub style) */}
        {message.reasoning && (
          <div
            className="overflow-hidden rounded-xl border transition-all"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div
              role="button"
              tabIndex={0}
              onClick={() => {
                userToggledReasoningRef.current = true;
                setReasoningOpen((v) => !v);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  userToggledReasoningRef.current = true;
                  setReasoningOpen((v) => !v);
                }
              }}
              className="flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left text-xs font-medium transition hover:opacity-85"
              style={{ color: 'var(--text-secondary)' }}
            >
              <Brain
                className={`h-3.5 w-3.5 shrink-0 ${isThinking ? 'animate-pulse' : ''}`}
                style={{ color: 'var(--accent)' }}
              />
              <span className={`truncate ${isThinking ? 'shimmer-text font-medium' : ''}`}>
                {isThinking
                  ? `${t.thinking} ${liveThinkingSec}s`
                  : thinkingSeconds
                    ? `${t.thoughtPrefix} ${thinkingSeconds} ${t.thoughtSecondsSuffix}`
                    : t.thoughtProcess}
              </span>
              {!isThinking && (
                <span className="shrink-0 text-[10px] opacity-55">
                  · {message.reasoning.length} {t.chars}
                </span>
              )}

              <div className="ml-auto flex shrink-0 items-center gap-1">
                {reasoningOpen && !isThinking && message.reasoning.length > 350 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setReasoningExpandedFull((v) => !v);
                    }}
                    className="cursor-pointer rounded px-1.5 py-0.5 text-[10px] opacity-70 transition hover:bg-[var(--bg-hover)] hover:opacity-100"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {reasoningExpandedFull ? '限高' : '展开全部'}
                  </button>
                )}
                {reasoningOpen && (
                  <button
                    type="button"
                    onClick={(e) => void handleCopyReasoning(e)}
                    className="cursor-pointer rounded p-1 opacity-60 transition hover:bg-[var(--bg-hover)] hover:opacity-100"
                    title="复制思考过程"
                  >
                    {reasoningCopied ? (
                      <Check className="h-3 w-3 text-emerald-500" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                  </button>
                )}
                {reasoningOpen ? (
                  <ChevronDown className="h-3.5 w-3.5 opacity-60" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 opacity-60" />
                )}
              </div>
            </div>
            {reasoningOpen && (
              <div className="relative border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                {isThinking && (
                  <div
                    className="pointer-events-none absolute inset-x-0 top-0 z-10 h-6"
                    style={{
                      background:
                        'linear-gradient(to bottom, var(--bg-elevated), transparent)',
                    }}
                  />
                )}
                <div
                  ref={thinkingScrollRef}
                  className={`overflow-y-auto px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                    reasoningExpandedFull
                      ? 'max-h-none'
                      : isThinking
                        ? 'max-h-36'
                        : 'max-h-72'
                  }`}
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {message.reasoning}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Reply body */}

        {/* Collapsible Web Search results card */}
        {message.webSearch && (
          <div
            className="overflow-hidden rounded-xl border"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div
              role="button"
              tabIndex={0}
              onClick={() => setSearchOpen((v) => !v)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setSearchOpen((v) => !v);
                }
              }}
              className="flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-xs transition hover:bg-[var(--bg-hover)]"
              style={{ color: 'var(--text-secondary)' }}
            >
              <div className="flex min-w-0 items-center gap-2">
                <Globe className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
                <span className="truncate font-medium">
                  联网搜索：{message.webSearch.query}
                </span>
                {message.webSearch.redactedQuery && (
                  <span
                    className="shrink-0 rounded-full px-1.5 py-0.5 text-[9.5px]"
                    style={{
                      backgroundColor: 'var(--accent-soft)',
                      color: 'var(--accent)',
                    }}
                    title="发送给搜索引擎前已自动脱敏敏感词"
                  >
                    已脱敏
                  </span>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {message.webSearch.durationMs > 0 && (
                  <span>{(message.webSearch.durationMs / 1000).toFixed(1)}s</span>
                )}
                <span
                  className={
                    message.webSearch.results.length === 0 && message.webSearch.failed
                      ? 'text-amber-600 dark:text-amber-300'
                      : undefined
                  }
                >
                  {message.webSearch.results.length > 0
                    ? `${message.webSearch.results.length} 条结果`
                    : message.webSearch.failed
                      ? '搜索失败'
                      : '无结果'}
                </span>
                {searchOpen ? (
                  <ChevronDown className="h-3.5 w-3.5 opacity-60" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 opacity-60" />
                )}
              </div>
            </div>

            {!searchOpen && message.webSearch.results.length === 0 && message.webSearch.error && (
              <div
                className="border-t px-3 py-1.5 text-[11px] text-amber-600 dark:text-amber-300"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                {message.webSearch.error}
              </div>
            )}

            {searchOpen && (
              <div className="space-y-1.5 border-t px-3 py-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
                {message.webSearch.error && (
                  <div className="text-[11px] text-amber-600 dark:text-amber-300">
                    {message.webSearch.error}
                  </div>
                )}
                {message.webSearch.results.map((item, idx) => (
                  <a
                    key={`${item.url}-${idx}`}
                    href={/^https?:\/\//i.test(item.url) ? item.url : '#'}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center justify-between gap-3 rounded-lg border px-2.5 py-1.5 text-xs transition hover:bg-[var(--bg-hover)]"
                    style={{
                      backgroundColor: 'var(--bg-app)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium" style={{ color: 'var(--text-primary)' }}>
                        {item.title}
                      </div>
                      {item.snippet && (
                        <div className="mt-0.5 line-clamp-1 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                          {item.snippet}
                        </div>
                      )}
                    </div>
                    <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                      <span>{item.domain}</span>
                      <ExternalLink className="h-2.5 w-2.5" />
                    </span>
                  </a>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Reply body */}

        {/* Reply body */}
        {message.content?.startsWith('__NORILESS_MEDIA_STATUS__:') ? (
          isStreaming ? (
            <div className="flex items-center gap-2 py-1 text-xs">
              <img
                src="/noriless-mascot.png"
                alt=""
                aria-hidden="true"
                className="animate-mascot-bob h-6 w-6 shrink-0 select-none object-contain"
                draggable={false}
              />
              <span className="shimmer-text font-medium">
                {message.content.slice('__NORILESS_MEDIA_STATUS__:'.length)}
              </span>
            </div>
          ) : null
        ) : message.content ? (
          <div className="min-w-0">
            <MarkdownRenderer
              content={message.content}
              codeWrap={codeWrap}
              preserveLineBreaks={preserveLineBreaks}
              isStreaming={isStreaming}
            />
            {isStreaming && !isThinking && <span className="streaming-cursor" />}
          </div>
        ) : isStreaming && !message.reasoning ? (
          <div className="flex items-center gap-2 py-1 text-xs">
            <img
              src="/noriless-mascot.png"
              alt=""
              aria-hidden="true"
              className="animate-mascot-bob h-6 w-6 shrink-0 select-none object-contain"
              draggable={false}
            />
            <span className="shimmer-text font-medium">{t.generating}</span>
          </div>
        ) : null}

        {/* Error card */}
        {message.error && (
          <div className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-600 dark:text-red-300">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="min-w-0 flex-1 break-words">
              <div className="font-medium">{t.requestError}</div>
              <div className="mt-0.5 opacity-90">{message.error}</div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onRegenerate(conversationId, message.id)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-red-500/15 px-2.5 py-1 text-[11px] font-medium transition hover:bg-red-500/25"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>重试</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(message.error || '');
                    setErrCopied(true);
                    window.setTimeout(() => setErrCopied(false), 1500);
                  }}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-red-500/25 px-2.5 py-1 text-[11px] transition hover:bg-red-500/15"
                >
                  {errCopied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  <span>{errCopied ? '已复制' : '复制报错'}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Subtle token usage & speed metrics bar (RikkaHub-style) */}
        {!isStreaming && showMessageMeta && hasTokenUsage && (
          <div
            className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 font-mono text-[11px]"
            style={{ color: 'var(--text-muted)' }}
          >
            {(message.usage?.promptTokens ?? 0) > 0 && (
              <span title="输入 Tokens">
                ↑ {formatExactTokens(message.usage!.promptTokens!)} tokens
                {message.usage!.cachedTokens && message.usage!.cachedTokens > 0
                  ? ` (${formatExactTokens(message.usage!.cachedTokens)} cached)`
                  : ''}
              </span>
            )}
            {(message.usage?.completionTokens ?? 0) > 0 && (
              <span title="输出 Tokens">
                ↓ {formatExactTokens(message.usage!.completionTokens!)} tokens
              </span>
            )}
            {(message.usage?.completionTokens ?? 0) > 0 &&
              message.durationMs !== undefined &&
              message.durationMs >= 250 && (
                <span className="inline-flex items-center gap-1" title="平均输出速度">
                  <Zap className="h-3 w-3 opacity-75" />
                  {(message.usage!.completionTokens! / (message.durationMs / 1000)).toFixed(1)} tok/s
                </span>
              )}
            {!totalSeconds && message.durationMs !== undefined && message.durationMs >= 200 && (
              <span className="inline-flex items-center gap-1" title="总耗时">
                <Clock className="h-3 w-3 opacity-75" />
                {(message.durationMs / 1000).toFixed(1)}s
              </span>
            )}
          </div>
        )}

        {/* Hover action bar (with crisp instant pill tooltips) */}
        {!isStreaming && (
          <div
            className={`flex items-center gap-0.5 pt-0.5 transition-opacity ${
              translationOpen || modelPickerOpen
                ? 'opacity-100'
                : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'
            }`}
          >
            {hasVisibleContent && (
              <Tooltip label={copied ? t.copied : t.copy} position="bottom">
                <button
                  type="button"
                  onClick={handleCopy}
                  className="inline-flex cursor-pointer items-center justify-center rounded-lg p-1.5 transition hover:bg-[var(--bg-hover)]"
                  style={{ color: 'var(--text-muted)' }}
                  aria-label={t.copy}
                >
                  {copied ? (
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </button>
              </Tooltip>
            )}
            {hasVisibleContent && !isMediaOnlyReply && (
              <Tooltip label={translationOpen ? '收起译文' : '翻译'} position="bottom">
                <button
                  type="button"
                  onClick={() => void runTranslate()}
                  className="inline-flex cursor-pointer items-center justify-center rounded-lg p-1.5 transition hover:bg-[var(--bg-hover)]"
                  style={{
                    color: translationOpen ? 'var(--accent)' : 'var(--text-muted)',
                  }}
                  aria-label="翻译"
                >
                  <Languages className="h-3.5 w-3.5" />
                </button>
              </Tooltip>
            )}
            <Tooltip label={t.retry} position="bottom">
              <button
                type="button"
                onClick={() => onRegenerate(conversationId, message.id)}
                className="inline-flex cursor-pointer items-center justify-center rounded-lg p-1.5 transition hover:bg-[var(--bg-hover)]"
                style={{ color: 'var(--text-muted)' }}
                aria-label={t.retry}
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            </Tooltip>
            {availableModels.length > 1 && (
              <div ref={modelPickerRef} className="relative">
                <Tooltip label="换模型重试" position="bottom">
                  <button
                    type="button"
                    onClick={() => setModelPickerOpen((v) => !v)}
                    className="inline-flex cursor-pointer items-center justify-center rounded-lg p-1.5 transition hover:bg-[var(--bg-hover)]"
                    style={{ color: modelPickerOpen ? 'var(--accent)' : 'var(--text-muted)' }}
                    aria-label="换模型重试"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                  </button>
                </Tooltip>
                {modelPickerOpen && (
                  <div
                    className="animate-modal-in absolute bottom-full left-0 z-40 mb-1.5 max-h-60 w-60 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-xl border p-1.5 shadow-xl"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: 'var(--border-strong)',
                    }}
                  >
                    <div className="px-2 py-1 text-[10px] font-medium" style={{ color: 'var(--text-muted)' }}>
                      选择模型重新生成
                    </div>
                    {availableModels.map((opt) => (
                      <button
                        key={`${opt.providerId}:${opt.model}`}
                        type="button"
                        onClick={() => {
                          setModelPickerOpen(false);
                          onRegenerate(conversationId, message.id, {
                            providerId: opt.providerId,
                            model: opt.model,
                          });
                        }}
                        className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition hover:bg-[var(--bg-hover)]"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        <ModelIcon name={opt.model} fallbackName={opt.providerName} size={15} />
                        <span className="truncate">{opt.displayName || opt.model}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            {hasVisibleContent && (
              <Tooltip label="导出此条 Markdown" position="bottom">
                <button
                  type="button"
                  onClick={handleExportSingle}
                  className="inline-flex cursor-pointer items-center justify-center rounded-lg p-1.5 transition hover:bg-[var(--bg-hover)]"
                  style={{ color: 'var(--text-muted)' }}
                  aria-label="导出此条 Markdown"
                >
                  <Download className="h-3.5 w-3.5" />
                </button>
              </Tooltip>
            )}
            {onFork && (
              <Tooltip label="从此消息分叉对话" position="bottom">
                <button
                  type="button"
                  onClick={() => onFork(conversationId, message.id)}
                  className="inline-flex cursor-pointer items-center justify-center rounded-lg p-1.5 transition hover:bg-[var(--bg-hover)]"
                  style={{ color: 'var(--text-muted)' }}
                  aria-label="分叉"
                >
                  <GitBranch className="h-3.5 w-3.5" />
                </button>
              </Tooltip>
            )}
            <Tooltip label={t.delete} position="bottom">
              <button
                type="button"
                onClick={handleDelete}
                className="inline-flex cursor-pointer items-center justify-center rounded-lg p-1.5 transition hover:bg-red-500/10 hover:text-red-500"
                style={{ color: 'var(--text-muted)' }}
                aria-label={t.delete}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </Tooltip>
          </div>
        )}
        {renderTranslationCard(false)}
      </div>
    </div>
  );
});
