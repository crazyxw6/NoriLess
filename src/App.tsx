import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Eraser,
  FolderOpen,
  PanelLeftOpen,
  Search,
  Settings,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import { useChatStore } from './store/useChatStore';
import { Sidebar } from './components/Sidebar';
import { ModelSelector } from './components/ModelSelector';
import { MessageItem } from './components/MessageItem';
import { Composer } from './components/Composer';
import { SettingsModal } from './components/SettingsModal';
import { ChatSettingsModal } from './components/ChatSettingsModal';
import { RedactionLogView } from './components/RedactionLogView';
import { WindowControls } from './components/WindowControls';
import { ConfirmDialogHost, confirmDialog } from './components/ConfirmDialog';
import { ContextMenuHost } from './components/ContextMenu';
import { ACCENT_PALETTES, APP_VERSION, OFFICIAL_GITHUB_REPO } from './lib/defaults';
import { checkGithubUpdate, isTauriRuntime } from './lib/api';
import { matchesShortcut, mergeShortcutSettings } from './lib/shortcuts';
import {
  exportConversationMarkdown,
  safeFilename,
  supportsSaveFilePicker,
} from './lib/export';
import { useI18n } from './lib/i18n';

function useEffectiveTheme(): 'light' | 'dark' {
  const mode = useChatStore((s) => s.settings.theme);
  const accentColor = useChatStore((s) => s.settings.accentColor ?? 'nori');
  const [systemDark, setSystemDark] = useState(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : false,
  );

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const effective = mode === 'system' ? (systemDark ? 'dark' : 'light') : mode;

  useEffect(() => {
    document.documentElement.classList.toggle('dark', effective === 'dark');
    const palette = ACCENT_PALETTES[accentColor] ?? ACCENT_PALETTES.nori;
    const tone = effective === 'dark' ? palette.dark : palette.light;
    document.documentElement.style.setProperty('--accent', tone.accent);
    document.documentElement.style.setProperty('--accent-hover', tone.hover);
    document.documentElement.style.setProperty('--accent-soft', tone.soft);
    if (isTauriRuntime()) {
      void import('@tauri-apps/api/core')
        .then(({ invoke }) => invoke('set_window_theme', { dark: effective === 'dark' }))
        .catch(() => {});
    }
  }, [effective, accentColor]);

  return effective;
}

export default function App() {
  const effectiveTheme = useEffectiveTheme();
  const { t, lang } = useI18n();
  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState(true);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.title = `NoriLess — ${t.appSlogan.replace(/[。.]$/, '')}`;
  }, [lang, t.appSlogan]);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [chatSettingsOpen, setChatSettingsOpen] = useState(false);
  const [exportName, setExportName] = useState('');
  const [includeReasoning, setIncludeReasoning] = useState(true);
  const [toast, setToast] = useState<string | null>(null);
  const [chatSearchOpen, setChatSearchOpen] = useState(false);
  const [chatSearchQuery, setChatSearchQuery] = useState('');
  const [chatSearchIndex, setChatSearchIndex] = useState(0);
  const [visibleCount, setVisibleCount] = useState(60);
  const lastEscAtRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);
  const chatSearchInputRef = useRef<HTMLInputElement>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToast(null);
    }, 3500);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const openExportDialog = () => {
    if (!activeConv) return;
    setExportName(`${safeFilename(activeConv.title)}.md`);
    setIncludeReasoning(true);
    setExportOpen(true);
  };

  const handleConfirmExport = async (pickLocation: boolean) => {
    if (!activeConv) return;
    const res = await exportConversationMarkdown(activeConv, {
      filename: exportName,
      includeReasoning,
      pickLocation,
    });
    if (res.saved) {
      setExportOpen(false);
      showToast(
        res.method === 'picker'
          ? `已导出「${res.filename}」到你选择的位置`
          : `已导出「${res.filename}」到浏览器默认「下载」文件夹`,
      );
    }
  };

  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);

  const activeConv = useChatStore((s) =>
    s.conversations.find((c) => c.id === s.activeConversationId),
  );
  const providers = useChatStore((s) => s.providers);
  const settings = useChatStore((s) => s.settings);
  const activeView = useChatStore((s) => s.activeView);
  const storageError = useChatStore((s) => s.storageError);
  const clearStorageError = useChatStore((s) => s.clearStorageError);
  const fontSize = settings.fontSize;
  const chatWidthClass = settings.chatWidth === 'wide' ? 'max-w-5xl' : 'max-w-3xl';
  const streamingConversationIds = useChatStore((s) => s.streamingConversationIds);
  const streamingThinkingIds = useChatStore((s) => s.streamingThinkingIds);
  const sendMessage = useChatStore((s) => s.sendMessage);
  const regenerateMessage = useChatStore((s) => s.regenerateMessage);
  const editAndResendMessage = useChatStore((s) => s.editAndResendMessage);
  const saveEditedUserMessage = useChatStore((s) => s.saveEditedUserMessage);
  const forkConversationFromMessage = useChatStore((s) => s.forkConversationFromMessage);
  const createConversation = useChatStore((s) => s.createConversation);
  const deleteMessage = useChatStore((s) => s.deleteMessage);
  const stopStreaming = useChatStore((s) => s.stopStreaming);
  const clearConversationMessages = useChatStore((s) => s.clearConversationMessages);
  const setActiveView = useChatStore((s) => s.setActiveView);
  const setSettingsOpen = useChatStore((s) => s.setSettingsOpen);
  const availableUpdate = useChatStore((s) => s.availableUpdate);
  const updateDismissedVersion = useChatStore((s) => s.updateDismissedVersion);
  const setAvailableUpdate = useChatStore((s) => s.setAvailableUpdate);
  const dismissUpdateToast = useChatStore((s) => s.dismissUpdateToast);

  // Silent background update check: 2.5s after launch and every 6 hours while open
  useEffect(() => {
    let cancelled = false;
    const runSilentCheck = async () => {
      const { settings: cur } = useChatStore.getState();
      try {
        const res = await checkGithubUpdate(OFFICIAL_GITHUB_REPO, APP_VERSION, {
          useLocalProxy: cur.useLocalProxy,
          proxy: {
            mode: cur.proxyMode ?? 'system',
            url: cur.proxyUrl ?? '',
            bypass: cur.proxyBypass ?? 'localhost,127.0.0.1,::1',
          },
        });
        if (cancelled) return;
        if (res.status === 'update-available') {
          setAvailableUpdate(res);
        } else if (res.status === 'up-to-date') {
          setAvailableUpdate(null);
        }
      } catch {
        // Stay completely silent on network errors / rate limits
      }
    };
    const initTimer = window.setTimeout(() => {
      void runSilentCheck();
    }, 2500);
    const intervalTimer = window.setInterval(() => {
      void runSilentCheck();
    }, 6 * 60 * 60 * 1000);
    return () => {
      cancelled = true;
      window.clearTimeout(initTimer);
      window.clearInterval(intervalTimer);
    };
  }, [setAvailableUpdate]);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let active = true;
    let unlisten: (() => void) | undefined;
    void (async () => {
      try {
        const { listen } = await import('@tauri-apps/api/event');
        const un = await listen<string>('noriless-tray-action', (event) => {
          if (!active) return;
          if (event.payload === 'new-chat') {
            setActiveView('chat');
            createConversation();
          } else if (event.payload === 'open-settings') {
            setSettingsOpen(true);
          }
        });
        if (active) unlisten = un;
        else un();
      } catch {
        // ignore outside Tauri
      }
    })();
    return () => {
      active = false;
      unlisten?.();
    };
  }, [createConversation, setActiveView, setSettingsOpen]);

  const availableModels = useMemo(() => {
    const list = [];
    for (const p of providers) {
      if (!p.enabled) continue;
      for (const m of p.models) {
        list.push({
          providerId: p.id,
          providerName: p.name,
          protocol: p.protocol,
          model: m,
          displayName: p.modelAliases?.[m]?.trim() || m,
        });
      }
    }
    return list;
  }, [providers]);

  const handleRegenerate = useCallback(
    (convId: string, id: string, override?: { providerId: string; model: string }) => {
      void regenerateMessage(convId, id, override);
    },
    [regenerateMessage],
  );
  const handleEditAndResend = useCallback(
    (convId: string, id: string, content: string) => {
      void editAndResendMessage(convId, id, content);
    },
    [editAndResendMessage],
  );
  const handleSaveEditOnly = useCallback(
    (convId: string, id: string, content: string) => {
      saveEditedUserMessage(convId, id, content);
    },
    [saveEditedUserMessage],
  );
  const handleFork = useCallback(
    (convId: string, id: string) => {
      forkConversationFromMessage(convId, id);
    },
    [forkConversationFromMessage],
  );
  const handleDelete = useCallback(
    (convId: string, id: string) => {
      deleteMessage(convId, id);
    },
    [deleteMessage],
  );

  const isConvStreaming = activeConv
    ? Boolean(streamingConversationIds[activeConv.id])
    : false;

  useEffect(() => {
    const shortcuts = mergeShortcutSettings(settings.shortcuts);
    if (!shortcuts.enabled) return;

    const onGlobalKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const b = shortcuts.bindings;

      if (matchesShortcut(e, b.newChat)) {
        e.preventDefault();
        createConversation();
        return;
      }
      if (matchesShortcut(e, b.toggleSidebar)) {
        e.preventDefault();
        if (window.innerWidth < 768) {
          setMobileSidebarOpen((v) => !v);
        } else {
          setDesktopSidebarOpen((v) => !v);
        }
        return;
      }
      if (matchesShortcut(e, b.openSettings)) {
        e.preventDefault();
        setSettingsOpen(true);
        return;
      }
      if (matchesShortcut(e, b.searchChats)) {
        e.preventDefault();
        setDesktopSidebarOpen(true);
        setMobileSidebarOpen(window.innerWidth < 768);
        window.setTimeout(() => {
          document.getElementById('noriless-sidebar-search')?.focus();
        }, 60);
        return;
      }
      if (
        matchesShortcut(e, b.searchInChat) &&
        activeView === 'chat' &&
        activeConv &&
        activeConv.messages.length > 0
      ) {
        e.preventDefault();
        setChatSearchOpen(true);
        window.setTimeout(() => chatSearchInputRef.current?.focus(), 30);
        return;
      }

      // Double-Esc to stop streaming (prevents accidental single-Esc stop)
      if (
        b.doubleEscStop &&
        e.key === 'Escape' &&
        !exportOpen &&
        !chatSettingsOpen &&
        !useChatStore.getState().settingsOpen &&
        isConvStreaming
      ) {
        const now = Date.now();
        if (now - lastEscAtRef.current < 800) {
          lastEscAtRef.current = 0;
          stopStreaming(activeConv?.id);
          showToast('已停止生成');
        } else {
          lastEscAtRef.current = now;
          showToast('再按一次 Esc 停止生成');
        }
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, [
    settings.shortcuts,
    createConversation,
    setSettingsOpen,
    activeView,
    activeConv,
    exportOpen,
    chatSettingsOpen,
    isConvStreaming,
    stopStreaming,
    showToast,
  ]);

  const hasEnabledProvider = providers.some((p) => p.enabled && p.models.length > 0);

  const fontClass =
    fontSize === 'sm' ? 'text-[14px]' : fontSize === 'lg' ? 'text-[16px]' : 'text-[15px]';

  const scrollToBottom = (behavior: ScrollBehavior = 'auto') => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
    stickToBottomRef.current = true;
    setShowScrollBottom((prev) => (prev ? false : prev));
  };

  useEffect(() => {
    if (stickToBottomRef.current) {
      scrollToBottom('auto');
    }
  }, [activeConv?.id, activeConv?.messages.length, activeConv?.messages[activeConv.messages.length - 1]?.content, activeConv?.messages[activeConv.messages.length - 1]?.reasoning]);

  useEffect(() => {
    stickToBottomRef.current = true;
    setVisibleCount(60);
    setChatSearchOpen(false);
    setChatSearchQuery('');
    setChatSearchIndex(0);
    scrollToBottom('auto');
  }, [activeConv?.id]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const atBottom = distance < 100;
    stickToBottomRef.current = atBottom;
    setShowScrollBottom(!atBottom && el.scrollHeight > el.clientHeight + 200);
  };

  const messages = activeConv?.messages ?? [];
  const hiddenCount = Math.max(0, messages.length - visibleCount);
  const visibleMessages = hiddenCount > 0 ? messages.slice(hiddenCount) : messages;

  const searchMatches = useMemo(() => {
    const q = chatSearchQuery.trim().toLowerCase();
    if (!q) return [] as string[];
    return messages
      .filter(
        (m) =>
          m.content.toLowerCase().includes(q) ||
          (m.reasoning && m.reasoning.toLowerCase().includes(q)),
      )
      .map((m) => m.id);
  }, [messages, chatSearchQuery]);

  const activeMatchId =
    searchMatches.length > 0
      ? searchMatches[((chatSearchIndex % searchMatches.length) + searchMatches.length) % searchMatches.length]
      : null;

  const jumpToMessage = useCallback(
    (msgId: string) => {
      const idx = messages.findIndex((m) => m.id === msgId);
      if (idx === -1) return;
      const needed = messages.length - idx + 5;
      if (needed > visibleCount) {
        setVisibleCount(needed);
      }
      stickToBottomRef.current = false;
      window.setTimeout(() => {
        document.getElementById(`msg-${msgId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 40);
    },
    [messages, visibleCount],
  );

  useEffect(() => {
    if (activeMatchId) {
      jumpToMessage(activeMatchId);
    }
  }, [activeMatchId]);

  const userTurns = useMemo(
    () => messages.filter((m) => m.role === 'user'),
    [messages],
  );

  return (
    <div
      className="flex h-full w-full overflow-hidden"
      style={{ backgroundColor: 'var(--bg-app)', color: 'var(--text-primary)' }}
    >
      <Sidebar
        desktopOpen={desktopSidebarOpen}
        mobileOpen={mobileSidebarOpen}
        onCloseMobile={() => setMobileSidebarOpen(false)}
        onCollapseDesktop={() => setDesktopSidebarOpen(false)}
        effectiveTheme={effectiveTheme}
      />

      <main className="relative flex min-w-0 flex-1 flex-col">
        {activeView === 'redaction' ? (
          <RedactionLogView />
        ) : (
        <>
        {/* Top bar (draggable in frameless desktop mode) */}
        <header
          className="flex h-14 shrink-0 items-center justify-between gap-3 border-b px-3 sm:px-4"
          style={{
            backgroundColor: 'var(--bg-app)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (window.innerWidth < 768) {
                  setMobileSidebarOpen(true);
                } else {
                  setDesktopSidebarOpen((v) => !v);
                }
              }}
              className={`shrink-0 cursor-pointer rounded-lg p-1.5 transition hover:bg-[var(--bg-hover)] ${
                desktopSidebarOpen ? 'md:hidden' : ''
              }`}
              style={{ color: 'var(--text-secondary)' }}
              title={t.expandSidebar}
            >
              <PanelLeftOpen className="h-4 w-4" />
            </button>
            <h1 data-tauri-drag-region className="truncate text-sm font-medium select-none">
              {activeConv?.title || t.newChat}
            </h1>
            <div data-tauri-drag-region className="h-14 min-w-2 flex-1" />
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {activeConv && messages.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setChatSearchOpen((v) => !v);
                    window.setTimeout(() => chatSearchInputRef.current?.focus(), 30);
                  }}
                  className="cursor-pointer rounded-lg p-1.5 transition hover:bg-[var(--bg-hover)]"
                  style={{
                    color: chatSearchOpen ? 'var(--accent)' : 'var(--text-secondary)',
                    backgroundColor: chatSearchOpen ? 'var(--accent-soft)' : 'transparent',
                  }}
                  title="搜索当前对话 (Ctrl+F)"
                >
                  <Search className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setChatSettingsOpen(true)}
                  className="relative cursor-pointer rounded-lg p-1.5 transition hover:bg-[var(--bg-hover)]"
                  style={{
                    color: activeConv.overrides ? 'var(--accent)' : 'var(--text-secondary)',
                    backgroundColor: activeConv.overrides ? 'var(--accent-soft)' : 'transparent',
                  }}
                  title="当前对话设置（指令 / 温度 / 上下文）"
                >
                  <SlidersHorizontal className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={openExportDialog}
                  className="cursor-pointer rounded-lg p-1.5 transition hover:bg-[var(--bg-hover)]"
                  style={{ color: 'var(--text-secondary)' }}
                  title={t.exportMarkdown}
                >
                  <Download className="h-4 w-4" />
                </button>
                <span
                  aria-hidden="true"
                  className="mx-0.5 h-4 w-px shrink-0"
                  style={{ backgroundColor: 'var(--border-subtle)' }}
                />
                <button
                  type="button"
                  onClick={() => {
                    void (async () => {
                      const ok = await confirmDialog({
                        title: t.clearMessages,
                        message: t.confirmClearMessages,
                        confirmText: t.clearMessages,
                        cancelText: t.cancel,
                        danger: true,
                      });
                      if (ok) clearConversationMessages(activeConv.id);
                    })();
                  }}
                  className="cursor-pointer rounded-lg p-1.5 transition hover:bg-[var(--bg-hover)]"
                  style={{ color: 'var(--text-secondary)' }}
                  title={t.clearMessages}
                >
                  <Eraser className="h-4 w-4" />
                </button>
              </>
            )}
            <ModelSelector />
            <WindowControls />
          </div>
        </header>

        {/* Storage quota warning banner */}
        {storageError && (
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-700 dark:text-amber-300">
            <span className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{storageError}</span>
            </span>
            <button
              type="button"
              onClick={clearStorageError}
              className="cursor-pointer rounded p-0.5 hover:bg-amber-500/20"
              aria-label="关闭提示"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* In-conversation search bar */}
        {chatSearchOpen && activeConv && (
          <div
            className="flex shrink-0 items-center justify-center gap-2 border-b px-4 py-2 text-xs"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <Search className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
            <input
              ref={chatSearchInputRef}
              type="text"
              value={chatSearchQuery}
              onChange={(e) => {
                setChatSearchQuery(e.target.value);
                setChatSearchIndex(0);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && searchMatches.length > 0) {
                  setChatSearchIndex((prev) =>
                    e.shiftKey ? prev - 1 : prev + 1,
                  );
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setChatSearchOpen(false);
                  setChatSearchQuery('');
                }
              }}
              placeholder="搜索当前对话中的关键词..."
              className="w-56 max-w-[45vw] bg-transparent text-xs outline-none"
              style={{ color: 'var(--text-primary)' }}
            />
            {chatSearchQuery.trim() && (
              <span className="shrink-0 font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {searchMatches.length === 0
                  ? '0 条'
                  : `${((chatSearchIndex % searchMatches.length) + searchMatches.length) % searchMatches.length + 1}/${searchMatches.length}`}
              </span>
            )}
            <button
              type="button"
              disabled={searchMatches.length === 0}
              onClick={() => setChatSearchIndex((prev) => prev - 1)}
              className="cursor-pointer rounded p-1 transition hover:bg-[var(--bg-hover)] disabled:opacity-35"
              title="上一条"
            >
              <ChevronUp className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={searchMatches.length === 0}
              onClick={() => setChatSearchIndex((prev) => prev + 1)}
              className="cursor-pointer rounded p-1 transition hover:bg-[var(--bg-hover)] disabled:opacity-35"
              title="下一条"
            >
              <ChevronDown className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setChatSearchOpen(false);
                setChatSearchQuery('');
              }}
              className="cursor-pointer rounded p-1 transition hover:bg-[var(--bg-hover)]"
              title="关闭搜索"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Scrollable chat area */}
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          className={`flex-1 overflow-y-auto ${fontClass}`}
        >
          {messages.length === 0 ? (
            <div className="mx-auto flex min-h-full max-w-2xl flex-col items-center justify-center px-6 py-8 text-center">
              <img
                src="/noriless-logo.png"
                alt="NoriLess"
                className="mb-4 h-20 w-20 rounded-[22%] object-cover shadow-xl ring-1 ring-black/10 dark:ring-white/12"
              />

              <h2 className="text-xl font-semibold tracking-tight">
                NoriLess
              </h2>
              <p
                className="mt-2 max-w-lg text-sm leading-relaxed"
                style={{ color: 'var(--text-secondary)' }}
              >
                {t.welcomeSubtitle}
              </p>

              {!hasEnabledProvider && (
                <button
                  type="button"
                  onClick={() => setSettingsOpen(true, 'providers')}
                  className="mt-5 inline-flex cursor-pointer items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium text-white shadow-sm transition hover:opacity-90"
                  style={{ backgroundColor: 'var(--accent)' }}
                >
                  <Settings className="h-4 w-4" />
                  <span>{t.setupApiKeyCta}</span>
                </button>
              )}

              <div className="mt-8 grid w-full grid-cols-1 gap-2.5 sm:grid-cols-2">
                {[
                  { title: t.qp1Title, prompt: t.qp1Prompt },
                  { title: t.qp2Title, prompt: t.qp2Prompt },
                  { title: t.qp3Title, prompt: t.qp3Prompt },
                  { title: t.qp4Title, prompt: t.qp4Prompt },
                ].map((item) => (
                  <button
                    key={item.title}
                    type="button"
                    onClick={() => void sendMessage(item.prompt)}
                    className="noriless-prompt-card cursor-pointer rounded-2xl border p-3.5 text-left"
                  >
                    <div className="text-[12.5px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                      {item.title}
                    </div>
                    <div
                      className="mt-1 line-clamp-2 text-xs leading-relaxed"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {item.prompt}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className={`mx-auto w-full ${chatWidthClass} space-y-6 px-4 py-6`}>
              {hiddenCount > 0 && (
                <div className="flex justify-center pb-1">
                  <button
                    type="button"
                    onClick={() => setVisibleCount((prev) => prev + 60)}
                    className="cursor-pointer rounded-full border px-4 py-1.5 text-xs transition hover:bg-[var(--bg-hover)]"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: 'var(--border-strong)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    加载更早的 {Math.min(60, hiddenCount)} 条消息（共 {hiddenCount} 条未显示）
                  </button>
                </div>
              )}
              {visibleMessages.map((msg, idx) => (
                <MessageItem
                  key={msg.id}
                  conversationId={activeConv!.id}
                  message={msg}
                  isStreaming={isConvStreaming && idx === visibleMessages.length - 1 && msg.role === 'assistant'}
                  isThinking={Boolean(streamingThinkingIds[msg.id])}
                  expandReasoningByDefault={settings.expandReasoningByDefault}
                  showMessageMeta={settings.showMessageMeta}
                  codeWrap={settings.codeWrap}
                  preserveLineBreaks={settings.preserveLineBreaks ?? true}
                  isSearchMatch={searchMatches.includes(msg.id)}
                  isActiveSearchMatch={activeMatchId === msg.id}
                  availableModels={availableModels}
                  onRegenerate={handleRegenerate}
                  onEditAndResend={handleEditAndResend}
                  onSaveEditOnly={handleSaveEditOnly}
                  onFork={handleFork}
                  onDelete={handleDelete}
                />
              ))}
            </div>
          )}
        </div>

        {/* Minimalist right-edge quick-jump strip for long conversations */}
        {userTurns.length >= 6 && (
          <nav
            aria-label="对话快速跳转"
            className="absolute top-1/2 right-2 z-10 hidden -translate-y-1/2 flex-col items-end gap-1.5 lg:flex"
          >
            {userTurns.slice(-18).map((u, idx) => (
              <button
                key={u.id}
                type="button"
                onClick={() => jumpToMessage(u.id)}
                title={`#${idx + 1}：${(u.content || '[附件]').slice(0, 42)}`}
                className="h-1.5 w-2.5 cursor-pointer rounded-full opacity-35 transition-all hover:w-5 hover:opacity-100"
                style={{ backgroundColor: 'var(--accent)' }}
              />
            ))}
          </nav>
        )}

        {/* Scroll-to-bottom button */}
        {showScrollBottom && (
          <button
            type="button"
            onClick={() => scrollToBottom('smooth')}
            className="absolute right-6 bottom-28 z-20 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border shadow-md transition hover:scale-105"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-strong)',
              color: 'var(--text-secondary)',
            }}
            title={t.scrollToBottom}
          >
            <ArrowDown className="h-4 w-4" />
          </button>
        )}

        <Composer />
        </>
        )}
      </main>

      <SettingsModal />
      <ConfirmDialogHost />
      <ContextMenuHost />

      {/* Per-conversation settings modal */}
      {chatSettingsOpen && activeConv && (
        <ChatSettingsModal
          conversation={activeConv}
          onClose={() => setChatSettingsOpen(false)}
        />
      )}

      {/* Export confirmation & save-location dialog */}
      {exportOpen && activeConv && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
          onClick={() => setExportOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="导出对话"
            className="animate-modal-in w-full max-w-md rounded-2xl border p-5 shadow-2xl"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-strong)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Download className="h-4 w-4" style={{ color: 'var(--accent)' }} />
                <h3 className="text-sm font-semibold">导出当前对话</h3>
              </div>
              <button
                type="button"
                onClick={() => setExportOpen(false)}
                className="cursor-pointer rounded-lg p-1 transition hover:bg-[var(--bg-hover)]"
                style={{ color: 'var(--text-muted)' }}
                aria-label="关闭"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-xs">
              <div>
                <label className="mb-1 block" style={{ color: 'var(--text-secondary)' }}>
                  文件名（Markdown 格式，共 {activeConv.messages.length} 条消息）
                </label>
                <input
                  type="text"
                  value={exportName}
                  onChange={(e) => setExportName(e.target.value)}
                  className="w-full rounded-xl border px-3 py-2 font-mono text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--bg-app)',
                    borderColor: 'var(--border-strong)',
                    color: 'var(--text-primary)',
                  }}
                />
              </div>

              <label
                className="flex cursor-pointer items-center justify-between rounded-xl border px-3 py-2.5"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <span>同时导出模型思考过程</span>
                <input
                  type="checkbox"
                  checked={includeReasoning}
                  onChange={(e) => setIncludeReasoning(e.target.checked)}
                  className="h-4 w-4 accent-[var(--accent)]"
                />
              </label>

              <div
                className="rounded-xl px-3 py-2.5 text-[11px] leading-relaxed"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  color: 'var(--text-secondary)',
                }}
              >
                <div>
                  <strong>保存位置说明：</strong>
                  点击「直接下载」会保存到浏览器默认的<strong>「下载」文件夹</strong>
                  （通常是 <code>C:\Users\你的用户名\Downloads</code>）
                  {supportsSaveFilePicker() ? '；也可以点击「选择保存位置…」自定义目录。' : '。'}
                </div>
              </div>
            </div>

            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setExportOpen(false)}
                className="cursor-pointer rounded-xl px-3 py-2 text-xs transition hover:bg-[var(--bg-hover)]"
                style={{ color: 'var(--text-secondary)' }}
              >
                取消
              </button>
              {supportsSaveFilePicker() && (
                <button
                  type="button"
                  onClick={() => void handleConfirmExport(true)}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-medium transition hover:bg-[var(--bg-hover)]"
                  style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  <span>选择保存位置…</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleConfirmExport(false)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium text-white transition hover:opacity-90"
                style={{ backgroundColor: 'var(--accent)' }}
              >
                <Download className="h-3.5 w-3.5" />
                <span>直接下载</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Subtle floating update notice (only shown when a newer release is found) */}
      {availableUpdate?.status === 'update-available' &&
        availableUpdate.latestVersion &&
        updateDismissedVersion !== availableUpdate.latestVersion && (
          <div
            className="animate-modal-in fixed top-14 right-5 z-40 flex items-center gap-3 rounded-2xl border px-3.5 py-2.5 text-xs shadow-lg"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-strong)',
              color: 'var(--text-primary)',
            }}
          >
            <span
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              <Sparkles className="h-3.5 w-3.5" />
            </span>
            <div className="min-w-0">
              <div className="font-medium">发现新版本 {availableUpdate.latestVersion}</div>
              <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                当前 v{APP_VERSION}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSettingsOpen(true, 'about')}
              className="shrink-0 cursor-pointer rounded-lg px-2.5 py-1.5 text-[11px] font-medium text-white transition hover:opacity-90"
              style={{ backgroundColor: 'var(--accent)' }}
            >
              立即更新
            </button>
            <button
              type="button"
              onClick={dismissUpdateToast}
              className="shrink-0 cursor-pointer rounded-lg p-1 transition hover:bg-[var(--bg-hover)]"
              style={{ color: 'var(--text-muted)' }}
              aria-label="暂不提醒"
              title="本次暂不提醒"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

      {/* Subtle status toast */}
      {toast && (
        <div
          className="animate-modal-in fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full border px-4 py-2 text-xs shadow-lg"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-strong)',
            color: 'var(--text-primary)',
          }}
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
}
