import { useEffect, useState } from 'react';
import { AppWindow, MessageSquarePlus, Power, Settings, ShieldCheck } from 'lucide-react';
import { ACCENT_PALETTES, APP_VERSION } from '../lib/defaults';
import { resolveLanguage } from '../lib/i18n';
import type { AccentColor, LanguageMode, ResolvedLanguage, ThemeMode } from '../types';

declare global {
  interface Window {
    __NORILESS_WINDOW__?: string;
  }
}

interface TrayPrefs {
  theme: ThemeMode;
  accentColor: AccentColor;
  language: LanguageMode;
  privacyEnabled: boolean;
}

const STORAGE_KEY = 'noriless-storage-v1';

function readTrayPrefs(): TrayPrefs {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return {
        theme: 'system',
        accentColor: 'nori',
        language: 'system',
        privacyEnabled: true,
      };
    }
    const parsed = JSON.parse(raw) as {
      state?: {
        settings?: {
          theme?: ThemeMode;
          accentColor?: AccentColor;
          language?: LanguageMode;
          privacy?: { enabled?: boolean };
        };
      };
    };
    const s = parsed?.state?.settings;
    return {
      theme: s?.theme ?? 'system',
      accentColor: s?.accentColor ?? 'nori',
      language: s?.language ?? 'system',
      privacyEnabled: s?.privacy?.enabled ?? true,
    };
  } catch {
    return {
      theme: 'system',
      accentColor: 'nori',
      language: 'system',
      privacyEnabled: true,
    };
  }
}

const LABELS: Record<
  ResolvedLanguage,
  {
    show: string;
    newChat: string;
    settings: string;
    quit: string;
    shieldOn: string;
    shieldOff: string;
  }
> = {
  'zh-CN': {
    show: '显示 NoriLess',
    newChat: '新建对话',
    settings: '设置',
    quit: '退出 NoriLess',
    shieldOn: '隐私脱敏已开启',
    shieldOff: '隐私脱敏已关闭',
  },
  'zh-TW': {
    show: '顯示 NoriLess',
    newChat: '新增對話',
    settings: '設定',
    quit: '結束 NoriLess',
    shieldOn: '隱私脫敏已開啟',
    shieldOff: '隱私脫敏已關閉',
  },
  en: {
    show: 'Show NoriLess',
    newChat: 'New Chat',
    settings: 'Settings',
    quit: 'Quit NoriLess',
    shieldOn: 'Redaction ON',
    shieldOff: 'Redaction OFF',
  },
  ja: {
    show: 'NoriLess を表示',
    newChat: '新規チャット',
    settings: '設定',
    quit: 'NoriLess を終了',
    shieldOn: '脱敏オン',
    shieldOff: '脱敏オフ',
  },
  ko: {
    show: 'NoriLess 열기',
    newChat: '새 대화',
    settings: '설정',
    quit: 'NoriLess 종료',
    shieldOn: '마스킹 켜짐',
    shieldOff: '마스킹 꺼짐',
  },
};

export function TrayMenu() {
  const [prefs, setPrefs] = useState<TrayPrefs>(() => readTrayPrefs());
  const [systemDark, setSystemDark] = useState(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : true,
  );

  useEffect(() => {
    document.documentElement.classList.add('tray-menu-root');
    const sync = () => setPrefs(readTrayPrefs());
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onMq = (e: MediaQueryListEvent) => setSystemDark(e.matches);

    window.addEventListener('storage', sync);
    window.addEventListener('focus', sync);
    mq.addEventListener('change', onMq);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        void import('@tauri-apps/api/core').then(({ invoke }) =>
          invoke('tray_hide_menu'),
        );
      }
    };
    window.addEventListener('keydown', onKey);

    return () => {
      document.documentElement.classList.remove('tray-menu-root');
      window.removeEventListener('storage', sync);
      window.removeEventListener('focus', sync);
      window.removeEventListener('keydown', onKey);
      mq.removeEventListener('change', onMq);
    };
  }, []);

  const effectiveDark =
    prefs.theme === 'system' ? systemDark : prefs.theme === 'dark';

  useEffect(() => {
    document.documentElement.classList.toggle('dark', effectiveDark);
    const palette = ACCENT_PALETTES[prefs.accentColor] ?? ACCENT_PALETTES.nori;
    const tone = effectiveDark ? palette.dark : palette.light;
    document.documentElement.style.setProperty('--accent', tone.accent);
    document.documentElement.style.setProperty('--accent-hover', tone.hover);
    document.documentElement.style.setProperty('--accent-soft', tone.soft);
  }, [effectiveDark, prefs.accentColor]);

  const lang = resolveLanguage(prefs.language);
  const text = LABELS[lang] ?? LABELS['zh-CN'];

  const runCmd = (cmd: string) => {
    void import('@tauri-apps/api/core').then(({ invoke }) => invoke(cmd));
  };

  return (
    <div className="flex h-screen w-screen items-center justify-center bg-transparent p-2 select-none">
      <div
        className="flex w-full flex-col overflow-hidden rounded-2xl border p-1.5 shadow-lg backdrop-blur-xl"
        style={{
          backgroundColor: effectiveDark
            ? 'rgba(25, 25, 29, 0.96)'
            : 'rgba(255, 255, 255, 0.97)',
          borderColor: 'var(--border-strong)',
          color: 'var(--text-primary)',
        }}
      >
        {/* Header */}
        <div
          className="mb-1 flex items-center justify-between gap-2 border-b px-2.5 pt-1.5 pb-2"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex min-w-0 items-center gap-2">
            <img
              src="/noriless-logo.png"
              alt="NoriLess"
              className="h-5 w-5 shrink-0 rounded-[5px] object-cover"
            />
            <span className="truncate text-xs font-semibold tracking-tight">
              NoriLess
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <span
              title={prefs.privacyEnabled ? text.shieldOn : text.shieldOff}
              className="inline-flex h-4 w-4 items-center justify-center rounded-full"
              style={{
                color: prefs.privacyEnabled ? 'var(--accent)' : 'var(--text-muted)',
              }}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
            </span>
            <span
              className="rounded-md px-1.5 py-0.5 font-mono text-[9px] leading-none"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                color: 'var(--text-muted)',
              }}
            >
              v{APP_VERSION}
            </span>
          </div>
        </div>

        {/* Actions */}
        <div className="space-y-0.5">
          <button
            type="button"
            onClick={() => runCmd('tray_show_main')}
            className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs font-medium transition hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-primary)' }}
          >
            <AppWindow className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
            <span className="truncate">{text.show}</span>
          </button>

          <button
            type="button"
            onClick={() => runCmd('tray_new_chat')}
            className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs transition hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-primary)' }}
          >
            <MessageSquarePlus className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--text-secondary)' }} />
            <span className="truncate">{text.newChat}</span>
          </button>

          <button
            type="button"
            onClick={() => runCmd('tray_open_settings')}
            className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs transition hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-primary)' }}
          >
            <Settings className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--text-secondary)' }} />
            <span className="truncate">{text.settings}</span>
          </button>
        </div>

        {/* Divider & Quit */}
        <div
          className="my-1 border-t"
          style={{ borderColor: 'var(--border-subtle)' }}
        />
        <button
          type="button"
          onClick={() => runCmd('tray_quit')}
          className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs transition hover:bg-red-500/12 hover:text-red-500"
          style={{ color: 'var(--text-secondary)' }}
        >
          <Power className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{text.quit}</span>
        </button>
      </div>
    </div>
  );
}
