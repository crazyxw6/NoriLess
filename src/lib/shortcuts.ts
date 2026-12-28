import type { ShortcutSettings } from '../types';

export const DEFAULT_SHORTCUTS: ShortcutSettings = {
  enabled: true,
  bindings: {
    newChat: 'Mod+N',
    searchChats: 'Mod+K',
    searchInChat: 'Mod+F',
    toggleSidebar: 'Mod+B',
    openSettings: 'Mod+,',
    doubleEscStop: true,
  },
};

export function mergeShortcutSettings(
  saved?: Partial<ShortcutSettings> | null,
): ShortcutSettings {
  return {
    enabled: saved?.enabled ?? DEFAULT_SHORTCUTS.enabled,
    bindings: {
      newChat: saved?.bindings?.newChat ?? DEFAULT_SHORTCUTS.bindings.newChat,
      searchChats: saved?.bindings?.searchChats ?? DEFAULT_SHORTCUTS.bindings.searchChats,
      searchInChat: saved?.bindings?.searchInChat ?? DEFAULT_SHORTCUTS.bindings.searchInChat,
      toggleSidebar: saved?.bindings?.toggleSidebar ?? DEFAULT_SHORTCUTS.bindings.toggleSidebar,
      openSettings: saved?.bindings?.openSettings ?? DEFAULT_SHORTCUTS.bindings.openSettings,
      doubleEscStop: saved?.bindings?.doubleEscStop ?? DEFAULT_SHORTCUTS.bindings.doubleEscStop,
    },
  };
}

function normalizeKeyName(rawKey: string): string {
  if (!rawKey) return '';
  if (rawKey === ' ') return 'Space';
  if (rawKey.length === 1) return rawKey.toUpperCase();
  if (rawKey.startsWith('Arrow')) return rawKey;
  if (/^F([1-9]|1[0-2])$/i.test(rawKey)) return rawKey.toUpperCase();
  return rawKey;
}

const MODIFIER_KEYS = new Set(['Control', 'Meta', 'Shift', 'Alt', 'OS']);

/**
 * Convert a keyboard event into a normalized shortcut string like "Mod+K" or "Mod+Shift+N".
 * Returns null if only modifiers were pressed.
 */
export function eventToShortcut(e: KeyboardEvent): string | null {
  if (MODIFIER_KEYS.has(e.key)) return null;
  const key = normalizeKeyName(e.key);
  if (!key) return null;

  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('Mod');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  parts.push(key);
  return parts.join('+');
}

/**
 * Check whether a keyboard event matches a normalized shortcut string.
 * Empty string always returns false (action disabled).
 */
export function matchesShortcut(e: KeyboardEvent, binding: string): boolean {
  const cleaned = (binding || '').trim();
  if (!cleaned) return false;
  const parts = cleaned.split('+').filter(Boolean);
  if (parts.length === 0) return false;

  const expectedKey = normalizeKeyName(parts[parts.length - 1]);
  const needMod = parts.includes('Mod');
  const needAlt = parts.includes('Alt');
  const needShift = parts.includes('Shift');

  const hasMod = e.ctrlKey || e.metaKey;
  if (hasMod !== needMod) return false;
  if (e.altKey !== needAlt) return false;
  if (e.shiftKey !== needShift) return false;

  return normalizeKeyName(e.key) === expectedKey;
}

/**
 * Display-friendly label for a normalized shortcut string.
 */
export function formatShortcut(binding: string): string {
  const cleaned = (binding || '').trim();
  if (!cleaned) return '未设置';
  const isMac =
    typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform || '');
  return cleaned
    .split('+')
    .map((part) => {
      if (part === 'Mod') return isMac ? 'Cmd' : 'Ctrl';
      return part;
    })
    .join(' + ');
}
