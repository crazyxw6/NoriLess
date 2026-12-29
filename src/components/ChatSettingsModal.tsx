import { useEffect, useState } from 'react';
import { RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import type { Conversation, ConversationOverrides } from '../types';
import { useChatStore } from '../store/useChatStore';
import { Select } from './Select';

interface ChatSettingsModalProps {
  conversation: Conversation;
  onClose: () => void;
}

const CONTEXT_OPTIONS = [
  { value: 'inherit', label: '跟随全局' },
  { value: '0', label: '不限制' },
  { value: '4', label: '最近 4 条' },
  { value: '8', label: '最近 8 条' },
  { value: '16', label: '最近 16 条' },
  { value: '32', label: '最近 32 条' },
  { value: '64', label: '最近 64 条' },
];

export function ChatSettingsModal({ conversation, onClose }: ChatSettingsModalProps) {
  const settings = useChatStore((s) => s.settings);
  const assistants = useChatStore((s) => s.assistants);
  const updateConversationOverrides = useChatStore((s) => s.updateConversationOverrides);

  const assistant = assistants.find((a) => a.id === conversation.assistantId);
  const initial = conversation.overrides ?? {};

  const [systemPrompt, setSystemPrompt] = useState(initial.systemPrompt ?? '');
  const [temperature, setTemperature] = useState<number | undefined>(initial.temperature);
  const [topP, setTopP] = useState<number | undefined>(initial.topP);
  const [maxTokens, setMaxTokens] = useState<string>(
    initial.maxTokens !== undefined ? String(initial.maxTokens) : '',
  );
  const [contextChoice, setContextChoice] = useState<string>(
    initial.maxContextMessages !== undefined ? String(initial.maxContextMessages) : 'inherit',
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const overrideCount =
    (systemPrompt.trim() ? 1 : 0) +
    (temperature !== undefined ? 1 : 0) +
    (topP !== undefined ? 1 : 0) +
    (maxTokens.trim() ? 1 : 0) +
    (contextChoice !== 'inherit' ? 1 : 0);

  const handleSave = () => {
    const parsedMaxTokens = Number(maxTokens);
    const next: ConversationOverrides = {};
    if (systemPrompt.trim()) next.systemPrompt = systemPrompt.trim();
    if (temperature !== undefined) next.temperature = temperature;
    if (topP !== undefined) next.topP = topP;
    if (maxTokens.trim() && Number.isFinite(parsedMaxTokens) && parsedMaxTokens > 0) {
      next.maxTokens = Math.round(parsedMaxTokens);
    }
    if (contextChoice !== 'inherit') {
      const n = Number(contextChoice);
      if (Number.isFinite(n) && n >= 0) next.maxContextMessages = n;
    }
    updateConversationOverrides(
      conversation.id,
      Object.keys(next).length > 0 ? next : undefined,
    );
    onClose();
  };

  const handleReset = () => {
    setSystemPrompt('');
    setTemperature(undefined);
    setTopP(undefined);
    setMaxTokens('');
    setContextChoice('inherit');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="对话设置"
        className="animate-modal-in flex max-h-[86vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border shadow-2xl"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-strong)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="flex h-13 shrink-0 items-center justify-between border-b px-5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex min-w-0 items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 shrink-0" style={{ color: 'var(--accent)' }} />
            <h2 className="truncate text-sm font-semibold">对话设置</h2>
            <span
              className="hidden truncate rounded-md px-2 py-0.5 font-mono text-[10.5px] sm:inline-block"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                color: 'var(--text-muted)',
              }}
            >
              {conversation.model}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="cursor-pointer rounded-lg p-1.5 transition hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-secondary)' }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
          {/* System Prompt */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                本对话指令（系统提示词）
              </label>
              {systemPrompt.trim() && (
                <button
                  type="button"
                  onClick={() => setSystemPrompt('')}
                  className="cursor-pointer text-[11px] hover:underline"
                  style={{ color: 'var(--text-muted)' }}
                >
                  跟随助手默认
                </button>
              )}
            </div>
            <textarea
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
              rows={3}
              placeholder={
                assistant?.systemPrompt?.trim()
                  ? `留空则沿用「${assistant.name}」的指令`
                  : '留空则不额外添加系统提示词'
              }
              className="w-full resize-none rounded-xl border px-3 py-2 text-xs leading-relaxed outline-none focus:border-[var(--accent)]"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            />
          </div>

          {/* Model parameters card */}
          <div
            className="divide-y rounded-2xl border"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            {/* Temperature */}
            <div className="space-y-2 p-3.5" style={{ borderColor: 'var(--border-subtle)' }}>
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-medium">温度 (Temperature)</div>
                  <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    {temperature === undefined
                      ? `跟随默认 · ${assistant?.temperature ?? 0.7}`
                      : `当前覆盖 · ${temperature.toFixed(1)}`}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setTemperature(temperature === undefined ? (assistant?.temperature ?? 0.7) : undefined)
                  }
                  className="cursor-pointer rounded-lg border px-2 py-1 text-[11px] transition hover:bg-[var(--bg-hover)]"
                  style={{
                    borderColor: 'var(--border-strong)',
                    color: temperature === undefined ? 'var(--text-muted)' : 'var(--accent)',
                  }}
                >
                  {temperature === undefined ? '跟随默认' : '恢复默认'}
                </button>
              </div>
              <input
                type="range"
                min={0}
                max={2}
                step={0.1}
                value={temperature ?? assistant?.temperature ?? 0.7}
                onChange={(e) => setTemperature(Number(e.target.value))}
                className="w-full cursor-pointer accent-[var(--accent)]"
              />
              <div className="flex justify-between text-[10px]" style={{ color: 'var(--text-muted)' }}>
                <span>0 精确</span>
                <span>1.0 平衡</span>
                <span>2.0 创意</span>
              </div>
            </div>

            {/* Top P */}
            <div className="space-y-2 p-3.5" style={{ borderColor: 'var(--border-subtle)' }}>
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-medium">Top P</div>
                  <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    {topP === undefined
                      ? '跟随模型默认'
                      : `当前覆盖 · ${topP.toFixed(2)}`}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setTopP(topP === undefined ? (assistant?.topP ?? 0.9) : undefined)}
                  className="cursor-pointer rounded-lg border px-2 py-1 text-[11px] transition hover:bg-[var(--bg-hover)]"
                  style={{
                    borderColor: 'var(--border-strong)',
                    color: topP === undefined ? 'var(--text-muted)' : 'var(--accent)',
                  }}
                >
                  {topP === undefined ? '模型默认' : '恢复默认'}
                </button>
              </div>
              <input
                type="range"
                min={0.05}
                max={1}
                step={0.05}
                value={topP ?? assistant?.topP ?? 1}
                onChange={(e) => setTopP(Number(e.target.value))}
                className="w-full cursor-pointer accent-[var(--accent)]"
              />
            </div>

            {/* Max tokens */}
            <div
              className="flex items-center justify-between gap-3 p-3.5"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div>
                <div className="text-xs font-medium">最大输出 Token 数</div>
                <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  留空则使用模型默认值
                </div>
              </div>
              <input
                type="text"
                inputMode="numeric"
                value={maxTokens}
                onChange={(e) => setMaxTokens(e.target.value.replace(/\D/g, ''))}
                placeholder="默认"
                className="w-28 rounded-lg border px-2.5 py-1.5 text-right font-mono text-xs outline-none focus:border-[var(--accent)]"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)',
                }}
              />
            </div>

            {/* Context messages limit */}
            <div
              className="flex items-center justify-between gap-3 p-3.5"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div>
                <div className="text-xs font-medium">上下文消息数上限</div>
                <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  全局当前：{settings.maxContextMessages > 0 ? `最近 ${settings.maxContextMessages} 条` : '不限制'}
                </div>
              </div>
              <div className="min-w-[120px]">
                <Select<string>
                  size="sm"
                  ariaLabel="上下文消息数上限"
                  value={contextChoice}
                  onChange={setContextChoice}
                  options={CONTEXT_OPTIONS}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div
          className="flex shrink-0 items-center justify-between gap-2 border-t px-5 py-3"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
            {overrideCount === 0
              ? '所有参数都跟随全局默认值'
              : `已为当前对话覆盖 ${overrideCount} 项参数`}
          </span>
          <div className="flex items-center gap-2">
            {overrideCount > 0 && (
              <button
                type="button"
                onClick={handleReset}
                className="inline-flex cursor-pointer items-center gap-1 rounded-xl border px-3 py-1.5 text-xs transition hover:bg-[var(--bg-hover)]"
                style={{
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-secondary)',
                }}
              >
                <RotateCcw className="h-3 w-3" />
                <span>恢复默认</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleSave}
              className="cursor-pointer rounded-xl px-4 py-1.5 text-xs font-medium text-white transition hover:opacity-90"
              style={{ backgroundColor: 'var(--accent)' }}
            >
              完成
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
