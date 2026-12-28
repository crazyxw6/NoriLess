import { useEffect, useState } from 'react';
import { Copy, Minus, Square, X } from 'lucide-react';
import { isTauriRuntime } from '../lib/api';

/**
 * Clean native-style frameless window controls (Minimize / Maximize / Close).
 * Renders ONLY inside the Tauri desktop app — zero impact in browser mode.
 */
export function WindowControls() {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let active = true;
    let unlisten: (() => void) | undefined;

    void (async () => {
      try {
        const { getCurrentWindow } = await import('@tauri-apps/api/window');
        const win = getCurrentWindow();
        if (active) setMaximized(await win.isMaximized());
        unlisten = await win.onResized(async () => {
          if (active) setMaximized(await win.isMaximized());
        });
      } catch {
        // ignore outside Tauri
      }
    })();

    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  if (!isTauriRuntime()) return null;

  const handleMinimize = () => {
    void import('@tauri-apps/api/window').then(({ getCurrentWindow }) =>
      getCurrentWindow().minimize(),
    );
  };

  const handleToggleMaximize = () => {
    void import('@tauri-apps/api/window').then(({ getCurrentWindow }) =>
      getCurrentWindow().toggleMaximize(),
    );
  };

  const handleClose = () => {
    void import('@tauri-apps/api/window').then(({ getCurrentWindow }) =>
      getCurrentWindow().close(),
    );
  };

  return (
    <div
      className="ml-1 flex h-full shrink-0 items-center border-l pl-1"
      style={{ borderColor: 'var(--border-subtle)' }}
    >
      <button
        type="button"
        onClick={handleMinimize}
        className="flex h-8 w-9 cursor-pointer items-center justify-center rounded-lg transition hover:bg-[var(--bg-hover)]"
        style={{ color: 'var(--text-secondary)' }}
        aria-label="Minimize"
      >
        <Minus className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={handleToggleMaximize}
        className="flex h-8 w-9 cursor-pointer items-center justify-center rounded-lg transition hover:bg-[var(--bg-hover)]"
        style={{ color: 'var(--text-secondary)' }}
        aria-label={maximized ? 'Restore' : 'Maximize'}
      >
        {maximized ? (
          <Copy className="h-3 w-3 -scale-x-100" />
        ) : (
          <Square className="h-3 w-3" />
        )}
      </button>
      <button
        type="button"
        onClick={handleClose}
        className="flex h-8 w-9 cursor-pointer items-center justify-center rounded-lg transition hover:bg-[#e81123] hover:text-white"
        style={{ color: 'var(--text-secondary)' }}
        aria-label="Close"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
