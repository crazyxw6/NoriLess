import type {
  AccentColor,
  AppSettings,
  AssistantPreset,
  ProviderConfig,
  ReasoningEffort,
} from '../types';

export const REASONING_LEVELS: Array<{
  value: ReasoningEffort;
  label: string;
  shortLabel: string;
  desc: string;
}> = [
  { value: 'auto', label: '自动', shortLabel: '自动', desc: '由模型自行决定思考强度' },
  { value: 'off', label: '关闭', shortLabel: '关闭', desc: '尽可能跳过深度思考，响应更快' },
  { value: 'low', label: '轻度', shortLabel: '轻度', desc: '简短推理，兼顾速度与准确度' },
  { value: 'medium', label: '中度', shortLabel: '中度', desc: '均衡思考，适合大多数复杂任务' },
  { value: 'high', label: '深度', shortLabel: '深度', desc: '充分推理，适合难题、数学与代码' },
];

export const APP_VERSION = '0.2.8';
export const OFFICIAL_GITHUB_REPO = 'crazyxw6/NoriLess';

export const ACCENT_PALETTES: Record<
  AccentColor,
  {
    label: string;
    swatch: string;
    light: { accent: string; hover: string; soft: string };
    dark: { accent: string; hover: string; soft: string };
  }
> = {
  nori: {
    label: '海苔绿',
    swatch: '#3f7d58',
    light: { accent: '#3f7d58', hover: '#336748', soft: 'rgba(63, 125, 88, 0.11)' },
    dark: { accent: '#5ea379', hover: '#74b68e', soft: 'rgba(94, 163, 121, 0.17)' },
  },
  indigo: {
    label: '靛蓝',
    swatch: '#4f46e5',
    light: { accent: '#4f46e5', hover: '#4338ca', soft: 'rgba(79, 70, 229, 0.1)' },
    dark: { accent: '#6366f1', hover: '#818cf8', soft: 'rgba(99, 102, 241, 0.16)' },
  },
  slate: {
    label: '石墨灰',
    swatch: '#3f3f46',
    light: { accent: '#27272a', hover: '#18181b', soft: 'rgba(39, 39, 42, 0.09)' },
    dark: { accent: '#d4d4d8', hover: '#f4f4f5', soft: 'rgba(212, 212, 216, 0.14)' },
  },
  amber: {
    label: '暖琥珀',
    swatch: '#c2710c',
    light: { accent: '#c2710c', hover: '#a35d08', soft: 'rgba(194, 113, 12, 0.1)' },
    dark: { accent: '#e09132', hover: '#eca957', soft: 'rgba(224, 145, 50, 0.16)' },
  },
  rose: {
    label: '雾玫瑰',
    swatch: '#be4f68',
    light: { accent: '#be4f68', hover: '#a13e54', soft: 'rgba(190, 79, 104, 0.1)' },
    dark: { accent: '#dd738b', hover: '#e78fa3', soft: 'rgba(221, 115, 139, 0.16)' },
  },
};

export const DEFAULT_PROVIDERS: ProviderConfig[] = [
  {
    id: 'deepseek',
    name: 'DeepSeek',
    protocol: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: '',
    enabled: false,
    models: ['deepseek-chat', 'deepseek-reasoner'],
  },
  {
    id: 'openai',
    name: 'OpenAI',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    apiKey: '',
    enabled: false,
    models: ['gpt-4.1', 'gpt-4.1-mini', 'gpt-4o', 'o3-mini'],
  },
  {
    id: 'anthropic',
    name: 'Anthropic (Claude)',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    apiKey: '',
    enabled: false,
    models: ['claude-sonnet-4-20250514', 'claude-3-7-sonnet-latest', 'claude-3-5-haiku-latest'],
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    apiKey: '',
    enabled: false,
    models: ['gemini-2.5-flash', 'gemini-2.5-pro'],
  },
  {
    id: 'xai',
    name: 'xAI (Grok)',
    protocol: 'openai',
    baseUrl: 'https://api.x.ai/v1',
    apiKey: '',
    enabled: false,
    models: ['grok-3', 'grok-3-mini'],
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    protocol: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    apiKey: '',
    enabled: false,
    models: ['anthropic/claude-sonnet-4', 'openai/gpt-4o', 'google/gemini-2.5-flash'],
  },
  {
    id: 'siliconflow',
    name: '硅基流动 (SiliconFlow)',
    protocol: 'openai',
    baseUrl: 'https://api.siliconflow.cn/v1',
    apiKey: '',
    enabled: false,
    models: ['deepseek-ai/DeepSeek-V3', 'deepseek-ai/DeepSeek-R1', 'Qwen/Qwen2.5-72B-Instruct'],
  },
  {
    id: 'moonshot',
    name: '月之暗面 (Kimi)',
    protocol: 'openai',
    baseUrl: 'https://api.moonshot.cn/v1',
    apiKey: '',
    enabled: false,
    models: ['moonshot-v1-8k', 'moonshot-v1-32k', 'moonshot-v1-128k'],
  },
  {
    id: 'zhipu',
    name: '智谱 AI (GLM)',
    protocol: 'openai',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    apiKey: '',
    enabled: false,
    models: ['glm-4-plus', 'glm-4-air', 'glm-4-flash'],
  },
  {
    id: 'dashscope',
    name: '阿里云百炼 (Qwen)',
    protocol: 'openai',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    apiKey: '',
    enabled: false,
    models: ['qwen-max', 'qwen-plus', 'qwen-turbo'],
  },
  {
    id: 'volcengine',
    name: '火山方舟 (豆包)',
    protocol: 'openai',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    apiKey: '',
    enabled: false,
    models: ['doubao-1-5-pro-32k-250115', 'deepseek-r1-250120'],
  },
  {
    id: 'minimax',
    name: 'MiniMax',
    protocol: 'openai',
    baseUrl: 'https://api.minimax.chat/v1',
    apiKey: '',
    enabled: false,
    models: ['MiniMax-Text-01', 'abab6.5s-chat'],
  },
  {
    id: 'mistral',
    name: 'Mistral AI',
    protocol: 'openai',
    baseUrl: 'https://api.mistral.ai/v1',
    apiKey: '',
    enabled: false,
    models: ['mistral-large-latest', 'mistral-small-latest', 'codestral-latest'],
  },
  {
    id: 'groq',
    name: 'Groq',
    protocol: 'openai',
    baseUrl: 'https://api.groq.com/openai/v1',
    apiKey: '',
    enabled: false,
    models: ['llama-3.3-70b-versatile', 'qwen-qwq-32b'],
  },
  {
    id: 'ollama',
    name: 'Ollama (本地模型)',
    protocol: 'openai',
    baseUrl: 'http://127.0.0.1:11434/v1',
    apiKey: '',
    enabled: false,
    models: ['qwen2.5:7b', 'llama3.1:8b'],
  },
];

export const DEFAULT_ASSISTANTS: AssistantPreset[] = [
  {
    id: 'general',
    name: '默认助手',
    description: '清晰、直接、均衡的日常对话助手',
    systemPrompt: '你是一个乐于助人、回答清晰准确、简洁克制的 AI 助手。默认使用用户提问的语言回复。',
    temperature: 0.7,
  },
  {
    id: 'coder',
    name: '编程助手',
    description: '擅长写代码、查 Bug 和解释技术概念',
    systemPrompt:
      '你是一名耐心且严谨的软件工程师。回答问题时优先给出可直接运行的代码与清晰的中文解释，避免不必要的废话。',
    temperature: 0.3,
  },
  {
    id: 'translator',
    name: '中英互译',
    description: '自然地道的中英文翻译，保留原意与语气',
    systemPrompt:
      '你是一名专业译者。用户输入中文则翻译为自然地道的英文，输入英文或其他语言则翻译为流畅准确的中文。只输出译文，必要时在下方简短标注关键术语。',
    temperature: 0.2,
  },
  {
    id: 'concise',
    name: '极简快答',
    description: '直击要点，少说客套话',
    systemPrompt: '请用最精炼的语言直接回答核心结论，尽量用短句或要点列表，避免开场寒暄和多余总结。',
    temperature: 0.5,
  },
];

export const DEFAULT_SETTINGS: AppSettings = {
  language: 'zh-CN',
  theme: 'system',
  accentColor: 'nori',
  chatWidth: 'normal',
  sendShortcut: 'enter',
  fontSize: 'base',
  expandReasoningByDefault: false,
  showMessageMeta: true,
  codeWrap: false,
  preserveLineBreaks: true,
  reasoningEffort: 'auto',
  soundEnabled: true,
  soundStyle: 'dew',
  soundVolume: 0.35,
  soundOnlyInBackground: false,
  useLocalProxy: true,
  proxyMode: 'system',
  proxyUrl: '',
  proxyBypass: 'localhost,127.0.0.1,::1',
  webSearch: {
    enabled: false,
    engine: 'bing',
    maxResults: 6,
    tavilyApiKey: '',
    searxngUrl: '',
  },
  privacy: {
    enabled: true,
    maskSecrets: true,
    maskUuid: true,
    maskEmail: true,
    maskPhone: true,
    maskIdCard: true,
    maskBankCard: true,
    maskUscc: true,
    maskIp: true,
    maskAddress: true,
    strictMode: true,
    shapePreserving: false,
    restoreInReplies: true,
    redactAiReplies: true,
    maskAiRepliesOnScreen: false,
    customTerms: '',
    customRegex: '',
    allowList: '',
  },
  autoTitle: true,
  maxContextMessages: 0,
  translateFrom: 'en',
  translateTo: 'zh-CN',
  githubRepo: 'crazyxw6/NoriLess',
  providersSchemaVersion: 2,
  activeProviderId: 'deepseek',
  activeModel: 'deepseek-chat',
  activeAssistantId: 'general',
};

export const QUICK_PROMPTS = [
  {
    title: '帮我写一段内容',
    prompt: '帮我写一段简洁、有礼貌的请假邮件，理由是家里有急事需要请假一天。',
  },
  {
    title: '解释一个概念',
    prompt: '请用完全零基础也能听懂的比喻，解释什么是 API 和 API Key。',
  },
  {
    title: '整理学习计划',
    prompt: '我想从零了解 GitHub 的日常用法，请帮我列一个 30 分钟上手清单。',
  },
  {
    title: '中英润色翻译',
    prompt: '把这句话翻译成更自然的英文：“这个工具很干净，用着特别顺手。”',
  },
];

export function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function getModelDisplayName(
  provider: Pick<ProviderConfig, 'modelAliases'> | undefined,
  modelId: string,
): string {
  const alias = provider?.modelAliases?.[modelId]?.trim();
  return alias || modelId;
}
