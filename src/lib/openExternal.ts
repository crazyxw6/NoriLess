import { isTauriRuntime } from './api';

/**
 * Safely open an external http/https URL in the user's default system browser.
 * In Tauri v2 desktop, `<a target="_blank">` is ignored unless routed to a native opener.
 * Strictly blocks all non-http/https schemes to prevent RCE (e.g. CVE-2025-54063).
 */
export async function openExternalUrl(rawUrl: string): Promise<boolean> {
  const trimmed = (rawUrl || '').trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return false;
  }

  if (isTauriRuntime()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('open_external_url', { url: parsed.toString() });
      return true;
    } catch {
      return false;
    }
  }

  window.open(parsed.toString(), '_blank', 'noopener,noreferrer');
  return true;
}
