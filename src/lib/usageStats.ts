import type { Conversation, RequestLogEntry } from '../types';

export type UsageRange = 'today' | '7d' | '30d' | 'all';

export interface DailyUsagePoint {
  dateKey: string; // YYYY-MM-DD
  label: string; // MM/DD
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  totalTokens: number;
  replies: number;
}

export interface ModelUsageRow {
  key: string;
  model: string;
  providerId: string;
  providerName: string;
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  totalTokens: number;
  replies: number;
  usageReplies: number;
  avgTokPerSec: number | null;
}

export interface ProviderUsageRow {
  key: string;
  providerId: string;
  providerName: string;
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  totalTokens: number;
  replies: number;
  usageReplies: number;
  avgTokPerSec: number | null;
  models: ModelUsageRow[];
}

export interface UsageFilter {
  providerKey?: string; // '' or undefined = all
  model?: string; // '' or undefined = all
}

export interface UsageSummary {
  range: UsageRange;
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  totalTokens: number;
  totalReplies: number;
  usageReplies: number;
  conversationsCount: number;
  avgTokPerSec: number | null;
  daily: DailyUsagePoint[];
  byModel: ModelUsageRow[];
  byProvider: ProviderUsageRow[];
  availableProviders: Array<{ key: string; name: string }>;
  availableModels: string[];
}

function toLocalDateKey(ts: number): string {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function toShortLabel(d: Date): string {
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

function getRangeCutoff(range: UsageRange): number {
  const now = new Date();
  if (range === 'today') {
    return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  }
  if (range === '7d') {
    return new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6).getTime();
  }
  if (range === '30d') {
    return new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29).getTime();
  }
  return 0;
}

export function computeUsageSummary(
  conversations: Conversation[],
  range: UsageRange,
  filter?: UsageFilter,
): UsageSummary {
  const cutoff = getRangeCutoff(range);
  const filterProv = filter?.providerKey || '';
  const filterModel = filter?.model || '';

  let promptTokens = 0;
  let completionTokens = 0;
  let cachedTokens = 0;
  let totalReplies = 0;
  let usageReplies = 0;
  let speedTokens = 0;
  let speedDurationMs = 0;

  const activeConvIds = new Set<string>();
  const dailyMap = new Map<string, DailyUsagePoint>();
  const modelMap = new Map<string, ModelUsageRow & { speedTok: number; speedMs: number }>();
  const providerMap = new Map<
    string,
    Omit<ProviderUsageRow, 'models' | 'avgTokPerSec'> & {
      speedTok: number;
      speedMs: number;
      modelKeys: string[];
    }
  >();

  // Options within the current time range (unfiltered by provider/model for smooth switching)
  const availProvMap = new Map<string, string>();
  const availModelsSet = new Set<string>();

  const daysToShow = range === 'today' ? 1 : range === '7d' ? 7 : 14;
  const now = new Date();
  for (let i = daysToShow - 1; i >= 0; i -= 1) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const key = toLocalDateKey(d.getTime());
    dailyMap.set(key, {
      dateKey: key,
      label: toShortLabel(d),
      promptTokens: 0,
      completionTokens: 0,
      cachedTokens: 0,
      totalTokens: 0,
      replies: 0,
    });
  }

  for (const conv of conversations) {
    for (const msg of conv.messages) {
      if (msg.role !== 'assistant') continue;
      if (msg.createdAt < cutoff) continue;

      const modelName = (msg.model || conv.model || '未知模型').trim();
      const provId = (msg.providerId || conv.providerId || 'default').trim();
      const provName = (msg.providerName || provId || '默认服务商').trim();
      const provKey = provId || provName;

      availProvMap.set(provKey, provName);
      if (!filterProv || filterProv === provKey) {
        availModelsSet.add(modelName);
      }

      const pTok = Math.max(0, msg.usage?.promptTokens ?? 0);
      const cTok = Math.max(0, msg.usage?.completionTokens ?? 0);
      const caTok = Math.max(0, msg.usage?.cachedTokens ?? 0);
      const tot = pTok + cTok;
      const hasUsage = tot > 0;
      const validSpeed = cTok > 0 && typeof msg.durationMs === 'number' && msg.durationMs >= 250;

      // Always collect full provider->model breakdown for the selected time range
      const mKey = `${provKey}::${modelName}`;
      let mRow = modelMap.get(mKey);
      if (!mRow) {
        mRow = {
          key: mKey,
          model: modelName,
          providerId: provId,
          providerName: provName,
          promptTokens: 0,
          completionTokens: 0,
          cachedTokens: 0,
          totalTokens: 0,
          replies: 0,
          usageReplies: 0,
          avgTokPerSec: null,
          speedTok: 0,
          speedMs: 0,
        };
        modelMap.set(mKey, mRow);
      }
      mRow.replies += 1;
      if (hasUsage) {
        mRow.usageReplies += 1;
        mRow.promptTokens += pTok;
        mRow.completionTokens += cTok;
        mRow.cachedTokens += caTok;
        mRow.totalTokens += tot;
      }
      if (validSpeed) {
        mRow.speedTok += cTok;
        mRow.speedMs += msg.durationMs!;
      }

      let pRow = providerMap.get(provKey);
      if (!pRow) {
        pRow = {
          key: provKey,
          providerId: provId,
          providerName: provName,
          promptTokens: 0,
          completionTokens: 0,
          cachedTokens: 0,
          totalTokens: 0,
          replies: 0,
          usageReplies: 0,
          speedTok: 0,
          speedMs: 0,
          modelKeys: [],
        };
        providerMap.set(provKey, pRow);
      }
      if (!pRow.modelKeys.includes(mKey)) pRow.modelKeys.push(mKey);
      pRow.replies += 1;
      if (hasUsage) {
        pRow.usageReplies += 1;
        pRow.promptTokens += pTok;
        pRow.completionTokens += cTok;
        pRow.cachedTokens += caTok;
        pRow.totalTokens += tot;
      }
      if (validSpeed) {
        pRow.speedTok += cTok;
        pRow.speedMs += msg.durationMs!;
      }

      // Apply exact provider / model filter to KPIs and daily chart
      if (filterProv && provKey !== filterProv) continue;
      if (filterModel && modelName !== filterModel) continue;

      activeConvIds.add(conv.id);
      totalReplies += 1;
      if (hasUsage) {
        usageReplies += 1;
        promptTokens += pTok;
        completionTokens += cTok;
        cachedTokens += caTok;
      }
      if (validSpeed) {
        speedTokens += cTok;
        speedDurationMs += msg.durationMs!;
      }

      const dKey = toLocalDateKey(msg.createdAt);
      const bucket = dailyMap.get(dKey);
      if (bucket) {
        bucket.promptTokens += pTok;
        bucket.completionTokens += cTok;
        bucket.cachedTokens += caTok;
        bucket.totalTokens += tot;
        bucket.replies += 1;
      }
    }
  }

  const allModels: ModelUsageRow[] = [...modelMap.values()]
    .map(({ speedTok, speedMs, ...rest }) => ({
      ...rest,
      avgTokPerSec: speedMs >= 250 ? speedTok / (speedMs / 1000) : null,
    }))
    .sort((a, b) => b.totalTokens - a.totalTokens || b.replies - a.replies);

  const modelLookup = new Map(allModels.map((m) => [m.key, m]));

  const byProvider: ProviderUsageRow[] = [...providerMap.values()]
    .map(({ speedTok, speedMs, modelKeys, ...rest }) => ({
      ...rest,
      avgTokPerSec: speedMs >= 250 ? speedTok / (speedMs / 1000) : null,
      models: modelKeys
        .map((k) => modelLookup.get(k))
        .filter((x): x is ModelUsageRow => Boolean(x))
        .sort((a, b) => b.totalTokens - a.totalTokens || b.replies - a.replies),
    }))
    .sort((a, b) => b.totalTokens - a.totalTokens || b.replies - a.replies);

  const filteredByModel = allModels.filter(
    (m) =>
      (!filterProv || (m.providerId || m.providerName) === filterProv) &&
      (!filterModel || m.model === filterModel),
  );

  return {
    range,
    promptTokens,
    completionTokens,
    cachedTokens,
    totalTokens: promptTokens + completionTokens,
    totalReplies,
    usageReplies,
    conversationsCount: activeConvIds.size,
    avgTokPerSec: speedDurationMs >= 250 ? speedTokens / (speedDurationMs / 1000) : null,
    daily: [...dailyMap.values()],
    byModel: filteredByModel,
    byProvider,
    availableProviders: [...availProvMap.entries()].map(([key, name]) => ({ key, name })),
    availableModels: [...availModelsSet].sort((a, b) => a.localeCompare(b)),
  };
}

export interface RequestCategoryCounts {
  success: number;
  error: number;
  total: number;
}

export interface ProviderRequestRow {
  key: string;
  providerName: string;
  success: number;
  error: number;
  total: number;
}

export interface RequestStatsSummary {
  model: RequestCategoryCounts;
  search: RequestCategoryCounts;
  byProvider: ProviderRequestRow[];
  filteredLogs: RequestLogEntry[];
}

export function computeRequestStats(
  logs: RequestLogEntry[],
  range: UsageRange,
): RequestStatsSummary {
  const cutoff = getRangeCutoff(range);
  const filteredLogs = logs.filter((l) => l.timestamp >= cutoff);

  const model: RequestCategoryCounts = { success: 0, error: 0, total: 0 };
  const search: RequestCategoryCounts = { success: 0, error: 0, total: 0 };
  const provMap = new Map<string, ProviderRequestRow>();

  for (const log of filteredLogs) {
    if (log.kind === 'search') {
      search.total += 1;
      if (log.status === 'success') search.success += 1;
      else search.error += 1;
      continue;
    }

    model.total += 1;
    if (log.status === 'success') model.success += 1;
    else model.error += 1;

    const pKey = log.providerId || log.providerName || 'default';
    const pName = log.providerName || pKey || '默认服务商';
    let row = provMap.get(pKey);
    if (!row) {
      row = { key: pKey, providerName: pName, success: 0, error: 0, total: 0 };
      provMap.set(pKey, row);
    }
    row.total += 1;
    if (log.status === 'success') row.success += 1;
    else row.error += 1;
  }

  const byProvider = [...provMap.values()].sort(
    (a, b) => b.total - a.total || b.error - a.error,
  );

  return { model, search, byProvider, filteredLogs };
}
