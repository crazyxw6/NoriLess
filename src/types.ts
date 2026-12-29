export type ApiProtocol = 'openai' | 'anthropic' | 'gemini';

export type ThemeMode = 'light' | 'dark' | 'system';

export type SendShortcut = 'enter' | 'ctrl-enter';

export type FontSize = 'sm' | 'base' | 'lg';

export type AccentColor = 'indigo' | 'nori' | 'slate' | 'amber' | 'rose';

export type ChatWidth = 'normal' | 'wide';

export type LanguageMode = 'system' | 'zh-CN' | 'zh-TW' | 'en' | 'ja' | 'ko';

export type ResolvedLanguage = 'zh-CN' | 'zh-TW' | 'en' | 'ja' | 'ko';

export type ReasoningEffort = 'auto' | 'off' | 'low' | 'medium' | 'high';

export type SoundStyle =
  | 'nori'
  | 'dew'
  | 'chime'
  | 'pillow'
  | 'musicbox'
  | 'onigiri'
  | 'wind'
  | 'catpurr';

export type ProxyMode = 'system' | 'custom' | 'none';

export type WebSearchEngine = 'bing' | 'duckduckgo' | 'custom';

export type CustomSearchAuthHeader = 'bearer' | 'x-api-key';

export interface WebSearchSettings {
  enabled: boolean;
  engine: WebSearchEngine;
  maxResults: number;
  customUrl?: string;
  customApiKey?: string;
  customAuthHeader?: CustomSearchAuthHeader;
  // Legacy optional fields kept for seamless upgrade migration
  tavilyApiKey?: string;
  searxngUrl?: string;
}

export interface WebSearchResultItem {
  title: string;
  url: string;
  snippet: string;
  domain: string;
}

export interface WebSearchMeta {
  query: string;
  engine: WebSearchEngine;
  durationMs: number;
  results: WebSearchResultItem[];
  error?: string;
  failed?: boolean;
  redactedQuery?: boolean;
}

export interface TokenUsage {
  promptTokens?: number;
  completionTokens?: number;
  cachedTokens?: number;
  totalTokens?: number;
}

export interface ProxySettings {
  mode: ProxyMode;
  url: string;
  bypass: string;
}

export interface PrivacySettings {
  enabled: boolean;
  maskSecrets: boolean;
  maskUuid: boolean;
  maskEmail: boolean;
  maskPhone: boolean;
  maskIdCard: boolean;
  maskBankCard: boolean;
  maskUscc: boolean;
  maskIp: boolean;
  maskAddress: boolean;
  strictMode: boolean;
  shapePreserving: boolean;
  restoreInReplies: boolean;
  redactAiReplies: boolean;
  maskAiRepliesOnScreen: boolean;
  customTerms: string;
  customRegex: string;
  allowList: string;
}

export interface RedactionHitRecord {
  category: string;
  token: string;
  /** Safely masked preview of the original value (e.g. "sk-p••••kl") so logs never leak raw secrets */
  preview: string;
  /** Number of occurrences replaced in this request */
  count: number;
  /** Detection method label */
  method: 'rule' | 'custom' | 'regex' | 'seen';
  /** Whether the model referenced this token and NoriLess restored it locally */
  restored: boolean;
  /** Where it appeared, e.g. "messages[0].content" */
  location: string;
}

export interface RedactionDiffSegment {
  location: string;
  role: 'system' | 'user' | 'assistant';
  /** Safely masked preview snippet (sensitive originals shown as e.g. m2a_65…6855) */
  beforeMasked: string;
  /** Actual redacted snippet sent to the LLM vendor */
  afterRedacted: string;
  hitCount: number;
}

export interface RedactionLogEntry {
  id: string;
  timestamp: number;
  conversationId: string;
  providerId: string;
  providerName: string;
  model: string;
  totalHits: number;
  uniqueValues: number;
  restoredValues: number;
  categoryCounts: Record<string, number>;
  hits: RedactionHitRecord[];
  segments: RedactionDiffSegment[];
}

export interface ModelCapabilities {
  vision?: boolean;
  reasoning?: boolean;
}

export interface ProviderConfig {
  id: string;
  name: string;
  protocol: ApiProtocol;
  baseUrl: string;
  apiKey: string;
  enabled: boolean;
  models: string[];
  modelAliases?: Record<string, string>;
  modelCapabilities?: Record<string, ModelCapabilities>;
  customHeaders?: Record<string, string>;
  isCustom?: boolean;
}

export interface AssistantPreset {
  id: string;
  name: string;
  description: string;
  systemPrompt: string;
  temperature: number;
  topP?: number;
  maxTokens?: number;
}

export interface MessageAttachment {
  id: string;
  name: string;
  mimeType: string;
  dataUrl: string;
  kind?: 'image' | 'text' | 'archive';
  textContent?: string;
  fileCount?: number;
  size?: number;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  reasoning?: string;
  reasoningDurationMs?: number;
  attachments?: MessageAttachment[];
  redactedCount?: number;
  model?: string;
  providerId?: string;
  providerName?: string;
  createdAt: number;
  durationMs?: number;
  usage?: TokenUsage;
  webSearch?: WebSearchMeta;
  error?: string;
}

export interface ConversationOverrides {
  systemPrompt?: string;
  temperature?: number;
  topP?: number;
  maxTokens?: number;
  maxContextMessages?: number;
}

export interface Conversation {
  id: string;
  title: string;
  messages: ChatMessage[];
  providerId: string;
  model: string;
  assistantId: string;
  pinned?: boolean;
  overrides?: ConversationOverrides;
  createdAt: number;
  updatedAt: number;
}

export type MemoryScope = 'global' | 'assistant';

export interface MemoryItem {
  id: string;
  content: string;
  scope: MemoryScope;
  assistantId?: string;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface MemorySettings {
  globalEnabled: boolean;
  assistantEnabled: boolean;
}

export interface RequestLogEntry {
  id: string;
  timestamp: number;
  kind: 'model' | 'search';
  status: 'success' | 'error';
  providerId?: string;
  providerName?: string;
  model?: string;
  engine?: string;
  durationMs: number;
  promptTokens?: number;
  completionTokens?: number;
  cachedTokens?: number;
  totalTokens?: number;
  errorSummary?: string;
}

export interface ShortcutBindingMap {
  newChat: string;
  searchChats: string;
  searchInChat: string;
  toggleSidebar: string;
  openSettings: string;
  doubleEscStop: boolean;
}

export interface ShortcutSettings {
  enabled: boolean;
  bindings: ShortcutBindingMap;
}

export interface AppSettings {
  language: LanguageMode;
  theme: ThemeMode;
  accentColor: AccentColor;
  chatWidth: ChatWidth;
  sendShortcut: SendShortcut;
  shortcuts?: ShortcutSettings;
  fontSize: FontSize;
  expandReasoningByDefault: boolean;
  showMessageMeta: boolean;
  codeWrap: boolean;
  preserveLineBreaks?: boolean;
  reasoningEffort: ReasoningEffort;
  soundEnabled: boolean;
  soundStyle: SoundStyle;
  soundVolume: number; // 0 to 1
  soundOnlyInBackground: boolean;
  useLocalProxy: boolean;
  proxyMode: ProxyMode;
  proxyUrl: string;
  proxyBypass: string;
  webSearch?: WebSearchSettings;
  memory?: MemorySettings;
  privacy: PrivacySettings;
  autoTitle: boolean;
  maxContextMessages: number; // 0 means unlimited
  translateFrom?: string;
  translateTo?: string;
  githubRepo: string; // e.g. "username/NoriLess"
  providersSchemaVersion?: number;
  activeProviderId: string;
  activeModel: string;
  activeAssistantId: string;
}

export interface ExportBackup {
  version: number;
  app: 'NoriLess' | 'PureChat';
  exportedAt: number;
  conversations: Conversation[];
  providers: ProviderConfig[];
  assistants: AssistantPreset[];
  memories?: MemoryItem[];
  settings: AppSettings;
}

export interface ModelOption {
  providerId: string;
  providerName: string;
  protocol: ApiProtocol;
  model: string;
  displayName?: string;
}
