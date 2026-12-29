import { useMemo, useState } from 'react';
import { Bot, Check, Globe, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useChatStore } from '../store/useChatStore';
import { DEFAULT_MEMORY_SETTINGS } from '../lib/memory';
import { confirmDialog } from './ConfirmDialog';
import { Select } from './Select';
import type { MemoryItem, MemoryScope } from '../types';

export function MemoryTab() {
  const memories = useChatStore((s) => s.memories);
  const assistants = useChatStore((s) => s.assistants);
  const settings = useChatStore((s) => s.settings);
  const updateSettings = useChatStore((s) => s.updateSettings);
  const addMemory = useChatStore((s) => s.addMemory);
  const updateMemory = useChatStore((s) => s.updateMemory);
  const deleteMemory = useChatStore((s) => s.deleteMemory);
  const clearMemories = useChatStore((s) => s.clearMemories);

  const memCfg = { ...DEFAULT_MEMORY_SETTINGS, ...(settings.memory ?? {}) };
  const [filterScope, setFilterScope] = useState<'all' | MemoryScope>('all');
  const [draftContent, setDraftContent] = useState('');
  const [draftScope, setDraftScope] = useState<MemoryScope>('global');
  const [draftAssistantId, setDraftAssistantId] = useState(
    settings.activeAssistantId || assistants[0]?.id || 'general',
  );
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');

  const assistantNameMap = useMemo(
    () => new Map(assistants.map((a) => [a.id, a.name])),
    [assistants],
  );

  const filtered = useMemo(() => {
    if (filterScope === 'all') return memories;
    return memories.filter((m) => m.scope === filterScope);
  }, [memories, filterScope]);

  const globalCount = useMemo(
    () => memories.filter((m) => m.scope === 'global').length,
    [memories],
  );
  const assistantCount = useMemo(
    () => memories.filter((m) => m.scope === 'assistant').length,
    [memories],
  );

  const handleAdd = () => {
    const trimmed = draftContent.trim();
    if (!trimmed) return;
    addMemory(trimmed, draftScope, draftScope === 'assistant' ? draftAssistantId : undefined);
    setDraftContent('');
  };

  const startEdit = (item: MemoryItem) => {
    setEditingId(item.id);
    setEditingText(item.content);
  };

  const saveEdit = () => {
    if (!editingId) return;
    const trimmed = editingText.trim();
    if (!trimmed) return;
    updateMemory(editingId, { content: trimmed });
    setEditingId(null);
    setEditingText('');
  };

  const handleDelete = (item: MemoryItem) => {
    void (async () => {
      const ok = await confirmDialog({
        title: '删除记忆',
        message: '确定删除这条本地记忆吗？删除后无法恢复。',
        confirmText: '删除',
        cancelText: '取消',
        danger: true,
      });
      if (ok) deleteMemory(item.id);
    })();
  };

  const handleClearFiltered = () => {
    void (async () => {
      const label =
        filterScope === 'global'
          ? '全局记忆'
          : filterScope === 'assistant'
            ? '助手专属记忆'
            : '全部记忆';
      const ok = await confirmDialog({
        title: `清空${label}`,
        message: `确定清空${label}吗？清空后无法恢复。`,
        confirmText: '清空',
        cancelText: '取消',
        danger: true,
      });
      if (ok) clearMemories(filterScope === 'all' ? undefined : filterScope);
    })();
  };

  return (
    <div className="max-w-2xl space-y-5">
      {/* Toggles */}
      <section
        className="divide-y rounded-2xl border"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div
          className="flex items-center justify-between gap-3 px-4 py-3"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-sm font-medium">
              <Globe className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
              <span>全局记忆</span>
            </div>
            <p className="mt-0.5 text-xs" style={{ color: 'var(--text-muted)' }}>
              所有对话共享的长期偏好（如称呼、语言习惯、工作背景）
            </p>
          </div>
          <label className="relative inline-flex shrink-0 cursor-pointer items-center">
            <input
              type="checkbox"
              className="peer sr-only"
              checked={memCfg.globalEnabled}
              onChange={(e) =>
                updateSettings({
                  memory: { ...memCfg, globalEnabled: e.target.checked },
                })
              }
            />
            <span className="h-5 w-9 rounded-full bg-zinc-400/40 transition peer-checked:bg-[var(--accent)]" />
            <span className="absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white shadow transition peer-checked:translate-x-4" />
          </label>
        </div>

        <div
          className="flex items-center justify-between gap-3 px-4 py-3"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-sm font-medium">
              <Bot className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
              <span>助手专属记忆</span>
            </div>
            <p className="mt-0.5 text-xs" style={{ color: 'var(--text-muted)' }}>
              仅在使用对应助手预设时生效，避免不同角色记忆串台
            </p>
          </div>
          <label className="relative inline-flex shrink-0 cursor-pointer items-center">
            <input
              type="checkbox"
              className="peer sr-only"
              checked={memCfg.assistantEnabled}
              onChange={(e) =>
                updateSettings({
                  memory: { ...memCfg, assistantEnabled: e.target.checked },
                })
              }
            />
            <span className="h-5 w-9 rounded-full bg-zinc-400/40 transition peer-checked:bg-[var(--accent)]" />
            <span className="absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white shadow transition peer-checked:translate-x-4" />
          </label>
        </div>
      </section>

      {/* Add new memory */}
      <section
        className="space-y-3 rounded-2xl border p-4"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
            添加一条本地记忆
          </div>
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-lg border p-0.5" style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)' }}>
              {(['global', 'assistant'] as MemoryScope[]).map((sc) => {
                const active = draftScope === sc;
                return (
                  <button
                    key={sc}
                    type="button"
                    onClick={() => setDraftScope(sc)}
                    className="cursor-pointer rounded-md px-2.5 py-1 text-[11px] font-medium transition"
                    style={{
                      backgroundColor: active ? 'var(--accent-soft)' : 'transparent',
                      color: active ? 'var(--accent)' : 'var(--text-muted)',
                    }}
                  >
                    {sc === 'global' ? '全局' : '助手专属'}
                  </button>
                );
              })}
            </div>
            {draftScope === 'assistant' && assistants.length > 0 && (
              <div className="min-w-[130px]">
                <Select<string>
                  size="sm"
                  ariaLabel="选择记忆所属助手"
                  value={draftAssistantId}
                  onChange={setDraftAssistantId}
                  options={assistants.map((a) => ({ value: a.id, label: a.name }))}
                />
              </div>
            )}
          </div>
        </div>

        <textarea
          value={draftContent}
          onChange={(e) => setDraftContent(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
              e.preventDefault();
              handleAdd();
            }
          }}
          rows={2}
          placeholder="例如：回答尽量简洁，优先使用简体中文；解释技术问题时用零基础比喻。"
          className="w-full resize-none rounded-xl border px-3 py-2 text-xs leading-relaxed outline-none focus:border-[var(--accent)]"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-strong)',
            color: 'var(--text-primary)',
          }}
        />

        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
            仅保存在本机 · 发送前同样经过隐私脱敏处理
          </span>
          <button
            type="button"
            disabled={!draftContent.trim()}
            onClick={handleAdd}
            className="inline-flex cursor-pointer items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-medium text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
            style={{ backgroundColor: 'var(--accent)' }}
          >
            <Plus className="h-3.5 w-3.5" />
            <span>添加记忆</span>
          </button>
        </div>
      </section>

      {/* Filter & List */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            {(
              [
                { id: 'all', label: `全部 (${memories.length})` },
                { id: 'global', label: `全局 (${globalCount})` },
                { id: 'assistant', label: `助手专属 (${assistantCount})` },
              ] as const
            ).map((opt) => {
              const active = filterScope === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setFilterScope(opt.id)}
                  className="cursor-pointer rounded-lg px-2.5 py-1 text-[11.5px] font-medium transition"
                  style={{
                    backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                    color: active ? 'var(--accent)' : 'var(--text-secondary)',
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {filtered.length > 0 && (
            <button
              type="button"
              onClick={handleClearFiltered}
              className="cursor-pointer rounded-lg px-2 py-1 text-[11px] transition hover:bg-red-500/10 hover:text-red-500"
              style={{ color: 'var(--text-muted)' }}
            >
              清空
            </button>
          )}
        </div>

        {filtered.length === 0 ? (
          <div
            className="rounded-2xl border border-dashed px-4 py-8 text-center text-xs"
            style={{
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-muted)',
            }}
          >
            还没有保存的记忆。添加后，AI 会在新对话中自动参考你的偏好。
          </div>
        ) : (
          <div className="space-y-2">
            {filtered.map((item) => {
              const isEditing = editingId === item.id;
              const assistantLabel = item.assistantId
                ? assistantNameMap.get(item.assistantId) ?? '已删除助手'
                : '';
              return (
                <div
                  key={item.id}
                  className="rounded-xl border px-3.5 py-2.5 transition"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border-subtle)',
                    opacity: item.enabled ? 1 : 0.6,
                  }}
                >
                  {isEditing ? (
                    <div className="space-y-2">
                      <textarea
                        value={editingText}
                        onChange={(e) => setEditingText(e.target.value)}
                        rows={2}
                        className="w-full resize-none rounded-lg border px-2.5 py-1.5 text-xs outline-none focus:border-[var(--accent)]"
                        style={{
                          backgroundColor: 'var(--bg-surface)',
                          borderColor: 'var(--border-strong)',
                          color: 'var(--text-primary)',
                        }}
                      />
                      <div className="flex justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] hover:bg-[var(--bg-hover)]"
                          style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
                        >
                          <X className="h-3 w-3" />
                          <span>取消</span>
                        </button>
                        <button
                          type="button"
                          onClick={saveEdit}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium text-white"
                          style={{ backgroundColor: 'var(--accent)' }}
                        >
                          <Check className="h-3 w-3" />
                          <span>保存</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-1">
                        <p
                          className="whitespace-pre-wrap break-words text-xs leading-relaxed"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          {item.content}
                        </p>
                        <div className="flex items-center gap-1.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                          <span
                            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5"
                            style={{
                              backgroundColor: 'var(--bg-surface)',
                              color: item.scope === 'global' ? 'var(--accent)' : 'var(--text-secondary)',
                            }}
                          >
                            {item.scope === 'global' ? (
                              <>
                                <Globe className="h-2.5 w-2.5" />
                                <span>全局</span>
                              </>
                            ) : (
                              <>
                                <Bot className="h-2.5 w-2.5" />
                                <span>{assistantLabel}</span>
                              </>
                            )}
                          </span>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <label className="relative inline-flex cursor-pointer items-center" title={item.enabled ? '已启用' : '已停用'}>
                          <input
                            type="checkbox"
                            className="peer sr-only"
                            checked={item.enabled}
                            onChange={(e) => updateMemory(item.id, { enabled: e.target.checked })}
                          />
                          <span className="h-4 w-7 rounded-full bg-zinc-400/40 transition peer-checked:bg-[var(--accent)]" />
                          <span className="absolute top-0.5 left-0.5 h-3 w-3 rounded-full bg-white shadow transition peer-checked:translate-x-3" />
                        </label>
                        <button
                          type="button"
                          onClick={() => startEdit(item)}
                          className="cursor-pointer rounded-md p-1 opacity-70 transition hover:bg-[var(--bg-hover)] hover:opacity-100"
                          title="编辑"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(item)}
                          className="cursor-pointer rounded-md p-1 opacity-65 transition hover:bg-red-500/10 hover:text-red-500 hover:opacity-100"
                          title="删除"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
