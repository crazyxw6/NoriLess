import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  CheckSquare,
  ClipboardPaste,
  Copy,
  Download,
  ExternalLink,
  Image as ImageIcon,
  Link2,
  Scissors,
} from 'lucide-react';
import { openExternalUrl } from '../lib/openExternal';
import { copyImageToClipboard, saveImageAsFile } from '../lib/imageActions';

interface MenuTargetState {
  x: number;
  y: number;
  kind: 'input' | 'selection' | 'link' | 'image';
  element?: HTMLInputElement | HTMLTextAreaElement;
  selectedText: string;
  hasSelection: boolean;
  isPassword: boolean;
  isReadOnly: boolean;
  linkUrl?: string;
  imageSrc?: string;
  imageOriginalUrl?: string;
  imageAlt?: string;
}

function setReactInputValue(
  el: HTMLInputElement | HTMLTextAreaElement,
  nextValue: string,
  selStart: number,
  selEnd: number,
) {
  const proto =
    el instanceof HTMLTextAreaElement
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) {
    setter.call(el, nextValue);
  } else {
    el.value = nextValue;
  }
  el.dispatchEvent(new Event('input', { bubbles: true }));
  try {
    el.setSelectionRange(selStart, selEnd);
  } catch {
    // Some input types don't support setSelectionRange
  }
}

export function ContextMenuHost() {
  const [menu, setMenu] = useState<MenuTargetState | null>(null);
  const [coords, setCoords] = useState<{ left: number; top: number }>({ left: 0, top: 0 });
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onContextMenu = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;

      // Allow native controls inside <video> so users can access native playback options
      if (target.closest('video')) return;

      // Right-click on chat/preview image (ignore tiny decorative mascot icons)
      const imgEl = target.closest('img') as HTMLImageElement | null;
      if (imgEl && imgEl.getAttribute('aria-hidden') !== 'true' && imgEl.naturalWidth > 48) {
        e.preventDefault();
        const rawSrc = imgEl.currentSrc || imgEl.src || '';
        const originalUrl = imgEl.dataset.originalUrl || (/^https?:\/\//i.test(rawSrc) ? rawSrc : undefined);
        setMenu({
          x: e.clientX,
          y: e.clientY,
          kind: 'image',
          selectedText: '',
          hasSelection: false,
          isPassword: false,
          isReadOnly: true,
          imageSrc: rawSrc,
          imageOriginalUrl: originalUrl,
          imageAlt: imgEl.alt || 'noriless-image',
        });
        return;
      }

      const inputEl = target.closest('input, textarea') as
        | HTMLInputElement
        | HTMLTextAreaElement
        | null;

      if (inputEl && inputEl.type !== 'range' && inputEl.type !== 'checkbox' && inputEl.type !== 'radio') {
        e.preventDefault();
        const isPassword = inputEl instanceof HTMLInputElement && inputEl.type === 'password';
        const isReadOnly = Boolean(inputEl.readOnly || inputEl.disabled);
        const start = inputEl.selectionStart ?? 0;
        const end = inputEl.selectionEnd ?? 0;
        const selectedText = !isPassword && end > start ? inputEl.value.slice(start, end) : '';
        setMenu({
          x: e.clientX,
          y: e.clientY,
          kind: 'input',
          element: inputEl,
          selectedText,
          hasSelection: end > start,
          isPassword,
          isReadOnly,
        });
        return;
      }

      const anchor = target.closest('a[href]') as HTMLAnchorElement | null;
      const href = anchor?.getAttribute('href') || '';
      const selection = window.getSelection()?.toString() || '';

      if (selection.trim()) {
        e.preventDefault();
        setMenu({
          x: e.clientX,
          y: e.clientY,
          kind: 'selection',
          selectedText: selection,
          hasSelection: true,
          isPassword: false,
          isReadOnly: true,
        });
        return;
      }

      if (anchor && /^https?:\/\//i.test(href)) {
        e.preventDefault();
        setMenu({
          x: e.clientX,
          y: e.clientY,
          kind: 'link',
          selectedText: '',
          hasSelection: false,
          isPassword: false,
          isReadOnly: true,
          linkUrl: href,
        });
        return;
      }

      // Suppress ugly default browser/WebView2 menu on empty app chrome
      e.preventDefault();
      setMenu(null);
    };

    const close = () => setMenu(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenu(null);
    };

    document.addEventListener('contextmenu', onContextMenu);
    window.addEventListener('resize', close);
    window.addEventListener('blur', close);
    window.addEventListener('scroll', close, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('resize', close);
      window.removeEventListener('blur', close);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  useEffect(() => {
    if (!menu) return;
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenu(null);
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [menu]);

  useLayoutEffect(() => {
    if (!menu || !menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    const pad = 8;
    const left = Math.min(Math.max(pad, menu.x), window.innerWidth - rect.width - pad);
    const top = Math.min(Math.max(pad, menu.y), window.innerHeight - rect.height - pad);
    setCoords({ left, top });
  }, [menu]);

  if (!menu) return null;

  const handleCopy = async () => {
    const text = menu.selectedText;
    setMenu(null);
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      try {
        document.execCommand('copy');
      } catch {
        // ignore
      }
    }
  };

  const handleCut = async () => {
    const el = menu.element;
    const text = menu.selectedText;
    setMenu(null);
    if (!el || menu.isReadOnly || menu.isPassword || !text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // ignore clipboard write errors
    }
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? start;
    el.focus();
    const next = el.value.slice(0, start) + el.value.slice(end);
    setReactInputValue(el, next, start, start);
  };

  const handlePaste = async () => {
    const el = menu.element;
    setMenu(null);
    if (!el || menu.isReadOnly) return;
    el.focus();
    try {
      const clip = await navigator.clipboard.readText();
      const start = el.selectionStart ?? el.value.length;
      const end = el.selectionEnd ?? start;
      const next = el.value.slice(0, start) + clip + el.value.slice(end);
      const caret = start + clip.length;
      setReactInputValue(el, next, caret, caret);
    } catch {
      try {
        document.execCommand('paste');
      } catch {
        // ignore
      }
    }
  };

  const handleSelectAll = () => {
    const el = menu.element;
    setMenu(null);
    if (!el) return;
    el.focus();
    try {
      el.select();
    } catch {
      // ignore
    }
  };

  const handleCopyLink = async (url?: string) => {
    setMenu(null);
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      // ignore
    }
  };

  const handleOpenLink = (url?: string) => {
    setMenu(null);
    if (!url) return;
    void openExternalUrl(url);
  };

  const handleSaveImage = async () => {
    const src = menu.imageSrc;
    const orig = menu.imageOriginalUrl;
    const alt = menu.imageAlt;
    setMenu(null);
    if (!src) return;
    try {
      await saveImageAsFile(src, alt, orig);
    } catch {
      // ignore cancelled/failed save
    }
  };

  const handleCopyImage = async () => {
    const src = menu.imageSrc;
    const orig = menu.imageOriginalUrl;
    setMenu(null);
    if (!src) return;
    try {
      await copyImageToClipboard(src, orig);
    } catch {
      // ignore clipboard errors
    }
  };

  const rowClass =
    'flex w-full cursor-pointer items-center justify-between gap-5 rounded-lg px-2.5 py-1.5 text-left text-xs transition hover:bg-[var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent';

  return (
    <div
      ref={menuRef}
      role="menu"
      className="animate-modal-in fixed z-[120] min-w-[168px] rounded-xl border p-1.5 shadow-2xl backdrop-blur-md"
      style={{
        left: `${coords.left}px`,
        top: `${coords.top}px`,
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-strong)',
        color: 'var(--text-primary)',
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {menu.kind === 'image' && (
        <>
          <button type="button" onClick={() => void handleSaveImage()} className={rowClass}>
            <span className="inline-flex items-center gap-2">
              <Download className="h-3.5 w-3.5 opacity-75" />
              <span>图片另存为...</span>
            </span>
          </button>
          <button type="button" onClick={() => void handleCopyImage()} className={rowClass}>
            <span className="inline-flex items-center gap-2">
              <ImageIcon className="h-3.5 w-3.5 opacity-75" />
              <span>复制图片</span>
            </span>
          </button>
          {menu.imageOriginalUrl && (
            <>
              <div className="my-1 border-t" style={{ borderColor: 'var(--border-subtle)' }} />
              <button
                type="button"
                onClick={() => void handleCopyLink(menu.imageOriginalUrl)}
                className={rowClass}
              >
                <span className="inline-flex items-center gap-2">
                  <Link2 className="h-3.5 w-3.5 opacity-75" />
                  <span>复制图片链接</span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => handleOpenLink(menu.imageOriginalUrl)}
                className={rowClass}
              >
                <span className="inline-flex items-center gap-2">
                  <ExternalLink className="h-3.5 w-3.5 opacity-75" />
                  <span>在新窗口打开</span>
                </span>
              </button>
            </>
          )}
        </>
      )}

      {menu.kind === 'input' && (
        <>
          <button
            type="button"
            disabled={!menu.hasSelection || menu.isReadOnly || menu.isPassword}
            onClick={() => void handleCut()}
            className={rowClass}
          >
            <span className="inline-flex items-center gap-2">
              <Scissors className="h-3.5 w-3.5 opacity-75" />
              <span>剪切</span>
            </span>
            <span className="font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
              Ctrl+X
            </span>
          </button>
          <button
            type="button"
            disabled={!menu.hasSelection || menu.isPassword}
            onClick={() => void handleCopy()}
            className={rowClass}
          >
            <span className="inline-flex items-center gap-2">
              <Copy className="h-3.5 w-3.5 opacity-75" />
              <span>复制</span>
            </span>
            <span className="font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
              Ctrl+C
            </span>
          </button>
          <button
            type="button"
            disabled={menu.isReadOnly}
            onClick={() => void handlePaste()}
            className={rowClass}
          >
            <span className="inline-flex items-center gap-2">
              <ClipboardPaste className="h-3.5 w-3.5 opacity-75" />
              <span>粘贴</span>
            </span>
            <span className="font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
              Ctrl+V
            </span>
          </button>
          <div className="my-1 border-t" style={{ borderColor: 'var(--border-subtle)' }} />
          <button type="button" onClick={handleSelectAll} className={rowClass}>
            <span className="inline-flex items-center gap-2">
              <CheckSquare className="h-3.5 w-3.5 opacity-75" />
              <span>全选</span>
            </span>
            <span className="font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
              Ctrl+A
            </span>
          </button>
        </>
      )}

      {menu.kind === 'selection' && (
        <button type="button" onClick={() => void handleCopy()} className={rowClass}>
          <span className="inline-flex items-center gap-2">
            <Copy className="h-3.5 w-3.5 opacity-75" />
            <span>复制</span>
          </span>
          <span className="font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
            Ctrl+C
          </span>
        </button>
      )}

      {menu.kind === 'link' && (
        <>
          <button type="button" onClick={() => void handleCopyLink(menu.linkUrl)} className={rowClass}>
            <span className="inline-flex items-center gap-2">
              <Link2 className="h-3.5 w-3.5 opacity-75" />
              <span>复制链接</span>
            </span>
          </button>
          <button type="button" onClick={() => handleOpenLink(menu.linkUrl)} className={rowClass}>
            <span className="inline-flex items-center gap-2">
              <ExternalLink className="h-3.5 w-3.5 opacity-75" />
              <span>在新窗口打开</span>
            </span>
          </button>
        </>
      )}
    </div>
  );
}
