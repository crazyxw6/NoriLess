import { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BarChart3,
  Download,
  MessageSquare,
  X,
  Zap,
} from 'lucide-react';
import { useChatStore } from '../store/useChatStore';
import { computeUsageSummary, type UsageRange } from '../lib/usageStats';
import { ModelIcon } from './ModelIcon';
import { Select } from './Select';

const RANGE_OPTIONS: Array<{ id: UsageRange; label: string }> = [
  { id: 'today', label: '今天' },
  { id: '7d', label: '近 7 天' },
  { id: '30d', label: '近 30 天' },
  { id: 'all', label: '全部' },
];

function fmtExact(n: number): string {
  return n.toLocaleString('en-US');
}

export function UsageTab() {
  const conversations = useChatStore((s) => s.conversations);
  const [range, setRange] = useState<UsageRange>('all');
  const [selectedProvider, setSelectedProvider] = useState<string>('');
  const [selectedModel, setSelectedModel] = useState<string>('');

  const summary = useMemo(
    () =>
      computeUsageSummary(conversations, range, {
        providerKey: selectedProvider,
        model: selectedModel,
      }),
    [conversations, range, selectedProvider, selectedModel],
  );

  const maxDaily = useMemo(
    () => Math.max(1, ...summary.daily.map((d) => d.totalTokens)),
    [summary.daily],
  );

  const totalAcrossAll = useMemo(
    () => summary.byProvider.reduce((sum, p) => sum + p.totalTokens, 0),
    [summary.byProvider],
  );

  const hasFilter = Boolean(selectedProvider || selectedModel);

  const handleExportCsv = () => {
    const header =
      'Provider,Model,Replies,UsageReplies,PromptTokens,CompletionTokens,CachedTokens,TotalTokens,AvgTokPerSec';
    const rows = summary.byModel.map((m) =>
      [
        `"${m.providerName.replace(/"/g, '""')}"`,
        `"${m.model.replace(/"/g, '""')}"`,
        m.replies,
        m.usageReplies,
        m.promptTokens,
        m.completionTokens,
        m.cachedTokens,
        m.totalTokens,
        m.avgTokPerSec !== null ? m.avgTokPerSec.toFixed(1) : '',
      ].join(','),
    );
    const csv = `\uFEFF${[header, ...rows].join('\n')}`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `noriless-usage-${range}-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="max-w-2xl space-y-5">
      {/* Header row: time range + export */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div
          className="inline-flex rounded-xl border p-0.5"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          {RANGE_OPTIONS.map((opt) => {
            const active = range === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setRange(opt.id)}
                className="cursor-pointer rounded-lg px-3 py-1 text-xs font-medium transition"
                style={{
                  backgroundColor: active ? 'var(--bg-surface)' : 'transparent',
                  color: active ? 'var(--text-primary)' : 'var(--text-muted)',
                  boxShadow: active ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
                }}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        {summary.byModel.length > 0 && (
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition hover:bg-[var(--bg-hover)]"
            style={{
              borderColor: 'var(--border-strong)',
              color: 'var(--text-secondary)',
            }}
          >
            <Download className="h-3.5 w-3.5" />
            <span>导出 CSV</span>
          </button>
        )}
      </div>

      {/* Provider & model filter bar */}
      {summary.availableProviders.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-[140px]">
            <Select<string>
              size="sm"
              ariaLabel="按服务商筛选"
              value={selectedProvider}
              onChange={(val) => {
                setSelectedProvider(val);
                setSelectedModel('');
              }}
              options={[
                { value: '', label: '全部服务商' },
                ...summary.availableProviders.map((p) => ({
                  value: p.key,
                  label: p.name,
                })),
              ]}
            />
          </div>
          <div className="min-w-[160px]">
            <Select<string>
              size="sm"
              ariaLabel="按模型筛选"
              value={selectedModel}
              onChange={setSelectedModel}
              options={[
                { value: '', label: '全部模型' },
                ...summary.availableModels.map((m) => ({
                  value: m,
                  label: m,
                })),
              ]}
            />
          </div>
          {hasFilter && (
            <button
              type="button"
              onClick={() => {
                setSelectedProvider('');
                setSelectedModel('');
              }}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] transition hover:bg-[var(--bg-hover)]"
              style={{ color: 'var(--text-muted)' }}
            >
              <X className="h-3 w-3" />
              <span>清除筛选</span>
            </button>
          )}
        </div>
      )}

      {/* Exact KPI cards */}
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div
          className="rounded-2xl border p-3.5"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            <BarChart3 className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
            <span>总 Tokens</span>
          </div>
          <div
            className="mt-1.5 truncate font-mono text-lg font-semibold"
            style={{ color: 'var(--text-primary)' }}
          >
            {fmtExact(summary.totalTokens)}
          </div>
          {summary.cachedTokens > 0 ? (
            <div className="mt-0.5 font-mono text-[10px]" style={{ color: 'var(--accent)' }}>
              缓存 {fmtExact(summary.cachedTokens)}
            </div>
          ) : (
            <div className="mt-0.5 text-[10px]" style={{ color: 'var(--text-muted)' }}>
              {summary.conversationsCount} 个对话
            </div>
          )}
        </div>

        <div
          className="rounded-2xl border p-3.5"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            <ArrowUp className="h-3.5 w-3.5 opacity-80" />
            <span>输入 / 输出</span>
          </div>
          <div
            className="mt-1.5 truncate font-mono text-sm font-semibold leading-snug"
            style={{ color: 'var(--text-primary)' }}
            title={`输入 ${fmtExact(summary.promptTokens)} / 输出 ${fmtExact(summary.completionTokens)}`}
          >
            {fmtExact(summary.promptTokens)}
            <span className="mx-1 opacity-40">/</span>
            {fmtExact(summary.completionTokens)}
          </div>
          <div className="mt-0.5 flex items-center gap-1 text-[10px]" style={{ color: 'var(--text-muted)' }}>
            <ArrowDown className="h-2.5 w-2.5" />
            <span>
              输出占比{' '}
              {summary.totalTokens > 0
                ? `${Math.round((summary.completionTokens / summary.totalTokens) * 100)}%`
                : '0%'}
            </span>
          </div>
        </div>

        <div
          className="rounded-2xl border p-3.5"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            <MessageSquare className="h-3.5 w-3.5 opacity-80" />
            <span>AI 回复数</span>
          </div>
          <div className="mt-1.5 font-mono text-lg font-semibold" style={{ color: 'var(--text-primary)' }}>
            {fmtExact(summary.totalReplies)}
          </div>
          <div className="mt-0.5 text-[10px]" style={{ color: 'var(--text-muted)' }}>
            {summary.usageReplies} 条含用量
          </div>
        </div>

        <div
          className="rounded-2xl border p-3.5"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div className="flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            <Zap className="h-3.5 w-3.5 opacity-80" />
            <span>平均速度</span>
          </div>
          <div className="mt-1.5 font-mono text-lg font-semibold" style={{ color: 'var(--text-primary)' }}>
            {summary.avgTokPerSec !== null ? summary.avgTokPerSec.toFixed(1) : '—'}
          </div>
          <div className="mt-0.5 text-[10px]" style={{ color: 'var(--text-muted)' }}>
            {summary.avgTokPerSec !== null ? 'tok/s' : '暂无速度数据'}
          </div>
        </div>
      </section>

      {/* Daily trend chart */}
      <section className="space-y-2">
        <h3 className="text-xs font-semibold tracking-wide" style={{ color: 'var(--text-muted)' }}>
          每日 Token 趋势{range === '7d' ? '（近 7 天）' : range === 'today' ? '（今日）' : '（近 14 天）'}
        </h3>
        <div
          className="relative rounded-2xl border px-4 pt-5 pb-3"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          {summary.totalTokens === 0 && (
            <div
              className="pointer-events-none absolute inset-x-0 top-10 text-center text-[11px]"
              style={{ color: 'var(--text-muted)' }}
            >
              暂无可统计的 Token 用量数据
            </div>
          )}
          <div className="flex h-28 items-end gap-1.5">
            {summary.daily.map((d) => {
              const pct =
                d.totalTokens > 0 ? Math.max(6, Math.round((d.totalTokens / maxDaily) * 100)) : 0;
              return (
                <div
                  key={d.dateKey}
                  className="group/bar flex h-full flex-1 flex-col items-center justify-end gap-1.5"
                  title={`${d.dateKey}\n总计：${fmtExact(d.totalTokens)} tokens\n输入：${fmtExact(d.promptTokens)} · 输出：${fmtExact(d.completionTokens)}${d.cachedTokens > 0 ? ` · 缓存：${fmtExact(d.cachedTokens)}` : ''}\n回复：${d.replies} 条`}
                >
                  <div className="relative flex w-full flex-1 items-end justify-center">
                    <div
                      className="w-full max-w-[24px] rounded-t-md transition-all duration-200 group-hover/bar:opacity-100"
                      style={{
                        height: pct > 0 ? `${pct}%` : '3px',
                        backgroundColor: pct > 0 ? 'var(--accent)' : 'var(--border-subtle)',
                        opacity: pct > 0 ? 0.82 : 0.65,
                      }}
                    />
                  </div>
                  <span className="truncate font-mono text-[9.5px]" style={{ color: 'var(--text-muted)' }}>
                    {d.label}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Detailed breakdown: Provider -> Model with exact token counts */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold tracking-wide" style={{ color: 'var(--text-muted)' }}>
            按服务商与模型明细（精确值）
          </h3>
          <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
            点击行可联动筛选上方图表
          </span>
        </div>

        {summary.byProvider.length === 0 ? (
          <div
            className="rounded-2xl border px-4 py-8 text-center text-xs"
            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
          >
            当前时间范围内暂无对话记录
          </div>
        ) : (
          <div className="space-y-3">
            {summary.byProvider.map((prov) => {
              const provSelected = selectedProvider === prov.key && !selectedModel;
              const provShare =
                totalAcrossAll > 0 ? Math.round((prov.totalTokens / totalAcrossAll) * 100) : 0;
              return (
                <div
                  key={prov.key}
                  className="overflow-hidden rounded-2xl border"
                  style={{
                    borderColor: provSelected ? 'var(--accent)' : 'var(--border-subtle)',
                    backgroundColor: 'var(--bg-surface)',
                  }}
                >
                  {/* Provider header row */}
                  <button
                    type="button"
                    onClick={() => {
                      if (provSelected) {
                        setSelectedProvider('');
                        setSelectedModel('');
                      } else {
                        setSelectedProvider(prov.key);
                        setSelectedModel('');
                      }
                    }}
                    className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-2.5 text-left transition hover:bg-[var(--bg-hover)]"
                    style={{
                      backgroundColor: provSelected ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                    }}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                          {prov.providerName}
                        </span>
                        {totalAcrossAll > 0 && (
                          <span className="rounded px-1.5 py-0.5 font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                            {provShare}%
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                        {prov.models.length} 个模型 · {prov.replies} 次回复（{prov.usageReplies} 条含用量）
                      </div>
                    </div>
                    <div className="shrink-0 text-right font-mono">
                      <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                        {prov.totalTokens > 0 ? `${fmtExact(prov.totalTokens)} tok` : '—'}
                      </div>
                      {prov.totalTokens > 0 && (
                        <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                          ↑{fmtExact(prov.promptTokens)} · ↓{fmtExact(prov.completionTokens)}
                          {prov.cachedTokens > 0 ? ` · 缓存 ${fmtExact(prov.cachedTokens)}` : ''}
                        </div>
                      )}
                    </div>
                  </button>

                  {/* Models inside this provider */}
                  <div className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                    {prov.models.map((row) => {
                      const rowSelected =
                        selectedProvider === prov.key && selectedModel === row.model;
                      const sharePct =
                        prov.totalTokens > 0
                          ? Math.max(2, Math.round((row.totalTokens / prov.totalTokens) * 100))
                          : 0;
                      return (
                        <button
                          key={row.key}
                          type="button"
                          onClick={() => {
                            if (rowSelected) {
                              setSelectedProvider('');
                              setSelectedModel('');
                            } else {
                              setSelectedProvider(prov.key);
                              setSelectedModel(row.model);
                            }
                          }}
                          className="block w-full cursor-pointer space-y-1.5 px-4 py-2.5 text-left transition hover:bg-[var(--bg-hover)]"
                          style={{
                            borderColor: 'var(--border-subtle)',
                            backgroundColor: rowSelected ? 'var(--accent-soft)' : 'transparent',
                          }}
                        >
                          <div className="flex items-center justify-between gap-3">
                            <div className="flex min-w-0 items-center gap-2.5">
                              <ModelIcon name={row.model} fallbackName={row.providerName} size={20} />
                              <div className="min-w-0">
                                <div className="truncate font-mono text-xs font-medium" style={{ color: 'var(--text-primary)' }}>
                                  {row.model}
                                </div>
                                <div className="truncate text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                                  {row.replies} 次回复（{row.usageReplies} 条含用量）
                                  {row.avgTokPerSec !== null ? ` · 均速 ${row.avgTokPerSec.toFixed(1)} tok/s` : ''}
                                </div>
                              </div>
                            </div>
                            <div className="shrink-0 text-right font-mono">
                              <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                                {row.totalTokens > 0 ? fmtExact(row.totalTokens) : '—'}
                              </div>
                              {row.totalTokens > 0 && (
                                <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                                  ↑{fmtExact(row.promptTokens)} · ↓{fmtExact(row.completionTokens)}
                                  {row.cachedTokens > 0 ? ` · 缓存 ${fmtExact(row.cachedTokens)}` : ''}
                                </div>
                              )}
                            </div>
                          </div>
                          {sharePct > 0 && (
                            <div
                              className="h-1 w-full overflow-hidden rounded-full"
                              style={{ backgroundColor: 'var(--bg-elevated)' }}
                            >
                              <div
                                className="h-full rounded-full transition-all duration-200"
                                style={{
                                  width: `${sharePct}%`,
                                  backgroundColor: 'var(--accent)',
                                  opacity: 0.78,
                                }}
                              />
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Honest local-only note */}
      <p className="text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
        所有用量仅基于你本机保存的对话记录实时统计，不会上传任何数据；删除对话后对应统计会同步减少。部分第三方接口（或图片/视频模型）若未返回 usage 字段，仅计入回复次数。
      </p>
    </div>
  );
}
