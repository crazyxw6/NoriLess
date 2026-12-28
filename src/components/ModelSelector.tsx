import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Settings } from 'lucide-react';
import { useChatStore } from '../store/useChatStore';
import { getModelDisplayName } from '../lib/defaults';
import { ModelIcon } from './ModelIcon';
import { useI18n } from '../lib/i18n';

export function ModelSelector() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const wrapperRef = useRef<HTMLDivElement>(null);
  const { t } = useI18n();

  const providers = useChatStore((s) => s.providers);
  const settings = useChatStore((s) => s.settings);
  const activeConv = useChatStore((s) =>
    s.conversations.find((c) => c.id === s.activeConversationId),
  );
  const selectModel = useChatStore((s) => s.selectModel);
  const setSettingsOpen = useChatStore((s) => s.setSettingsOpen);

  const currentProviderId = activeConv?.providerId ?? settings.activeProviderId;
  const currentModel = activeConv?.model ?? settings.activeModel;

  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase();
    return providers
      .filter((p) => p.enabled && p.models.length > 0)
      .map((p) => ({
        provider: p,
        models: q
          ? p.models.filter((m) => {
              const alias = getModelDisplayName(p, m).toLowerCase();
              return (
                m.toLowerCase().includes(q) ||
                alias.includes(q) ||
                p.name.toLowerCase().includes(q)
              );
            })
          : p.models,
      }))
      .filter((g) => g.models.length > 0);
  }, [providers, query]);

  const activeProvider = providers.find((p) => p.id === currentProviderId && p.enabled);
  const currentModelDisplay = getModelDisplayName(activeProvider, currentModel);
  const hasAnyEnabled = providers.some((p) => p.enabled && p.models.length > 0);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!hasAnyEnabled) {
    return (
      <button
        type="button"
        onClick={() => setSettingsOpen(true, 'providers')}
        className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition hover:opacity-90"
        style={{
          borderColor: 'var(--border-strong)',
          backgroundColor: 'var(--accent-soft)',
          color: 'var(--accent)',
        }}
      >
        <Settings className="h-3.5 w-3.5" />
        <span>{t.configureModelApi}</span>
      </button>
    );
  }

  return (
    <div ref={wrapperRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex max-w-[260px] cursor-pointer items-center gap-2 rounded-xl border px-3 py-1.5 text-sm font-medium transition"
        style={{
          borderColor: open ? 'var(--border-strong)' : 'var(--border-subtle)',
          backgroundColor: open ? 'var(--bg-elevated)' : 'var(--bg-surface)',
          color: 'var(--text-primary)',
        }}
        title={activeProvider ? `${activeProvider.name} · ${currentModel}` : currentModel}
      >
        <ModelIcon name={currentModel} fallbackName={activeProvider?.name} size={18} />
        <span className="truncate">{currentModelDisplay}</span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
          style={{ color: 'var(--text-muted)' }}
        />
      </button>

      {open && (
        <div
          className="animate-modal-in absolute right-0 z-40 mt-2 w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border shadow-xl"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-strong)',
          }}
        >
          <div className="border-b p-2" style={{ borderColor: 'var(--border-subtle)' }}>
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t.searchModels}
              autoFocus
              className="w-full rounded-lg px-2.5 py-1.5 text-sm outline-none"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                color: 'var(--text-primary)',
              }}
            />
          </div>

          <div className="max-h-80 overflow-y-auto p-1.5">
            {grouped.length === 0 ? (
              <div
                className="px-3 py-6 text-center text-xs"
                style={{ color: 'var(--text-muted)' }}
              >
                {t.noMatchingModels}
              </div>
            ) : (
              grouped.map(({ provider, models }) => (
                <div key={provider.id} className="mb-2 last:mb-0">
                  <div
                    className="flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold tracking-wide"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    <ModelIcon name={provider.id} fallbackName={provider.name} size={14} />
                    <span>{provider.name}</span>
                  </div>
                  {models.map((m) => {
                    const selected =
                      provider.id === currentProviderId && m === currentModel;
                    const displayName = getModelDisplayName(provider, m);
                    const hasAlias = displayName !== m;
                    return (
                      <button
                        key={`${provider.id}:${m}`}
                        type="button"
                        onClick={() => {
                          selectModel(provider.id, m);
                          setOpen(false);
                          setQuery('');
                        }}
                        className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition"
                        style={{
                          backgroundColor: selected ? 'var(--accent-soft)' : 'transparent',
                          color: selected ? 'var(--accent)' : 'var(--text-primary)',
                        }}
                      >
                        <ModelIcon name={m} fallbackName={provider.name} size={18} />
                        <div className="min-w-0 flex-1">
                          <div className="truncate">{displayName}</div>
                          {hasAlias && (
                            <div
                              className="truncate font-mono text-[10px]"
                              style={{ color: 'var(--text-muted)' }}
                            >
                              {m}
                            </div>
                          )}
                        </div>
                        {selected && <Check className="h-4 w-4 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              ))
            )}
          </div>

          <div className="border-t p-1.5" style={{ borderColor: 'var(--border-subtle)' }}>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setSettingsOpen(true, 'providers');
              }}
              className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium transition hover:opacity-80"
              style={{ color: 'var(--text-secondary)' }}
            >
              <Settings className="h-3.5 w-3.5" />
              <span>{t.manageProviders}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
