import { useMemo, useState, type ReactNode } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Search,
  ShieldCheck,
  ShieldOff,
  Trash2,
} from 'lucide-react';
import { useChatStore } from '../store/useChatStore';
import { DEFAULT_SETTINGS } from '../lib/defaults';
import { getCategoryMeta } from '../lib/privacy';
import { ModelIcon } from './ModelIcon';
import { WindowControls } from './WindowControls';
import { useI18n } from '../lib/i18n';
import { confirmDialog } from './ConfirmDialog';
import type { RedactionLogEntry } from '../types';

function formatDayGroup(ts: number, isEn: boolean): string {
  const d = new Date(ts);
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startDay = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startToday - startDay) / 86400000);
  if (diffDays === 0) return isEn ? 'Today' : '今天';
  if (diffDays === 1) return isEn ? 'Yesterday' : '昨天';
  if (isEn) return `${d.toLocaleString('en-US', { month: 'short' })} ${d.getDate()}`;
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function formatFullTime(ts: number, isEn: boolean): string {
  const d = new Date(ts);
  return `${formatDayGroup(ts, isEn)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

function highlightMaskedBefore(text: string): ReactNode[] {
  const parts = text.split(/(⟪[^⟫]+⟫)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('⟪') && part.endsWith('⟫')) {
      return (
        <span
          key={idx}
          className="rounded-sm border-b-2 border-amber-400 bg-amber-400/15 px-1 font-mono text-[11px] font-medium text-amber-700 dark:text-amber-200"
        >
          {part.slice(1, -1)}
        </span>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

function highlightRedactedAfter(text: string, tokens: string[]): ReactNode[] {
  if (tokens.length === 0) return [text];
  const escaped = tokens
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (escaped.length === 0) return [text];
  const re = new RegExp(`(${escaped.join('|')})`, 'g');
  const parts = text.split(re);
  const tokenSet = new Set(tokens);
  return parts.map((part, idx) => {
    if (tokenSet.has(part)) {
      return (
        <span
          key={idx}
          className="rounded border border-amber-500/40 bg-amber-500/15 px-1 font-mono text-[11px] font-medium text-amber-700 dark:text-amber-300"
        >
          {part}
        </span>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

const METHOD_LABEL: Record<string, string> = {
  rule: '规则',
  custom: '自定义词',
  regex: '正则规则',
  seen: '之前见过',
};

const METHOD_LABEL_EN: Record<string, string> = {
  rule: 'Rule',
  custom: 'Custom term',
  regex: 'Regex rule',
  seen: 'Seen before',
};

export function RedactionLogView() {
  const { lang } = useI18n();
  const isEn = lang === 'en';
  const catMeta = (cat: string) => getCategoryMeta(cat, lang);
  const methodLabels = isEn ? METHOD_LABEL_EN : METHOD_LABEL;

  const redactionLogs = useChatStore((s) => s.redactionLogs);
  const settings = useChatStore((s) => s.settings);
  const updateSettings = useChatStore((s) => s.updateSettings);
  const setSettingsOpen = useChatStore((s) => s.setSettingsOpen);
  const setActiveView = useChatStore((s) => s.setActiveView);
  const clearRedactionLogs = useChatStore((s) => s.clearRedactionLogs);

  const privacy = { ...DEFAULT_SETTINGS.privacy, ...(settings.privacy ?? {}) };

  const [days, setDays] = useState<7 | 30>(7);
  const [viewMode, setViewMode] = useState<'requests' | 'values'>('requests');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [query, setQuery] = useState('');
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);

  const now = Date.now();
  const cutoff = now - days * 86400000;

  const periodLogs = useMemo(
    () => redactionLogs.filter((l) => l.timestamp >= cutoff),
    [redactionLogs, cutoff],
  );

  // Summary metrics
  const summary = useMemo(() => {
    let totalHits = 0;
    let restoredValues = 0;
    let totalUnique = 0;
    const uniqueKeySet = new Set<string>();
    const categoryTotals: Record<string, number> = {};
    const providerCounts: Record<string, { name: string; id: string; count: number }> = {};

    for (const log of periodLogs) {
      totalHits += log.totalHits;
      restoredValues += log.restoredValues;
      totalUnique += log.uniqueValues;
      if (!providerCounts[log.providerId]) {
        providerCounts[log.providerId] = { name: log.providerName, id: log.providerId, count: 0 };
      }
      providerCounts[log.providerId].count += log.totalHits;

      for (const [cat, c] of Object.entries(log.categoryCounts)) {
        categoryTotals[cat] = (categoryTotals[cat] ?? 0) + c;
      }
      for (const h of log.hits) {
        uniqueKeySet.add(`${h.category}:${h.preview}`);
      }
    }

    const topProvider = Object.values(providerCounts).sort((a, b) => b.count - a.count)[0] ?? null;

    // Daily buckets for mini bar chart
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const buckets: Array<{ label: string; count: number; isToday: boolean }> = [];
    for (let i = days - 1; i >= 0; i -= 1) {
      const start = todayStart.getTime() - i * 86400000;
      const end = start + 86400000;
      const count = periodLogs
        .filter((l) => l.timestamp >= start && l.timestamp < end)
        .reduce((sum, l) => sum + l.totalHits, 0);
      const d = new Date(start);
      buckets.push({
        label: i === 0 ? (isEn ? 'Today' : '今天') : (isEn ? `${d.toLocaleString('en-US', { month: 'short' })} ${d.getDate()}` : `${d.getMonth() + 1}月${d.getDate()}日`),
        count,
        isToday: i === 0,
      });
    }
    const maxBucket = Math.max(1, ...buckets.map((b) => b.count));

    return {
      totalHits,
      requestCount: periodLogs.length,
      uniqueCount: uniqueKeySet.size,
      restoredValues,
      unrestoredValues: Math.max(0, totalUnique - restoredValues),
      categoryTotals,
      topProvider,
      buckets,
      maxBucket,
    };
  }, [periodLogs, days]);

  // Filtered request list
  const filteredLogs = useMemo(() => {
    const q = query.trim().toLowerCase();
    return periodLogs.filter((log) => {
      if (selectedCategory !== 'ALL' && !(log.categoryCounts[selectedCategory] > 0)) {
        return false;
      }
      if (!q) return true;
      return (
        log.model.toLowerCase().includes(q) ||
        log.providerName.toLowerCase().includes(q) ||
        log.hits.some(
          (h) =>
            h.preview.toLowerCase().includes(q) ||
            h.token.toLowerCase().includes(q) ||
            getCategoryMeta(h.category).label.toLowerCase().includes(q),
        )
      );
    });
  }, [periodLogs, selectedCategory, query]);

  // Grouped by day
  const groupedLogs = useMemo(() => {
    const groups: Array<{ day: string; entries: RedactionLogEntry[] }> = [];
    for (const log of filteredLogs) {
      const day = formatDayGroup(log.timestamp, isEn);
      const last = groups[groups.length - 1];
      if (last && last.day === day) {
        last.entries.push(log);
      } else {
        groups.push({ day, entries: [log] });
      }
    }
    return groups;
  }, [filteredLogs]);

  // Aggregated by value
  const valueRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const map = new Map<
      string,
      {
        category: string;
        preview: string;
        token: string;
        totalCount: number;
        requestCount: number;
        restoredCount: number;
        method: string;
        lastSeen: number;
      }
    >();
    for (const log of periodLogs) {
      for (const h of log.hits) {
        if (selectedCategory !== 'ALL' && h.category !== selectedCategory) continue;
        if (
          q &&
          !h.preview.toLowerCase().includes(q) &&
          !h.token.toLowerCase().includes(q) &&
          !getCategoryMeta(h.category).label.toLowerCase().includes(q)
        ) {
          continue;
        }
        const key = `${h.category}:${h.preview}`;
        const existing = map.get(key);
        if (existing) {
          existing.totalCount += h.count;
          existing.requestCount += 1;
          if (h.restored) existing.restoredCount += 1;
          existing.lastSeen = Math.max(existing.lastSeen, log.timestamp);
        } else {
          map.set(key, {
            category: h.category,
            preview: h.preview,
            token: h.token,
            totalCount: h.count,
            requestCount: 1,
            restoredCount: h.restored ? 1 : 0,
            method: h.method,
            lastSeen: log.timestamp,
          });
        }
      }
    }
    return [...map.values()].sort((a, b) => b.totalCount - a.totalCount);
  }, [periodLogs, selectedCategory, query]);

  // Selected detail entry (side-by-side Diff view)
  const selectedIndex = selectedEntryId
    ? filteredLogs.findIndex((l) => l.id === selectedEntryId)
    : -1;
  const selectedEntry = selectedIndex !== -1 ? filteredLogs[selectedIndex] : null;

  if (selectedEntry) {
    const allTokens = selectedEntry.hits.map((h) => h.token);
    return (
      <div className="flex h-full flex-col overflow-hidden">
        {/* Detail header */}
        <header
          className="flex h-14 shrink-0 items-center justify-between gap-3 border-b px-4"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex min-w-0 flex-1 items-center gap-2 text-sm">
            <button
              type="button"
              onClick={() => setSelectedEntryId(null)}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium transition hover:bg-[var(--bg-hover)]"
              style={{ color: 'var(--text-secondary)' }}
            >
              <ChevronLeft className="h-4 w-4" />
              <span>{isEn ? 'Redaction Log' : '脱敏记录'}</span>
            </button>
            <span className="shrink-0" style={{ color: 'var(--text-muted)' }}>/</span>
            <span data-tauri-drag-region className="truncate font-medium select-none">
              {formatFullTime(selectedEntry.timestamp, isEn)}
            </span>
            <span
              className="hidden shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] sm:inline-flex"
              style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-secondary)' }}
            >
              <ModelIcon name={selectedEntry.model} fallbackName={selectedEntry.providerName} size={13} />
              <span>{selectedEntry.providerName} · {selectedEntry.model}</span>
            </span>
            <div data-tauri-drag-region className="h-14 min-w-2 flex-1" />
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              disabled={selectedIndex <= 0}
              onClick={() => setSelectedEntryId(filteredLogs[selectedIndex - 1].id)}
              className="cursor-pointer rounded-lg p-1.5 transition hover:bg-[var(--bg-hover)] disabled:opacity-30"
              title={isEn ? 'Previous' : '上一条'}
            >
              <ChevronUp className="h-4 w-4" />
            </button>
            <button
              type="button"
              disabled={selectedIndex >= filteredLogs.length - 1}
              onClick={() => setSelectedEntryId(filteredLogs[selectedIndex + 1].id)}
              className="cursor-pointer rounded-lg p-1.5 transition hover:bg-[var(--bg-hover)] disabled:opacity-30"
              title={isEn ? 'Next' : '下一条'}
            >
              <ChevronDown className="h-4 w-4" />
            </button>
            <WindowControls />
          </div>
        </header>

        {/* Side-by-side Diff + Right Hit Inspector */}
        <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
          {/* Diff panes */}
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
            <div className="grid grid-cols-2 gap-3 px-1 text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
              <div>{isEn ? 'Local original preview (safely masked)' : '本机原文预览（已安全遮蔽）'}</div>
              <div>{isEn ? 'Sent to model provider' : '实际发往厂商的内容'}</div>
            </div>

            {selectedEntry.segments.length === 0 ? (
              <div
                className="rounded-2xl border p-8 text-center text-xs"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
              >
                {isEn ? 'No text segments stored for this record.' : '该记录未保存文本片段。'}
              </div>
            ) : (
              selectedEntry.segments.map((seg, idx) => (
                <div
                  key={`${seg.location}-${idx}`}
                  className="overflow-hidden rounded-2xl border"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <div
                    className="flex items-center justify-between border-b px-3.5 py-2 text-[11px]"
                    style={{
                      backgroundColor: 'var(--bg-elevated)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    <div className="flex items-center gap-2">
                      <span className="font-medium">{seg.role}</span>
                      <span className="font-mono opacity-65">{seg.location}</span>
                    </div>
                    <span className="opacity-75">{isEn ? `${seg.hitCount} masked` : `${seg.hitCount} 处脱敏`}</span>
                  </div>
                  <div className="grid divide-y md:grid-cols-2 md:divide-x md:divide-y-0" style={{ borderColor: 'var(--border-subtle)' }}>
                    <div className="p-3.5 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words">
                      {highlightMaskedBefore(seg.beforeMasked)}
                    </div>
                    <div
                      className="p-3.5 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words"
                      style={{ backgroundColor: 'rgba(128, 128, 128, 0.03)' }}
                    >
                      {highlightRedactedAfter(seg.afterRedacted, allTokens)}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Right sidebar: individual hit cards */}
          <aside
            className="w-full shrink-0 space-y-2.5 overflow-y-auto border-t p-3.5 lg:w-76 lg:border-t-0 lg:border-l"
            style={{
              backgroundColor: 'var(--bg-sidebar)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div className="flex items-center justify-between px-1 text-xs font-medium">
              <span>{isEn ? `Detected items (${selectedEntry.hits.length})` : `命中详情（${selectedEntry.hits.length}）`}</span>
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {isEn ? `${selectedEntry.totalHits} total` : `共 ${selectedEntry.totalHits} 处`}
              </span>
            </div>

            {selectedEntry.hits.map((hit, idx) => {
              const meta = catMeta(hit.category);
              return (
                <div
                  key={`${hit.token}-${idx}`}
                  className="space-y-1.5 rounded-xl border p-3 text-xs"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: meta.color }}
                      />
                      <span>{meta.label}</span>
                    </span>
                    <span className="font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      ×{hit.count}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                    <span style={{ color: 'var(--text-primary)' }}>{hit.preview}</span>
                    <span style={{ color: 'var(--text-muted)' }}>→</span>
                    <span style={{ color: meta.color }}>{hit.token}</span>
                  </div>

                  <div className="grid grid-cols-[64px_1fr] gap-y-0.5 pt-1 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                    <span>{isEn ? 'Method' : '查找方式'}</span>
                    <span style={{ color: 'var(--text-secondary)' }}>
                      {methodLabels[hit.method] || hit.method}
                    </span>
                    <span>{isEn ? 'Location' : '位置'}</span>
                    <span className="truncate font-mono" style={{ color: 'var(--text-secondary)' }}>
                      {hit.location}
                    </span>
                    <span>{isEn ? 'In reply' : '回复里'}</span>
                    <span
                      style={{
                        color: hit.restored ? '#22c55e' : 'var(--text-muted)',
                      }}
                    >
                      {hit.restored ? (isEn ? 'Restored locally' : '已还原原样') : (isEn ? 'Not seen' : '未出现')}
                    </span>
                  </div>
                </div>
              );
            })}
          </aside>
        </div>
      </div>
    );
  }

  const categoryEntries = Object.entries(summary.categoryTotals).sort((a, b) => b[1] - a[1]);

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Header */}
      <header
        className="flex h-14 shrink-0 items-center justify-between gap-3 border-b px-4"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex flex-1 items-center gap-2 text-sm">
          <button
            type="button"
            onClick={() => setActiveView('chat')}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium transition hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-secondary)' }}
          >
            <ChevronLeft className="h-4 w-4" />
            <span>{isEn ? 'Back to chat' : '返回对话'}</span>
          </button>
          <span className="shrink-0" style={{ color: 'var(--text-muted)' }}>/</span>
          <span data-tauri-drag-region className="shrink-0 font-semibold select-none">
            {isEn ? 'Redaction Log' : '脱敏记录'}
          </span>
          <div data-tauri-drag-region className="h-14 min-w-2 flex-1" />
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {redactionLogs.length > 0 && (
            <button
              type="button"
              onClick={() => {
                void (async () => {
                  const ok = await confirmDialog({
                    title: isEn ? 'Clear Redaction Logs' : '清空脱敏记录',
                    message: isEn ? 'Clear all redaction log records?' : '确定清空全部脱敏观测记录吗？',
                    confirmText: isEn ? 'Clear' : '清空',
                    cancelText: isEn ? 'Cancel' : '取消',
                    danger: true,
                  });
                  if (ok) clearRedactionLogs();
                })();
              }}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs text-red-500 transition hover:bg-red-500/10"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{isEn ? 'Clear logs' : '清空记录'}</span>
            </button>
          )}
          <WindowControls />
        </div>
      </header>

      {/* Scrollable dashboard */}
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-5xl space-y-5 px-4 py-5 sm:px-6">
          {/* Summary Hero Card */}
          <div
            className="overflow-hidden rounded-2xl border p-5"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold">{isEn ? 'Local privacy summary' : '本地脱敏概览'}</h2>
                <p className="mt-0.5 text-xs" style={{ color: 'var(--text-muted)' }}>
                  {isEn ? 'Sensitive values are masked locally before sending and restored on reply' : '请求发送前在本机替换为占位符，收到回复后本地还原'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setSettingsOpen(true, 'privacy')}
                  className="cursor-pointer rounded-lg px-2 py-1 font-medium transition hover:bg-[var(--bg-hover)]"
                  style={{ color: 'var(--accent)' }}
                >
                  {isEn ? 'Settings › Privacy' : '设置 › 隐私脱敏'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    updateSettings({ privacy: { ...privacy, enabled: !privacy.enabled } })
                  }
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1 transition hover:bg-[var(--bg-hover)]"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    color: privacy.enabled ? 'var(--text-secondary)' : '#ef4444',
                  }}
                >
                  {privacy.enabled ? (
                    <>
                      <ShieldCheck className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
                      <span>{isEn ? 'Disable shield' : '关闭脱敏'}</span>
                    </>
                  ) : (
                    <>
                      <ShieldOff className="h-3.5 w-3.5" />
                      <span>{isEn ? 'Enable shield' : '开启脱敏'}</span>
                    </>
                  )}
                </button>
                <div
                  className="flex rounded-lg border p-0.5 text-[11px]"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
                >
                  {([7, 30] as const).map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setDays(d)}
                      className="cursor-pointer rounded-md px-2 py-0.5 transition"
                      style={{
                        backgroundColor: days === d ? 'var(--bg-surface)' : 'transparent',
                        color: days === d ? 'var(--text-primary)' : 'var(--text-muted)',
                        fontWeight: days === d ? 600 : 400,
                      }}
                    >
                      {isEn ? `${d}d` : `${d} 天`}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="mt-5 grid gap-5 lg:grid-cols-[1fr_240px]">
              {/* Original 3-stage local protection summary */}
              <div
                className="flex flex-col justify-between gap-4 rounded-2xl border p-4"
                style={{
                  backgroundColor: 'var(--bg-app)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  {/* Stage 1: Local Input */}
                  <div
                    className="flex flex-col justify-between rounded-xl border p-3"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[10px] font-medium" style={{ color: 'var(--text-muted)' }}>
                        01 · {isEn ? 'INPUT' : '本机识别'}
                      </span>
                      <img
                        src="/noriless-logo.png"
                        alt="NoriLess"
                        className="h-5 w-5 rounded-md object-cover"
                      />
                    </div>
                    <div className="mt-3">
                      <div className="font-mono text-sm font-semibold tabular-nums" style={{ color: 'var(--text-primary)' }}>
                        {summary.totalHits.toLocaleString()} {isEn ? 'hits' : '处'}
                      </div>
                      <div className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                        {isEn ? `${summary.uniqueCount} unique values` : `${summary.uniqueCount} 个不同值`}
                      </div>
                    </div>
                  </div>

                  {/* Stage 2: Masked Locally */}
                  <div
                    className="flex flex-col justify-between rounded-xl border p-3"
                    style={{
                      backgroundColor: 'var(--accent-soft)',
                      borderColor: privacy.enabled ? 'var(--accent)' : 'var(--border-subtle)',
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[10px] font-medium" style={{ color: 'var(--accent)' }}>
                        02 · {isEn ? 'MASKED' : '本地脱敏'}
                      </span>
                      <ShieldCheck className="h-4 w-4" style={{ color: 'var(--accent)' }} />
                    </div>
                    <div className="mt-3">
                      <div className="font-mono text-sm font-semibold tabular-nums" style={{ color: 'var(--accent)' }}>
                        {isEn ? '0 leaked' : '0 原文泄露'}
                      </div>
                      <div className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-secondary)' }}>
                        {isEn ? `${summary.restoredValues} restored in reply` : `回复已还原 ${summary.restoredValues} 处`}
                      </div>
                    </div>
                  </div>

                  {/* Stage 3: Sent to Provider */}
                  <div
                    className="flex flex-col justify-between rounded-xl border p-3"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[10px] font-medium" style={{ color: 'var(--text-muted)' }}>
                        03 · {isEn ? 'PROVIDER' : '发往厂商'}
                      </span>
                      <ModelIcon
                        name={summary.topProvider?.id || 'openai'}
                        fallbackName={summary.topProvider?.name}
                        size={18}
                      />
                    </div>
                    <div className="mt-3">
                      <div className="truncate text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                        {summary.topProvider?.name || (isEn ? 'Provider' : '模型厂商')}
                      </div>
                      <div className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                        {isEn ? 'Placeholders only' : '仅接收占位符'}
                      </div>
                    </div>
                  </div>
                </div>

                <div
                  className="flex flex-wrap items-center justify-between gap-2 border-t pt-2.5 text-[11px]"
                  style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
                >
                  <span>
                    {isEn
                      ? 'All redaction & restoration happens locally — logs store masked previews only'
                      : '所有脱敏与还原均在本机完成，脱敏日志仅保存掩码预览'}
                  </span>
                  <span
                    className="inline-flex items-center gap-1.5 font-medium"
                    style={{ color: privacy.enabled ? 'var(--accent)' : '#ef4444' }}
                  >
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: privacy.enabled ? 'var(--accent)' : '#ef4444' }}
                    />
                    <span>{privacy.enabled ? (isEn ? 'Shield Active' : '防护中') : (isEn ? 'Shield Paused' : '已暂停')}</span>
                  </span>
                </div>
              </div>

              {/* Compact KPI & trend column (matching Usage tab rhythm) */}
              <div
                className="flex flex-col justify-between rounded-2xl border p-4"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <div>
                  <div className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                    {isEn ? `Last ${days}d redacted` : `近 ${days} 天累计脱敏`}
                  </div>
                  <div className="mt-1 flex items-baseline gap-1.5">
                    <span className="font-mono text-3xl font-semibold tracking-tight tabular-nums">
                      {summary.totalHits.toLocaleString()}
                    </span>
                    <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                      {isEn ? 'items' : '处'}
                    </span>
                  </div>
                  <div className="mt-2.5 grid grid-cols-2 gap-1.5 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                    <span><strong className="font-mono font-semibold text-[var(--text-primary)]">{summary.requestCount}</strong> {isEn ? 'reqs' : '次请求'}</span>
                    <span><strong className="font-mono font-semibold text-[var(--text-primary)]">{summary.uniqueCount}</strong> {isEn ? 'unique' : '种值'}</span>
                    <span style={{ color: summary.restoredValues > 0 ? '#22c55e' : undefined }}>
                      <strong className="font-mono font-semibold">{summary.restoredValues}</strong> {isEn ? 'restored' : '已还原'}
                    </span>
                    {summary.unrestoredValues > 0 && (
                      <span className="text-amber-500">
                        <strong className="font-mono font-semibold">{summary.unrestoredValues}</strong> {isEn ? 'unused' : '未回显'}
                      </span>
                    )}
                  </div>
                </div>

                <div className="mt-4">
                  <div className="flex h-10 items-end gap-1">
                    {summary.buckets.map((b, idx) => {
                      const pct = b.count > 0 ? Math.max(12, Math.round((b.count / summary.maxBucket) * 100)) : 4;
                      return (
                        <div
                          key={idx}
                          className="flex-1 rounded-t-sm transition"
                          style={{
                            height: `${pct}%`,
                            backgroundColor: b.isToday && b.count > 0
                              ? 'var(--accent)'
                              : b.count > 0
                                ? 'var(--border-strong)'
                                : 'var(--bg-surface)',
                          }}
                          title={isEn ? `${b.label}: ${b.count} masked` : `${b.label}: ${b.count} 处`}
                        />
                      );
                    })}
                  </div>
                  <div className="mt-1 flex justify-between text-[10px]" style={{ color: 'var(--text-muted)' }}>
                    <span>{summary.buckets[0]?.label}</span>
                    <span>{isEn ? 'Today' : '今天'}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Controls row */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              className="flex rounded-xl border p-0.5 text-xs"
              style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
            >
              <button
                type="button"
                onClick={() => setViewMode('requests')}
                className="cursor-pointer rounded-lg px-3 py-1 font-medium transition"
                style={{
                  backgroundColor: viewMode === 'requests' ? 'var(--bg-surface)' : 'transparent',
                  color: viewMode === 'requests' ? 'var(--text-primary)' : 'var(--text-muted)',
                }}
              >
                {isEn ? 'By request' : '按请求'}
              </button>
              <button
                type="button"
                onClick={() => setViewMode('values')}
                className="cursor-pointer rounded-lg px-3 py-1 font-medium transition"
                style={{
                  backgroundColor: viewMode === 'values' ? 'var(--bg-surface)' : 'transparent',
                  color: viewMode === 'values' ? 'var(--text-primary)' : 'var(--text-muted)',
                }}
              >
                {isEn ? 'By value' : '按值'}
              </button>
            </div>

            <div
              className="flex min-w-[200px] flex-1 items-center gap-2 rounded-xl border px-3 py-1.5 sm:max-w-xs"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <Search className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={isEn ? 'Filter masked items or models...' : '查找脱敏过的词或模型...'}
                className="w-full bg-transparent text-xs outline-none"
                style={{ color: 'var(--text-primary)' }}
              />
            </div>
          </div>

          {/* Category filter pills */}
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setSelectedCategory('ALL')}
              className="cursor-pointer rounded-full border px-3 py-1 text-[11px] font-medium transition"
              style={{
                borderColor: selectedCategory === 'ALL' ? 'var(--accent)' : 'var(--border-subtle)',
                backgroundColor: selectedCategory === 'ALL' ? 'var(--accent-soft)' : 'var(--bg-surface)',
                color: selectedCategory === 'ALL' ? 'var(--accent)' : 'var(--text-secondary)',
              }}
            >
              {isEn ? `All ${summary.totalHits}` : `全部 ${summary.totalHits}`}
            </button>
            {categoryEntries.map(([cat, count]) => {
              const meta = catMeta(cat);
              const active = selectedCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(active ? 'ALL' : cat)}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] transition"
                  style={{
                    borderColor: active ? meta.color : 'var(--border-subtle)',
                    backgroundColor: active ? `${meta.color}20` : 'var(--bg-surface)',
                    color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                  }}
                >
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: meta.color }}
                  />
                  <span>{meta.label} {count}</span>
                </button>
              );
            })}
          </div>

          {/* List Content */}
          {periodLogs.length === 0 ? (
            <div
              className="rounded-2xl border px-6 py-14 text-center"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <ShieldCheck className="mx-auto h-9 w-9 opacity-40" style={{ color: 'var(--accent)' }} />
              <div className="mt-3 text-sm font-medium">最近 {days} 天还没有触发过脱敏</div>
              <div className="mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>
                当你发送包含手机号、邮箱、密钥、UUID、IP 或实体地址的消息时，这里会自动记录每一次脱敏详情。
              </div>
              <button
                type="button"
                onClick={() => setSettingsOpen(true, 'privacy')}
                className="mt-4 cursor-pointer rounded-xl px-4 py-2 text-xs font-medium text-white transition hover:opacity-90"
                style={{ backgroundColor: 'var(--accent)' }}
              >
                去测试或调整脱敏规则
              </button>
            </div>
          ) : viewMode === 'requests' ? (
            <div className="space-y-4">
              {groupedLogs.map((group) => (
                <div key={group.day} className="space-y-1.5">
                  <div className="px-1 text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                    {group.day}
                  </div>
                  <div
                    className="divide-y overflow-hidden rounded-2xl border"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    {group.entries.map((entry) => {
                      const cats = Object.entries(entry.categoryCounts).sort((a, b) => b[1] - a[1]);
                      const visibleCats = cats.slice(0, 3);
                      const moreCount = cats.length - visibleCats.length;

                      return (
                        <button
                          key={entry.id}
                          type="button"
                          onClick={() => setSelectedEntryId(entry.id)}
                          className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left text-xs transition hover:bg-[var(--bg-hover)]"
                          style={{ borderColor: 'var(--border-subtle)' }}
                        >
                          <div className="flex min-w-0 items-center gap-3">
                            <span className="w-10 shrink-0 font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
                              {formatTime(entry.timestamp)}
                            </span>
                            <div className="flex min-w-0 items-center gap-1.5">
                              <span className="hidden truncate sm:inline" style={{ color: 'var(--text-secondary)' }}>
                                {entry.providerName}
                              </span>
                              <span className="hidden opacity-40 sm:inline">→</span>
                              <ModelIcon name={entry.model} fallbackName={entry.providerName} size={15} />
                              <span className="truncate font-mono font-medium">{entry.model}</span>
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-2">
                            <div className="hidden flex-wrap justify-end gap-1 md:flex">
                              {visibleCats.map(([cat, count]) => {
                                const meta = catMeta(cat);
                                return (
                                  <span
                                    key={cat}
                                    className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px]"
                                    style={{
                                      backgroundColor: `${meta.color}1c`,
                                      color: meta.color,
                                    }}
                                  >
                                    <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: meta.color }} />
                                    <span>{meta.label} ×{count}</span>
                                  </span>
                                );
                              })}
                              {moreCount > 0 && (
                                <span
                                  className="rounded-md px-1.5 py-0.5 text-[10px]"
                                  style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-muted)' }}
                                >
                                  +{moreCount}
                                </span>
                              )}
                            </div>
                            <span className="w-7 text-right font-mono font-semibold tabular-nums">
                              {entry.totalHits}
                            </span>
                            <ChevronRight className="h-3.5 w-3.5 opacity-45" />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div
              className="divide-y overflow-hidden rounded-2xl border"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              {valueRows.map((row) => {
                const meta = catMeta(row.category);
                return (
                  <div
                    key={`${row.category}:${row.preview}`}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-medium"
                        style={{ backgroundColor: `${meta.color}1c`, color: meta.color }}
                      >
                        <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: meta.color }} />
                        <span>{meta.label}</span>
                      </span>
                      <span className="truncate font-mono font-medium">{row.preview}</span>
                      <span style={{ color: 'var(--text-muted)' }}>→</span>
                      <span className="truncate font-mono text-[11px]" style={{ color: meta.color }}>
                        {row.token}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-3 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      <span>{isEn ? `${row.requestCount} reqs` : `${row.requestCount} 次请求`}</span>
                      <span className="font-mono font-semibold text-[var(--text-primary)]">
                        ×{row.totalCount}
                      </span>
                      <span style={{ color: row.restoredCount > 0 ? '#22c55e' : undefined }}>
                        {row.restoredCount > 0 ? (isEn ? `Restored ${row.restoredCount}` : `已恢复 ${row.restoredCount}`) : (isEn ? 'Not seen' : '未出现')}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
