import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bot,
  Brain,
  Check,
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FolderOpen,
  Globe,
  GripVertical,
  Info,
  Keyboard,
  Loader2,
  Palette,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  ShieldCheck,
  Sliders,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import type {
  AccentColor,
  ApiProtocol,
  ChatWidth,
  CustomSearchAuthHeader,
  FontSize,
  LanguageMode,
  ProxyMode,
  SendShortcut,
  ThemeMode,
} from '../types';
import { useChatStore, type SettingsTab } from '../store/useChatStore';
import {
  ACCENT_PALETTES,
  APP_VERSION,
  DEFAULT_SETTINGS,
  getModelDisplayName,
  OFFICIAL_GITHUB_REPO,
} from '../lib/defaults';
import { createRedactionContext, redactText } from '../lib/privacy';
import { Select } from './Select';
import { ModelIcon } from './ModelIcon';
import { UsageTab } from './UsageTab';
import { MemoryTab } from './MemoryTab';
import { getEffectiveCapabilities } from '../lib/modelCapabilities';
import { MarkdownRenderer } from './MarkdownRenderer';
import { confirmDialog } from './ConfirmDialog';
import { LANGUAGE_OPTIONS, useI18n } from '../lib/i18n';
import { isImeComposing } from '../lib/ime';
import { performWebSearch, WEB_SEARCH_ENGINES } from '../lib/webSearch';
import {
  DEFAULT_SHORTCUTS,
  eventToShortcut,
  formatShortcut,
  mergeShortcutSettings,
} from '../lib/shortcuts';
import {
  TRANSLATE_SOURCE_OPTIONS,
  TRANSLATE_TARGET_OPTIONS,
} from '../lib/translate';
import { reorderArray, useSmoothReorder } from '../lib/useSmoothReorder';
import type { WebSearchEngine } from '../types';
import {
  checkGithubUpdate,
  fetchLocalProxyStatus,
  fetchProviderModels,
  getOpenAIEndpoint,
  isLocalProxyAvailable,
  isTauriRuntime,
  testProviderConnection,
  testProxyConnection,
  type GithubUpdateResult,
  type LocalProxyStatus,
} from '../lib/api';
import { exportFullBackup, parseBackupFile } from '../lib/export';
import { playCompletionSound, SOUND_OPTIONS } from '../lib/sound';
import { getTotalImageStorageBytes } from '../lib/imageStore';

export function SettingsModal() {
  const settingsOpen = useChatStore((s) => s.settingsOpen);
  const settingsTab = useChatStore((s) => s.settingsTab);
  const setSettingsOpen = useChatStore((s) => s.setSettingsOpen);
  const setSettingsTab = useChatStore((s) => s.setSettingsTab);
  const contentRef = useRef<HTMLDivElement>(null);
  const { t } = useI18n();

  useEffect(() => {
    if (contentRef.current) contentRef.current.scrollTop = 0;
  }, [settingsTab]);

  useEffect(() => {
    if (!settingsOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) setSettingsOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [settingsOpen, setSettingsOpen]);

  if (!settingsOpen) return null;

  const tabs: Array<{
    id: SettingsTab;
    label: string;
    icon: typeof Server;
  }> = [
    { id: 'providers', label: t.tabProviders, icon: Server },
    { id: 'assistants', label: t.tabAssistants, icon: Bot },
    { id: 'memory', label: t.tabMemory, icon: Brain },
    { id: 'appearance', label: t.tabAppearance, icon: Palette },
    { id: 'proxy', label: t.tabProxy, icon: Globe },
    { id: 'privacy', label: t.tabPrivacy, icon: ShieldCheck },
    { id: 'usage', label: t.tabUsage, icon: BarChart3 },
    { id: 'shortcuts', label: t.tabShortcuts, icon: Keyboard },
    { id: 'general', label: t.tabGeneral, icon: Sliders },
    { id: 'about', label: t.tabAbout, icon: Info },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 backdrop-blur-[4px] sm:p-6"
      onClick={() => setSettingsOpen(false)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t.settingsTitle}
        className="animate-modal-in noriless-modal flex h-[86vh] max-h-[740px] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-strong)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="flex h-14 shrink-0 items-center justify-between border-b px-5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2.5">
            <h2 className="text-base font-semibold">{t.settingsTitle}</h2>
          </div>
          <button
            type="button"
            onClick={() => setSettingsOpen(false)}
            aria-label={t.closeSettings}
            title={t.closeSettings}
            className="cursor-pointer rounded-lg p-1.5 transition hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-secondary)' }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
          {/* Nav */}
          <nav
            className="flex shrink-0 gap-1 overflow-x-auto border-b p-2 sm:w-40 sm:flex-col sm:border-r sm:border-b-0 sm:p-2.5 md:w-44"
            style={{
              backgroundColor: 'var(--bg-sidebar)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            {tabs.map((t) => {
              const Icon = t.icon;
              const active = settingsTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSettingsTab(t.id)}
                  className="flex shrink-0 cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium transition sm:w-full"
                  style={{
                    backgroundColor: active ? 'var(--accent-soft)' : 'transparent',
                    color: active ? 'var(--accent)' : 'var(--text-secondary)',
                  }}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Content */}
          <div ref={contentRef} className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
            {settingsTab === 'providers' && <ProvidersTab />}
            {settingsTab === 'assistants' && <AssistantsTab />}
            {settingsTab === 'memory' && <MemoryTab />}
            {settingsTab === 'appearance' && <AppearanceTab />}
            {settingsTab === 'proxy' && <ProxyTab />}
            {settingsTab === 'privacy' && <PrivacyTab />}
            {settingsTab === 'usage' && <UsageTab />}
            {settingsTab === 'shortcuts' && <ShortcutsTab />}
            {settingsTab === 'general' && <GeneralTab />}
            {settingsTab === 'about' && <AboutTab />}
          </div>
        </div>
      </div>
    </div>
  );
}

function ProvidersTab() {
  const { t, lang } = useI18n();
  const isEn = lang === 'en';
  const providers = useChatStore((s) => s.providers);
  const settings = useChatStore((s) => s.settings);
  const updateProvider = useChatStore((s) => s.updateProvider);
  const addCustomProvider = useChatStore((s) => s.addCustomProvider);
  const deleteProvider = useChatStore((s) => s.deleteProvider);
  const reorderProviders = useChatStore((s) => s.reorderProviders);

  const [selectedId, setSelectedId] = useState<string>(providers[0]?.id ?? '');
  const [showKey, setShowKey] = useState(false);
  const [newModel, setNewModel] = useState('');
  const [modelSearch, setModelSearch] = useState('');
  const [fetching, setFetching] = useState(false);
  const [testingConn, setTestingConn] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Provider rename state
  const [editingProviderName, setEditingProviderName] = useState(false);
  const [providerNameDraft, setProviderNameDraft] = useState('');

  // Custom headers state
  const [headersOpen, setHeadersOpen] = useState(false);
  const [headersDraft, setHeadersDraft] = useState('');
  const [headersErr, setHeadersErr] = useState<string | null>(null);

  // Model edit/rename & capability state
  const [editingModelId, setEditingModelId] = useState<string | null>(null);
  const [modelIdDraft, setModelIdDraft] = useState('');
  const [modelAliasDraft, setModelAliasDraft] = useState('');
  const [modelVisionDraft, setModelVisionDraft] = useState<'auto' | 'yes' | 'no'>('auto');
  const [modelReasoningDraft, setModelReasoningDraft] = useState<'auto' | 'yes' | 'no'>('auto');

  // Cherry-style selectable model picker state (opened after Fetch Models)
  const [fetchedModels, setFetchedModels] = useState<string[] | null>(null);
  const [pickerSelected, setPickerSelected] = useState<Set<string>>(() => new Set());
  const [pickerSearch, setPickerSearch] = useState('');
  const [pickerFilter, setPickerFilter] = useState<'all' | 'new' | 'added'>('all');
  const [modelTestResults, setModelTestResults] = useState<
    Record<string, { status: 'testing' | 'ok' | 'err'; latencyMs?: number; message?: string }>
  >({});
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number } | null>(null);

  const selected = providers.find((p) => p.id === selectedId) ?? providers[0];

  useEffect(() => {
    setStatusMsg(null);
    setShowKey(false);
    setModelSearch('');
    setEditingProviderName(false);
    setEditingModelId(null);
    setFetchedModels(null);
    setPickerSelected(new Set());
    setModelTestResults({});
    setBatchProgress(null);
    setPickerSearch('');
    setPickerFilter('all');
    setHeadersOpen(false);
    setHeadersErr(null);
    setHeadersDraft(
      selected?.customHeaders && Object.keys(selected.customHeaders).length > 0
        ? JSON.stringify(selected.customHeaders, null, 2)
        : '',
    );
  }, [selectedId]);

  useEffect(() => {
    if (!fetchedModels) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setFetchedModels(null);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [fetchedModels]);

  const filteredModels = useMemo(() => {
    if (!selected) return [];
    const q = modelSearch.trim().toLowerCase();
    if (!q) return selected.models;
    return selected.models.filter((m) => {
      const display = getModelDisplayName(selected, m).toLowerCase();
      return m.toLowerCase().includes(q) || display.includes(q);
    });
  }, [selected, modelSearch]);

  const addedModelSet = useMemo(
    () => new Set(selected?.models ?? []),
    [selected?.models],
  );

  const pickerStats = useMemo(() => {
    if (!fetchedModels) return { total: 0, added: 0, unadded: 0 };
    let added = 0;
    for (const m of fetchedModels) {
      if (addedModelSet.has(m)) added += 1;
    }
    return {
      total: fetchedModels.length,
      added,
      unadded: fetchedModels.length - added,
    };
  }, [fetchedModels, addedModelSet]);

  const visiblePickerModels = useMemo(() => {
    if (!fetchedModels) return [];
    const q = pickerSearch.trim().toLowerCase();
    return fetchedModels.filter((m) => {
      const isAdded = addedModelSet.has(m);
      if (pickerFilter === 'new' && isAdded) return false;
      if (pickerFilter === 'added' && !isAdded) return false;
      if (q && !m.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [fetchedModels, addedModelSet, pickerSearch, pickerFilter]);

  const providerReorder = useSmoothReorder(
    providers.length,
    (from, to) => reorderProviders(from, to),
    4,
  );

  const canReorderModels = !modelSearch.trim() && editingModelId === null;
  const modelReorder = useSmoothReorder(
    selected?.models.length ?? 0,
    (from, to) => {
      if (!selected) return;
      updateProvider(selected.id, {
        models: reorderArray(selected.models, from, to),
      });
    },
    6,
  );

  if (!selected) return null;

  const getRequestOpts = () => ({
    useLocalProxy: settings.useLocalProxy,
    proxy: {
      mode: settings.proxyMode ?? 'system',
      url: settings.proxyUrl ?? '',
      bypass: settings.proxyBypass ?? 'localhost,127.0.0.1,::1',
    },
  });

  const commitProviderName = () => {
    const trimmed = providerNameDraft.trim();
    if (trimmed) updateProvider(selected.id, { name: trimmed });
    setEditingProviderName(false);
  };

  const startEditModel = (modelId: string) => {
    setEditingModelId(modelId);
    setModelIdDraft(modelId);
    setModelAliasDraft(selected.modelAliases?.[modelId] ?? '');
    const cap = selected.modelCapabilities?.[modelId];
    setModelVisionDraft(cap?.vision === true ? 'yes' : cap?.vision === false ? 'no' : 'auto');
    setModelReasoningDraft(
      cap?.reasoning === true ? 'yes' : cap?.reasoning === false ? 'no' : 'auto',
    );
  };

  const commitEditModel = () => {
    if (!editingModelId) return;
    const nextId = modelIdDraft.trim() || editingModelId;
    const nextAlias = modelAliasDraft.trim();
    const dedupedModels = Array.from(
      new Set(selected.models.map((m) => (m === editingModelId ? nextId : m))),
    );
    const nextAliases: Record<string, string> = { ...(selected.modelAliases ?? {}) };
    if (nextId !== editingModelId) delete nextAliases[editingModelId];
    if (nextAlias) nextAliases[nextId] = nextAlias;
    else delete nextAliases[nextId];

    const nextCaps = { ...(selected.modelCapabilities ?? {}) };
    if (nextId !== editingModelId) delete nextCaps[editingModelId];
    const capObj: { vision?: boolean; reasoning?: boolean } = {};
    if (modelVisionDraft === 'yes') capObj.vision = true;
    else if (modelVisionDraft === 'no') capObj.vision = false;
    if (modelReasoningDraft === 'yes') capObj.reasoning = true;
    else if (modelReasoningDraft === 'no') capObj.reasoning = false;
    if (Object.keys(capObj).length > 0) nextCaps[nextId] = capObj;
    else delete nextCaps[nextId];

    updateProvider(selected.id, {
      models: dedupedModels,
      modelAliases: nextAliases,
      modelCapabilities: nextCaps,
    });
    setEditingModelId(null);
  };

  const handleFetchModels = async () => {
    setFetching(true);
    setStatusMsg(null);
    try {
      const models = await fetchProviderModels(selected, getRequestOpts());
      if (models.length === 0) {
        setStatusMsg({ type: 'err', text: '接口返回成功，但模型列表为空。' });
      } else {
        const unique = Array.from(new Set(models.map((m) => m.trim()).filter(Boolean))).sort(
          (a, b) => a.localeCompare(b),
        );
        setFetchedModels(unique);
        setPickerSelected(new Set());
        setPickerSearch('');
        setPickerFilter('all');
        setStatusMsg({
          type: 'ok',
          text: `已获取 ${unique.length} 个模型，请在弹窗中勾选需要添加的模型。`,
        });
      }
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setFetching(false);
    }
  };

  const togglePickerModel = (modelId: string) => {
    if (addedModelSet.has(modelId)) return;
    setPickerSelected((prev) => {
      const next = new Set(prev);
      if (next.has(modelId)) next.delete(modelId);
      else next.add(modelId);
      return next;
    });
  };

  const addModelsToProvider = (modelsToAdd: string[]) => {
    if (modelsToAdd.length === 0) return;
    const merged = Array.from(new Set([...selected.models, ...modelsToAdd]));
    updateProvider(selected.id, { models: merged });
    setPickerSelected((prev) => {
      const next = new Set(prev);
      for (const m of modelsToAdd) next.delete(m);
      return next;
    });
  };

  const removeModelFromProvider = (modelId: string) => {
    const nextAliases = { ...(selected.modelAliases ?? {}) };
    delete nextAliases[modelId];
    const nextCaps = { ...(selected.modelCapabilities ?? {}) };
    delete nextCaps[modelId];
    updateProvider(selected.id, {
      models: selected.models.filter((item) => item !== modelId),
      modelAliases: nextAliases,
      modelCapabilities: nextCaps,
    });
  };

  const confirmPickerAdd = (addAllNew = false) => {
    if (!fetchedModels) return;
    const list = addAllNew
      ? fetchedModels.filter((m) => !addedModelSet.has(m))
      : Array.from(pickerSelected).filter((m) => !addedModelSet.has(m));
    if (list.length > 0) {
      const merged = Array.from(new Set([...selected.models, ...list]));
      updateProvider(selected.id, { models: merged });
      setStatusMsg({ type: 'ok', text: `已成功添加 ${list.length} 个模型。` });
    }
    setFetchedModels(null);
    setPickerSelected(new Set());
  };

  const testSingleModel = async (modelId: string) => {
    setModelTestResults((prev) => ({
      ...prev,
      [modelId]: { status: 'testing' },
    }));
    const res = await testProviderConnection(selected, modelId, getRequestOpts());
    setModelTestResults((prev) => ({
      ...prev,
      [modelId]: {
        status: res.ok ? 'ok' : 'err',
        latencyMs: res.latencyMs,
        message: res.message,
      },
    }));
    setStatusMsg({
      type: res.ok ? 'ok' : 'err',
      text: res.ok ? `${modelId} · ${res.message}` : `测试失败（${modelId}）：${res.message}`,
    });
    return res;
  };

  const handleTestConnection = async () => {
    if (selected.models.length === 0) {
      setStatusMsg({ type: 'err', text: '请先添加或获取至少一个模型再测试连接。' });
      return;
    }
    const targets = selected.models.filter(
      (m) => !getEffectiveCapabilities(m, selected.modelCapabilities?.[m]).isMedia,
    );
    const skippedCount = selected.models.length - targets.length;
    if (targets.length === 0) {
      setStatusMsg({
        type: 'ok',
        text: '当前列表均为生图/生视频模型，已跳过自动测速以免消耗额度。',
      });
      return;
    }

    setTestingConn(true);
    setStatusMsg(null);
    setBatchProgress({ done: 0, total: targets.length });
    setModelTestResults((prev) => {
      const next = { ...prev };
      for (const m of targets) next[m] = { status: 'testing' };
      return next;
    });

    let done = 0;
    let okCount = 0;
    let errCount = 0;
    const queue = [...targets];
    const concurrency = Math.min(3, queue.length);

    const worker = async () => {
      while (queue.length > 0) {
        const modelId = queue.shift();
        if (!modelId) break;
        const res = await testProviderConnection(selected, modelId, getRequestOpts());
        done += 1;
        if (res.ok) okCount += 1;
        else errCount += 1;
        setModelTestResults((prev) => ({
          ...prev,
          [modelId]: {
            status: res.ok ? 'ok' : 'err',
            latencyMs: res.latencyMs,
            message: res.message,
          },
        }));
        setBatchProgress({ done, total: targets.length });
      }
    };

    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    setTestingConn(false);
    setBatchProgress(null);

    const skipSuffix = skippedCount > 0 ? `（已跳过 ${skippedCount} 个媒体模型）` : '';
    setStatusMsg({
      type: errCount === 0 ? 'ok' : 'err',
      text:
        errCount === 0
          ? `全部 ${okCount} 个模型连接正常${skipSuffix}`
          : `测试完成：${okCount} 个正常，${errCount} 个失败${skipSuffix}`,
    });
  };

  const handleAddModel = () => {
    const trimmed = newModel.trim();
    if (!trimmed) return;
    if (!selected.models.includes(trimmed)) {
      updateProvider(selected.id, { models: [...selected.models, trimmed] });
    }
    setNewModel('');
  };

  return (
    <div className="flex flex-col gap-3 md:flex-row md:gap-4">
      {/* Provider list column (scrollable list + always-visible Add button) */}
      <div className="flex shrink-0 flex-col md:sticky md:top-0 md:max-h-[calc(86vh-110px)] md:w-48">
        <div
          ref={providerReorder.containerRef}
          className="max-h-48 space-y-1 overflow-y-auto pr-1 md:max-h-none md:min-h-0 md:flex-1"
        >
          {providers.map((p, idx) => {
            const active = p.id === selected.id;
            return (
              <div
                key={p.id}
                ref={providerReorder.setItemRef(idx)}
                style={providerReorder.getItemStyle(idx, {
                  backgroundColor: active ? 'var(--bg-elevated)' : 'transparent',
                  color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                  fontWeight: active ? 600 : 400,
                })}
                className="group/prov flex w-full items-center gap-1 rounded-xl border border-transparent px-1.5 py-1.5 text-left text-xs hover:bg-[var(--bg-hover)]"
              >
                <span
                  onPointerDown={(e) => providerReorder.startDrag(idx, e)}
                  className="flex shrink-0 cursor-grab touch-none items-center justify-center rounded p-0.5 opacity-25 transition hover:opacity-80 active:cursor-grabbing group-hover/prov:opacity-55"
                  title="拖动排序"
                  aria-label="拖动排序"
                >
                  <GripVertical className="h-3.5 w-3.5" />
                </span>
                <button
                  type="button"
                  onClick={() => {
                    if (!providerReorder.isDragging) setSelectedId(p.id);
                  }}
                  className="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-2 rounded-lg text-left outline-none focus-visible:ring-1 focus-visible:ring-[var(--accent)]"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <ModelIcon name={p.id} fallbackName={p.name} size={18} />
                    <span className="truncate">{p.name}</span>
                  </span>
                  <span
                    className="mr-1 h-2 w-2 shrink-0 rounded-full"
                    style={{
                      backgroundColor: p.enabled ? '#22c55e' : 'var(--border-strong)',
                    }}
                    title={p.enabled ? '已启用' : '未启用'}
                  />
                </button>
              </div>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => {
            const id = addCustomProvider();
            setSelectedId(id);
          }}
          className="mt-2 flex w-full shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-dashed px-3 py-2 text-xs transition hover:bg-[var(--bg-hover)]"
          style={{
            borderColor: 'var(--border-strong)',
            color: 'var(--text-secondary)',
          }}
        >
          <Plus className="h-3.5 w-3.5" />
          <span>{t.addCustomProvider}</span>
        </button>
      </div>

      {/* Selected provider editor */}
      <div
        className="flex-1 space-y-4 rounded-2xl border p-4"
        style={{
          backgroundColor: 'var(--bg-app)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            {editingProviderName ? (
              <>
                <input
                  type="text"
                  value={providerNameDraft}
                  onChange={(e) => setProviderNameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (isImeComposing(e)) return;
                    if (e.key === 'Enter') commitProviderName();
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      e.stopPropagation();
                      setEditingProviderName(false);
                    }
                  }}
                  autoFocus
                  className="min-w-0 flex-1 rounded-lg border px-2.5 py-1 text-sm font-semibold outline-none"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--accent)',
                    color: 'var(--text-primary)',
                  }}
                />
                <button
                  type="button"
                  onClick={commitProviderName}
                  className="cursor-pointer rounded-lg p-1.5 text-emerald-500 transition hover:bg-emerald-500/10"
                  title="保存名称"
                >
                  <Check className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setEditingProviderName(false)}
                  className="cursor-pointer rounded-lg p-1.5 transition hover:bg-[var(--bg-hover)]"
                  style={{ color: 'var(--text-muted)' }}
                  title="取消"
                >
                  <X className="h-4 w-4" />
                </button>
              </>
            ) : (
              <>
                <ModelIcon name={selected.id} fallbackName={selected.name} size={22} />
                <span className="truncate text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {selected.name}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setProviderNameDraft(selected.name);
                    setEditingProviderName(true);
                  }}
                  className="shrink-0 cursor-pointer rounded-lg p-1 transition hover:bg-[var(--bg-hover)]"
                  style={{ color: 'var(--text-muted)' }}
                  title="修改服务商名称"
                  aria-label="修改服务商名称"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
              </>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            <label
              className="flex cursor-pointer items-center gap-2 rounded-full px-2 py-1 text-xs transition hover:bg-[var(--bg-hover)]"
              title={selected.enabled ? '已启用此服务商（点击关闭）' : '已停用此服务商（点击启用）'}
            >
              <span
                className="font-medium"
                style={{ color: selected.enabled ? 'var(--text-primary)' : 'var(--text-muted)' }}
              >
                {t.enable}
              </span>
              <span className="relative inline-flex shrink-0 items-center">
                <input
                  type="checkbox"
                  checked={selected.enabled}
                  onChange={(e) => updateProvider(selected.id, { enabled: e.target.checked })}
                  className="peer sr-only"
                />
                <span className="h-5 w-9 rounded-full bg-zinc-400/40 transition-colors duration-200 peer-checked:bg-[var(--accent)] peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--accent)]/40" />
                <span className="absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-transform duration-200 peer-checked:translate-x-4" />
              </span>
            </label>
            {providers.length > 1 && (
              <button
                type="button"
                onClick={() => {
                  void (async () => {
                    const keyNote = selected.apiKey?.trim() ? '（含已保存的 API Key）' : '';
                    const ok = await confirmDialog({
                      title: '删除服务商',
                      message: `确定删除「${selected.name}」吗？\n删除后将移除其接口配置、${selected.models.length} 个模型${keyNote}，且无法撤销。`,
                      confirmText: '确认删除',
                      cancelText: t.cancel,
                      danger: true,
                    });
                    if (!ok) return;
                    const fallback = providers.find((p) => p.id !== selected.id);
                    deleteProvider(selected.id);
                    if (fallback) setSelectedId(fallback.id);
                  })();
                }}
                className="cursor-pointer rounded-lg p-1.5 text-red-500 transition hover:bg-red-500/10"
                title="删除服务商"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
              {t.apiProtocol}
            </label>
            <Select<ApiProtocol>
              ariaLabel="API 协议"
              value={selected.protocol}
              onChange={(protocol) => updateProvider(selected.id, { protocol })}
              options={[
                { value: 'openai', label: isEn ? 'OpenAI Compatible' : 'OpenAI 兼容（通用）' },
                { value: 'anthropic', label: 'Anthropic (Claude)' },
                { value: 'gemini', label: 'Google Gemini' },
              ]}
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
              {isEn ? 'Base URL' : 'API 地址 (Base URL)'}
            </label>
            <input
              type="text"
              value={selected.baseUrl}
              onChange={(e) => updateProvider(selected.id, { baseUrl: e.target.value })}
              placeholder={
                selected.protocol === 'anthropic'
                  ? 'https://api.anthropic.com'
                  : selected.protocol === 'gemini'
                    ? 'https://generativelanguage.googleapis.com'
                    : 'https://api.deepseek.com/v1'
              }
              className="w-full rounded-xl border px-3 py-2 text-xs outline-none"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            />
            {(() => {
              const raw = selected.baseUrl.trim();
              if (!raw) {
                return (
                  <p className="mt-1.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    {selected.protocol === 'openai'
                      ? isEn
                        ? 'Most OpenAI-compatible endpoints end with /v1 (e.g. https://api.example.com/v1)'
                        : '大多数 OpenAI 兼容服务商需以 /v1 结尾（如 https://api.example.com/v1）'
                      : selected.protocol === 'anthropic'
                        ? isEn
                          ? 'Enter the root URL; /v1/messages is appended automatically'
                          : '填写站点根地址即可，系统会自动补全 /v1/messages'
                        : isEn
                          ? 'Enter the root URL; /v1beta/models/... is appended automatically'
                          : '填写站点根地址即可，系统会自动补全 /v1beta/models/...'}
                  </p>
                );
              }
              const cleaned = raw.replace(/\/+$/, '');
              const hasVersionSuffix = /\/v\d+(?:beta)?(?:\/|$)/i.test(cleaned);
              const needsV1Hint =
                selected.protocol === 'openai' &&
                !hasVersionSuffix &&
                !/\/chat\/completions$/i.test(cleaned);
              const previewUrl =
                selected.protocol === 'anthropic'
                  ? /\/v1\/messages$/i.test(cleaned)
                    ? cleaned
                    : /\/v1$/i.test(cleaned)
                      ? `${cleaned}/messages`
                      : `${cleaned}/v1/messages`
                  : selected.protocol === 'gemini'
                    ? hasVersionSuffix
                      ? `${cleaned}/models/{model}:streamGenerateContent`
                      : `${cleaned}/v1beta/models/{model}:streamGenerateContent`
                    : getOpenAIEndpoint(cleaned, '/chat/completions');

              return (
                <div className="mt-1.5 space-y-1">
                  {needsV1Hint && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-amber-600 dark:text-amber-300">
                      <span>大多数兼容接口需要加 /v1</span>
                      <button
                        type="button"
                        onClick={() => updateProvider(selected.id, { baseUrl: `${cleaned}/v1` })}
                        className="cursor-pointer rounded-md border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] font-medium transition hover:bg-amber-500/20"
                      >
                        + 补全 /v1
                      </button>
                    </div>
                  )}
                  <p className="truncate font-mono text-[10px]" style={{ color: 'var(--text-muted)' }} title={previewUrl}>
                    实际请求：{previewUrl}
                  </p>
                </div>
              );
            })()}
          </div>
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between text-[11px]">
            <label className="font-medium" style={{ color: 'var(--text-muted)' }}>
              {t.apiKeyLabel}
            </label>
          </div>
          <div className="flex items-center gap-2">
            <input
              type={showKey ? 'text' : 'password'}
              value={selected.apiKey}
              onChange={(e) => {
                const apiKey = e.target.value;
                updateProvider(selected.id, {
                  apiKey,
                  enabled: apiKey.trim().length > 0 ? true : selected.enabled,
                });
              }}
              placeholder="sk-..."
              className="flex-1 rounded-xl border px-3 py-2 font-mono text-xs outline-none"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            />
            <button
              type="button"
              onClick={() => setShowKey((v) => !v)}
              className="cursor-pointer rounded-xl border p-2 transition hover:bg-[var(--bg-hover)]"
              style={{
                borderColor: 'var(--border-strong)',
                color: 'var(--text-secondary)',
              }}
              title={showKey ? '隐藏密钥' : '显示密钥'}
            >
              {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          {selected.enabled && !selected.apiKey.trim() && !/127\.0\.0\.1|localhost/i.test(selected.baseUrl) && (
            <p className="mt-1 text-[10px] text-amber-600 dark:text-amber-400">
              {isEn
                ? 'Note: This provider is enabled with an empty API key (ignore for local Ollama).'
                : '提示：此服务商已启用但 API Key 为空（本地 Ollama 可忽略）。'}
            </p>
          )}
        </div>

        {/* Optional collapsible custom HTTP headers (JSON) */}
        <div className="border-t pt-2" style={{ borderColor: 'var(--border-subtle)' }}>
          <button
            type="button"
            onClick={() => setHeadersOpen((v) => !v)}
            className="cursor-pointer text-[11px] font-medium transition hover:opacity-80"
            style={{ color: 'var(--text-muted)' }}
          >
            {headersOpen
              ? isEn
                ? '▾ Hide advanced: Custom HTTP headers'
                : '▾ 隐藏高级：自定义请求头'
              : isEn
                ? '▸ Advanced: Custom HTTP headers (optional)'
                : '▸ 高级：自定义请求头（可选）'}
            {selected.customHeaders && Object.keys(selected.customHeaders).length > 0 && (
              <span className="ml-1.5 rounded px-1.5 py-0.5 text-[10px]" style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}>
                {Object.keys(selected.customHeaders).length} 项
              </span>
            )}
          </button>
          {headersOpen && (
            <div className="mt-2 space-y-1.5">
              <textarea
                rows={3}
                value={headersDraft}
                onChange={(e) => {
                  setHeadersDraft(e.target.value);
                  setHeadersErr(null);
                }}
                placeholder={'{\n  "X-Custom-Header": "value"\n}'}
                className="w-full resize-y rounded-xl border px-3 py-2 font-mono text-[11px] outline-none"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: headersErr ? '#ef4444' : 'var(--border-strong)',
                  color: 'var(--text-primary)',
                }}
              />
              {headersErr && <div className="text-[10px] text-red-500">{headersErr}</div>}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const trimmed = headersDraft.trim();
                    if (!trimmed) {
                      updateProvider(selected.id, { customHeaders: undefined });
                      setHeadersErr(null);
                      setStatusMsg({ type: 'ok', text: '已清空自定义请求头。' });
                      return;
                    }
                    try {
                      const parsed = JSON.parse(trimmed) as unknown;
                      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                        setHeadersErr('必须是 JSON 对象，例如 {"X-Foo": "bar"}');
                        return;
                      }
                      const clean: Record<string, string> = {};
                      for (const [k, v] of Object.entries(parsed)) {
                        if (typeof v === 'string' && k.trim()) clean[k.trim()] = v;
                      }
                      updateProvider(selected.id, { customHeaders: clean });
                      setHeadersErr(null);
                      setStatusMsg({ type: 'ok', text: `已保存 ${Object.keys(clean).length} 个自定义请求头。` });
                    } catch {
                      setHeadersErr('JSON 格式不正确');
                    }
                  }}
                  className="cursor-pointer rounded-lg border px-2.5 py-1 text-[11px] font-medium transition hover:bg-[var(--bg-hover)]"
                  style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
                >
                  保存请求头
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Models section */}
        <div className="space-y-2.5 pt-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium">
              {t.modelList} ({selected.models.length})
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleTestConnection()}
                disabled={testingConn}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition hover:bg-[var(--bg-hover)] disabled:opacity-50"
                style={{
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)',
                }}
                title="并发测试当前服务商的全部对话模型（自动跳过生图/生视频模型）"
              >
                {testingConn ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Activity className="h-3.5 w-3.5" />
                )}
                <span>
                  {batchProgress
                    ? isEn
                      ? `Testing ${batchProgress.done}/${batchProgress.total}`
                      : `测试中 ${batchProgress.done}/${batchProgress.total}`
                    : isEn
                      ? 'Test all'
                      : '测试全部'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => void handleFetchModels()}
                disabled={fetching}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition hover:bg-[var(--bg-hover)] disabled:opacity-50"
                style={{
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)',
                }}
              >
                {fetching ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                <span>{t.fetchModels}</span>
              </button>
              {selected.models.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    void (async () => {
                      const ok = await confirmDialog({
                        title: '清空模型列表',
                        message: `确定清空 ${selected.name} 下的全部模型吗？`,
                        confirmText: '清空',
                        danger: true,
                      });
                      if (ok) {
                        updateProvider(selected.id, {
                          models: [],
                          modelAliases: {},
                          modelCapabilities: {},
                        });
                      }
                    })();
                  }}
                  className="cursor-pointer rounded-lg border px-2 py-1 text-[11px] text-red-500 transition hover:bg-red-500/10"
                  style={{ borderColor: 'var(--border-subtle)' }}
                  title="清空模型列表"
                >
                  {t.clear}
                </button>
              )}
            </div>
          </div>

          {statusMsg && (
            <div
              className={`rounded-xl px-3 py-2 text-[11px] ${
                statusMsg.type === 'ok'
                  ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-300'
                  : 'bg-red-500/10 text-red-600 dark:text-red-300'
              }`}
            >
              {statusMsg.text}
            </div>
          )}

          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="flex flex-1 gap-2">
              <input
                type="text"
                value={newModel}
                onChange={(e) => setNewModel(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleAddModel();
                }}
                placeholder={t.addModelPlaceholder}
                className="flex-1 rounded-xl border px-3 py-1.5 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)',
                }}
              />
              <button
                type="button"
                onClick={handleAddModel}
                className="shrink-0 cursor-pointer rounded-xl px-3 py-1.5 text-xs font-medium text-white transition hover:opacity-90"
                style={{ backgroundColor: 'var(--accent)' }}
              >
                {t.add}
              </button>
            </div>
            {selected.models.length > 5 && (
              <div
                className="flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 sm:w-44"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <Search className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
                <input
                  type="text"
                  value={modelSearch}
                  onChange={(e) => setModelSearch(e.target.value)}
                  placeholder={t.filterModels}
                  className="w-full bg-transparent text-xs outline-none"
                  style={{ color: 'var(--text-primary)' }}
                />
              </div>
            )}
          </div>

          <div
            ref={modelReorder.containerRef}
            className="max-h-60 space-y-1.5 overflow-y-auto pt-1"
          >
            {filteredModels.length === 0 ? (
              <div
                className="py-5 text-center text-xs"
                style={{ color: 'var(--text-muted)' }}
              >
                {modelSearch ? t.noMatchingModels : t.noModels}
              </div>
            ) : (
              filteredModels.map((m, idx) => {
                const displayName = getModelDisplayName(selected, m);
                const hasAlias = displayName !== m;
                const isEditing = editingModelId === m;

                if (isEditing) {
                  return (
                    <div
                      key={m}
                      className="space-y-2 rounded-xl border p-2.5"
                      style={{
                        backgroundColor: 'var(--bg-elevated)',
                        borderColor: 'var(--accent)',
                      }}
                    >
                      <div className="grid gap-2 sm:grid-cols-2">
                        <div>
                          <label
                            className="mb-0.5 block text-[10px]"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            {t.modelDisplayLabel}
                          </label>
                          <input
                            type="text"
                            value={modelAliasDraft}
                            onChange={(e) => setModelAliasDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (isImeComposing(e)) return;
                              if (e.key === 'Enter') commitEditModel();
                              if (e.key === 'Escape') {
                                e.preventDefault();
                                e.stopPropagation();
                                setEditingModelId(null);
                              }
                            }}
                            placeholder="例如：DeepSeek R1"
                            autoFocus
                            className="w-full rounded-lg border px-2.5 py-1 text-xs outline-none"
                            style={{
                              backgroundColor: 'var(--bg-surface)',
                              borderColor: 'var(--border-strong)',
                              color: 'var(--text-primary)',
                            }}
                          />
                        </div>
                        <div>
                          <label
                            className="mb-0.5 block text-[10px]"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            {t.modelIdLabel}
                          </label>
                          <input
                            type="text"
                            value={modelIdDraft}
                            onChange={(e) => setModelIdDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (isImeComposing(e)) return;
                              if (e.key === 'Enter') commitEditModel();
                              if (e.key === 'Escape') {
                                e.preventDefault();
                                e.stopPropagation();
                                setEditingModelId(null);
                              }
                            }}
                            className="w-full rounded-lg border px-2.5 py-1 font-mono text-xs outline-none"
                            style={{
                              backgroundColor: 'var(--bg-surface)',
                              borderColor: 'var(--border-strong)',
                              color: 'var(--text-primary)',
                            }}
                          />
                        </div>
                      </div>
                      <div className="grid gap-2 sm:grid-cols-2">
                        <div>
                          <label
                            className="mb-0.5 block text-[10px]"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            支持看图（视觉）
                          </label>
                          <Select<'auto' | 'yes' | 'no'>
                            size="sm"
                            ariaLabel="支持看图"
                            value={modelVisionDraft}
                            onChange={setModelVisionDraft}
                            options={[
                              { value: 'auto', label: '自动判断' },
                              { value: 'yes', label: '支持看图' },
                              { value: 'no', label: '不支持看图' },
                            ]}
                          />
                        </div>
                        <div>
                          <label
                            className="mb-0.5 block text-[10px]"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            支持深度思考
                          </label>
                          <Select<'auto' | 'yes' | 'no'>
                            size="sm"
                            ariaLabel="支持深度思考"
                            value={modelReasoningDraft}
                            onChange={setModelReasoningDraft}
                            options={[
                              { value: 'auto', label: '自动判断' },
                              { value: 'yes', label: '支持思考' },
                              { value: 'no', label: '不支持思考' },
                            ]}
                          />
                        </div>
                      </div>
                      <div className="flex justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEditingModelId(null)}
                          className="cursor-pointer rounded-lg px-2.5 py-1 text-[11px] transition hover:bg-[var(--bg-hover)]"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          onClick={commitEditModel}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium text-white transition hover:opacity-90"
                          style={{ backgroundColor: 'var(--accent)' }}
                        >
                          <Check className="h-3 w-3" />
                          <span>保存</span>
                        </button>
                      </div>
                    </div>
                  );
                }

                return (
                  <div
                    key={m}
                    ref={canReorderModels ? modelReorder.setItemRef(idx) : undefined}
                    className="group/model flex items-center justify-between gap-2 rounded-xl border px-2 py-1.5 text-xs"
                    style={
                      canReorderModels
                        ? modelReorder.getItemStyle(idx, {
                            backgroundColor: 'var(--bg-elevated)',
                            borderColor: 'var(--border-subtle)',
                            color: 'var(--text-primary)',
                          })
                        : {
                            backgroundColor: 'var(--bg-elevated)',
                            borderColor: 'var(--border-subtle)',
                            color: 'var(--text-primary)',
                          }
                    }
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2 truncate">
                      {canReorderModels && (
                        <span
                          onPointerDown={(e) => modelReorder.startDrag(idx, e)}
                          className="flex shrink-0 cursor-grab touch-none items-center justify-center rounded p-0.5 opacity-25 transition hover:opacity-80 active:cursor-grabbing group-hover/model:opacity-60"
                          title="拖动排序"
                          aria-label={`拖动排序 ${displayName}`}
                        >
                          <GripVertical className="h-3.5 w-3.5" />
                        </span>
                      )}
                      <ModelIcon name={m} fallbackName={selected.name} size={20} />
                      <div className="min-w-0 flex-1 truncate">
                        <span className="font-medium">{displayName}</span>
                        {hasAlias && (
                          <span
                            className="ml-2 font-mono text-[10px]"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            {m}
                          </span>
                        )}
                      </div>
                      {(() => {
                        const explicit = selected.modelCapabilities?.[m];
                        const eff = getEffectiveCapabilities(m, explicit);
                        if (eff.isMedia) return null;

                        const toggleCap = (key: 'vision' | 'reasoning') => {
                          const nextVal = !eff[key];
                          const nextCaps = { ...(selected.modelCapabilities ?? {}) };
                          nextCaps[m] = {
                            ...(nextCaps[m] ?? {}),
                            [key]: nextVal,
                          };
                          updateProvider(selected.id, { modelCapabilities: nextCaps });
                        };

                        return (
                          <span className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleCap('vision');
                              }}
                              className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium transition ${
                                eff.vision
                                  ? 'bg-emerald-500/14 text-emerald-600 hover:bg-emerald-500/24 dark:text-emerald-300'
                                  : 'bg-zinc-500/12 text-zinc-400 opacity-65 hover:bg-zinc-500/20 hover:opacity-100'
                              }`}
                              title={`${eff.vision ? '支持看图' : '不支持看图'}（${eff.visionSource === 'manual' ? '已手动设置' : '自动识别'}，点击切换）`}
                            >
                              <Eye className="h-2.5 w-2.5" />
                              <span>{isEn ? 'Vision' : '看图'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleCap('reasoning');
                              }}
                              className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium transition ${
                                eff.reasoning
                                  ? 'bg-violet-500/14 text-violet-600 hover:bg-violet-500/24 dark:text-violet-300'
                                  : 'bg-zinc-500/12 text-zinc-400 opacity-65 hover:bg-zinc-500/20 hover:opacity-100'
                              }`}
                              title={`${eff.reasoning ? '支持推理/深度思考' : '未启用推理'}（${eff.reasoningSource === 'manual' ? '已手动设置' : '自动识别'}，点击切换）`}
                            >
                              <Brain className="h-2.5 w-2.5" />
                              <span>{isEn ? 'Reasoning' : '推理'}</span>
                            </button>
                          </span>
                        );
                      })()}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {(() => {
                        const tr = modelTestResults[m];
                        if (tr?.status === 'ok') {
                          return (
                            <span
                              className="mr-0.5 rounded-md bg-emerald-500/14 px-1.5 py-0.5 font-mono text-[10px] font-medium text-emerald-600 dark:text-emerald-300"
                              title={`连接正常（${tr.latencyMs}ms）`}
                            >
                              {tr.latencyMs}ms
                            </span>
                          );
                        }
                        if (tr?.status === 'err') {
                          return (
                            <span
                              className="mr-0.5 rounded-md bg-red-500/14 px-1.5 py-0.5 text-[10px] font-medium text-red-500"
                              title={tr.message || '连接失败'}
                            >
                              失败
                            </span>
                          );
                        }
                        return null;
                      })()}
                      <button
                        type="button"
                        disabled={modelTestResults[m]?.status === 'testing'}
                        onClick={() => void testSingleModel(m)}
                        className="cursor-pointer rounded-md p-1 opacity-65 transition hover:bg-[var(--bg-hover)] hover:opacity-100 disabled:cursor-wait disabled:opacity-80"
                        style={{ color: 'var(--text-secondary)' }}
                        title="测试此模型连接"
                        aria-label={`测试 ${displayName}`}
                      >
                        {modelTestResults[m]?.status === 'testing' ? (
                          <Loader2 className="h-3 w-3 animate-spin" style={{ color: 'var(--accent)' }} />
                        ) : (
                          <Activity className="h-3 w-3" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => startEditModel(m)}
                        className="cursor-pointer rounded-md p-1 opacity-70 transition hover:bg-[var(--bg-hover)] hover:opacity-100"
                        style={{ color: 'var(--text-secondary)' }}
                        title="修改名称或模型 ID"
                        aria-label={`修改 ${displayName}`}
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => removeModelFromProvider(m)}
                        className="cursor-pointer rounded-md p-1 opacity-65 transition hover:bg-red-500/10 hover:text-red-500 hover:opacity-100"
                        title="移除此模型"
                        aria-label={`移除 ${displayName}`}
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* Cherry-style Selectable Model Picker Modal */}
      {fetchedModels && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
          onClick={() => setFetchedModels(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="选择要添加的模型"
            className="animate-modal-in flex max-h-[82vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border shadow-2xl"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-strong)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div
              className="flex shrink-0 items-center justify-between gap-3 border-b px-5 py-3.5"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <ModelIcon name={selected.id} fallbackName={selected.name} size={22} />
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold">
                    选择要添加的模型 · {selected.name}
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    共获取 {pickerStats.total} 个 · 已添加 {pickerStats.added} 个 · 本次已选{' '}
                    {pickerSelected.size} 个
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setFetchedModels(null)}
                className="cursor-pointer rounded-lg p-1.5 transition hover:bg-[var(--bg-hover)]"
                style={{ color: 'var(--text-secondary)' }}
                aria-label="关闭"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Search + Filter Bar */}
            <div
              className="shrink-0 space-y-2.5 border-b px-5 py-3"
              style={{
                backgroundColor: 'var(--bg-app)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <div
                className="flex items-center gap-2 rounded-xl border px-3 py-2"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-strong)',
                }}
              >
                <Search className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
                <input
                  type="text"
                  value={pickerSearch}
                  onChange={(e) => setPickerSearch(e.target.value)}
                  placeholder="搜索模型名称或 ID（如 claude、gpt-4、deepseek）..."
                  autoFocus
                  className="w-full bg-transparent text-xs outline-none"
                  style={{ color: 'var(--text-primary)' }}
                />
                {pickerSearch && (
                  <button
                    type="button"
                    onClick={() => setPickerSearch('')}
                    className="cursor-pointer rounded p-0.5 transition hover:bg-[var(--bg-hover)]"
                    style={{ color: 'var(--text-muted)' }}
                    aria-label="清空搜索"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1">
                  {(
                    [
                      { id: 'all', label: `全部 (${pickerStats.total})` },
                      { id: 'new', label: `未添加 (${pickerStats.unadded})` },
                      { id: 'added', label: `已添加 (${pickerStats.added})` },
                    ] as const
                  ).map((pill) => {
                    const active = pickerFilter === pill.id;
                    return (
                      <button
                        key={pill.id}
                        type="button"
                        onClick={() => setPickerFilter(pill.id)}
                        className="cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-medium transition"
                        style={{
                          backgroundColor: active ? 'var(--accent-soft)' : 'transparent',
                          color: active ? 'var(--accent)' : 'var(--text-secondary)',
                        }}
                      >
                        {pill.label}
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-1.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => {
                      const next = new Set(pickerSelected);
                      for (const m of visiblePickerModels) {
                        if (!addedModelSet.has(m)) next.add(m);
                      }
                      setPickerSelected(next);
                    }}
                    className="cursor-pointer rounded-md px-2 py-1 transition hover:bg-[var(--bg-hover)]"
                    style={{ color: 'var(--accent)' }}
                  >
                    全选当前
                  </button>
                  <button
                    type="button"
                    onClick={() => setPickerSelected(new Set())}
                    className="cursor-pointer rounded-md px-2 py-1 transition hover:bg-[var(--bg-hover)]"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    清空选择
                  </button>
                </div>
              </div>
            </div>

            {/* Model list */}
            <div className="min-h-0 flex-1 space-y-1 overflow-y-auto px-4 py-3">
              {visiblePickerModels.length === 0 ? (
                <div
                  className="py-10 text-center text-xs"
                  style={{ color: 'var(--text-muted)' }}
                >
                  {pickerSearch ? '没有匹配的模型' : '当前筛选下没有模型'}
                </div>
              ) : (
                visiblePickerModels.map((m) => {
                  const isAdded = addedModelSet.has(m);
                  const isChecked = pickerSelected.has(m);
                  return (
                    <div
                      key={m}
                      onClick={() => togglePickerModel(m)}
                      className={`flex items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-xs transition ${
                        isAdded ? 'cursor-default' : 'cursor-pointer hover:bg-[var(--bg-hover)]'
                      }`}
                      style={{
                        backgroundColor: isChecked
                          ? 'var(--accent-soft)'
                          : isAdded
                            ? 'var(--bg-elevated)'
                            : 'transparent',
                        borderColor: isChecked
                          ? 'var(--accent)'
                          : 'var(--border-subtle)',
                      }}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2.5">
                        {isAdded ? (
                          <span
                            className="flex h-4 w-4 shrink-0 items-center justify-center rounded-md bg-emerald-500/15 text-emerald-500"
                            title="已添加"
                          >
                            <Check className="h-3 w-3" />
                          </span>
                        ) : (
                          <span
                            className="flex h-4 w-4 shrink-0 items-center justify-center rounded-md border transition"
                            style={{
                              backgroundColor: isChecked ? 'var(--accent)' : 'transparent',
                              borderColor: isChecked ? 'var(--accent)' : 'var(--border-strong)',
                              color: '#fff',
                            }}
                          >
                            {isChecked && <Check className="h-3 w-3" />}
                          </span>
                        )}
                        <ModelIcon name={m} fallbackName={selected.name} size={18} />
                        <span
                          className="truncate font-mono text-[11.5px]"
                          style={{
                            color: isAdded ? 'var(--text-secondary)' : 'var(--text-primary)',
                          }}
                        >
                          {m}
                        </span>
                      </div>

                      {isAdded ? (
                        <div className="flex shrink-0 items-center gap-1.5">
                          <span className="rounded-md bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-medium text-emerald-600 dark:text-emerald-300">
                            已添加
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              removeModelFromProvider(m);
                            }}
                            className="cursor-pointer rounded-md p-1 opacity-65 transition hover:bg-red-500/10 hover:text-red-500 hover:opacity-100"
                            title="移除此模型"
                            aria-label={`移除 ${m}`}
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            addModelsToProvider([m]);
                          }}
                          className="inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-lg border transition hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]"
                          style={{
                            borderColor: 'var(--border-subtle)',
                            color: 'var(--text-secondary)',
                          }}
                          title="立即添加此模型"
                          aria-label={`添加 ${m}`}
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {/* Footer */}
            <div
              className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t px-5 py-3"
              style={{
                backgroundColor: 'var(--bg-app)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {pickerSelected.size > 0
                  ? `已选择 ${pickerSelected.size} 个新模型`
                  : '勾选模型，或点击右侧 + 单独添加'}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setFetchedModels(null)}
                  className="cursor-pointer rounded-xl px-3 py-1.5 text-xs transition hover:bg-[var(--bg-hover)]"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  取消
                </button>
                {pickerStats.unadded > 0 && (
                  <button
                    type="button"
                    onClick={() => confirmPickerAdd(true)}
                    className="cursor-pointer rounded-xl border px-3 py-1.5 text-xs font-medium transition hover:bg-[var(--bg-hover)]"
                    style={{
                      borderColor: 'var(--border-strong)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    全部添加 ({pickerStats.unadded})
                  </button>
                )}
                <button
                  type="button"
                  disabled={pickerSelected.size === 0}
                  onClick={() => confirmPickerAdd(false)}
                  className="cursor-pointer rounded-xl px-3.5 py-1.5 text-xs font-medium text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
                  style={{ backgroundColor: 'var(--accent)' }}
                >
                  添加所选 ({pickerSelected.size})
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function AssistantsTab() {
  const { t } = useI18n();
  const assistants = useChatStore((s) => s.assistants);
  const activeAssistantId = useChatStore((s) => s.settings.activeAssistantId);
  const addAssistant = useChatStore((s) => s.addAssistant);
  const updateAssistant = useChatStore((s) => s.updateAssistant);
  const deleteAssistant = useChatStore((s) => s.deleteAssistant);
  const updateSettings = useChatStore((s) => s.updateSettings);

  const [selectedId, setSelectedId] = useState(assistants[0]?.id ?? '');
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const selected = assistants.find((a) => a.id === selectedId) ?? assistants[0];

  useEffect(() => {
    setEditingName(false);
  }, [selectedId]);

  if (!selected) return null;

  const isDefault = selected.id === activeAssistantId;

  const commitName = () => {
    if (nameDraft.trim()) updateAssistant(selected.id, { name: nameDraft.trim() });
    setEditingName(false);
  };

  return (
    <div className="flex flex-col gap-4 md:flex-row">
      <div className="shrink-0 space-y-1 md:w-44">
        {assistants.map((a) => {
          const active = a.id === selected.id;
          return (
            <button
              key={a.id}
              type="button"
              onClick={() => setSelectedId(a.id)}
              className="w-full cursor-pointer overflow-hidden rounded-xl px-3 py-2 text-left text-xs transition"
              style={{
                backgroundColor: active ? 'var(--bg-elevated)' : 'transparent',
                color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                fontWeight: active ? 600 : 400,
              }}
            >
              <div className="flex items-center gap-1.5">
                <span className="truncate">{a.name}</span>
                {a.id === activeAssistantId && (
                  <span
                    className="shrink-0 rounded px-1 py-0.5 text-[9px] font-medium"
                    style={{
                      backgroundColor: 'var(--accent-soft)',
                      color: 'var(--accent)',
                    }}
                  >
                    {t.defaultBadge}
                  </span>
                )}
              </div>
              <div className="mt-0.5 truncate pr-1 text-[10px] opacity-65">{a.description}</div>
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => {
            const id = addAssistant({
              name: '新助手',
              description: '自定义系统提示词',
              systemPrompt: '你是一个有帮助的 AI 助手。',
              temperature: 0.7,
            });
            setSelectedId(id);
          }}
          className="mt-2 flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-dashed px-3 py-2 text-xs transition hover:bg-[var(--bg-hover)]"
          style={{
            borderColor: 'var(--border-strong)',
            color: 'var(--text-secondary)',
          }}
        >
          <Plus className="h-3.5 w-3.5" />
          <span>{t.newAssistant}</span>
        </button>
      </div>

      <div
        className="flex-1 space-y-3.5 rounded-2xl border p-4"
        style={{
          backgroundColor: 'var(--bg-app)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            {editingName ? (
              <>
                <input
                  type="text"
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (isImeComposing(e)) return;
                    if (e.key === 'Enter') commitName();
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      e.stopPropagation();
                      setEditingName(false);
                    }
                  }}
                  autoFocus
                  className="min-w-0 flex-1 rounded-lg border px-2.5 py-1 text-sm font-semibold outline-none"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--accent)',
                    color: 'var(--text-primary)',
                  }}
                />
                <button
                  type="button"
                  onClick={commitName}
                  className="cursor-pointer rounded-lg p-1.5 text-emerald-500 transition hover:bg-emerald-500/10"
                  title="保存名称"
                >
                  <Check className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setEditingName(false)}
                  className="cursor-pointer rounded-lg p-1.5 transition hover:bg-[var(--bg-hover)]"
                  style={{ color: 'var(--text-muted)' }}
                  title="取消"
                >
                  <X className="h-4 w-4" />
                </button>
              </>
            ) : (
              <>
                <span
                  className="inline-flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-md"
                  style={{
                    backgroundColor: 'var(--accent-soft)',
                    color: 'var(--accent)',
                  }}
                >
                  <Bot className="h-3.5 w-3.5" />
                </span>
                <span className="truncate text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {selected.name}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setNameDraft(selected.name);
                    setEditingName(true);
                  }}
                  className="shrink-0 cursor-pointer rounded-lg p-1 transition hover:bg-[var(--bg-hover)]"
                  style={{ color: 'var(--text-muted)' }}
                  title="修改助手名称"
                  aria-label="修改助手名称"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
              </>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {!isDefault && (
              <button
                type="button"
                onClick={() => updateSettings({ activeAssistantId: selected.id })}
                className="cursor-pointer rounded-lg border px-2.5 py-1 text-[11px] font-medium transition hover:bg-[var(--bg-hover)]"
                style={{
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-secondary)',
                }}
              >
                {t.setDefault}
              </button>
            )}
            {assistants.length > 1 && (
              <button
                type="button"
                onClick={() => {
                  void (async () => {
                    const ok = await confirmDialog({
                      title: '删除助手预设',
                      message: `确定删除助手「${selected.name}」吗？删除后其提示词将无法恢复。`,
                      confirmText: '确认删除',
                      cancelText: t.cancel,
                      danger: true,
                    });
                    if (!ok) return;
                    const fallback = assistants.find((a) => a.id !== selected.id);
                    deleteAssistant(selected.id);
                    if (fallback) setSelectedId(fallback.id);
                  })();
                }}
                className="cursor-pointer rounded-lg p-1.5 text-red-500 transition hover:bg-red-500/10"
                title="删除助手"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        <div>
          <label className="mb-1 block text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
            {t.shortDesc}
          </label>
          <input
            type="text"
            value={selected.description}
            onChange={(e) => updateAssistant(selected.id, { description: e.target.value })}
            className="w-full rounded-xl border px-3 py-2 text-xs outline-none"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-strong)',
              color: 'var(--text-primary)',
            }}
          />
        </div>

        <div>
          <label className="mb-1 block text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
            {t.systemPrompt}
          </label>
          <textarea
            rows={5}
            value={selected.systemPrompt}
            onChange={(e) => updateAssistant(selected.id, { systemPrompt: e.target.value })}
            className="w-full resize-y rounded-xl border px-3 py-2 text-xs leading-relaxed outline-none"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-strong)',
              color: 'var(--text-primary)',
            }}
          />
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between text-[11px]">
            <span className="font-medium" style={{ color: 'var(--text-muted)' }}>
              {t.temperature}
            </span>
            <span className="font-mono">{selected.temperature.toFixed(1)}</span>
          </div>
          <input
            type="range"
            min={0}
            max={2}
            step={0.1}
            value={selected.temperature}
            onChange={(e) =>
              updateAssistant(selected.id, { temperature: Number(e.target.value) })
            }
            className="w-full accent-[var(--accent)]"
          />
          <div className="mt-0.5 flex justify-between text-[10px]" style={{ color: 'var(--text-muted)' }}>
            <span>{t.tempPrecise}</span>
            <span>{t.tempBalanced}</span>
            <span>{t.tempCreative}</span>
          </div>
        </div>

        <div className="grid gap-3 border-t pt-3 sm:grid-cols-2" style={{ borderColor: 'var(--border-subtle)' }}>
          <div>
            <label className="mb-1 block text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
              {t.topP}
            </label>
            <input
              type="number"
              min={0.05}
              max={1}
              step={0.05}
              value={selected.topP ?? ''}
              onChange={(e) =>
                updateAssistant(selected.id, {
                  topP: e.target.value === '' ? undefined : Math.min(1, Math.max(0.05, Number(e.target.value))),
                })
              }
              placeholder="例如 0.9"
              className="w-full rounded-xl border px-3 py-1.5 text-xs outline-none"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
              {t.maxTokens}
            </label>
            <input
              type="number"
              min={64}
              max={65536}
              step={256}
              value={selected.maxTokens ?? ''}
              onChange={(e) =>
                updateAssistant(selected.id, {
                  maxTokens: e.target.value === '' ? undefined : Math.max(64, Number(e.target.value)),
                })
              }
              placeholder="例如 4096"
              className="w-full rounded-xl border px-3 py-1.5 text-xs outline-none"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

function AppearanceTab() {
  const { t } = useI18n();
  const settings = useChatStore((s) => s.settings);
  const updateSettings = useChatStore((s) => s.updateSettings);
  const accentKeys = Object.keys(ACCENT_PALETTES) as AccentColor[];

  return (
    <div className="max-w-xl space-y-5">
      <section className="space-y-3">
        <h3
          className="text-xs font-semibold uppercase tracking-wide"
          style={{ color: 'var(--text-muted)' }}
        >
          {t.secThemeLayout}
        </h3>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs" style={{ color: 'var(--text-secondary)' }}>
              {t.themeMode}
            </label>
            <Select<ThemeMode>
              ariaLabel={t.themeMode}
              value={settings.theme}
              onChange={(theme) => updateSettings({ theme })}
              options={[
                { value: 'system', label: t.themeSystem },
                { value: 'light', label: t.themeLight },
                { value: 'dark', label: t.themeDark },
              ]}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs" style={{ color: 'var(--text-secondary)' }}>
              {t.fontSize}
            </label>
            <Select<FontSize>
              ariaLabel={t.fontSize}
              value={settings.fontSize}
              onChange={(fontSize) => updateSettings({ fontSize })}
              options={[
                { value: 'sm', label: t.fontSmall },
                { value: 'base', label: t.fontBase },
                { value: 'lg', label: t.fontLarge },
              ]}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs" style={{ color: 'var(--text-secondary)' }}>
              {t.chatWidth}
            </label>
            <Select<ChatWidth>
              ariaLabel={t.chatWidth}
              value={settings.chatWidth ?? 'normal'}
              onChange={(chatWidth) => updateSettings({ chatWidth })}
              options={[
                { value: 'normal', label: t.widthNormal },
                { value: 'wide', label: t.widthWide },
              ]}
            />
          </div>
        </div>

        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3.5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div>
            <div className="text-xs font-medium">{t.accentColor}</div>
            <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              {t.accentColorDesc}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {accentKeys.map((key) => {
              const p = ACCENT_PALETTES[key];
              const active = (settings.accentColor ?? 'nori') === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => updateSettings({ accentColor: key })}
                  className="flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] transition"
                  style={{
                    borderColor: active ? p.swatch : 'var(--border-subtle)',
                    backgroundColor: active ? 'var(--bg-elevated)' : 'transparent',
                    color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                  }}
                  title={p.label}
                >
                  <span
                    className="h-3 w-3 rounded-full"
                    style={{ backgroundColor: p.swatch }}
                  />
                  <span>{p.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      <section className="space-y-2.5 border-t pt-4" style={{ borderColor: 'var(--border-subtle)' }}>
        <h3
          className="text-xs font-semibold uppercase tracking-wide"
          style={{ color: 'var(--text-muted)' }}
        >
          {t.secMessageDisplay}
        </h3>
        <ToggleRow
          title={t.expandReasoning}
          description={t.expandReasoningDesc}
          checked={Boolean(settings.expandReasoningByDefault)}
          onChange={(expandReasoningByDefault) => updateSettings({ expandReasoningByDefault })}
        />
        <ToggleRow
          title={t.showMessageMeta}
          description={t.showMessageMetaDesc}
          checked={settings.showMessageMeta ?? true}
          onChange={(showMessageMeta) => updateSettings({ showMessageMeta })}
        />
        <ToggleRow
          title={t.codeWrap}
          description={t.codeWrapDesc}
          checked={Boolean(settings.codeWrap)}
          onChange={(codeWrap) => updateSettings({ codeWrap })}
        />
        <ToggleRow
          title="保留单次换行"
          description="开启后 AI 回复里的单个换行也会直接换行（更适合中文对话、诗歌与清单）"
          checked={settings.preserveLineBreaks ?? true}
          onChange={(preserveLineBreaks) => updateSettings({ preserveLineBreaks })}
        />
      </section>
    </div>
  );
}

type ProxyProtocol = 'http' | 'https' | 'socks5';

interface ProxyFields {
  protocol: ProxyProtocol;
  host: string;
  port: string;
  username: string;
  password: string;
}

function safeDecode(v: string): string {
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
}

function parseProxyUrl(raw: string): ProxyFields {
  const trimmed = (raw || '').trim();
  if (!trimmed) {
    return { protocol: 'http', host: '', port: '', username: '', password: '' };
  }
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed);
  const candidate = hasScheme ? trimmed : `http://${trimmed}`;
  try {
    const u = new URL(candidate);
    const scheme = u.protocol.replace(/:$/, '').toLowerCase();
    const protocol: ProxyProtocol =
      scheme === 'https'
        ? 'https'
        : scheme === 'socks5' || scheme === 'socks5h'
          ? 'socks5'
          : 'http';
    const host = u.hostname.replace(/^\[|\]$/g, '');
    return {
      protocol,
      host,
      port: u.port || '',
      username: safeDecode(u.username),
      password: safeDecode(u.password),
    };
  } catch {
    return { protocol: 'http', host: trimmed, port: '', username: '', password: '' };
  }
}

function buildProxyUrl(fields: ProxyFields): string {
  const rawHost = fields.host.trim().replace(/^\[|\]$/g, '');
  if (!rawHost) return '';
  const host = rawHost.includes(':') ? `[${rawHost}]` : rawHost;
  const port = fields.port.trim().replace(/\D/g, '');
  const portPart = port ? `:${port}` : '';
  let authPart = '';
  if (fields.username || fields.password) {
    const user = encodeURIComponent(fields.username);
    const pass = fields.password ? `:${encodeURIComponent(fields.password)}` : '';
    authPart = `${user}${pass}@`;
  }
  return `${fields.protocol}://${authPart}${host}${portPart}`;
}

function maskProxyUrlCredentials(raw: string): string {
  const f = parseProxyUrl(raw);
  if (!f.host) return raw;
  const host = f.host.includes(':') ? `[${f.host}]` : f.host;
  const portPart = f.port ? `:${f.port}` : '';
  const authPart = f.username
    ? `${f.username}${f.password ? ':••••••' : ''}@`
    : f.password
      ? ':••••••@'
      : '';
  return `${f.protocol}://${authPart}${host}${portPart}`;
}

function ProxyTab() {
  const { t } = useI18n();
  const settings = useChatStore((s) => s.settings);
  const updateSettings = useChatStore((s) => s.updateSettings);
  const vaultActive = useChatStore((s) => s.vaultActive);

  const [proxyDetected, setProxyDetected] = useState<boolean | null>(null);
  const [proxyStatus, setProxyStatus] = useState<LocalProxyStatus | null>(null);
  const [testingProxy, setTestingProxy] = useState(false);
  const [proxyTestMsg, setProxyTestMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [subTab, setSubTab] = useState<'proxy' | 'search'>('proxy');
  const [testingSearch, setTestingSearch] = useState(false);
  const [searchTestMsg, setSearchTestMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [showTavilyKey, setShowTavilyKey] = useState(false);
  const webSearch = {
    ...(DEFAULT_SETTINGS.webSearch ?? {
      enabled: false,
      engine: 'bing' as WebSearchEngine,
      maxResults: 6,
      customUrl: '',
      customApiKey: '',
      customAuthHeader: 'bearer' as CustomSearchAuthHeader,
    }),
    ...(settings.webSearch ?? {}),
  };
  const updateWebSearch = (patch: Partial<typeof webSearch>) => {
    updateSettings({ webSearch: { ...webSearch, ...patch } });
  };
  const [showProxyPwd, setShowProxyPwd] = useState(false);
  const [proxyFields, setProxyFields] = useState<ProxyFields>(() =>
    parseProxyUrl(settings.proxyUrl ?? ''),
  );
  const lastBuiltRef = useRef<string>(settings.proxyUrl ?? '');

  useEffect(() => {
    const incoming = settings.proxyUrl ?? '';
    if (incoming !== lastBuiltRef.current) {
      lastBuiltRef.current = incoming;
      setProxyFields(parseProxyUrl(incoming));
    }
  }, [settings.proxyUrl]);

  const updateProxyField = <K extends keyof ProxyFields>(key: K, value: ProxyFields[K]) => {
    setProxyFields((prev) => {
      const next = { ...prev, [key]: value };
      const built = buildProxyUrl(next);
      lastBuiltRef.current = built;
      updateSettings({ proxyUrl: built });
      return next;
    });
  };

  const refreshSystemProxy = async (force = false) => {
    const status = await fetchLocalProxyStatus(force);
    setProxyStatus(status);
  };

  useEffect(() => {
    void isLocalProxyAvailable().then((ok) => {
      setProxyDetected(ok);
      if (ok) void refreshSystemProxy(false);
    });
  }, []);

  const handleTestProxy = async () => {
    setTestingProxy(true);
    setProxyTestMsg(null);
    const res = await testProxyConnection({
      mode: settings.proxyMode ?? 'system',
      url: settings.proxyUrl ?? '',
      bypass: settings.proxyBypass ?? 'localhost,127.0.0.1,::1',
    });
    setTestingProxy(false);
    if (res.ok) {
      const via = res.effectiveProxy
        ? `经由 ${maskProxyUrlCredentials(res.effectiveProxy)}`
        : '直连';
      setProxyTestMsg({
        type: 'ok',
        text: `连接成功（${via}，HTTP ${res.status}，耗时 ${res.latencyMs}ms）`,
      });
    } else {
      setProxyTestMsg({
        type: 'err',
        text: `测试失败：${res.error || '无法连接'}`,
      });
    }
  };

  const handleTestSearch = async () => {
    setTestingSearch(true);
    setSearchTestMsg(null);
    const meta = await performWebSearch(
      'OpenAI latest news',
      webSearch,
      {
        useLocalProxy: settings.useLocalProxy,
        proxy: {
          mode: settings.proxyMode ?? 'system',
          url: settings.proxyUrl ?? '',
          bypass: settings.proxyBypass ?? 'localhost,127.0.0.1,::1',
        },
      },
      settings.privacy,
    );
    setTestingSearch(false);
    if (meta.results.length > 0) {
      setSearchTestMsg({
        type: 'ok',
        text: `搜索正常（${meta.engine}，耗时 ${(meta.durationMs / 1000).toFixed(1)}s，获取 ${meta.results.length} 条结果）`,
      });
    } else {
      setSearchTestMsg({
        type: 'err',
        text: meta.error || '未获取到搜索结果',
      });
    }
  };

  return (
    <div className="max-w-xl space-y-5">
      {/* Sub-tab switcher: Proxy vs Web Search */}
      <div
        className="inline-flex rounded-xl border p-1"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        {(
          [
            { id: 'proxy', label: '网络代理' },
            { id: 'search', label: '联网搜索' },
          ] as const
        ).map((item) => {
          const active = subTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSubTab(item.id)}
              className="cursor-pointer rounded-lg px-3.5 py-1.5 text-xs font-medium transition"
              style={{
                backgroundColor: active ? 'var(--bg-surface)' : 'transparent',
                color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                boxShadow: active ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
              }}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {subTab === 'search' ? (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h3
              className="text-xs font-semibold uppercase tracking-wide"
              style={{ color: 'var(--text-muted)' }}
            >
              搜索引擎设置
            </h3>
            <button
              type="button"
              onClick={() => void handleTestSearch()}
              disabled={testingSearch}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition hover:bg-[var(--bg-hover)] disabled:opacity-50"
              style={{ borderColor: 'var(--border-strong)' }}
            >
              {testingSearch ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Search className="h-3.5 w-3.5" />
              )}
              <span>测试搜索</span>
            </button>
          </div>

          <label
            className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border p-3.5"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div>
              <div className="text-xs font-medium">启用联网搜索</div>
              <div className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                开启后，发消息前会先检索网页参考资料并自动脱敏搜索词；也可以在输入框下方随时开关。
              </div>
            </div>
            <span className="relative inline-flex shrink-0 items-center">
              <input
                type="checkbox"
                checked={webSearch.enabled}
                onChange={(e) => updateWebSearch({ enabled: e.target.checked })}
                className="peer sr-only"
              />
              <span className="h-5 w-9 rounded-full bg-zinc-400/40 transition-colors duration-200 peer-checked:bg-[var(--accent)] peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--accent)]/40" />
              <span className="absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-transform duration-200 peer-checked:translate-x-4" />
            </span>
          </label>

          <div className="space-y-3 rounded-2xl border p-4" style={{ borderColor: 'var(--border-subtle)' }}>
            <div>
              <label className="mb-1 block text-xs" style={{ color: 'var(--text-secondary)' }}>
                搜索引擎
              </label>
              <Select<WebSearchEngine>
                ariaLabel="搜索引擎"
                value={webSearch.engine}
                onChange={(engine) => {
                  updateWebSearch({ engine });
                  setSearchTestMsg(null);
                }}
                options={WEB_SEARCH_ENGINES.map((e) => ({
                  value: e.id,
                  label: `${e.name}（${e.badge}）`,
                  description: e.desc,
                }))}
              />
            </div>

            <div>
              <label className="mb-1 block text-xs" style={{ color: 'var(--text-secondary)' }}>
                每次返回结果数量
              </label>
              <Select<string>
                ariaLabel="每次返回结果数量"
                value={String(webSearch.maxResults)}
                onChange={(v) => updateWebSearch({ maxResults: Number(v) })}
                options={[
                  { value: '3', label: '3 条（精简省 Token）' },
                  { value: '5', label: '5 条' },
                  { value: '6', label: '6 条（推荐）' },
                  { value: '8', label: '8 条' },
                  { value: '10', label: '10 条（更全面）' },
                ]}
              />
            </div>

            {webSearch.engine === 'custom' && (
              <div className="space-y-3 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
                <div>
                  <label className="mb-1 block text-xs" style={{ color: 'var(--text-secondary)' }}>
                    搜索接口地址
                  </label>
                  <input
                    type="text"
                    value={webSearch.customUrl ?? ''}
                    onChange={(e) => updateWebSearch({ customUrl: e.target.value })}
                    placeholder="https://api.example.com/v1/search"
                    className="w-full rounded-xl border px-3 py-2 font-mono text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--bg-app)',
                      borderColor: 'var(--border-strong)',
                      color: 'var(--text-primary)',
                    }}
                  />
                  <p className="mt-1 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                    兼容标准 JSON 搜索 API（优先 POST，404/405 自动回退 GET）。
                  </p>
                </div>

                <div>
                  <label className="mb-1 block text-xs" style={{ color: 'var(--text-secondary)' }}>
                    API Key（可选）
                  </label>
                  <div className="relative">
                    <input
                      type={showTavilyKey ? 'text' : 'password'}
                      value={webSearch.customApiKey ?? ''}
                      onChange={(e) => updateWebSearch({ customApiKey: e.target.value })}
                      placeholder="填入你的搜索服务 API Key（留空可用于免 Key 接口）"
                      className="w-full rounded-xl border py-2 pr-9 pl-3 font-mono text-xs outline-none"
                      style={{
                        backgroundColor: 'var(--bg-app)',
                        borderColor: 'var(--border-strong)',
                        color: 'var(--text-primary)',
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => setShowTavilyKey((v) => !v)}
                      className="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer rounded-md p-1 transition hover:bg-[var(--bg-hover)]"
                      style={{ color: 'var(--text-muted)' }}
                      aria-label={showTavilyKey ? '隐藏 Key' : '显示 Key'}
                    >
                      {showTavilyKey ? (
                        <EyeOff className="h-3.5 w-3.5" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs" style={{ color: 'var(--text-secondary)' }}>
                    鉴权方式
                  </label>
                  <Select<CustomSearchAuthHeader>
                    ariaLabel="鉴权方式"
                    value={webSearch.customAuthHeader ?? 'bearer'}
                    onChange={(customAuthHeader) => updateWebSearch({ customAuthHeader })}
                    options={[
                      { value: 'bearer', label: 'Authorization: Bearer' },
                      { value: 'x-api-key', label: 'X-API-Key' },
                    ]}
                  />
                </div>
              </div>
            )}

            {searchTestMsg && (
              <div
                className={`rounded-xl px-3 py-2 text-[11px] ${
                  searchTestMsg.type === 'ok'
                    ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-300'
                    : 'bg-red-500/10 text-red-600 dark:text-red-300'
                }`}
              >
                {searchTestMsg.text}
              </div>
            )}
          </div>
        </section>
      ) : (
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h3
            className="text-xs font-semibold uppercase tracking-wide"
            style={{ color: 'var(--text-muted)' }}
          >
            {t.secLocalProxy}
          </h3>
          {proxyDetected && (
            <button
              type="button"
              onClick={() => void handleTestProxy()}
              disabled={testingProxy || !settings.useLocalProxy}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition hover:bg-[var(--bg-hover)] disabled:opacity-50"
              style={{ borderColor: 'var(--border-strong)' }}
            >
              {testingProxy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              <span>{t.testConnectivity}</span>
            </button>
          )}
        </div>

        <label
          className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border p-3.5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div>
            <div className="flex items-center gap-2 text-xs font-medium">
              <span>{t.enableLocalForward}</span>
              {proxyDetected !== null && (
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] ${
                    proxyDetected
                      ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-300'
                      : 'bg-zinc-500/15 text-zinc-500'
                  }`}
                >
                  {proxyDetected ? t.proxyAvailable : t.proxyStaticMode}
                </span>
              )}
            </div>
            <div className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
              {t.enableLocalForwardDesc}
            </div>
          </div>
          <span className="relative inline-flex shrink-0 items-center">
            <input
              type="checkbox"
              checked={settings.useLocalProxy}
              onChange={(e) => updateSettings({ useLocalProxy: e.target.checked })}
              className="peer sr-only"
            />
            <span className="h-5 w-9 rounded-full bg-zinc-400/40 transition-colors duration-200 peer-checked:bg-[var(--accent)] peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--accent)]/40" />
            <span className="absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-transform duration-200 peer-checked:translate-x-4" />
          </span>
        </label>

        <div className="space-y-3 rounded-2xl border p-4" style={{ borderColor: 'var(--border-subtle)' }}>
          <div>
            <label className="mb-1 block text-xs" style={{ color: 'var(--text-secondary)' }}>
              {t.proxyMode}
            </label>
            <Select<ProxyMode>
              ariaLabel={t.proxyMode}
              value={settings.proxyMode ?? 'system'}
              onChange={(proxyMode) => {
                updateSettings({ proxyMode });
                setProxyTestMsg(null);
              }}
              options={[
                { value: 'system', label: t.proxySystem },
                { value: 'custom', label: t.proxyCustom },
                { value: 'none', label: t.proxyNone },
              ]}
            />
          </div>

          {(settings.proxyMode ?? 'system') === 'system' && (
            <div
              className="flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-[11px]"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                color: 'var(--text-secondary)',
              }}
            >
              <span className="truncate">
                {proxyStatus?.systemProxy
                  ? `已检测到系统代理：${proxyStatus.systemProxy}（${
                      proxyStatus.source === 'windows-registry' ? 'Windows 系统设置' : '环境变量'
                    }）`
                  : proxyDetected === false
                    ? '当前为纯静态模式，无法读取系统代理'
                    : '未检测到启用的系统代理，将直连请求'}
              </span>
              {proxyDetected && (
                <button
                  type="button"
                  onClick={() => void refreshSystemProxy(true)}
                  className="shrink-0 cursor-pointer rounded px-1.5 py-0.5 text-[11px] font-medium transition hover:bg-[var(--bg-hover)]"
                  style={{ color: 'var(--accent)' }}
                >
                  {t.redetect}
                </button>
              )}
            </div>
          )}

          {(settings.proxyMode ?? 'system') === 'custom' && (
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs" style={{ color: 'var(--text-secondary)' }}>
                  代理类型
                </label>
                <Select<ProxyProtocol>
                  ariaLabel="代理类型"
                  value={proxyFields.protocol}
                  onChange={(protocol) => updateProxyField('protocol', protocol)}
                  options={[
                    { value: 'http', label: 'HTTP' },
                    { value: 'https', label: 'HTTPS' },
                    { value: 'socks5', label: 'SOCKS5' },
                  ]}
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_140px]">
                <div>
                  <label className="mb-1 block text-xs" style={{ color: 'var(--text-secondary)' }}>
                    主机
                  </label>
                  <input
                    type="text"
                    value={proxyFields.host}
                    onChange={(e) => {
                      const val = e.target.value;
                      // Smart paste: pasting a full URL like socks5://127.0.0.1:7890 splits automatically
                      if (/^[a-z][a-z0-9+.-]*:\/\//i.test(val.trim())) {
                        const parsed = parseProxyUrl(val);
                        setProxyFields(parsed);
                        const built = buildProxyUrl(parsed);
                        lastBuiltRef.current = built;
                        updateSettings({ proxyUrl: built });
                        return;
                      }
                      updateProxyField('host', val);
                    }}
                    placeholder="127.0.0.1"
                    className="w-full rounded-xl border px-3 py-2 font-mono text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--bg-app)',
                      borderColor: 'var(--border-strong)',
                      color: 'var(--text-primary)',
                    }}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs" style={{ color: 'var(--text-secondary)' }}>
                    端口
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={proxyFields.port}
                    onChange={(e) => {
                      const digits = e.target.value.replace(/\D/g, '').slice(0, 5);
                      if (!digits || Number(digits) <= 65535) {
                        updateProxyField('port', digits);
                      }
                    }}
                    placeholder="7890"
                    className="w-full rounded-xl border px-3 py-2 font-mono text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--bg-app)',
                      borderColor: 'var(--border-strong)',
                      color: 'var(--text-primary)',
                    }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs" style={{ color: 'var(--text-secondary)' }}>
                    用户名（可选）
                  </label>
                  <input
                    type="text"
                    value={proxyFields.username}
                    onChange={(e) => updateProxyField('username', e.target.value)}
                    placeholder="无认证可留空"
                    autoComplete="off"
                    className="w-full rounded-xl border px-3 py-2 text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--bg-app)',
                      borderColor: 'var(--border-strong)',
                      color: 'var(--text-primary)',
                    }}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs" style={{ color: 'var(--text-secondary)' }}>
                    密码（可选）
                  </label>
                  <div className="relative">
                    <input
                      type={showProxyPwd ? 'text' : 'password'}
                      value={proxyFields.password}
                      onChange={(e) => updateProxyField('password', e.target.value)}
                      placeholder="无认证可留空"
                      autoComplete="new-password"
                      className="w-full rounded-xl border py-2 pr-9 pl-3 text-xs outline-none"
                      style={{
                        backgroundColor: 'var(--bg-app)',
                        borderColor: 'var(--border-strong)',
                        color: 'var(--text-primary)',
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => setShowProxyPwd((v) => !v)}
                      className="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer rounded-md p-1 transition hover:bg-[var(--bg-hover)]"
                      style={{ color: 'var(--text-muted)' }}
                      aria-label={showProxyPwd ? '隐藏密码' : '显示密码'}
                    >
                      {showProxyPwd ? (
                        <EyeOff className="h-3.5 w-3.5" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              </div>

              {proxyFields.host.trim() && (
                <div
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 text-[11px]"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  <span className="truncate font-mono">
                    {maskProxyUrlCredentials(buildProxyUrl(proxyFields))}
                  </span>
                  <span className="shrink-0" style={{ color: 'var(--text-muted)' }}>
                    {proxyFields.password && vaultActive
                      ? '密码已本地 AES-GCM 加密 · 立即生效'
                      : '修改后立即生效，无需重启'}
                  </span>
                </div>
              )}
            </div>
          )}

          {(settings.proxyMode ?? 'system') !== 'none' && (
            <div>
              <label className="mb-1 block text-xs" style={{ color: 'var(--text-secondary)' }}>
                {t.proxyBypass}
              </label>
              <input
                type="text"
                value={settings.proxyBypass ?? 'localhost,127.0.0.1,::1'}
                onChange={(e) => updateSettings({ proxyBypass: e.target.value })}
                placeholder="localhost,127.0.0.1,::1"
                className="w-full rounded-xl border px-3 py-2 font-mono text-xs outline-none"
                style={{
                  backgroundColor: 'var(--bg-app)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)',
                }}
              />
            </div>
          )}

          {proxyTestMsg && (
            <div
              className={`rounded-xl px-3 py-2 text-[11px] ${
                proxyTestMsg.type === 'ok'
                  ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-300'
                  : 'bg-red-500/10 text-red-600 dark:text-red-300'
              }`}
            >
              {proxyTestMsg.text}
            </div>
          )}
        </div>
      </section>
      )}
    </div>
  );
}

function GeneralTab() {
  const { t } = useI18n();
  const settings = useChatStore((s) => s.settings);
  const conversations = useChatStore((s) => s.conversations);
  const providers = useChatStore((s) => s.providers);
  const updateSettings = useChatStore((s) => s.updateSettings);
  const resetSettingsKeepData = useChatStore((s) => s.resetSettingsKeepData);
  const buildBackup = useChatStore((s) => s.buildBackup);
  const restoreBackup = useChatStore((s) => s.restoreBackup);
  const clearAllConversations = useChatStore((s) => s.clearAllConversations);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [exportIncludeKeys, setExportIncludeKeys] = useState(false);
  const [mediaBytes, setMediaBytes] = useState(0);

  useEffect(() => {
    void getTotalImageStorageBytes().then(setMediaBytes);
  }, [conversations]);

  const stats = useMemo(() => {
    const messageCount = conversations.reduce((sum, c) => sum + c.messages.length, 0);
    const enabledProviders = providers.filter((p) => p.enabled).length;
    let totalBytes = mediaBytes;
    try {
      totalBytes += new Blob([
        window.localStorage.getItem('noriless-storage-v1') || '',
      ]).size;
    } catch {
      // ignore
    }
    const sizeText =
      totalBytes > 1024 * 1024
        ? `${(totalBytes / 1024 / 1024).toFixed(2)} MB`
        : `${Math.max(1, Math.round(totalBytes / 1024))} KB`;
    return {
      conversations: conversations.length,
      messages: messageCount,
      enabledProviders,
      sizeText,
    };
  }, [conversations, providers, mediaBytes]);

  const handleImport = async (file: File) => {
    try {
      const raw = await file.text();
      const backup = parseBackupFile(raw);
      const hasBackupKeys = backup.providers.some((p) => p.apiKey && p.apiKey.trim());
      const ok = await confirmDialog({
        title: '确认导入备份',
        message: `内含 ${backup.conversations.length} 个对话、${backup.providers.length} 个服务商、${backup.assistants.length} 个助手。\n当前进行的回复将被中止，现有对话列表会被备份内容替换。${
          !hasBackupKeys ? '\n（此备份不含 API Key，将自动保留你当前已保存的密钥）' : ''
        }`,
        confirmText: '确认导入',
        danger: true,
      });
      if (!ok) return;
      restoreBackup(backup, { keepExistingKeys: true });
      setNotice({ type: 'ok', text: `已恢复 ${backup.conversations.length} 个对话与配置！` });
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : String(err) });
    }
  };

  return (
    <div className="max-w-xl space-y-5">
      {/* Interaction preferences */}
      <section className="space-y-3">
        <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
          {t.secChatBehavior}
        </h3>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs" style={{ color: 'var(--text-secondary)' }}>
              {t.language}
            </label>
            <Select<LanguageMode>
              ariaLabel={t.language}
              value={settings.language ?? 'zh-CN'}
              onChange={(language) => updateSettings({ language })}
              options={LANGUAGE_OPTIONS}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs" style={{ color: 'var(--text-secondary)' }}>
              {t.maxContext}
            </label>
            <input
              type="number"
              min={0}
              max={200}
              value={settings.maxContextMessages}
              onChange={(e) =>
                updateSettings({ maxContextMessages: Math.max(0, Number(e.target.value) || 0) })
              }
              className="w-full rounded-xl border px-3 py-2 text-xs outline-none"
              style={{
                backgroundColor: 'var(--bg-app)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            />
          </div>
        </div>

        <ToggleRow
          title={t.autoTitle}
          description={t.autoTitleDesc}
          checked={settings.autoTitle}
          onChange={(autoTitle) => updateSettings({ autoTitle })}
        />
      </section>

      {/* Message Translation */}
      <section className="space-y-3 border-t pt-4" style={{ borderColor: 'var(--border-subtle)' }}>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
            消息翻译
          </h3>
          {(settings.translateFrom ?? 'en') !== 'auto' && (
            <button
              type="button"
              onClick={() =>
                updateSettings({
                  translateFrom: settings.translateTo ?? 'zh-CN',
                  translateTo: settings.translateFrom ?? 'en',
                })
              }
              className="cursor-pointer rounded-lg border px-2 py-0.5 text-[11px] transition hover:bg-[var(--bg-hover)]"
              style={{
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-secondary)',
              }}
              title="互换源语言与目标语言"
            >
              ⇄ 互换方向
            </button>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs" style={{ color: 'var(--text-secondary)' }}>
              源语言（默认英文）
            </label>
            <Select<string>
              ariaLabel="翻译源语言"
              value={settings.translateFrom ?? 'en'}
              onChange={(translateFrom) => updateSettings({ translateFrom })}
              options={TRANSLATE_SOURCE_OPTIONS.map((o) => ({
                value: o.value,
                label: o.label,
              }))}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs" style={{ color: 'var(--text-secondary)' }}>
              目标语言（默认中文）
            </label>
            <Select<string>
              ariaLabel="翻译目标语言"
              value={settings.translateTo ?? 'zh-CN'}
              onChange={(translateTo) => updateSettings({ translateTo })}
              options={TRANSLATE_TARGET_OPTIONS.map((o) => ({
                value: o.value,
                label: o.label,
              }))}
            />
          </div>
        </div>
        <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
          悬停在任意「你发送的」或「AI 回复的」消息下方点击翻译图标即可就地翻译，使用当前模型并自动经过本地隐私脱敏。
        </div>
      </section>

      {/* Completion Sound */}
      <section className="space-y-3 border-t pt-4" style={{ borderColor: 'var(--border-subtle)' }}>
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
            完成提示音
          </h3>
          <button
            type="button"
            onClick={() =>
              playCompletionSound(
                settings.soundStyle ?? 'dew',
                settings.soundVolume ?? 0.35,
              )
            }
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition hover:bg-[var(--bg-hover)]"
            style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
          >
            <Volume2 className="h-3.5 w-3.5" style={{ color: 'var(--accent)' }} />
            <span>试听</span>
          </button>
        </div>

        <ToggleRow
          title="回复完成时播放轻柔提示音"
          description="依据 NoriLess 风格纯本地合成，无需下载音频，轻盈不打扰"
          checked={settings.soundEnabled ?? true}
          onChange={(soundEnabled) => updateSettings({ soundEnabled })}
        />

        <div
          className="space-y-3 rounded-2xl border p-3.5 transition"
          style={{
            borderColor: 'var(--border-subtle)',
            opacity: (settings.soundEnabled ?? true) ? 1 : 0.55,
          }}
        >
          <div>
            <div className="mb-2 text-xs" style={{ color: 'var(--text-secondary)' }}>
              音色风格（点击即可试听）
            </div>
            <div className="grid gap-1.5 sm:grid-cols-2">
              {SOUND_OPTIONS.map((opt) => {
                const active = (settings.soundStyle ?? 'dew') === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      updateSettings({ soundStyle: opt.value });
                      playCompletionSound(opt.value, settings.soundVolume ?? 0.35);
                    }}
                    className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition hover:bg-[var(--bg-hover)]"
                    style={{
                      borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                      backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-app)',
                    }}
                  >
                    <div className="min-w-0">
                      <div
                        className="text-xs font-medium"
                        style={{ color: active ? 'var(--accent)' : 'var(--text-primary)' }}
                      >
                        {opt.label}
                      </div>
                      <div className="truncate text-[10px]" style={{ color: 'var(--text-muted)' }}>
                        {opt.desc}
                      </div>
                    </div>
                    <Volume2
                      className="h-3.5 w-3.5 shrink-0"
                      style={{ color: active ? 'var(--accent)' : 'var(--text-muted)', opacity: active ? 1 : 0.55 }}
                    />
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pt-1">
            <div className="mb-1 flex items-center justify-between text-xs">
              <span style={{ color: 'var(--text-secondary)' }}>音量</span>
              <span className="font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {Math.round((settings.soundVolume ?? 0.35) * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0.05}
              max={1}
              step={0.05}
              disabled={!(settings.soundEnabled ?? true)}
              value={settings.soundVolume ?? 0.35}
              onChange={(e) => updateSettings({ soundVolume: Number(e.target.value) })}
              className="w-full accent-[var(--accent)]"
            />
          </div>

          <ToggleRow
            title="仅在窗口不在前台时响铃"
            description="切换到其他标签页或软件时才提醒，当前正在聊天时保持安静"
            checked={Boolean(settings.soundOnlyInBackground)}
            onChange={(soundOnlyInBackground) => updateSettings({ soundOnlyInBackground })}
          />
        </div>
      </section>

      {/* Data & Backup */}
      <section className="space-y-3 border-t pt-4" style={{ borderColor: 'var(--border-subtle)' }}>
        <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
          {t.secDataBackup}
        </h3>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            { label: t.statChats, value: stats.conversations },
            { label: t.statMessages, value: stats.messages },
            { label: t.statProviders, value: stats.enabledProviders },
            { label: t.statStorage, value: stats.sizeText },
          ].map((item) => (
            <div
              key={item.label}
              className="rounded-xl border px-3 py-2.5 text-center"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <div className="text-sm font-semibold">{item.value}</div>
              <div className="mt-0.5 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                {item.label}
              </div>
            </div>
          ))}
        </div>

        {notice && (
          <div
            className={`flex items-center gap-2 rounded-xl px-3 py-2 text-xs ${
              notice.type === 'ok'
                ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-300'
                : 'bg-red-500/10 text-red-600 dark:text-red-300'
            }`}
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{notice.text}</span>
          </div>
        )}

        <label
          className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border px-3 py-2 text-xs"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <span>导出备份时包含 API Key（默认关闭以防密钥泄露）</span>
          <span className="relative inline-flex shrink-0 items-center">
            <input
              type="checkbox"
              checked={exportIncludeKeys}
              onChange={(e) => setExportIncludeKeys(e.target.checked)}
              className="peer sr-only"
            />
            <span className="h-5 w-9 rounded-full bg-zinc-400/40 transition-colors duration-200 peer-checked:bg-[var(--accent)] peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--accent)]/40" />
            <span className="absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-transform duration-200 peer-checked:translate-x-4" />
          </span>
        </label>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              void (async () => {
                if (exportIncludeKeys) {
                  const ok = await confirmDialog({
                    title: '导出含明文 API Key 的备份',
                    message: '导出的 JSON 备份将包含明文 API Key，请勿发送给他人或上传到网盘。确定继续？',
                    confirmText: '继续导出',
                    danger: true,
                  });
                  if (!ok) return;
                }
                const res = await exportFullBackup(buildBackup(), {
                  includeApiKeys: exportIncludeKeys,
                  pickLocation: true,
                });
                if (!res.saved) return;
                const where =
                  res.method === 'picker'
                    ? '你选择的位置'
                    : '系统默认「下载 (Downloads)」文件夹';
                setNotice({
                  type: 'ok',
                  text: exportIncludeKeys
                    ? `已导出「${res.filename}」到${where}（含 API Key，请妥善保管）。`
                    : `已导出「${res.filename}」到${where}（已自动剥离 API Key 与代理密码）。`,
                });
              })();
            }}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-medium transition hover:bg-[var(--bg-hover)]"
            style={{ borderColor: 'var(--border-strong)' }}
          >
            <Download className="h-3.5 w-3.5" />
            <span>{t.exportAll}</span>
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept="application/json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleImport(file);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-medium transition hover:bg-[var(--bg-hover)]"
            style={{ borderColor: 'var(--border-strong)' }}
          >
            <Upload className="h-3.5 w-3.5" />
            <span>{t.importBackup}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              void (async () => {
                if (!isTauriRuntime()) {
                  setNotice({
                    type: 'ok',
                    text: '浏览器预览模式下数据保存在当前浏览器存储中；请在 Windows 桌面版客户端中使用此按钮打开本地数据目录。',
                  });
                  return;
                }
                try {
                  const { invoke } = await import('@tauri-apps/api/core');
                  const dir = await invoke<string>('open_data_dir');
                  setNotice({
                    type: 'ok',
                    text: `已打开本地数据目录：${dir}`,
                  });
                } catch (err) {
                  setNotice({
                    type: 'err',
                    text: `打开数据目录失败：${err instanceof Error ? err.message : String(err)}`,
                  });
                }
              })();
            }}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-medium transition hover:bg-[var(--bg-hover)]"
            style={{ borderColor: 'var(--border-strong)' }}
            title="打开 NoriLess 在本机保存配置与加密密钥的数据目录"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            <span>打开数据目录</span>
          </button>

          <button
            type="button"
            onClick={() => {
              void (async () => {
                const ok = await confirmDialog({
                  title: t.resetDefaults,
                  message: t.confirmResetDefaults,
                  confirmText: t.resetDefaults,
                  cancelText: t.cancel,
                  danger: true,
                });
                if (ok) {
                  resetSettingsKeepData();
                  setNotice({ type: 'ok', text: t.resetDefaults });
                }
              })();
            }}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-medium transition hover:bg-[var(--bg-hover)]"
            style={{ borderColor: 'var(--border-strong)', color: 'var(--text-secondary)' }}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>{t.resetDefaults}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              void (async () => {
                const ok = await confirmDialog({
                  title: t.clearAllChats,
                  message: t.confirmClearAll,
                  confirmText: t.clearAllChats,
                  cancelText: t.cancel,
                  danger: true,
                });
                if (ok) {
                  clearAllConversations();
                  setNotice({ type: 'ok', text: t.clearAllChats });
                }
              })();
            }}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-red-500/30 px-3.5 py-2 text-xs font-medium text-red-500 transition hover:bg-red-500/10"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>{t.clearAllChats}</span>
          </button>
        </div>

        <p className="text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
          {t.localOnlyNote} 「{t.resetDefaults}」不会清除你已添加的服务商、模型、API Key 或历史对话。
        </p>
      </section>
    </div>
  );
}

function formatBytesMB(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function AboutTab() {
  const { t } = useI18n();
  const settings = useChatStore((s) => s.settings);
  const availableUpdate = useChatStore((s) => s.availableUpdate);
  const setAvailableUpdate = useChatStore((s) => s.setAvailableUpdate);

  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<GithubUpdateResult | null>(availableUpdate);

  useEffect(() => {
    if (availableUpdate?.status === 'update-available' && !result) {
      setResult(availableUpdate);
    }
  }, [availableUpdate, result]);
  const [installMode, setInstallMode] = useState<'nsis' | 'portable' | null>(null);
  const [updating, setUpdating] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [progress, setProgress] = useState<{
    phase: string;
    downloaded: number;
    total: number;
    message: string;
  } | null>(null);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let active = true;
    void (async () => {
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        const info = await invoke<{ isTauri: boolean; mode: 'nsis' | 'portable' }>(
          'update_get_install_info',
        );
        if (active && info?.mode) setInstallMode(info.mode);
      } catch {
        // older desktop build without update command
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let active = true;
    let unlisten: (() => void) | undefined;
    void (async () => {
      try {
        const { listen } = await import('@tauri-apps/api/event');
        const un = await listen<{
          phase: string;
          downloaded: number;
          total: number;
          message: string;
        }>('noriless-update-progress', (event) => {
          if (active && event.payload) setProgress(event.payload);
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
  }, []);

  const handleCheckUpdate = async () => {
    setChecking(true);
    setResult(null);
    setUpdateError(null);
    setProgress(null);
    const res = await checkGithubUpdate(OFFICIAL_GITHUB_REPO, APP_VERSION, {
      useLocalProxy: settings.useLocalProxy,
      proxy: {
        mode: settings.proxyMode ?? 'system',
        url: settings.proxyUrl ?? '',
        bypass: settings.proxyBypass ?? 'localhost,127.0.0.1,::1',
      },
    });
    setChecking(false);
    setResult(res);
    if (res.status === 'update-available') {
      setAvailableUpdate(res);
    } else if (res.status === 'up-to-date') {
      setAvailableUpdate(null);
    }
  };

  const targetAsset =
    result?.status === 'update-available' && installMode
      ? installMode === 'nsis'
        ? result.assets?.installer
        : result.assets?.portable
      : undefined;
  const checksumsAsset =
    result?.status === 'update-available' ? result.assets?.checksums : undefined;
  const canAutoUpdate = Boolean(
    isTauriRuntime() && installMode && targetAsset && checksumsAsset,
  );

  const handleAutoUpdate = async () => {
    if (!targetAsset || !checksumsAsset || !installMode) return;
    setUpdating(true);
    setUpdateError(null);
    setProgress({ phase: 'downloading', downloaded: 0, total: targetAsset.size, message: '准备下载更新...' });
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('update_download_and_install', {
        assetUrl: targetAsset.url,
        assetName: targetAsset.name,
        checksumsUrl: checksumsAsset.url,
        mode: installMode,
        proxy: {
          mode: settings.proxyMode ?? 'system',
          url: settings.proxyUrl ?? '',
          bypass: settings.proxyBypass ?? 'localhost,127.0.0.1,::1',
        },
      });
    } catch (err) {
      setUpdating(false);
      setProgress(null);
      setUpdateError(err instanceof Error ? err.message : String(err));
    }
  };

  const progressPct =
    progress && progress.total > 0
      ? Math.min(100, Math.round((progress.downloaded / progress.total) * 100))
      : progress?.phase === 'verifying' ||
          progress?.phase === 'extracting' ||
          progress?.phase === 'installing'
        ? 100
        : 0;

  return (
    <div className="max-w-xl space-y-5">
      {/* Brand card */}
      <div
        className="flex flex-col items-center rounded-2xl border px-6 py-7 text-center"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <img
          src="/noriless-logo.png"
          alt="NoriLess"
          className="h-[72px] w-[72px] rounded-[22%] object-cover shadow-md"
        />
        <h3 className="mt-3 text-lg font-semibold tracking-tight">NoriLess</h3>
        <div className="mt-1 flex flex-wrap items-center justify-center gap-2 text-xs" style={{ color: 'var(--text-muted)' }}>
          <span
            className="rounded-full px-2 py-0.5 font-mono text-[11px]"
            style={{
              backgroundColor: 'var(--accent-soft)',
              color: 'var(--accent)',
            }}
          >
            v{APP_VERSION}
          </span>
          {installMode && (
            <span
              className="rounded-full border px-2 py-0.5 text-[10px]"
              style={{
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-secondary)',
              }}
            >
              {installMode === 'nsis' ? '安装版' : '便携版'}
            </span>
          )}
          <span>{t.appSlogan.replace(/[。.]$/, '')}</span>
        </div>
        <p className="mt-3 max-w-sm text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
          {t.aboutDesc}
        </p>
      </div>

      {/* Check for updates */}
      <section className="space-y-3">
        <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
          {t.secUpdate}
        </h3>
        <div className="space-y-3 rounded-2xl border p-4" style={{ borderColor: 'var(--border-subtle)' }}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs font-medium">
                <span>当前版本</span>
                <span
                  className="rounded-md px-1.5 py-0.5 font-mono text-[11px]"
                  style={{
                    backgroundColor: 'var(--accent-soft)',
                    color: 'var(--accent)',
                  }}
                >
                  v{APP_VERSION}
                </span>
                {installMode && (
                  <span
                    className="rounded-md border px-1.5 py-0.5 text-[10px] font-normal"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    {installMode === 'nsis' ? '安装版' : '便携版'}
                  </span>
                )}
              </div>
              <div className="mt-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                点击检查官方最新版本，发现更新后可一键下载并覆盖重启。
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleCheckUpdate()}
              disabled={checking || updating}
              className="inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-medium text-white transition hover:opacity-90 disabled:opacity-50"
              style={{ backgroundColor: 'var(--accent)' }}
            >
              {checking ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              <span>{t.checkUpdate}</span>
            </button>
          </div>

          {result && (
            <div
              className={`space-y-3 rounded-xl px-3.5 py-3 text-xs ${
                result.status === 'error'
                  ? 'bg-red-500/10 text-red-600 dark:text-red-300'
                  : result.status === 'update-available'
                    ? 'border'
                    : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-300'
              }`}
              style={
                result.status === 'update-available'
                  ? {
                      backgroundColor: 'var(--bg-elevated)',
                      borderColor: 'var(--border-strong)',
                      color: 'var(--text-primary)',
                    }
                  : undefined
              }
            >
              <div className="flex flex-wrap items-center justify-between gap-2 font-medium">
                <span
                  className={
                    result.status === 'update-available'
                      ? 'text-amber-600 dark:text-amber-300'
                      : ''
                  }
                >
                  {result.status === 'up-to-date' &&
                    `${t.upToDate} (v${APP_VERSION})`}
                  {result.status === 'update-available' &&
                    `${t.updateFound}${result.latestVersion}`}
                  {result.status === 'error' && result.message}
                </span>
                {result.releaseUrl && /^https:\/\//i.test(result.releaseUrl) && (
                  <a
                    href={result.releaseUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] underline hover:opacity-80"
                    style={{ color: 'var(--accent)' }}
                  >
                    <span>{t.viewRelease}</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>

              {result.status === 'update-available' && result.releaseNotes && (
                <div
                  className="max-h-44 overflow-y-auto rounded-lg border px-3 py-2 text-[11.5px]"
                  style={{
                    backgroundColor: 'var(--bg-app)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <MarkdownRenderer
                    content={result.releaseNotes.slice(0, 1800)}
                    preserveLineBreaks={true}
                  />
                </div>
              )}

              {result.status === 'update-available' && canAutoUpdate && targetAsset && (
                <div className="space-y-2 pt-0.5">
                  {progress && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                        <span>{progress.message}</span>
                        {progress.total > 0 && (
                          <span className="font-mono">
                            {formatBytesMB(progress.downloaded)} / {formatBytesMB(progress.total)} ({progressPct}%)
                          </span>
                        )}
                      </div>
                      <div
                        className="h-2 w-full overflow-hidden rounded-full"
                        style={{ backgroundColor: 'var(--bg-app)' }}
                      >
                        <div
                          className="h-full rounded-full transition-all duration-150"
                          style={{
                            width: `${progressPct}%`,
                            backgroundColor: 'var(--accent)',
                          }}
                        />
                      </div>
                    </div>
                  )}

                  {updateError && (
                    <div className="rounded-lg bg-red-500/10 px-2.5 py-2 text-[11px] text-red-600 dark:text-red-300">
                      {updateError}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {installMode === 'nsis' ? '将下载安装包并静默覆盖重启' : '将下载便携包并自动替换 exe 重启'}
                      {targetAsset.size > 0 ? ` · ${formatBytesMB(targetAsset.size)}` : ''}
                      {' · 强制校验 SHA-256'}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleAutoUpdate()}
                      disabled={updating}
                      className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-medium text-white shadow-sm transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
                      style={{ backgroundColor: 'var(--accent)' }}
                    >
                      {updating ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Download className="h-3.5 w-3.5" />
                      )}
                      <span>{updating ? '正在更新...' : '立即下载并更新'}</span>
                    </button>
                  </div>
                </div>
              )}

              {result.status === 'update-available' && !canAutoUpdate && isTauriRuntime() && !installMode && (
                <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  当前旧版客户端暂不支持应用内自动覆盖，请先点右上角「查看 Release」下载一次新版；更新后即可一键自动更新。
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            <span>自动复用「网络代理」设置，仅从官方 Releases 下载并校验 SHA-256。</span>
            <a
              href={`https://github.com/${OFFICIAL_GITHUB_REPO}/releases`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex shrink-0 items-center gap-1 underline hover:opacity-80"
              style={{ color: 'var(--accent)' }}
            >
              <span>历史版本 / 回退</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>
      </section>
    </div>
  );
}

type BindableShortcutKey =
  | 'newChat'
  | 'searchChats'
  | 'searchInChat'
  | 'toggleSidebar'
  | 'openSettings';

function ShortcutsTab() {
  const settings = useChatStore((s) => s.settings);
  const updateSettings = useChatStore((s) => s.updateSettings);
  const { t } = useI18n();

  const shortcuts = mergeShortcutSettings(settings.shortcuts);
  const [recordingKey, setRecordingKey] = useState<BindableShortcutKey | null>(null);
  const [conflictMsg, setConflictMsg] = useState<string | null>(null);

  const items: Array<{ key: BindableShortcutKey; label: string; desc: string }> = [
    { key: 'newChat', label: t.newChat, desc: '快速开启一段新对话（桌面端常用）' },
    { key: 'searchChats', label: '搜索所有对话', desc: '聚焦左侧对话搜索框' },
    { key: 'searchInChat', label: '搜索当前对话', desc: '在当前消息中查找关键词' },
    { key: 'toggleSidebar', label: '切换侧边栏', desc: '展开或收起左侧对话列表' },
    { key: 'openSettings', label: t.settingsTitle, desc: '打开设置窗口' },
  ];

  useEffect(() => {
    if (!recordingKey) return;
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        setRecordingKey(null);
        setConflictMsg(null);
        return;
      }
      if (e.key === 'Backspace' || e.key === 'Delete') {
        updateSettings({
          shortcuts: {
            ...shortcuts,
            bindings: { ...shortcuts.bindings, [recordingKey]: '' },
          },
        });
        setRecordingKey(null);
        setConflictMsg(null);
        return;
      }
      const combo = eventToShortcut(e);
      if (!combo) return;

      const conflict = items.find(
        (it) => it.key !== recordingKey && shortcuts.bindings[it.key] === combo,
      );
      if (conflict) {
        setConflictMsg(`快捷键 ${formatShortcut(combo)} 已被「${conflict.label}」占用`);
        return;
      }

      updateSettings({
        shortcuts: {
          ...shortcuts,
          bindings: { ...shortcuts.bindings, [recordingKey]: combo },
        },
      });
      setRecordingKey(null);
      setConflictMsg(null);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [recordingKey, shortcuts, updateSettings]);

  const handleResetDefaults = () => {
    setRecordingKey(null);
    setConflictMsg(null);
    updateSettings({
      sendShortcut: 'enter',
      shortcuts: {
        enabled: DEFAULT_SHORTCUTS.enabled,
        bindings: { ...DEFAULT_SHORTCUTS.bindings },
      },
    });
  };

  return (
    <div className="max-w-xl space-y-5">
      {/* Master toggle + Reset */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3.5" style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
            启用全局快捷键
          </div>
          <div className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            关闭后禁用下方所有全局快捷键（保留基础输入框发送与 Esc 关闭弹窗）
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2.5">
          <button
            type="button"
            onClick={handleResetDefaults}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition hover:bg-[var(--bg-hover)]"
            style={{
              borderColor: 'var(--border-strong)',
              color: 'var(--text-secondary)',
            }}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>恢复默认</span>
          </button>
          <button
            type="button"
            role="switch"
            aria-checked={shortcuts.enabled}
            aria-label="启用全局快捷键"
            onClick={() => {
              setRecordingKey(null);
              setConflictMsg(null);
              updateSettings({
                shortcuts: { ...shortcuts, enabled: !shortcuts.enabled },
              });
            }}
            className="relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition-colors"
            style={{
              backgroundColor: shortcuts.enabled ? 'var(--accent)' : 'var(--border-strong)',
            }}
          >
            <span
              className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
                shortcuts.enabled ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>
      </section>

      {/* Send shortcut mode */}
      <section className="space-y-2.5">
        <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
          {t.sendShortcut}
        </h3>
        <div
          className="rounded-2xl border p-4"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <Select<SendShortcut>
            ariaLabel={t.sendShortcut}
            value={settings.sendShortcut}
            onChange={(sendShortcut) => updateSettings({ sendShortcut })}
            options={[
              { value: 'enter', label: t.shortcutEnterOption },
              { value: 'ctrl-enter', label: t.shortcutCtrlEnterOption },
            ]}
          />
        </div>
      </section>

      {/* Custom global bindings */}
      <section className={`space-y-2.5 transition-opacity ${shortcuts.enabled ? '' : 'pointer-events-none opacity-45'}`}>
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
            自定义快捷键
          </h3>
          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
            点击按键修改，按 Esc 取消
          </span>
        </div>

        {conflictMsg && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-600 dark:text-amber-300">
            {conflictMsg}
          </div>
        )}

        <div
          className="divide-y rounded-2xl border"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          {items.map((item) => {
            const isRecording = recordingKey === item.key;
            const binding = shortcuts.bindings[item.key];
            return (
              <div
                key={item.key}
                className="flex items-center justify-between gap-3 px-4 py-3"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div className="min-w-0">
                  <div className="text-xs font-medium" style={{ color: 'var(--text-primary)' }}>
                    {item.label}
                  </div>
                  <div className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    {item.desc}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setConflictMsg(null);
                      setRecordingKey(isRecording ? null : item.key);
                    }}
                    className="min-w-[96px] cursor-pointer rounded-lg border px-2.5 py-1 font-mono text-[11px] transition"
                    style={{
                      backgroundColor: isRecording ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                      borderColor: isRecording ? 'var(--accent)' : 'var(--border-strong)',
                      color: isRecording ? 'var(--accent)' : binding ? 'var(--text-primary)' : 'var(--text-muted)',
                    }}
                  >
                    {isRecording ? '请按键...' : formatShortcut(binding)}
                  </button>
                  {binding && !isRecording && (
                    <button
                      type="button"
                      onClick={() =>
                        updateSettings({
                          shortcuts: {
                            ...shortcuts,
                            bindings: { ...shortcuts.bindings, [item.key]: '' },
                          },
                        })
                      }
                      title="清除此快捷键"
                      aria-label={`清除${item.label}快捷键`}
                      className="cursor-pointer rounded-md p-1 transition hover:bg-[var(--bg-hover)]"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}

          {/* Double-Esc stop streaming toggle */}
          <div
            className="flex items-center justify-between gap-3 px-4 py-3"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div className="min-w-0">
              <div className="text-xs font-medium" style={{ color: 'var(--text-primary)' }}>
                双击 Esc 停止生成
              </div>
              <div className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                连续按两次 Esc 停止当前输出（防误触）
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={shortcuts.bindings.doubleEscStop}
              aria-label="双击 Esc 停止生成"
              onClick={() =>
                updateSettings({
                  shortcuts: {
                    ...shortcuts,
                    bindings: {
                      ...shortcuts.bindings,
                      doubleEscStop: !shortcuts.bindings.doubleEscStop,
                    },
                  },
                })
              }
              className="relative h-5 w-9 shrink-0 cursor-pointer rounded-full transition-colors"
              style={{
                backgroundColor: shortcuts.bindings.doubleEscStop
                  ? 'var(--accent)'
                  : 'var(--border-strong)',
              }}
            >
              <span
                className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${
                  shortcuts.bindings.doubleEscStop ? 'translate-x-4' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}

function PrivacyTab() {
  const settings = useChatStore((s) => s.settings);
  const updateSettings = useChatStore((s) => s.updateSettings);
  const privacy = { ...DEFAULT_SETTINGS.privacy, ...(settings.privacy ?? {}) };

  const [sampleText, setSampleText] = useState(
    '用户 550e8400-e29b-41d4-a716-446655440000，邮箱 alice@company.com，手机 13812345678，服务器 192.168.10.25，密钥 sk-proj-1234567890abcdefghijklmnop，地址：北京市朝阳区建国路88号SOHO现代城A座1201室',
  );

  const patchPrivacy = (patch: Partial<typeof privacy>) => {
    updateSettings({ privacy: { ...privacy, ...patch } });
  };

  const preview = useMemo(() => {
    const ctx = createRedactionContext();
    const redacted = redactText(sampleText, privacy, ctx);
    return { redacted, total: ctx.total, counts: ctx.counts };
  }, [sampleText, privacy]);

  const countEntries = Object.entries(preview.counts);

  return (
    <div className="max-w-xl space-y-5">
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
            本地隐私脱敏
          </h3>
          <span
            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium"
            style={{
              backgroundColor: privacy.enabled ? 'var(--accent-soft)' : 'var(--bg-elevated)',
              color: privacy.enabled ? 'var(--accent)' : 'var(--text-muted)',
            }}
          >
            <ShieldCheck className="h-3 w-3" />
            <span>{privacy.enabled ? '防护中' : '已关闭'}</span>
          </span>
        </div>

        <ToggleRow
          title="启用本地隐私脱敏"
          description="发往模型厂商前，在本地自动遮蔽敏感信息，厂商永远看不到原文（含文本附件）"
          checked={privacy.enabled}
          onChange={(enabled) => patchPrivacy({ enabled })}
        />

        <ToggleRow
          title="强力防护（宽松匹配，推荐）"
          description="宁可多护不错漏：额外遮蔽 10 位以上纯数字、无前缀随机长密钥、未过校验位的证件/卡号，以及 QQ/验证码/学号/工号"
          checked={privacy.strictMode}
          onChange={(strictMode) => patchPrivacy({ strictMode })}
        />

        <ToggleRow
          title="仿形脱敏（密钥保持原格式）"
          description="将 sk-proj-xxxx 替换为相同前缀与长度的假密钥，不破坏代码格式校验，AI 也不会追问占位符"
          checked={privacy.shapePreserving}
          onChange={(shapePreserving) => patchPrivacy({ shapePreserving })}
        />

        <ToggleRow
          title="同时对 AI 回复进行脱敏检测与记录"
          description="检查模型回复与思考内容中的敏感信息并写入脱敏记录，且在后续轮次中自动记住并继续脱敏（仅存内存，刷新清空）"
          checked={privacy.redactAiReplies ?? true}
          onChange={(redactAiReplies) => patchPrivacy({ redactAiReplies })}
        />

        <ToggleRow
          title="AI 回复也在本机屏幕上遮蔽显示"
          description="开启后，模型回复里出现的手机号、密钥、地址等敏感信息在屏幕上也直接显示为占位符"
          checked={Boolean(privacy.maskAiRepliesOnScreen)}
          onChange={(maskAiRepliesOnScreen) => patchPrivacy({ maskAiRepliesOnScreen })}
        />

        <ToggleRow
          title="在回复中自动还原真实内容"
          description="当 AI 在回复里引用占位符或仿形假密钥时，仅在你本机屏幕上还原为原文"
          checked={privacy.restoreInReplies}
          onChange={(restoreInReplies) => patchPrivacy({ restoreInReplies })}
        />

        <div className="grid gap-2 sm:grid-cols-2">
          {[
            { key: 'maskSecrets' as const, label: 'API Key / 私钥 / 连接串' },
            { key: 'maskUuid' as const, label: 'UUID（防拆碎、整串脱敏）' },
            { key: 'maskEmail' as const, label: '电子邮箱地址' },
            { key: 'maskPhone' as const, label: '手机号 / 国际号 / 座机' },
            { key: 'maskIdCard' as const, label: '身份证号（校验位验证）' },
            { key: 'maskBankCard' as const, label: '银行卡号（Luhn 校验）' },
            { key: 'maskUscc' as const, label: '统一社会信用代码（GB 32100）' },
            { key: 'maskIp' as const, label: 'IPv4 / IPv6 / MAC 地址' },
            { key: 'maskAddress' as const, label: '实体地址 / 收货地址' },
          ].map((rule) => (
            <label
              key={rule.key}
              className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs"
              style={{
                borderColor: 'var(--border-subtle)',
                opacity: privacy.enabled ? 1 : 0.55,
              }}
            >
              <span>{rule.label}</span>
              <input
                type="checkbox"
                disabled={!privacy.enabled}
                checked={privacy[rule.key]}
                onChange={(e) => patchPrivacy({ [rule.key]: e.target.checked })}
                className="h-4 w-4 shrink-0 accent-[var(--accent)]"
              />
            </label>
          ))}
        </div>

        <div className="grid gap-3 pt-1 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs" style={{ color: 'var(--text-secondary)' }}>
              自定义敏感词（每行或逗号分隔）
            </label>
            <textarea
              rows={3}
              disabled={!privacy.enabled}
              value={privacy.customTerms}
              onChange={(e) => patchPrivacy({ customTerms: e.target.value })}
              placeholder="公司内部项目名、真实姓名、服务器密码..."
              className="w-full resize-y rounded-xl border px-3 py-2 text-xs outline-none disabled:opacity-55"
              style={{
                backgroundColor: 'var(--bg-app)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs" style={{ color: 'var(--text-secondary)' }}>
              永不脱敏白名单（每行或逗号分隔）
            </label>
            <textarea
              rows={3}
              disabled={!privacy.enabled}
              value={privacy.allowList}
              onChange={(e) => patchPrivacy({ allowList: e.target.value })}
              placeholder="example.com、测试 ID、公开示例密钥..."
              className="w-full resize-y rounded-xl border px-3 py-2 text-xs outline-none disabled:opacity-55"
              style={{
                backgroundColor: 'var(--bg-app)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            />
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs" style={{ color: 'var(--text-secondary)' }}>
            自定义正则规则（每行一条，格式：<code>标签 = 正则表达式</code>）
          </label>
          <textarea
            rows={2}
            disabled={!privacy.enabled}
            value={privacy.customRegex}
            onChange={(e) => patchPrivacy({ customRegex: e.target.value })}
            placeholder="ORDER_ID = ORD-\d{8}-\d{4}"
            className="w-full resize-y rounded-xl border px-3 py-2 font-mono text-xs outline-none disabled:opacity-55"
            style={{
              backgroundColor: 'var(--bg-app)',
              borderColor: 'var(--border-strong)',
              color: 'var(--text-primary)',
            }}
          />
        </div>
      </section>

      {/* Live redaction tester */}
      <section className="space-y-2.5 border-t pt-4" style={{ borderColor: 'var(--border-subtle)' }}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
            脱敏效果实时预览
          </h3>
          <span className="text-[11px]" style={{ color: 'var(--accent)' }}>
            已遮蔽 {preview.total} 项
          </span>
        </div>

        {countEntries.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {countEntries.map(([cat, count]) => (
              <span
                key={cat}
                className="rounded-md px-2 py-0.5 font-mono text-[10px]"
                style={{
                  backgroundColor: 'var(--accent-soft)',
                  color: 'var(--accent)',
                }}
              >
                {cat} ×{count}
              </span>
            ))}
          </div>
        )}

        <textarea
          rows={3}
          value={sampleText}
          onChange={(e) => setSampleText(e.target.value)}
          className="w-full resize-y rounded-xl border px-3 py-2 text-xs outline-none"
          style={{
            backgroundColor: 'var(--bg-app)',
            borderColor: 'var(--border-strong)',
            color: 'var(--text-primary)',
          }}
        />
        <div className="flex flex-wrap gap-1.5">
          {[
            { label: 'UUID', text: 'traceId=550e8400-e29b-41d4-a716-446655440000' },
            { label: '英文+手机', text: 'callme13812345678 / +86 139-8765-4321' },
            { label: '密钥与加粗密码', text: 'OPENAI_API_KEY=sk-proj-1234567890abcdefghijkl\n- **密码：** MySecret@99\n私钥: 0x0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef' },
            { label: 'IP/IPv6/MAC', text: '内网 10.2.3.4，IPv6 2001:db8::1，网卡 00:1A:2B:3C:4D:5E，本机 127.0.0.1' },
            { label: '实体地址', text: '收货地址：上海市浦东新区世纪大道100号环球金融中心2801室' },
          ].map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => setSampleText(preset.text)}
              className="cursor-pointer rounded-lg border px-2 py-1 text-[10px] transition hover:bg-[var(--bg-hover)]"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
            >
              试：{preset.label}
            </button>
          ))}
        </div>
        <div
          className="rounded-xl border px-3 py-2.5 text-xs leading-relaxed break-words whitespace-pre-wrap"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-secondary)',
          }}
        >
          <div className="mb-1 text-[10px] font-medium opacity-70">实际发往模型厂商的内容：</div>
          <div style={{ color: 'var(--text-primary)' }}>{preview.redacted}</div>
        </div>
      </section>

      {/* Security architecture summary */}
      <section className="space-y-2.5 border-t pt-4" style={{ borderColor: 'var(--border-subtle)' }}>
        <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
          内置安全防护（针对同类客户端历史漏洞）
        </h3>
        <div
          className="space-y-2 rounded-2xl border p-4 text-[11px] leading-relaxed"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-secondary)',
          }}
        >
          <div>• <strong>零自定义协议 / 零命令执行</strong>：杜绝点击恶意链接触发远程代码执行（RCE）。</div>
          <div>• <strong>严格链接与图片白名单</strong>：Markdown 仅放行 <code>http/https/mailto</code> 链接与常见位图，拦截 <code>javascript:</code> / SVG 脚本注入。</div>
          <div>• <strong>本地加密存储 API Key 与自定义敏感词</strong>：使用 WebCrypto AES-GCM 256（不可导出密钥存 IndexedDB），<code>localStorage</code> 全程 0 毫秒明文落盘，备份默认不导出 Key。</div>
          <div>• <strong>主页面与预览双层 CSP</strong>：生产构建启用严格内容安全策略；HTML 预览默认断网沙盒，即使手动放行联网也仅限 HTTPS 并封禁本机/内网请求。</div>
          <div>• <strong>本地代理同源令牌防滥用</strong>：强制校验 <code>Host</code> 与 <code>Origin</code> 端口完全一致，并要求随机一次性会话令牌 <code>X-NoriLess-Token</code>，同时拦截重定向至本机/元数据地址。</div>
          <div>• <strong>不加载外部跟踪与 CDN</strong>：图标、公式、高亮与字体全部本地打包，不向第三方上报数据。</div>
          <div>• <strong>文本附件同步脱敏</strong>：上传的 TXT / MD / 代码文件内容同样会经过本地脱敏规则后再发送。</div>
        </div>
      </section>
    </div>
  );
}

function ToggleRow({
  title,
  description,
  checked,
  onChange,
}: {
  title: string;
  description: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label
      className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border p-3"
      style={{ borderColor: 'var(--border-subtle)' }}
    >
      <div>
        <div className="text-xs font-medium">{title}</div>
        <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
          {description}
        </div>
      </div>
      <span className="relative inline-flex shrink-0 items-center">
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          className="peer sr-only"
        />
        <span className="h-5 w-9 rounded-full bg-zinc-400/40 transition-colors duration-200 peer-checked:bg-[var(--accent)] peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--accent)]/40" />
        <span className="absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-transform duration-200 peer-checked:translate-x-4" />
      </span>
    </label>
  );
}
