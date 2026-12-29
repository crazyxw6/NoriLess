import type { MemoryItem, MemorySettings } from '../types';

export const DEFAULT_MEMORY_SETTINGS: MemorySettings = {
  globalEnabled: true,
  assistantEnabled: true,
};

export function getActiveMemories(
  memories: MemoryItem[],
  settings: MemorySettings | undefined,
  assistantId: string,
): MemoryItem[] {
  const cfg = { ...DEFAULT_MEMORY_SETTINGS, ...(settings ?? {}) };
  return memories.filter((item) => {
    if (!item.enabled || !item.content.trim()) return false;
    if (item.scope === 'global') return cfg.globalEnabled;
    if (item.scope === 'assistant') {
      return cfg.assistantEnabled && Boolean(assistantId) && item.assistantId === assistantId;
    }
    return false;
  });
}

export function formatMemoriesForPrompt(
  memories: MemoryItem[],
  settings: MemorySettings | undefined,
  assistantId: string,
): string {
  const active = getActiveMemories(memories, settings, assistantId);
  if (active.length === 0) return '';

  const globalItems = active.filter((m) => m.scope === 'global');
  const assistantItems = active.filter((m) => m.scope === 'assistant');

  const lines: string[] = [
    '[用户长期记忆] 以下信息由用户主动保存，请在合适时自然参考，不要生硬复述：',
  ];

  if (globalItems.length > 0) {
    lines.push('全局记忆：');
    for (const item of globalItems) {
      lines.push(`- ${item.content.trim()}`);
    }
  }

  if (assistantItems.length > 0) {
    lines.push('当前助手专属记忆：');
    for (const item of assistantItems) {
      lines.push(`- ${item.content.trim()}`);
    }
  }

  return lines.join('\n');
}
