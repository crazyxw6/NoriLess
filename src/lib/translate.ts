import { streamChatCompletion } from './api';
import { DEFAULT_SETTINGS } from './defaults';
import { detectMediaModelKind } from './mediaGen';
import { useChatStore } from '../store/useChatStore';

export interface TranslateLangOption {
  value: string;
  label: string;
  promptName: string;
}

export const TRANSLATE_SOURCE_OPTIONS: TranslateLangOption[] = [
  { value: 'auto', label: '自动检测', promptName: 'the detected source language' },
  { value: 'en', label: '英文 (English)', promptName: 'English' },
  { value: 'zh-CN', label: '简体中文', promptName: 'Simplified Chinese' },
  { value: 'zh-TW', label: '繁體中文', promptName: 'Traditional Chinese' },
  { value: 'ja', label: '日语 (日本語)', promptName: 'Japanese' },
  { value: 'ko', label: '韩语 (한국어)', promptName: 'Korean' },
  { value: 'fr', label: '法语 (Français)', promptName: 'French' },
  { value: 'de', label: '德语 (Deutsch)', promptName: 'German' },
  { value: 'es', label: '西班牙语 (Español)', promptName: 'Spanish' },
  { value: 'ru', label: '俄语 (Русский)', promptName: 'Russian' },
];

export const TRANSLATE_TARGET_OPTIONS: TranslateLangOption[] = TRANSLATE_SOURCE_OPTIONS.filter(
  (o) => o.value !== 'auto',
);

export function getTranslateLangLabel(code: string): string {
  const found = TRANSLATE_SOURCE_OPTIONS.find((o) => o.value === code);
  if (!found) return code;
  return found.label.split(' ')[0];
}

export function getTranslatePromptName(code: string): string {
  return TRANSLATE_SOURCE_OPTIONS.find((o) => o.value === code)?.promptName || code;
}

export async function translateMessageText(
  text: string,
  fromCode: string,
  toCode: string,
  signal: AbortSignal,
  onDelta: (translated: string) => void,
): Promise<string> {
  const cleaned = text.trim();
  if (!cleaned) return '';

  const state = useChatStore.getState();
  const { settings, providers } = state;

  // Prefer active enabled non-media chat model; fallback to first enabled chat model
  const activeConv = state.conversations.find((c) => c.id === state.activeConversationId);
  const preferredPid = activeConv?.providerId || settings.activeProviderId;
  const preferredModel = activeConv?.model || settings.activeModel;

  const isChatModel = (m: string) => detectMediaModelKind(m) === null;

  let provider = providers.find(
    (p) => p.id === preferredPid && p.enabled && p.models.some(isChatModel),
  );
  let model =
    provider && isChatModel(preferredModel) && provider.models.includes(preferredModel)
      ? preferredModel
      : provider?.models.find(isChatModel) || '';

  if (!provider || !model) {
    provider = providers.find((p) => p.enabled && p.models.some(isChatModel));
    model = provider?.models.find(isChatModel) || '';
  }

  if (!provider || !model) {
    throw new Error('请先在「设置 → 服务商与模型」启用至少一个可用于文本对话的模型后再使用翻译。');
  }

  const fromName = getTranslatePromptName(fromCode);
  const toName = getTranslatePromptName(toCode);
  const systemPrompt =
    fromCode === 'auto'
      ? `You are a precise translator. Translate the user's text into natural, accurate ${toName}. Preserve Markdown formatting, code blocks, and line breaks. Output ONLY the translation with no extra commentary.`
      : `You are a precise translator. Translate the user's text from ${fromName} into natural, accurate ${toName}. Preserve Markdown formatting, code blocks, and line breaks. Output ONLY the translation with no extra commentary.`;

  const res = await streamChatCompletion(
    provider,
    model,
    {
      id: 'translator-inline',
      name: 'Translator',
      description: '',
      systemPrompt,
      temperature: 0.2,
    },
    [
      {
        id: 'translate-input',
        role: 'user',
        content: cleaned,
        createdAt: Date.now(),
      },
    ],
    1,
    {
      useLocalProxy: settings.useLocalProxy,
      proxy: {
        mode: settings.proxyMode ?? 'system',
        url: settings.proxyUrl ?? '',
        bypass: settings.proxyBypass ?? 'localhost,127.0.0.1,::1',
      },
      privacy: settings.privacy ?? DEFAULT_SETTINGS.privacy,
      reasoningEffort: 'off',
    },
    {
      signal,
      onDelta: ({ content }) => {
        onDelta(content);
      },
    },
  );

  return res.content.trim();
}
