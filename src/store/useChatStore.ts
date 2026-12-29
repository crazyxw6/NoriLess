import { create } from 'zustand';
import { persist, type PersistStorage, type StateStorage } from 'zustand/middleware';
import type {
  AppSettings,
  AssistantPreset,
  ChatMessage,
  Conversation,
  ConversationOverrides,
  ExportBackup,
  MemoryItem,
  MemoryScope,
  MessageAttachment,
  ModelOption,
  ProviderConfig,
  RedactionLogEntry,
  RequestLogEntry,
} from '../types';
import { DEFAULT_MEMORY_SETTINGS, formatMemoriesForPrompt } from '../lib/memory';
import {
  DEFAULT_ASSISTANTS,
  DEFAULT_PROVIDERS,
  DEFAULT_SETTINGS,
  createId,
  getModelDisplayName,
} from '../lib/defaults';
import { streamChatCompletion } from '../lib/api';
import { detectMediaModelKind } from '../lib/mediaGen';
import { mergeShortcutSettings } from '../lib/shortcuts';
import {
  buildContextualSearchQuery,
  formatCurrentLocalDateTime,
  formatSearchContextForPrompt,
  performWebSearch,
} from '../lib/webSearch';
import { playCompletionSound } from '../lib/sound';
import {
  decryptSecret,
  encryptSecret,
  getCachedCiphertext,
  isEncryptedSecret,
  isVaultActive,
} from '../lib/keyVault';
import {
  IDB_IMAGE_PREFIX,
  deleteImages,
  getImage,
  isIdbImageRef,
  putImage,
} from '../lib/imageStore';

// Seamless migration from old storage key — delete legacy copy so API keys aren't duplicated
const STORAGE_KEY = 'noriless-storage-v1';
const LEGACY_STORAGE_KEY = 'purechat-storage-v1';
if (typeof window !== 'undefined') {
  try {
    const legacy = window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (legacy) {
      if (!window.localStorage.getItem(STORAGE_KEY)) {
        window.localStorage.setItem(STORAGE_KEY, legacy);
      }
      window.localStorage.removeItem(LEGACY_STORAGE_KEY);
    }
  } catch {
    // ignore storage access issues
  }
}

const activeControllers = new Map<string, AbortController>();
let pendingPersistValue: string | null = null;
let persistTimer: ReturnType<typeof setTimeout> | null = null;
let onPersistErrorCallback: ((msg: string) => void) | null = null;

function collectImageIds(messages: ChatMessage[]): string[] {
  const ids: string[] = [];
  for (const m of messages) {
    for (const a of m.attachments || []) {
      if (a.id && a.kind !== 'text' && a.kind !== 'archive' && a.dataUrl) {
        ids.push(a.id);
      }
    }
  }
  return ids;
}

function hasProxyCredentials(raw: string): boolean {
  if (!raw || isEncryptedSecret(raw)) return false;
  try {
    const u = new URL(raw.includes('://') ? raw : `http://${raw}`);
    return Boolean(u.username || u.password);
  } catch {
    return raw.includes('@');
  }
}

function transformStoredJsonForEncryption(raw: string): {
  json: string;
  needsAsyncEncrypt: boolean;
  imagesToPersist: Array<{ id: string; dataUrl: string }>;
} {
  try {
    const parsed = JSON.parse(raw) as {
      state?: {
        providers?: ProviderConfig[];
        conversations?: Conversation[];
        settings?: AppSettings;
      };
    };
    const providers = parsed?.state?.providers;
    const conversations = parsed?.state?.conversations;
    let needsAsyncEncrypt = false;
    let changed = false;
    const imagesToPersist: Array<{ id: string; dataUrl: string }> = [];

    const nextProviders = Array.isArray(providers)
      ? providers.map((p) => {
          if (!p || !p.apiKey || isEncryptedSecret(p.apiKey)) return p;
          const cached = getCachedCiphertext(p.apiKey);
          if (cached && cached !== p.apiKey) {
            changed = true;
            return { ...p, apiKey: cached };
          }
          // NEVER write plaintext apiKey to localStorage even for 1ms; write '' until ciphertext is cached
          needsAsyncEncrypt = true;
          changed = true;
          return { ...p, apiKey: '' };
        })
      : providers;

    // Offload inline base64 image attachments to IndexedDB so localStorage stays tiny
    const nextConversations = Array.isArray(conversations)
      ? conversations.map((c) => {
          if (!c || !Array.isArray(c.messages)) return c;
          let convChanged = false;
          const nextMsgs = c.messages.map((m) => {
            if (!m || !Array.isArray(m.attachments) || m.attachments.length === 0) return m;
            let msgChanged = false;
            const nextAtts = m.attachments.map((a) => {
              if (
                a &&
                a.id &&
                a.kind !== 'text' &&
                a.kind !== 'archive' &&
                typeof a.dataUrl === 'string' &&
                a.dataUrl.startsWith('data:image/')
              ) {
                imagesToPersist.push({ id: a.id, dataUrl: a.dataUrl });
                msgChanged = true;
                convChanged = true;
                changed = true;
                return { ...a, dataUrl: `${IDB_IMAGE_PREFIX}${a.id}` };
              }
              return a;
            });
            return msgChanged ? { ...m, attachments: nextAtts } : m;
          });
          return convChanged ? { ...c, messages: nextMsgs } : c;
        })
      : conversations;

    let nextSettings = parsed?.state?.settings;
    const rawCustomTerms = nextSettings?.privacy?.customTerms;
    if (rawCustomTerms && !isEncryptedSecret(rawCustomTerms)) {
      const cachedTerms = getCachedCiphertext(rawCustomTerms);
      if (cachedTerms && cachedTerms !== rawCustomTerms) {
        changed = true;
        nextSettings = {
          ...nextSettings!,
          privacy: { ...nextSettings!.privacy, customTerms: cachedTerms },
        };
      } else {
        // NEVER write plaintext custom sensitive terms to localStorage even for 1ms
        needsAsyncEncrypt = true;
        changed = true;
        nextSettings = {
          ...nextSettings!,
          privacy: { ...nextSettings!.privacy, customTerms: '' },
        };
      }
    }

    const rawProxyUrl = nextSettings?.proxyUrl ?? '';
    if (hasProxyCredentials(rawProxyUrl)) {
      const cachedProxy = getCachedCiphertext(rawProxyUrl);
      if (cachedProxy && cachedProxy !== rawProxyUrl) {
        changed = true;
        nextSettings = { ...nextSettings!, proxyUrl: cachedProxy };
      } else {
        // NEVER write plaintext proxy credentials to localStorage
        needsAsyncEncrypt = true;
        changed = true;
        nextSettings = { ...nextSettings!, proxyUrl: '' };
      }
    }

    const rawSearchKey =
      nextSettings?.webSearch?.customApiKey || nextSettings?.webSearch?.tavilyApiKey || '';
    if (rawSearchKey && !isEncryptedSecret(rawSearchKey)) {
      const cachedSearchKey = getCachedCiphertext(rawSearchKey);
      const isCustom = Boolean(nextSettings?.webSearch?.customApiKey);
      if (cachedSearchKey && cachedSearchKey !== rawSearchKey) {
        changed = true;
        nextSettings = {
          ...nextSettings!,
          webSearch: {
            ...nextSettings!.webSearch!,
            ...(isCustom ? { customApiKey: cachedSearchKey } : { tavilyApiKey: cachedSearchKey }),
          },
        };
      } else {
        needsAsyncEncrypt = true;
        changed = true;
        nextSettings = {
          ...nextSettings!,
          webSearch: {
            ...nextSettings!.webSearch!,
            ...(isCustom ? { customApiKey: '' } : { tavilyApiKey: '' }),
          },
        };
      }
    }

    if (!changed) return { json: raw, needsAsyncEncrypt, imagesToPersist };
    return {
      json: JSON.stringify({
        ...parsed,
        state: {
          ...parsed.state,
          providers: nextProviders,
          conversations: nextConversations,
          settings: nextSettings,
        },
      }),
      needsAsyncEncrypt,
      imagesToPersist,
    };
  } catch {
    return { json: raw, needsAsyncEncrypt: false, imagesToPersist: [] };
  }
}

function writeRawPersistNow(raw: string) {
  if (typeof window === 'undefined') return;
  try {
    const { json, needsAsyncEncrypt, imagesToPersist } = transformStoredJsonForEncryption(raw);
    if (imagesToPersist.length > 0) {
      for (const img of imagesToPersist) {
        void putImage(img.id, img.dataUrl);
      }
    }
    window.localStorage.setItem(STORAGE_KEY, json);
    if (needsAsyncEncrypt) {
      void encryptAllProvidersInPlace();
    }
  } catch (err) {
    const isQuota =
      err instanceof DOMException &&
      (err.name === 'QuotaExceededError' || err.code === 22 || err.code === 1014);
    const msg = isQuota
      ? '本地存储空间已满（可能是历史图片附件过多），新消息暂时无法保存。请导出备份并清理部分旧对话。'
      : '本地数据保存失败，请检查浏览器存储权限。';
    onPersistErrorCallback?.(msg);
  }
}

export function flushPendingPersist(): void {
  if (persistTimer !== null) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  if (pendingPersistValue !== null) {
    const val = pendingPersistValue;
    pendingPersistValue = null;
    writeRawPersistNow(val);
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', flushPendingPersist);
  window.addEventListener('beforeunload', flushPendingPersist);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flushPendingPersist();
  });
}

const safeDebouncedStorage: StateStorage = {
  getItem: (name) => {
    if (typeof window === 'undefined') return null;
    try {
      return window.localStorage.getItem(name);
    } catch {
      return null;
    }
  },
  setItem: (name, value) => {
    if (name !== STORAGE_KEY) {
      try {
        window.localStorage.setItem(name, value);
      } catch {
        // ignore
      }
      return;
    }
    pendingPersistValue = value;
    if (persistTimer !== null) return;
    persistTimer = setTimeout(flushPendingPersist, 600);
  },
  removeItem: (name) => {
    if (name === STORAGE_KEY) {
      pendingPersistValue = null;
      if (persistTimer !== null) {
        clearTimeout(persistTimer);
        persistTimer = null;
      }
    }
    try {
      window.localStorage.removeItem(name);
    } catch {
      // ignore
    }
  },
};

let encryptingInFlight = false;
async function encryptAllProvidersInPlace(): Promise<void> {
  if (encryptingInFlight || typeof window === 'undefined') return;
  encryptingInFlight = true;
  try {
    const active = await isVaultActive();
    if (!active) return;

    // Always read live plaintext secrets from IN-MEMORY store (since localStorage strips uncached plaintext)
    const memState = useChatStore.getState();
    const encProviderEntries = await Promise.all(
      memState.providers.map(async (p) => {
        if (!p.apiKey) return [p.id, ''] as const;
        if (isEncryptedSecret(p.apiKey)) return [p.id, p.apiKey] as const;
        const cipher = await encryptSecret(p.apiKey);
        return [p.id, cipher] as const;
      }),
    );
    const encMap = new Map(encProviderEntries);

    const rawTerms = memState.settings.privacy?.customTerms ?? '';
    const encTerms =
      rawTerms && !isEncryptedSecret(rawTerms) ? await encryptSecret(rawTerms) : rawTerms;

    const rawProxy = memState.settings.proxyUrl ?? '';
    const encProxy = hasProxyCredentials(rawProxy) ? await encryptSecret(rawProxy) : rawProxy;

    const rawCustomSearchKey = memState.settings.webSearch?.customApiKey ?? '';
    const encCustomSearchKey =
      rawCustomSearchKey && !isEncryptedSecret(rawCustomSearchKey)
        ? await encryptSecret(rawCustomSearchKey)
        : rawCustomSearchKey;

    const rawTavily = memState.settings.webSearch?.tavilyApiKey ?? '';
    const encTavily =
      rawTavily && !isEncryptedSecret(rawTavily) ? await encryptSecret(rawTavily) : rawTavily;

    const latestRaw = window.localStorage.getItem(STORAGE_KEY);
    if (!latestRaw) return;
    const latestParsed = JSON.parse(latestRaw) as {
      state?: {
        providers?: ProviderConfig[];
        settings?: AppSettings;
      };
    };

    let changed = false;
    const finalProviders = (latestParsed.state?.providers || []).map((p) => {
      if (!p) return p;
      const target = encMap.get(p.id);
      if (target && isEncryptedSecret(target) && p.apiKey !== target) {
        changed = true;
        return { ...p, apiKey: target };
      }
      return p;
    });

    let finalSettings = latestParsed.state?.settings;
    if (
      finalSettings?.privacy &&
      encTerms &&
      isEncryptedSecret(encTerms) &&
      finalSettings.privacy.customTerms !== encTerms
    ) {
      changed = true;
      finalSettings = {
        ...finalSettings,
        privacy: { ...finalSettings.privacy, customTerms: encTerms },
      };
    }

    if (
      finalSettings &&
      encProxy &&
      isEncryptedSecret(encProxy) &&
      finalSettings.proxyUrl !== encProxy
    ) {
      changed = true;
      finalSettings = { ...finalSettings, proxyUrl: encProxy };
    }

    if (
      finalSettings?.webSearch &&
      encCustomSearchKey &&
      isEncryptedSecret(encCustomSearchKey) &&
      finalSettings.webSearch.customApiKey !== encCustomSearchKey
    ) {
      changed = true;
      finalSettings = {
        ...finalSettings,
        webSearch: { ...finalSettings.webSearch, customApiKey: encCustomSearchKey },
      };
    }

    if (
      finalSettings?.webSearch &&
      encTavily &&
      isEncryptedSecret(encTavily) &&
      finalSettings.webSearch.tavilyApiKey !== encTavily
    ) {
      changed = true;
      finalSettings = {
        ...finalSettings,
        webSearch: { ...finalSettings.webSearch, tavilyApiKey: encTavily },
      };
    }

    if (changed) {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          ...latestParsed,
          state: {
            ...latestParsed.state,
            providers: finalProviders,
            settings: finalSettings,
          },
        }),
      );
    }
  } catch {
    // ignore background encryption error
  } finally {
    encryptingInFlight = false;
  }
}

async function hydrateStoredImages(): Promise<void> {
  try {
    const state = useChatStore.getState();
    let hasInlineLegacyImage = false;
    const refsToLoad: Array<{ id: string }> = [];

    for (const c of state.conversations) {
      for (const m of c.messages) {
        for (const a of m.attachments || []) {
          if (a.kind === 'text' || a.kind === 'archive') continue;
          if (isIdbImageRef(a.dataUrl)) {
            refsToLoad.push({ id: a.dataUrl.slice(IDB_IMAGE_PREFIX.length) });
          } else if (a.dataUrl && a.dataUrl.startsWith('data:image/')) {
            hasInlineLegacyImage = true;
          }
        }
      }
    }

    if (refsToLoad.length > 0) {
      const loaded = new Map<string, string>();
      await Promise.all(
        refsToLoad.map(async ({ id }) => {
          const val = await getImage(id);
          if (val) loaded.set(id, val);
        }),
      );
      if (loaded.size > 0) {
        useChatStore.setState((s) => ({
          conversations: s.conversations.map((c) => ({
            ...c,
            messages: c.messages.map((m) => {
              if (!m.attachments?.length) return m;
              let changed = false;
              const nextAtts = m.attachments.map((a) => {
                if (isIdbImageRef(a.dataUrl)) {
                  const id = a.dataUrl.slice(IDB_IMAGE_PREFIX.length);
                  const real = loaded.get(id);
                  if (real) {
                    changed = true;
                    return { ...a, dataUrl: real };
                  }
                }
                return a;
              });
              return changed ? { ...m, attachments: nextAtts } : m;
            }),
          })),
        }));
      }
    }

    // Automatically migrate any legacy inline base64 images out of localStorage
    if (hasInlineLegacyImage) {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) writeRawPersistNow(raw);
    }
  } catch {
    // ignore image hydration errors
  }
}

async function hydrateDecryptedApiKeys(): Promise<void> {
  await hydrateStoredImages();
  try {
    const active = await isVaultActive();
    const state = useChatStore.getState();
    const hasEncryptedKey = state.providers.some((p) => p.apiKey && isEncryptedSecret(p.apiKey));
    const hasPlaintextKey = state.providers.some((p) => p.apiKey && !isEncryptedSecret(p.apiKey));
    const storedTerms = state.settings.privacy?.customTerms ?? '';
    const hasEncryptedTerms = Boolean(storedTerms && isEncryptedSecret(storedTerms));
    const hasPlaintextTerms = Boolean(storedTerms && !isEncryptedSecret(storedTerms));
    const storedProxy = state.settings.proxyUrl ?? '';
    const hasEncryptedProxy = Boolean(storedProxy && isEncryptedSecret(storedProxy));
    const hasPlaintextProxy = hasProxyCredentials(storedProxy);
    const storedCustomSearchKey = state.settings.webSearch?.customApiKey ?? '';
    const hasEncryptedCustomSearch = Boolean(
      storedCustomSearchKey && isEncryptedSecret(storedCustomSearchKey),
    );
    const hasPlaintextCustomSearch = Boolean(
      storedCustomSearchKey && !isEncryptedSecret(storedCustomSearchKey),
    );
    const storedTavily = state.settings.webSearch?.tavilyApiKey ?? '';
    const hasEncryptedTavily = Boolean(storedTavily && isEncryptedSecret(storedTavily));
    const hasPlaintextTavily = Boolean(storedTavily && !isEncryptedSecret(storedTavily));

    let nextProviders = state.providers;
    let nextSettings = state.settings;
    let shouldPatch = false;

    if (hasEncryptedKey && active) {
      nextProviders = await Promise.all(
        state.providers.map(async (p) => {
          if (!p.apiKey || !isEncryptedSecret(p.apiKey)) return p;
          const plain = await decryptSecret(p.apiKey);
          return plain !== p.apiKey ? { ...p, apiKey: plain } : p;
        }),
      );
      shouldPatch = true;
    }

    if (hasEncryptedTerms && active) {
      const plainTerms = await decryptSecret(storedTerms);
      nextSettings = {
        ...nextSettings,
        privacy: { ...nextSettings.privacy, customTerms: plainTerms },
      };
      shouldPatch = true;
    }

    if (hasEncryptedProxy && active) {
      const plainProxy = await decryptSecret(storedProxy);
      nextSettings = { ...nextSettings, proxyUrl: plainProxy };
      shouldPatch = true;
    }

    if (hasEncryptedCustomSearch && active && nextSettings.webSearch) {
      const plainCustomSearch = await decryptSecret(storedCustomSearchKey);
      nextSettings = {
        ...nextSettings,
        webSearch: { ...nextSettings.webSearch, customApiKey: plainCustomSearch },
      };
      shouldPatch = true;
    }

    if (hasEncryptedTavily && active && nextSettings.webSearch) {
      const plainTavily = await decryptSecret(storedTavily);
      nextSettings = {
        ...nextSettings,
        webSearch: { ...nextSettings.webSearch, tavilyApiKey: plainTavily },
      };
      shouldPatch = true;
    }

    useChatStore.setState({
      ...(shouldPatch ? { providers: nextProviders, settings: nextSettings } : {}),
      vaultActive: active,
    });

    if (
      (hasPlaintextKey ||
        hasPlaintextTerms ||
        hasPlaintextProxy ||
        hasPlaintextCustomSearch ||
        hasPlaintextTavily) &&
      active
    ) {
      await encryptAllProvidersInPlace();
    }
  } catch {
    // keep app usable even if vault fails
  }
}

export type SettingsTab =
  | 'providers'
  | 'assistants'
  | 'memory'
  | 'appearance'
  | 'proxy'
  | 'privacy'
  | 'usage'
  | 'shortcuts'
  | 'general'
  | 'about';

function sanitizeErrorSummary(msg: string): string {
  return msg
    .replace(/\b(?:sk|pk|rk|key|sess|api)[-_][a-zA-Z0-9_-]{8,}\b/gi, '[REDACTED]')
    .replace(/Bearer\s+[a-zA-Z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/([?&](?:key|api_key|token|access_token)=)[^&\s]+/gi, '$1[REDACTED]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
}

function makeTitleFromText(text: string): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return '新对话';
  return cleaned.length > 28 ? `${cleaned.slice(0, 28)}…` : cleaned;
}

interface ChatState {
  conversations: Conversation[];
  activeConversationId: string | null;
  providers: ProviderConfig[];
  assistants: AssistantPreset[];
  settings: AppSettings;
  streamingConversationIds: Record<string, boolean>;
  streamingThinkingIds: Record<string, boolean>;
  activeView: 'chat' | 'redaction';
  redactionLogs: RedactionLogEntry[];
  requestLogs: RequestLogEntry[];
  memories: MemoryItem[];
  settingsOpen: boolean;
  settingsTab: SettingsTab;
  drafts: Record<string, string>;
  storageError: string | null;
  vaultActive: boolean;

  // UI actions
  setActiveView: (view: 'chat' | 'redaction') => void;
  clearRedactionLogs: () => void;
  clearRequestLogs: () => void;
  clearStorageError: () => void;
  setDraft: (conversationKey: string, text: string) => void;
  setSettingsOpen: (open: boolean, tab?: SettingsTab) => void;
  setSettingsTab: (tab: SettingsTab) => void;
  updateSettings: (patch: Partial<AppSettings>) => void;
  resetSettingsKeepData: () => void;

  // Model & Assistant helpers
  getAvailableModels: () => ModelOption[];
  selectModel: (providerId: string, model: string) => void;
  selectAssistant: (assistantId: string) => void;

  // Provider CRUD
  updateProvider: (id: string, patch: Partial<ProviderConfig>) => void;
  addCustomProvider: () => string;
  deleteProvider: (id: string) => void;
  reorderProviders: (fromIndex: number, toIndex: number) => void;

  // Assistant CRUD
  addAssistant: (preset: Omit<AssistantPreset, 'id'>) => string;
  updateAssistant: (id: string, patch: Partial<AssistantPreset>) => void;
  deleteAssistant: (id: string) => void;

  // Memory CRUD
  addMemory: (content: string, scope: MemoryScope, assistantId?: string) => string;
  updateMemory: (id: string, patch: Partial<Pick<MemoryItem, 'content' | 'scope' | 'assistantId' | 'enabled'>>) => void;
  deleteMemory: (id: string) => void;
  clearMemories: (scope?: MemoryScope) => void;

  // Conversation CRUD
  createConversation: () => string;
  setActiveConversation: (id: string | null) => void;
  renameConversation: (id: string, title: string) => void;
  togglePinConversation: (id: string) => void;
  updateConversationOverrides: (id: string, overrides: ConversationOverrides | undefined) => void;
  deleteConversation: (id: string) => void;
  clearConversationMessages: (id: string) => void;

  // Messaging & Streaming
  sendMessage: (text: string, attachments?: MessageAttachment[]) => Promise<boolean>;
  regenerateMessage: (
    conversationId: string,
    assistantMessageId: string,
    override?: { providerId: string; model: string },
  ) => Promise<void>;
  editAndResendMessage: (
    conversationId: string,
    userMessageId: string,
    newContent: string,
  ) => Promise<void>;
  saveEditedUserMessage: (
    conversationId: string,
    userMessageId: string,
    newContent: string,
  ) => void;
  forkConversationFromMessage: (conversationId: string, messageId: string) => void;
  deleteMessage: (conversationId: string, messageId: string) => void;
  stopStreaming: (conversationId?: string) => void;

  // Backup & Reset
  buildBackup: () => ExportBackup;
  restoreBackup: (backup: ExportBackup, options?: { keepExistingKeys?: boolean }) => void;
  clearAllConversations: () => void;
}

export const useChatStore = create<ChatState>()(
  persist(
    (set, get) => {
      const resolveProviderAndModel = (conv?: Conversation) => {
        const { providers, settings } = get();
        const enabled = providers.filter((p) => p.enabled && p.models.length > 0);
        if (enabled.length === 0) return null;

        const targetProviderId = conv?.providerId || settings.activeProviderId;
        const targetModel = conv?.model || settings.activeModel;

        const matchedProvider = enabled.find((p) => p.id === targetProviderId);
        if (matchedProvider) {
          const model = matchedProvider.models.includes(targetModel)
            ? targetModel
            : matchedProvider.models[0];
          return { provider: matchedProvider, model };
        }

        const fallback = enabled[0];
        return { provider: fallback, model: fallback.models[0] };
      };

      const runStreamForConversation = async (
        conversationId: string,
        historyBeforeAssistant: ChatMessage[],
        assistantMessageId: string,
        provider: ProviderConfig,
        model: string,
        assistant: AssistantPreset | undefined,
      ) => {
        const previous = activeControllers.get(conversationId);
        if (previous) previous.abort();

        const controller = new AbortController();
        activeControllers.set(conversationId, controller);

        const startedAt = Date.now();
        let thinkingStartAt: number | null = null;
        let thinkingDurationMs: number | undefined;
        let pendingDelta: { content: string; reasoning: string; isThinking: boolean } | null = null;
        let flushTimer: ReturnType<typeof setTimeout> | null = null;

        const clearFlushTimer = () => {
          if (flushTimer !== null) {
            clearTimeout(flushTimer);
            flushTimer = null;
          }
        };

        const flushPendingDelta = () => {
          clearFlushTimer();
          if (!pendingDelta) return;
          const { content, reasoning, isThinking } = pendingDelta;
          pendingDelta = null;

          set((state) => {
            const thinkingChanged =
              Boolean(state.streamingThinkingIds[assistantMessageId]) !== isThinking;
            return {
              conversations: state.conversations.map((c) => {
                if (c.id !== conversationId) return c;
                return {
                  ...c,
                  updatedAt: Date.now(),
                  messages: c.messages.map((m) =>
                    m.id === assistantMessageId
                      ? {
                          ...m,
                          content,
                          reasoning: reasoning || undefined,
                          reasoningDurationMs: thinkingDurationMs,
                        }
                      : m,
                  ),
                };
              }),
              streamingThinkingIds: thinkingChanged
                ? { ...state.streamingThinkingIds, [assistantMessageId]: isThinking }
                : state.streamingThinkingIds,
            };
          });
        };

        const scheduleDeltaFlush = () => {
          if (flushTimer !== null) return;
          flushTimer = setTimeout(flushPendingDelta, 32);
        };

        set((state) => ({
          streamingConversationIds: { ...state.streamingConversationIds, [conversationId]: true },
          streamingThinkingIds: { ...state.streamingThinkingIds, [assistantMessageId]: false },
        }));

        const patchAssistantMsg = (patch: Partial<ChatMessage>) => {
          set((state) => ({
            conversations: state.conversations.map((c) => {
              if (c.id !== conversationId) return c;
              return {
                ...c,
                updatedAt: Date.now(),
                messages: c.messages.map((m) =>
                  m.id === assistantMessageId ? { ...m, ...patch } : m,
                ),
              };
            }),
          }));
        };

        try {
          const { settings } = get();
          const lastUserMsg = [...historyBeforeAssistant].reverse().find((m) => m.role === 'user');
          const logEntryId = createId();
          const logTimestamp = Date.now();
          const requestOpts = {
            useLocalProxy: settings.useLocalProxy,
            proxy: {
              mode: settings.proxyMode ?? 'system',
              url: settings.proxyUrl ?? '',
              bypass: settings.proxyBypass ?? 'localhost,127.0.0.1,::1',
            },
            privacy: settings.privacy ?? DEFAULT_SETTINGS.privacy,
            reasoningEffort: settings.reasoningEffort ?? 'auto',
          };

          // Optional privacy-safe Web Search (skip automatically for image/video generation models)
          const extraPromptParts: string[] = [];
          const currentConv = get().conversations.find((c) => c.id === conversationId);
          const convOverrides = currentConv?.overrides;

          // Inject enabled long-term memories (global + current assistant)
          const memoryBlock = formatMemoriesForPrompt(
            get().memories,
            settings.memory,
            assistant?.id ?? currentConv?.assistantId ?? settings.activeAssistantId,
          );
          if (memoryBlock) extraPromptParts.push(memoryBlock);

          const webSearchCfg = settings.webSearch ?? DEFAULT_SETTINGS.webSearch;
          const isMediaModel = provider.protocol === 'openai' && detectMediaModelKind(model) !== null;
          let addedSearchPrompt = false;
          if (webSearchCfg?.enabled && !isMediaModel && lastUserMsg?.content?.trim()) {
            const lastUserIdx = historyBeforeAssistant.lastIndexOf(lastUserMsg);
            const previousUserPrompts = historyBeforeAssistant
              .slice(0, lastUserIdx >= 0 ? lastUserIdx : historyBeforeAssistant.length)
              .filter((m) => m.role === 'user' && m.content?.trim())
              .map((m) => m.content);
            const contextualQuery = buildContextualSearchQuery(
              lastUserMsg.content,
              previousUserPrompts,
            );
            const searchMeta = await performWebSearch(
              contextualQuery || lastUserMsg.content,
              webSearchCfg,
              requestOpts,
              settings.privacy ?? DEFAULT_SETTINGS.privacy,
              controller.signal,
            );
            patchAssistantMsg({ webSearch: searchMeta });
            const searchLog: RequestLogEntry = {
              id: createId(),
              timestamp: Date.now(),
              kind: 'search',
              status: searchMeta.error ? 'error' : 'success',
              engine: searchMeta.engine,
              durationMs: Math.max(0, Math.round(searchMeta.durationMs || 0)),
              errorSummary: searchMeta.error ? sanitizeErrorSummary(searchMeta.error) : undefined,
            };
            set((state) => ({
              requestLogs: [searchLog, ...state.requestLogs].slice(0, 500),
            }));
            extraPromptParts.push(formatSearchContextForPrompt(searchMeta));
            addedSearchPrompt = true;
          }

          if (!isMediaModel && !addedSearchPrompt) {
            extraPromptParts.push(`当前本机时间：${formatCurrentLocalDateTime()}。`);
          }

          const effectiveAssistant: AssistantPreset | undefined = convOverrides
            ? {
                ...(assistant ?? {
                  id: 'override',
                  name: 'Custom',
                  description: '',
                  systemPrompt: '',
                  temperature: 0.7,
                }),
                ...(convOverrides.systemPrompt !== undefined && convOverrides.systemPrompt.trim() !== ''
                  ? { systemPrompt: convOverrides.systemPrompt }
                  : {}),
                ...(convOverrides.temperature !== undefined
                  ? { temperature: convOverrides.temperature }
                  : {}),
                ...(convOverrides.topP !== undefined ? { topP: convOverrides.topP } : {}),
                ...(convOverrides.maxTokens !== undefined
                  ? { maxTokens: convOverrides.maxTokens }
                  : {}),
              }
            : assistant;
          const effectiveMaxContext =
            convOverrides?.maxContextMessages !== undefined
              ? convOverrides.maxContextMessages
              : settings.maxContextMessages;
          const extraSystemPrompt =
            extraPromptParts.length > 0 ? extraPromptParts.join('\n\n') : undefined;

          const result = await streamChatCompletion(
            provider,
            model,
            effectiveAssistant,
            historyBeforeAssistant,
            effectiveMaxContext,
            {
              ...requestOpts,
              extraSystemPrompt,
            },
            {
              signal: controller.signal,
              onRedactionLog: (payload) => {
                set((state) => {
                  const fullEntry: RedactionLogEntry = {
                    ...payload,
                    id: logEntryId,
                    timestamp: logTimestamp,
                    conversationId,
                  };
                  const existingIdx = state.redactionLogs.findIndex((l) => l.id === logEntryId);
                  if (existingIdx !== -1) {
                    const next = [...state.redactionLogs];
                    next[existingIdx] = fullEntry;
                    return { redactionLogs: next };
                  }
                  return {
                    redactionLogs: [fullEntry, ...state.redactionLogs].slice(0, 300),
                  };
                });
              },
              onRedactedMessages: (countsByMessageId) => {
                set((state) => ({
                  conversations: state.conversations.map((c) => {
                    if (c.id !== conversationId) return c;
                    return {
                      ...c,
                      messages: c.messages.map((m) =>
                        countsByMessageId[m.id]
                          ? { ...m, redactedCount: countsByMessageId[m.id] }
                          : m,
                      ),
                    };
                  }),
                }));
              },
              onRedactionSummary: (count) => {
                if (!lastUserMsg) return;
                set((state) => ({
                  conversations: state.conversations.map((c) => {
                    if (c.id !== conversationId) return c;
                    return {
                      ...c,
                      messages: c.messages.map((m) =>
                        m.id === lastUserMsg.id ? { ...m, redactedCount: count } : m,
                      ),
                    };
                  }),
                }));
              },
              onDelta: ({ content, reasoning, isThinking }) => {
                if (isThinking && thinkingStartAt === null) {
                  thinkingStartAt = Date.now();
                } else if (!isThinking && thinkingStartAt !== null && thinkingDurationMs === undefined) {
                  thinkingDurationMs = Date.now() - thinkingStartAt;
                }

                pendingDelta = { content, reasoning, isThinking };
                scheduleDeltaFlush();
              },
            },
          );

          flushPendingDelta();

          const finalThinkingMs =
            thinkingDurationMs ??
            (thinkingStartAt !== null ? Date.now() - thinkingStartAt : undefined);

          const durationMs = Date.now() - startedAt;
          patchAssistantMsg({
            content: result.content,
            reasoning: result.reasoning || undefined,
            redactedCount: result.aiReplyRedactedCount > 0 ? result.aiReplyRedactedCount : undefined,
            durationMs,
            reasoningDurationMs: finalThinkingMs,
            usage: result.usage,
          });

          const successLog: RequestLogEntry = {
            id: createId(),
            timestamp: Date.now(),
            kind: 'model',
            status: 'success',
            providerId: provider.id,
            providerName: provider.name,
            model,
            durationMs,
            promptTokens: result.usage?.promptTokens,
            completionTokens: result.usage?.completionTokens,
            cachedTokens: result.usage?.cachedTokens,
            totalTokens: result.usage?.totalTokens ??
              ((result.usage?.promptTokens ?? 0) + (result.usage?.completionTokens ?? 0) || undefined),
          };
          set((state) => ({
            requestLogs: [successLog, ...state.requestLogs].slice(0, 500),
          }));

          // Play gentle completion chime only when reply finishes naturally (not aborted/errored)
          const latestSettings = get().settings;
          const soundOn = latestSettings.soundEnabled ?? true;
          const bgOnly = Boolean(latestSettings.soundOnlyInBackground);
          const hasOutput = Boolean(result.content?.trim() || result.reasoning?.trim());
          if (
            soundOn &&
            hasOutput &&
            !controller.signal.aborted &&
            (!bgOnly || (typeof document !== 'undefined' && document.hidden))
          ) {
            playCompletionSound(
              latestSettings.soundStyle ?? 'dew',
              latestSettings.soundVolume ?? 0.35,
            );
          }
        } catch (err: unknown) {
          flushPendingDelta();
          if ((err as { name?: string })?.name === 'AbortError') {
            patchAssistantMsg({
              durationMs: Date.now() - startedAt,
            });
          } else {
            const msg = err instanceof Error ? err.message : String(err);
            const durationMs = Date.now() - startedAt;
            patchAssistantMsg({
              error: msg,
              durationMs,
            });
            const errorLog: RequestLogEntry = {
              id: createId(),
              timestamp: Date.now(),
              kind: 'model',
              status: 'error',
              providerId: provider.id,
              providerName: provider.name,
              model,
              durationMs,
              errorSummary: sanitizeErrorSummary(msg),
            };
            set((state) => ({
              requestLogs: [errorLog, ...state.requestLogs].slice(0, 500),
            }));
          }
        } finally {
          clearFlushTimer();
          if (activeControllers.get(conversationId) === controller) {
            activeControllers.delete(conversationId);
          }
          set((state) => {
            const nextStreaming = { ...state.streamingConversationIds };
            delete nextStreaming[conversationId];
            const nextThinking = { ...state.streamingThinkingIds };
            delete nextThinking[assistantMessageId];
            return {
              streamingConversationIds: nextStreaming,
              streamingThinkingIds: nextThinking,
            };
          });
        }
      };

      return {
        conversations: [],
        activeConversationId: null,
        providers: DEFAULT_PROVIDERS,
        assistants: DEFAULT_ASSISTANTS,
        settings: DEFAULT_SETTINGS,
        streamingConversationIds: {},
        streamingThinkingIds: {},
        activeView: 'chat',
        redactionLogs: [],
        requestLogs: [],
        memories: [],
        settingsOpen: false,
        settingsTab: 'providers',
        drafts: {},
        storageError: null,
        vaultActive: false,

        setActiveView: (view) => set({ activeView: view }),

        clearRedactionLogs: () => set({ redactionLogs: [] }),

        clearRequestLogs: () => set({ requestLogs: [] }),

        clearStorageError: () => set({ storageError: null }),

        setDraft: (conversationKey, text) =>
          set((state) => {
            if (!text && !(conversationKey in state.drafts)) return state;
            if (!text) {
              const next = { ...state.drafts };
              delete next[conversationKey];
              return { drafts: next };
            }
            if (state.drafts[conversationKey] === text) return state;
            return { drafts: { ...state.drafts, [conversationKey]: text } };
          }),

        setSettingsOpen: (open, tab) =>
          set((state) => ({
            settingsOpen: open,
            settingsTab: tab ?? state.settingsTab,
          })),

        setSettingsTab: (tab) => set({ settingsTab: tab }),

        updateSettings: (patch) =>
          set((state) => ({
            settings: { ...state.settings, ...patch },
          })),

        resetSettingsKeepData: () =>
          set((state) => ({
            settings: {
              ...DEFAULT_SETTINGS,
              privacy: { ...DEFAULT_SETTINGS.privacy },
              activeProviderId: state.settings.activeProviderId,
              activeModel: state.settings.activeModel,
              activeAssistantId: state.settings.activeAssistantId,
              githubRepo: state.settings.githubRepo,
            },
          })),

        getAvailableModels: () => {
          const { providers } = get();
          const list: ModelOption[] = [];
          for (const p of providers) {
            if (!p.enabled) continue;
            for (const model of p.models) {
              list.push({
                providerId: p.id,
                providerName: p.name,
                protocol: p.protocol,
                model,
                displayName: getModelDisplayName(p, model),
              });
            }
          }
          return list;
        },

        selectModel: (providerId, model) =>
          set((state) => ({
            settings: { ...state.settings, activeProviderId: providerId, activeModel: model },
            conversations: state.conversations.map((c) =>
              c.id === state.activeConversationId
                ? { ...c, providerId, model }
                : c,
            ),
          })),

        selectAssistant: (assistantId) =>
          set((state) => ({
            settings: { ...state.settings, activeAssistantId: assistantId },
            conversations: state.conversations.map((c) =>
              c.id === state.activeConversationId ? { ...c, assistantId } : c,
            ),
          })),

        updateProvider: (id, patch) =>
          set((state) => {
            const providers = state.providers.map((p) => (p.id === id ? { ...p, ...patch } : p));
            // Keep active provider/model valid if enabling first provider
            const updated = providers.find((p) => p.id === id);
            let nextSettings = state.settings;
            if (updated?.enabled && updated.models.length > 0) {
              const currentActive = providers.find((p) => p.id === state.settings.activeProviderId);
              if (!currentActive || !currentActive.enabled || currentActive.models.length === 0) {
                nextSettings = {
                  ...nextSettings,
                  activeProviderId: updated.id,
                  activeModel: updated.models[0],
                };
              } else if (
                state.settings.activeProviderId === id &&
                !updated.models.includes(state.settings.activeModel)
              ) {
                nextSettings = {
                  ...nextSettings,
                  activeModel: updated.models[0],
                };
              }
            }
            return { providers, settings: nextSettings };
          }),

        addCustomProvider: () => {
          const id = `custom-${createId().slice(0, 8)}`;
          const custom: ProviderConfig = {
            id,
            name: '自定义服务商',
            protocol: 'openai',
            baseUrl: 'https://api.openai.com/v1',
            apiKey: '',
            enabled: false,
            models: [],
            isCustom: true,
          };
          set((state) => ({ providers: [...state.providers, custom] }));
          return id;
        },

        deleteProvider: (id) =>
          set((state) => {
            const remaining = state.providers.filter((p) => p.id !== id);
            let nextSettings = state.settings;
            if (state.settings.activeProviderId === id) {
              const fallback = remaining.find((p) => p.enabled && p.models.length > 0) ?? remaining[0];
              nextSettings = {
                ...nextSettings,
                activeProviderId: fallback?.id ?? '',
                activeModel: fallback?.models[0] ?? '',
              };
            }
            return { providers: remaining, settings: nextSettings };
          }),

        reorderProviders: (fromIndex, toIndex) =>
          set((state) => {
            if (
              fromIndex === toIndex ||
              fromIndex < 0 ||
              toIndex < 0 ||
              fromIndex >= state.providers.length ||
              toIndex >= state.providers.length
            ) {
              return {};
            }
            const next = state.providers.slice();
            const [moved] = next.splice(fromIndex, 1);
            next.splice(toIndex, 0, moved);
            return { providers: next };
          }),

        addAssistant: (preset) => {
          const id = `assistant-${createId().slice(0, 8)}`;
          set((state) => ({
            assistants: [...state.assistants, { ...preset, id }],
          }));
          return id;
        },

        updateAssistant: (id, patch) =>
          set((state) => ({
            assistants: state.assistants.map((a) => (a.id === id ? { ...a, ...patch } : a)),
          })),

        deleteAssistant: (id) =>
          set((state) => {
            if (state.assistants.length <= 1) return state;
            const remaining = state.assistants.filter((a) => a.id !== id);
            const fallbackId = remaining[0].id;
            return {
              assistants: remaining,
              settings:
                state.settings.activeAssistantId === id
                  ? { ...state.settings, activeAssistantId: fallbackId }
                  : state.settings,
            };
          }),

        createConversation: () => {
          const { settings, conversations } = get();
          const resolved = resolveProviderAndModel();
          const now = Date.now();
          const id = createId();
          const conv: Conversation = {
            id,
            title: '新对话',
            messages: [],
            providerId: resolved?.provider.id ?? settings.activeProviderId,
            model: resolved?.model ?? settings.activeModel,
            assistantId: settings.activeAssistantId,
            createdAt: now,
            updatedAt: now,
          };
          set({
            conversations: [conv, ...conversations],
            activeConversationId: id,
            activeView: 'chat',
          });
          return id;
        },

        setActiveConversation: (id) => set({ activeConversationId: id, activeView: 'chat' }),

        renameConversation: (id, title) =>
          set((state) => ({
            conversations: state.conversations.map((c) =>
              c.id === id ? { ...c, title: title.trim() || c.title, updatedAt: Date.now() } : c,
            ),
          })),

        togglePinConversation: (id) =>
          set((state) => ({
            conversations: state.conversations.map((c) =>
              c.id === id ? { ...c, pinned: !c.pinned } : c,
            ),
          })),

        deleteConversation: (id) => {
          const ctrl = activeControllers.get(id);
          if (ctrl) {
            ctrl.abort();
            activeControllers.delete(id);
          }
          const target = get().conversations.find((c) => c.id === id);
          if (target) {
            const imgIds = collectImageIds(target.messages);
            if (imgIds.length > 0) void deleteImages(imgIds);
          }
          set((state) => {
            const next = state.conversations.filter((c) => c.id !== id);
            const nextActive =
              state.activeConversationId === id ? (next[0]?.id ?? null) : state.activeConversationId;
            return { conversations: next, activeConversationId: nextActive };
          });
        },

        clearConversationMessages: (id) => {
          const ctrl = activeControllers.get(id);
          if (ctrl) {
            ctrl.abort();
            activeControllers.delete(id);
          }
          const target = get().conversations.find((c) => c.id === id);
          if (target) {
            const imgIds = collectImageIds(target.messages);
            if (imgIds.length > 0) void deleteImages(imgIds);
          }
          set((state) => {
            const nextStreaming = { ...state.streamingConversationIds };
            delete nextStreaming[id];
            return {
              conversations: state.conversations.map((c) =>
                c.id === id ? { ...c, messages: [], updatedAt: Date.now() } : c,
              ),
              streamingConversationIds: nextStreaming,
            };
          });
        },

        sendMessage: async (text, attachments = []) => {
          const trimmed = text.trim();
          if (!trimmed && attachments.length === 0) return false;

          const state = get();
          let activeConv = state.conversations.find((c) => c.id === state.activeConversationId);
          const resolved = resolveProviderAndModel(activeConv);
          if (!resolved) {
            set({ settingsOpen: true, settingsTab: 'providers' });
            return false;
          }

          if (!activeConv) {
            const newId = get().createConversation();
            activeConv = get().conversations.find((c) => c.id === newId)!;
          }

          const convId = activeConv.id;
          const now = Date.now();
          const userMsg: ChatMessage = {
            id: createId(),
            role: 'user',
            content: trimmed,
            attachments: attachments.length > 0 ? attachments : undefined,
            createdAt: now,
          };

          const assistantMsgId = createId();
          const assistantMsg: ChatMessage = {
            id: assistantMsgId,
            role: 'assistant',
            content: '',
            model: resolved.model,
            providerId: resolved.provider.id,
            providerName: resolved.provider.name,
            createdAt: now + 1,
          };

          const isFirstMessage = activeConv.messages.length === 0;
          const shouldAutoTitle = state.settings.autoTitle && isFirstMessage && activeConv.title === '新对话';
          const historyForApi = [...activeConv.messages, userMsg];

          set((s) => {
            const nextDrafts = { ...s.drafts };
            delete nextDrafts[convId];
            delete nextDrafts['__new__'];
            return {
              drafts: nextDrafts,
              conversations: s.conversations.map((c) => {
                if (c.id !== convId) return c;
                return {
                  ...c,
                  title: shouldAutoTitle ? makeTitleFromText(trimmed || '图片对话') : c.title,
                  providerId: resolved.provider.id,
                  model: resolved.model,
                  messages: [...c.messages, userMsg, assistantMsg],
                  updatedAt: now,
                };
              }),
            };
          });

          const assistantPreset = get().assistants.find((a) => a.id === activeConv?.assistantId);
          void runStreamForConversation(
            convId,
            historyForApi,
            assistantMsgId,
            resolved.provider,
            resolved.model,
            assistantPreset,
          );
          return true;
        },

        regenerateMessage: async (conversationId, assistantMessageId, override) => {
          const state = get();
          const conv = state.conversations.find((c) => c.id === conversationId);
          if (!conv) return;

          let resolved: { provider: ProviderConfig; model: string } | null = null;
          if (override) {
            const p = state.providers.find((item) => item.id === override.providerId && item.enabled);
            if (p && p.models.includes(override.model)) {
              resolved = { provider: p, model: override.model };
            }
          }
          if (!resolved) {
            resolved = resolveProviderAndModel(conv);
          }
          if (!resolved) {
            set({ settingsOpen: true, settingsTab: 'providers' });
            return;
          }

          const idx = conv.messages.findIndex((m) => m.id === assistantMessageId);
          if (idx === -1) return;

          const historyBefore = conv.messages.slice(0, idx);
          const newAssistantId = createId();
          const newAssistantMsg: ChatMessage = {
            id: newAssistantId,
            role: 'assistant',
            content: '',
            model: resolved.model,
            providerId: resolved.provider.id,
            providerName: resolved.provider.name,
            createdAt: Date.now(),
          };

          set((s) => ({
            conversations: s.conversations.map((c) =>
              c.id === conv.id
                ? {
                    ...c,
                    providerId: resolved!.provider.id,
                    model: resolved!.model,
                    messages: [...historyBefore, newAssistantMsg],
                    updatedAt: Date.now(),
                  }
                : c,
            ),
          }));

          const assistantPreset = get().assistants.find((a) => a.id === conv.assistantId);
          await runStreamForConversation(
            conv.id,
            historyBefore,
            newAssistantId,
            resolved.provider,
            resolved.model,
            assistantPreset,
          );
        },

        editAndResendMessage: async (conversationId, userMessageId, newContent) => {
          const trimmed = newContent.trim();
          if (!trimmed) return;

          const state = get();
          const conv = state.conversations.find((c) => c.id === conversationId);
          if (!conv) return;

          const resolved = resolveProviderAndModel(conv);
          if (!resolved) {
            set({ settingsOpen: true, settingsTab: 'providers' });
            return;
          }

          const idx = conv.messages.findIndex((m) => m.id === userMessageId);
          if (idx === -1) return;

          const originalMsg = conv.messages[idx];
          const updatedUserMsg: ChatMessage = {
            ...originalMsg,
            content: trimmed,
          };
          const historyBefore = [...conv.messages.slice(0, idx), updatedUserMsg];
          const newAssistantId = createId();
          const newAssistantMsg: ChatMessage = {
            id: newAssistantId,
            role: 'assistant',
            content: '',
            model: resolved.model,
            providerId: resolved.provider.id,
            providerName: resolved.provider.name,
            createdAt: Date.now(),
          };

          set((s) => ({
            conversations: s.conversations.map((c) =>
              c.id === conv.id
                ? {
                    ...c,
                    messages: [...historyBefore, newAssistantMsg],
                    updatedAt: Date.now(),
                  }
                : c,
            ),
          }));

          const assistantPreset = get().assistants.find((a) => a.id === conv.assistantId);
          await runStreamForConversation(
            conv.id,
            historyBefore,
            newAssistantId,
            resolved.provider,
            resolved.model,
            assistantPreset,
          );
        },

        saveEditedUserMessage: (conversationId, userMessageId, newContent) => {
          const trimmed = newContent.trim();
          if (!trimmed) return;
          set((state) => ({
            conversations: state.conversations.map((c) =>
              c.id === conversationId
                ? {
                    ...c,
                    updatedAt: Date.now(),
                    messages: c.messages.map((m) =>
                      m.id === userMessageId ? { ...m, content: trimmed } : m,
                    ),
                  }
                : c,
            ),
          }));
        },

        forkConversationFromMessage: (conversationId, messageId) => {
          const state = get();
          const conv = state.conversations.find((c) => c.id === conversationId);
          if (!conv) return;
          const idx = conv.messages.findIndex((m) => m.id === messageId);
          if (idx === -1) return;
          const now = Date.now();
          const newId = createId();
          const branched: Conversation = {
            ...conv,
            id: newId,
            title: `${conv.title} · 分支`,
            pinned: false,
            messages: conv.messages.slice(0, idx + 1).map((m) => ({ ...m })),
            createdAt: now,
            updatedAt: now,
          };
          set({
            conversations: [branched, ...state.conversations],
            activeConversationId: newId,
          });
        },

        deleteMessage: (conversationId, messageId) => {
          const conv = get().conversations.find((c) => c.id === conversationId);
          const msg = conv?.messages.find((m) => m.id === messageId);
          if (msg) {
            const imgIds = collectImageIds([msg]);
            if (imgIds.length > 0) void deleteImages(imgIds);
          }
          set((state) => ({
            conversations: state.conversations.map((c) =>
              c.id === conversationId
                ? { ...c, messages: c.messages.filter((m) => m.id !== messageId) }
                : c,
            ),
          }));
        },

        stopStreaming: (conversationId) => {
          const targetId = conversationId ?? get().activeConversationId;
          if (!targetId) return;
          const ctrl = activeControllers.get(targetId);
          if (ctrl) {
            ctrl.abort();
            activeControllers.delete(targetId);
          }
        },

        buildBackup: () => {
          const { conversations, providers, assistants, settings } = get();
          return {
            version: 1,
            app: 'NoriLess',
            exportedAt: Date.now(),
            conversations,
            providers,
            assistants,
            memories: get().memories,
            settings,
          };
        },

        restoreBackup: (backup, options) => {
          for (const ctrl of activeControllers.values()) ctrl.abort();
          activeControllers.clear();

          const currentProviders = get().providers;
          const keepExistingKeys = options?.keepExistingKeys ?? true;
          const mergedProviders = backup.providers.map((p) => {
            if (!keepExistingKeys || (p.apiKey && p.apiKey.trim())) return p;
            const prev = currentProviders.find((cp) => cp.id === p.id);
            return prev?.apiKey ? { ...p, apiKey: prev.apiKey } : p;
          });

          set({
            conversations: backup.conversations,
            activeConversationId: backup.conversations[0]?.id ?? null,
            providers: mergedProviders,
            assistants: backup.assistants.length > 0 ? backup.assistants : DEFAULT_ASSISTANTS,
            memories: Array.isArray(backup.memories) ? backup.memories : get().memories,
            settings: {
              ...DEFAULT_SETTINGS,
              ...backup.settings,
              privacy: {
                ...DEFAULT_SETTINGS.privacy,
                ...(backup.settings?.privacy ?? {}),
              },
            },
            streamingConversationIds: {},
            streamingThinkingIds: {},
          });
        },

        addMemory: (content, scope, assistantId) => {
          const id = createId();
          const trimmed = content.trim();
          if (!trimmed) return id;
          const now = Date.now();
          const item: MemoryItem = {
            id,
            content: trimmed,
            scope,
            assistantId: scope === 'assistant' ? assistantId : undefined,
            enabled: true,
            createdAt: now,
            updatedAt: now,
          };
          set((state) => ({ memories: [item, ...state.memories] }));
          return id;
        },

        updateMemory: (id, patch) =>
          set((state) => ({
            memories: state.memories.map((m) => {
              if (m.id !== id) return m;
              const nextScope = patch.scope ?? m.scope;
              return {
                ...m,
                ...patch,
                content: patch.content !== undefined ? patch.content.trim() : m.content,
                assistantId:
                  nextScope === 'assistant' ? (patch.assistantId ?? m.assistantId) : undefined,
                updatedAt: Date.now(),
              };
            }),
          })),

        deleteMemory: (id) =>
          set((state) => ({
            memories: state.memories.filter((m) => m.id !== id),
          })),

        clearMemories: (scope) =>
          set((state) => ({
            memories: scope ? state.memories.filter((m) => m.scope !== scope) : [],
          })),

        updateConversationOverrides: (id, overrides) =>
          set((state) => ({
            conversations: state.conversations.map((c) => {
              if (c.id !== id) return c;
              const cleaned = overrides
                ? Object.fromEntries(
                    Object.entries(overrides).filter(([, v]) => v !== undefined && v !== ''),
                  )
                : undefined;
              return {
                ...c,
                overrides: cleaned && Object.keys(cleaned).length > 0 ? cleaned : undefined,
                updatedAt: Date.now(),
              };
            }),
          })),

        clearAllConversations: () => {
          for (const ctrl of activeControllers.values()) ctrl.abort();
          activeControllers.clear();
          const allImgIds = get().conversations.flatMap((c) => collectImageIds(c.messages));
          if (allImgIds.length > 0) void deleteImages(allImgIds);
          set({
            conversations: [],
            activeConversationId: null,
            streamingConversationIds: {},
            streamingThinkingIds: {},
          });
        },
      };
    },
    {
      name: STORAGE_KEY,
      storage: {
        getItem: (name) => {
          const raw = safeDebouncedStorage.getItem(name);
          if (typeof raw !== 'string') return null;
          try {
            return JSON.parse(raw);
          } catch {
            return null;
          }
        },
        setItem: (name, value) => {
          try {
            safeDebouncedStorage.setItem(name, JSON.stringify(value));
          } catch {
            onPersistErrorCallback?.('本地数据序列化失败，请检查对话内容或导出备份。');
          }
        },
        removeItem: (name) => safeDebouncedStorage.removeItem(name),
      } as PersistStorage<Partial<ChatState>>,
      merge: (persistedState, currentState) => {
        const persisted = (persistedState as Partial<ChatState>) || {};
        const validConversations = Array.isArray(persisted.conversations)
          ? persisted.conversations.filter(
              (c): c is Conversation =>
                Boolean(c && typeof c === 'object' && typeof c.id === 'string' && Array.isArray(c.messages)),
            )
          : currentState.conversations;
        const validProviders = Array.isArray(persisted.providers) && persisted.providers.length > 0
          ? persisted.providers.filter(
              (p): p is ProviderConfig =>
                Boolean(p && typeof p === 'object' && typeof p.id === 'string' && Array.isArray(p.models)),
            )
          : currentState.providers;

        // One-time upgrade migration (v3): trim built-in providers down to the top 8 popular ones.
        // Preserves any provider the user already enabled, added as custom, or filled with an API key.
        const RETIRED_DEFAULT_PROVIDER_IDS = new Set([
          'moonshot',
          'zhipu',
          'dashscope',
          'volcengine',
          'minimax',
          'mistral',
          'groq',
        ]);
        const persistedSchemaVer = persisted.settings?.providersSchemaVersion ?? 1;
        let mergedProviders = validProviders.length > 0 ? [...validProviders] : [...currentState.providers];
        if (persistedSchemaVer < 3) {
          mergedProviders = mergedProviders.filter(
            (p) =>
              !RETIRED_DEFAULT_PROVIDER_IDS.has(p.id) ||
              Boolean(p.isCustom) ||
              Boolean(p.enabled) ||
              Boolean(p.apiKey && p.apiKey.trim()),
          );
          const existingIds = new Set(mergedProviders.map((p) => p.id));
          for (const def of DEFAULT_PROVIDERS) {
            if (!existingIds.has(def.id)) {
              mergedProviders.push(def);
            }
          }
        }

        const validAssistants = Array.isArray(persisted.assistants) && persisted.assistants.length > 0
          ? persisted.assistants
          : currentState.assistants;
        const validLogs = Array.isArray(persisted.redactionLogs) ? persisted.redactionLogs : [];
        const validRequestLogs = Array.isArray(persisted.requestLogs)
          ? persisted.requestLogs.slice(0, 500)
          : [];
        const validMemories = Array.isArray(persisted.memories) ? persisted.memories : [];

        return {
          ...currentState,
          ...persisted,
          conversations: validConversations,
          providers: mergedProviders,
          assistants: validAssistants,
          redactionLogs: validLogs,
          requestLogs: validRequestLogs,
          memories: validMemories,
          drafts:
            persisted.drafts && typeof persisted.drafts === 'object' ? persisted.drafts : {},
          settings: {
            ...currentState.settings,
            ...(persisted.settings || {}),
            providersSchemaVersion: 3,
            webSearch: (() => {
              const savedWs = (persisted.settings && persisted.settings.webSearch) || ({} as Record<string, unknown>);
              const rawEngine = String((savedWs as { engine?: string }).engine || 'bing');
              const base = {
                ...DEFAULT_SETTINGS.webSearch!,
                ...savedWs,
              };
              if (rawEngine === 'tavily') {
                return {
                  ...base,
                  engine: base.tavilyApiKey ? ('custom' as const) : ('bing' as const),
                  customUrl: base.customUrl || (base.tavilyApiKey ? 'https://api.tavily.com/search' : ''),
                  customApiKey: base.customApiKey || base.tavilyApiKey || '',
                  customAuthHeader: base.customAuthHeader || ('bearer' as const),
                };
              }
              if (rawEngine === 'searxng') {
                return {
                  ...base,
                  engine: base.searxngUrl ? ('custom' as const) : ('bing' as const),
                  customUrl: base.customUrl || (base.searxngUrl ? `${base.searxngUrl.replace(/\/+$/, '')}/search` : ''),
                };
              }
              if (rawEngine !== 'bing' && rawEngine !== 'duckduckgo' && rawEngine !== 'custom') {
                return { ...base, engine: 'bing' as const };
              }
              return base;
            })(),
            privacy: {
              ...DEFAULT_SETTINGS.privacy,
              ...((persisted.settings && persisted.settings.privacy) || {}),
            },
            memory: {
              ...DEFAULT_MEMORY_SETTINGS,
              ...((persisted.settings && persisted.settings.memory) || {}),
            },
            shortcuts: mergeShortcutSettings(persisted.settings?.shortcuts),
          },
        };
      },
      onRehydrateStorage: () => () => {
        void hydrateDecryptedApiKeys();
      },
      partialize: (state) => ({
        conversations: state.conversations,
        activeConversationId: state.activeConversationId,
        providers: state.providers,
        assistants: state.assistants,
        redactionLogs: state.redactionLogs,
        requestLogs: state.requestLogs,
        memories: state.memories,
        drafts: state.drafts,
        settings: state.settings,
      }),
    },
  ),
);

onPersistErrorCallback = (msg) => {
  useChatStore.setState({ storageError: msg });
};
