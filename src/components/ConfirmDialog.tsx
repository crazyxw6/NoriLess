import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, HelpCircle } from 'lucide-react';

export interface ConfirmOptions {
  title?: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
}

interface PendingConfirm extends ConfirmOptions {
  resolve: (ok: boolean) => void;
}

type Listener = (item: PendingConfirm | null) => void;

const listeners = new Set<Listener>();
let currentConfirm: PendingConfirm | null = null;

function notify(next: PendingConfirm | null) {
  currentConfirm = next;
  listeners.forEach((fn) => fn(next));
}

/**
 * Drop-in NoriLess-styled replacement for native window.confirm().
 * Never shows the ugly OS "tauri.localhost says..." popup.
 */
export function confirmDialog(options: ConfirmOptions | string): Promise<boolean> {
  const opts: ConfirmOptions =
    typeof options === 'string' ? { message: options } : options;

  // Cancel any previous unresolved dialog defensively.
  if (currentConfirm) {
    currentConfirm.resolve(false);
  }

  return new Promise<boolean>((resolve) => {
    notify({ ...opts, resolve });
  });
}

export function ConfirmDialogHost() {
  const [item, setItem] = useState<PendingConfirm | null>(currentConfirm);
  const confirmBtnRef = useRef<HTMLButtonElement>(null);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const fn: Listener = (next) => setItem(next);
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  }, []);

  const close = (ok: boolean) => {
    if (!item) return;
    const resolve = item.resolve;
    notify(null);
    resolve(ok);
  };

  useEffect(() => {
    if (!item) return;
    const timer = window.setTimeout(() => {
      if (item.danger) cancelBtnRef.current?.focus();
      else confirmBtnRef.current?.focus();
    }, 20);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close(false);
      } else if (e.key === 'Enter' && document.activeElement === confirmBtnRef.current) {
        e.preventDefault();
        e.stopPropagation();
        close(true);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [item]);

  if (!item) return null;

  const isDanger = Boolean(item.danger);
  const title = item.title ?? (isDanger ? '确认操作' : '提示确认');
  const confirmText = item.confirmText ?? (isDanger ? '确认' : '确定');
  const cancelText = item.cancelText ?? '取消';

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
      onClick={() => close(false)}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
        className="animate-modal-in w-full max-w-sm rounded-2xl border p-5 shadow-2xl"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-strong)',
          color: 'var(--text-primary)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <div
            className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
              isDanger
                ? 'bg-red-500/12 text-red-500'
                : 'text-[var(--accent)]'
            }`}
            style={
              isDanger ? undefined : { backgroundColor: 'var(--accent-soft)' }
            }
          >
            {isDanger ? (
              <AlertTriangle className="h-4.5 w-4.5" />
            ) : (
              <HelpCircle className="h-4.5 w-4.5" />
            )}
          </div>

          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-semibold leading-snug">{title}</h3>
            <p
              className="mt-1.5 whitespace-pre-line text-xs leading-relaxed"
              style={{ color: 'var(--text-secondary)' }}
            >
              {item.message}
            </p>
          </div>
        </div>

        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            ref={cancelBtnRef}
            type="button"
            onClick={() => close(false)}
            className="cursor-pointer rounded-xl border px-3.5 py-2 text-xs font-medium transition hover:bg-[var(--bg-hover)]"
            style={{
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            {cancelText}
          </button>
          <button
            ref={confirmBtnRef}
            type="button"
            onClick={() => close(true)}
            className={`cursor-pointer rounded-xl px-4 py-2 text-xs font-medium text-white transition hover:opacity-90 ${
              isDanger ? 'bg-red-500 hover:bg-red-600' : ''
            }`}
            style={
              isDanger ? undefined : { backgroundColor: 'var(--accent)' }
            }
          >
            {confirmText}
          </button>
        </div>
      </div>
    </div>
  );
}
