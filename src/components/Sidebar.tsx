import { useMemo, useState } from 'react';
import {
  Bot,
  MessageSquare,
  Moon,
  PanelLeftClose,
  Pencil,
  Pin,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Sun,
  Trash2,
  Check,
  X,
} from 'lucide-react';
import { useChatStore } from '../store/useChatStore';
import { useI18n } from '../lib/i18n';
import { confirmDialog } from './ConfirmDialog';
import { isImeComposing } from '../lib/ime';

interface SidebarProps {
  desktopOpen: boolean;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onCollapseDesktop: () => void;
  effectiveTheme: 'light' | 'dark';
}

export function Sidebar({
  desktopOpen,
  mobileOpen,
  onCloseMobile,
  onCollapseDesktop,
  effectiveTheme,
}: SidebarProps) {
  const [search, setSearch] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const { t } = useI18n();

  const conversations = useChatStore((s) => s.conversations);
  const activeConversationId = useChatStore((s) => s.activeConversationId);
  const createConversation = useChatStore((s) => s.createConversation);
  const setActiveConversation = useChatStore((s) => s.setActiveConversation);
  const renameConversation = useChatStore((s) => s.renameConversation);
  const togglePinConversation = useChatStore((s) => s.togglePinConversation);
  const deleteConversation = useChatStore((s) => s.deleteConversation);
  const setSettingsOpen = useChatStore((s) => s.setSettingsOpen);
  const activeView = useChatStore((s) => s.activeView);
  const setActiveView = useChatStore((s) => s.setActiveView);
  const redactionLogs = useChatStore((s) => s.redactionLogs);
  const updateSettings = useChatStore((s) => s.updateSettings);
  const streamingIds = useChatStore((s) => s.streamingConversationIds);
  const availableUpdate = useChatStore((s) => s.availableUpdate);
  const hasUpdate = availableUpdate?.status === 'update-available';

  const totalRedactedHits = useMemo(
    () => redactionLogs.reduce((sum, l) => sum + l.totalHits, 0),
    [redactionLogs],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q
      ? conversations.filter(
          (c) =>
            c.title.toLowerCase().includes(q) ||
            c.messages.some((m) => m.content.toLowerCase().includes(q)),
        )
      : conversations;
    return [...list].sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
      return b.updatedAt - a.updatedAt;
    });
  }, [conversations, search]);

  const startRename = (id: string, title: string) => {
    setEditingId(id);
    setEditingTitle(title);
  };

  const commitRename = () => {
    if (editingId && editingTitle.trim()) {
      renameConversation(editingId, editingTitle);
    }
    setEditingId(null);
  };

  const handleToggleTheme = () => {
    updateSettings({ theme: effectiveTheme === 'dark' ? 'light' : 'dark' });
  };

  const handleNewChat = () => {
    createConversation();
    onCloseMobile();
  };

  return (
    <>
      {/* Mobile backdrop */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/40 md:hidden"
          onClick={onCloseMobile}
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-[272px] shrink-0 flex-col border-r transition-transform duration-200 md:static md:translate-x-0 ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        } ${desktopOpen ? 'md:flex' : 'md:hidden'}`}
        style={{
          backgroundColor: 'var(--bg-sidebar)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        {/* Brand header (draggable in frameless desktop mode) */}
        <div className="flex h-14 shrink-0 items-center justify-between px-3.5">
          <div data-tauri-drag-region className="flex flex-1 items-center gap-2.5 select-none">
            <img
              src="/noriless-logo.png"
              alt="NoriLess"
              className="h-8 w-8 shrink-0 rounded-[9px] object-cover ring-1 ring-black/10 dark:ring-white/12"
            />
            <span className="text-sm font-semibold tracking-tight">NoriLess</span>
          </div>
          <button
            type="button"
            onClick={() => {
              onCollapseDesktop();
              onCloseMobile();
            }}
            className="shrink-0 cursor-pointer rounded-lg p-1.5 transition hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-muted)' }}
            title={t.collapseSidebar}
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
        </div>

        {/* New chat button */}
        <div className="px-3 pb-2.5">
          <button
            type="button"
            onClick={handleNewChat}
            className="flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl border px-3 py-2 text-[13px] font-medium transition hover:bg-[var(--bg-elevated)]"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-strong)',
              boxShadow: 'var(--shadow-card)',
              color: 'var(--text-primary)',
            }}
          >
            <Plus className="h-4 w-4" style={{ color: 'var(--accent)' }} />
            <span>{t.newChat}</span>
          </button>
        </div>

        {/* Search input */}
        <div className="px-3 pb-2">
          <div
            className="flex items-center gap-2 rounded-xl px-2.5 py-1.5"
            style={{ backgroundColor: 'var(--bg-elevated)' }}
          >
            <Search className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
            <input
              id="noriless-sidebar-search"
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t.searchChats}
              className="w-full bg-transparent text-xs outline-none"
              style={{ color: 'var(--text-primary)' }}
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="cursor-pointer"
                style={{ color: 'var(--text-muted)' }}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Conversation list */}
        <div className="flex-1 overflow-y-auto px-2 py-1">
          {filtered.length === 0 ? (
            <div
              className="px-3 py-10 text-center text-xs"
              style={{ color: 'var(--text-muted)' }}
            >
              {search ? t.noMatchingChats : t.noChatsYet}
            </div>
          ) : (
            <div className="space-y-0.5">
              {filtered.map((conv) => {
                const isActive = conv.id === activeConversationId;
                const isStreaming = Boolean(streamingIds[conv.id]);
                const isEditing = editingId === conv.id;

                return (
                  <div
                    key={conv.id}
                    className="group relative flex items-center gap-2 rounded-xl px-2.5 py-2 text-sm transition"
                    style={{
                      backgroundColor: isActive ? 'var(--bg-active)' : 'transparent',
                      color: isActive ? 'var(--text-primary)' : 'var(--text-secondary)',
                    }}
                    onClick={() => {
                      if (!isEditing) {
                        setActiveConversation(conv.id);
                        onCloseMobile();
                      }
                    }}
                  >
                    {isEditing ? (
                      <div
                        className="flex flex-1 items-center gap-1"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="text"
                          value={editingTitle}
                          onChange={(e) => setEditingTitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (isImeComposing(e)) return;
                            if (e.key === 'Enter') commitRename();
                            if (e.key === 'Escape') setEditingId(null);
                          }}
                          autoFocus
                          className="w-full rounded-md border px-1.5 py-0.5 text-xs outline-none"
                          style={{
                            backgroundColor: 'var(--bg-surface)',
                            borderColor: 'var(--accent)',
                            color: 'var(--text-primary)',
                          }}
                        />
                        <button
                          type="button"
                          onClick={commitRename}
                          className="cursor-pointer rounded p-1 hover:bg-[var(--bg-hover)]"
                        >
                          <Check className="h-3.5 w-3.5 text-emerald-500" />
                        </button>
                      </div>
                    ) : (
                      <>
                        {conv.pinned ? (
                          <Pin
                            className="h-3.5 w-3.5 shrink-0"
                            style={{ color: 'var(--accent)' }}
                          />
                        ) : (
                          <MessageSquare
                            className={`h-3.5 w-3.5 shrink-0 ${isStreaming ? 'animate-pulse' : ''}`}
                            style={{
                              color: isStreaming ? 'var(--accent)' : 'var(--text-muted)',
                            }}
                          />
                        )}
                        <span className="flex-1 cursor-pointer truncate text-[13px]">
                          {conv.title}
                        </span>
                        <div
                          className="hidden shrink-0 items-center gap-0.5 group-hover:flex group-focus-within:flex"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => togglePinConversation(conv.id)}
                            className="cursor-pointer rounded p-1 transition hover:bg-[var(--bg-hover)]"
                            style={{
                              color: conv.pinned ? 'var(--accent)' : 'var(--text-muted)',
                            }}
                            title={conv.pinned ? t.unpin : t.pin}
                          >
                            <Pin className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => startRename(conv.id, conv.title)}
                            className="cursor-pointer rounded p-1 transition hover:bg-[var(--bg-hover)]"
                            style={{ color: 'var(--text-muted)' }}
                            title={t.rename}
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (conv.messages.length === 0) {
                                deleteConversation(conv.id);
                                return;
                              }
                              void (async () => {
                                const ok = await confirmDialog({
                                  title: t.delete,
                                  message: `确定删除对话「${conv.title || t.newChat}」（共 ${conv.messages.length} 条消息）吗？删除后无法恢复。`,
                                  confirmText: t.delete,
                                  cancelText: t.cancel,
                                  danger: true,
                                });
                                if (ok) deleteConversation(conv.id);
                              })();
                            }}
                            className="cursor-pointer rounded p-1 transition hover:bg-red-500/10 hover:text-red-500"
                            style={{ color: 'var(--text-muted)' }}
                            title={t.delete}
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer quick actions */}
        <div
          className="shrink-0 space-y-1 border-t p-2.5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <button
            type="button"
            onClick={() => {
              setActiveView(activeView === 'redaction' ? 'chat' : 'redaction');
              onCloseMobile();
            }}
            className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs font-medium transition hover:bg-[var(--bg-hover)]"
            style={{
              backgroundColor: activeView === 'redaction' ? 'var(--accent-soft)' : 'transparent',
              color: activeView === 'redaction' ? 'var(--accent)' : 'var(--text-secondary)',
            }}
          >
            <span className="flex items-center gap-2.5">
              <ShieldCheck className="h-4 w-4" />
              <span>{t.redactionLog}</span>
            </span>
            {totalRedactedHits > 0 && (
              <span
                className="rounded-full px-1.5 py-0.5 font-mono text-[10px]"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  color: 'var(--text-muted)',
                }}
              >
                {totalRedactedHits}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setSettingsOpen(true, 'assistants')}
            className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs font-medium transition hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-secondary)' }}
          >
            <Bot className="h-4 w-4" />
            <span>{t.assistantPresets}</span>
          </button>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setSettingsOpen(true, hasUpdate ? 'about' : 'providers')}
              className="flex flex-1 cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs font-medium transition hover:bg-[var(--bg-hover)]"
              style={{ color: 'var(--text-secondary)' }}
              title={
                hasUpdate
                  ? `发现新版本 ${availableUpdate?.latestVersion}，点击查看更新`
                  : t.settingsAndModels
              }
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <span className="relative flex shrink-0">
                  <Settings className="h-4 w-4" />
                  {hasUpdate && (
                    <span
                      className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full"
                      style={{
                        backgroundColor: 'var(--accent)',
                        boxShadow: '0 0 0 2px var(--bg-sidebar)',
                      }}
                    />
                  )}
                </span>
                <span className="truncate">{t.settingsAndModels}</span>
              </span>
              {hasUpdate && (
                <span
                  className="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium"
                  style={{
                    backgroundColor: 'var(--accent-soft)',
                    color: 'var(--accent)',
                  }}
                >
                  新版本
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={handleToggleTheme}
              className="cursor-pointer rounded-xl p-2 transition hover:bg-[var(--bg-hover)]"
              style={{ color: 'var(--text-secondary)' }}
              title={effectiveTheme === 'dark' ? t.switchToLight : t.switchToDark}
            >
              {effectiveTheme === 'dark' ? (
                <Sun className="h-4 w-4" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}
