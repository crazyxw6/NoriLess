import { memo, useEffect, useState, type ReactNode } from 'react';
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkBreaks from 'remark-breaks';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import rehypeHighlight from 'rehype-highlight';
import {
  Check,
  Code2,
  Copy,
  Download,
  ExternalLink,
  Globe,
  Maximize2,
  Play,
  X,
} from 'lucide-react';
import { useI18n } from '../lib/i18n';
import { Tooltip } from './Tooltip';
import { confirmDialog } from './ConfirmDialog';
import { safeFilename } from '../lib/export';
import { openExternalUrl } from '../lib/openExternal';
import { smartFetch } from '../lib/api';
import { useChatStore } from '../store/useChatStore';

interface MarkdownRendererProps {
  content: string;
  codeWrap?: boolean;
  preserveLineBreaks?: boolean;
  isStreaming?: boolean;
}

const LANG_EXT_MAP: Record<string, string> = {
  html: 'html',
  htm: 'html',
  svg: 'svg',
  css: 'css',
  scss: 'scss',
  js: 'js',
  javascript: 'js',
  jsx: 'jsx',
  ts: 'ts',
  typescript: 'ts',
  tsx: 'tsx',
  py: 'py',
  python: 'py',
  json: 'json',
  md: 'md',
  markdown: 'md',
  sql: 'sql',
  sh: 'sh',
  bash: 'sh',
  zsh: 'sh',
  ps1: 'ps1',
  powershell: 'ps1',
  bat: 'bat',
  go: 'go',
  rust: 'rs',
  rs: 'rs',
  java: 'java',
  c: 'c',
  cpp: 'cpp',
  cs: 'cs',
  php: 'php',
  rb: 'rb',
  yaml: 'yaml',
  yml: 'yml',
  xml: 'xml',
  csv: 'csv',
  txt: 'txt',
};

function extractText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractText).join('');
  if (node && typeof node === 'object' && 'props' in node) {
    return extractText((node as { props?: { children?: ReactNode } }).props?.children);
  }
  return '';
}

function getSuggestedFilename(lang: string, code: string): string {
  const normalized = lang.toLowerCase();
  const ext = LANG_EXT_MAP[normalized] || 'txt';
  if (ext === 'html') {
    const titleMatch = code.match(/<title[^>]*>([^<]{1,40})<\/title>/i);
    if (titleMatch?.[1]) {
      const safe = safeFilename(titleMatch[1].trim().replace(/\s+/g, '-'));
      if (safe) return `${safe}.html`;
    }
    return 'index.html';
  }
  return `snippet.${ext}`;
}

const STRICT_PREVIEW_CSP = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; form-action 'none';">`;
// Even when user explicitly permits CDN assets, still restrict to HTTPS only (blocks http://127.0.0.1, LAN, file:, ws:)
const HTTPS_ONLY_PREVIEW_CSP = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' https:; style-src 'unsafe-inline' https:; img-src data: blob: https:; font-src data: https:; media-src data: blob: https:; connect-src https:; form-action 'none';">`;

function injectPreviewCsp(html: string, allowNetwork: boolean): string {
  const csp = allowNetwork ? HTTPS_ONLY_PREVIEW_CSP : STRICT_PREVIEW_CSP;
  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head[^>]*>/i, (m) => `${m}${csp}`);
  }
  if (/<html[^>]*>/i.test(html)) {
    return html.replace(/<html[^>]*>/i, (m) => `${m}<head>${csp}</head>`);
  }
  return `<!doctype html><html><head><meta charset="utf-8">${csp}</head><body>${html}</body></html>`;
}

function wrapSvgForPreview(svgCode: string): string {
  return `<!doctype html><html><head><meta charset="utf-8">${STRICT_PREVIEW_CSP}<style>html,body{margin:0;height:100%;display:flex;align-items:center;justify-content:center;background:#18181b;}svg{max-width:95vw;max-height:95vh;}</style></head><body>${svgCode}</body></html>`;
}

async function saveCodeAsFile(filename: string, content: string): Promise<'picker' | 'download' | 'cancelled'> {
  const ext = filename.split('.').pop()?.toLowerCase() || 'txt';
  const mime =
    ext === 'html'
      ? 'text/html'
      : ext === 'svg'
        ? 'image/svg+xml'
        : ext === 'json'
          ? 'application/json'
          : ext === 'css'
            ? 'text/css'
            : 'text/plain';

  const win = window as unknown as {
    showSaveFilePicker?: (opts: {
      suggestedName: string;
      types: Array<{ description: string; accept: Record<string, string[]> }>;
    }) => Promise<{
      createWritable: () => Promise<{ write: (data: string) => Promise<void>; close: () => Promise<void> }>;
    }>;
  };

  if (typeof win.showSaveFilePicker === 'function') {
    try {
      const handle = await win.showSaveFilePicker({
        suggestedName: filename,
        types: [{ description: ext.toUpperCase(), accept: { [mime]: [`.${ext}`] } }],
      });
      const writable = await handle.createWritable();
      await writable.write(content);
      await writable.close();
      return 'picker';
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        return 'cancelled';
      }
    }
  }

  const blob = new Blob([content], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return 'download';
}

function CodeBlock({
  className,
  children,
  codeWrap,
  isStreaming,
}: {
  className?: string;
  children?: ReactNode;
  codeWrap?: boolean;
  isStreaming?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState(false);
  const [previewMode, setPreviewMode] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [allowNetwork, setAllowNetwork] = useState(false);
  const { t } = useI18n();

  const langMatch = /language-([^\s]+)/.exec(className || '');
  const lang = langMatch ? langMatch[1] : 'text';
  const lowerLang = lang.toLowerCase();
  const rawCode = extractText(children).replace(/\n$/, '');

  const isHtml =
    lowerLang === 'html' ||
    lowerLang === 'htm' ||
    /<!doctype\s+html|<html[\s>]/i.test(rawCode);
  const isSvg = lowerLang === 'svg' || /^\s*<svg[\s>]/i.test(rawCode);
  const canPreview = isHtml || isSvg;
  const previewDoc = isSvg ? wrapSvgForPreview(rawCode) : injectPreviewCsp(rawCode, allowNetwork);
  const effectivePreview = previewMode && canPreview && !isStreaming;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(rawCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleSaveAs = async () => {
    const suggested = getSuggestedFilename(isHtml ? 'html' : isSvg ? 'svg' : lang, rawCode);
    const res = await saveCodeAsFile(suggested, rawCode);
    if (res !== 'cancelled') {
      setSaved(true);
      window.setTimeout(() => setSaved(false), 1800);
    }
  };

  return (
    <>
      <div
        className={`code-card my-3 overflow-hidden rounded-2xl border ${codeWrap ? 'code-wrap' : ''}`}
        style={{
          backgroundColor: 'var(--code-bg)',
          borderColor: 'var(--border-strong)',
        }}
      >
        <div
          className="flex items-center justify-between px-3.5 py-2 text-xs"
          style={{ backgroundColor: 'var(--code-header)', color: '#a6adc8' }}
        >
          <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-medium uppercase tracking-wide">
            <Code2 className="h-3.5 w-3.5 opacity-75" />
            <span>{isHtml ? 'HTML' : lang}</span>
          </span>

          <div className="flex items-center gap-1">
            {effectivePreview && isHtml && (
              <Tooltip
                label={allowNetwork ? '已允许联网资源（点击恢复离线沙盒）' : '离线沙盒中（点击允许联网资源）'}
                position="bottom"
              >
                <button
                  type="button"
                  onClick={() => {
                    if (!allowNetwork) {
                      void (async () => {
                        const ok = await confirmDialog({
                          title: '允许预览加载外部资源',
                          message:
                            '允许此 HTML 预览加载外部 HTTPS 网络资源（如 CDN 脚本/图片）？\n仍会拦截 http:// 本机/内网请求与表单提交，请确认代码来源可信。',
                          confirmText: '允许联网',
                        });
                        if (ok) setAllowNetwork(true);
                      })();
                    } else {
                      setAllowNetwork(false);
                    }
                  }}
                  className={`inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg transition ${
                    allowNetwork
                      ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-400/50'
                      : 'hover:bg-white/10 hover:text-white'
                  }`}
                  aria-label="切换预览联网权限"
                >
                  <Globe className="h-3.5 w-3.5" />
                </button>
              </Tooltip>
            )}

            {effectivePreview && (
              <Tooltip label="全屏运行" position="bottom">
                <button
                  type="button"
                  onClick={() => setFullscreen(true)}
                  className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg transition hover:bg-white/10 hover:text-white"
                  aria-label="全屏运行"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                </button>
              </Tooltip>
            )}

            <Tooltip label={saved ? '已保存' : '另存为本地文件'} position="bottom">
              <button
                type="button"
                onClick={() => void handleSaveAs()}
                className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg transition hover:bg-white/10 hover:text-white"
                aria-label="另存为本地文件"
              >
                {saved ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
              </button>
            </Tooltip>

            <Tooltip label={copied ? t.copied : t.copy} position="bottom">
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg transition hover:bg-white/10 hover:text-white"
                aria-label={t.copy}
              >
                {copied ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </button>
            </Tooltip>

            {canPreview && (
              <Tooltip
                label={isStreaming ? '等待代码输出完成后可预览' : previewMode ? '查看代码' : '运行预览'}
                position="bottom"
              >
                <button
                  type="button"
                  disabled={isStreaming}
                  onClick={() => setPreviewMode((v) => !v)}
                  className={`inline-flex h-7 w-7 items-center justify-center rounded-lg transition disabled:cursor-not-allowed disabled:opacity-40 ${
                    effectivePreview
                      ? 'cursor-pointer bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/50'
                      : 'cursor-pointer hover:bg-white/10 hover:text-white'
                  }`}
                  aria-label={previewMode ? '查看代码' : '运行预览'}
                >
                  {effectivePreview ? (
                    <Code2 className="h-3.5 w-3.5" />
                  ) : (
                    <Play className="h-3.5 w-3.5" />
                  )}
                </button>
              </Tooltip>
            )}
          </div>
        </div>

        {effectivePreview ? (
          <div className="bg-[#111216]">
            {/* Strict sandbox: allow-scripts ONLY (no allow-same-origin, no popups, no parent access, CSP blocks network by default) */}
            <iframe
              srcDoc={previewDoc}
              sandbox="allow-scripts"
              referrerPolicy="no-referrer"
              title="HTML Preview"
              className="block h-[420px] w-full border-0 bg-white"
            />
          </div>
        ) : (
          <pre className="max-h-[480px] overflow-auto">
            <code className={className || 'hljs'}>{children}</code>
          </pre>
        )}
      </div>

      {/* Fullscreen interactive preview modal */}
      {fullscreen && effectivePreview && (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-black/85 p-3 sm:p-5"
          onClick={() => setFullscreen(false)}
        >
          <div
            className="flex h-11 shrink-0 items-center justify-between rounded-t-2xl border-b px-4"
            style={{
              backgroundColor: 'var(--code-header)',
              borderColor: 'rgba(255,255,255,0.1)',
              color: '#e4e4e7',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <span className="inline-flex items-center gap-2 text-xs font-medium">
              <Play className="h-3.5 w-3.5 text-emerald-400" />
              <span>沙盒实时预览（已隔离本地存储与网络权限）</span>
            </span>
            <div className="flex items-center gap-1.5">
              <Tooltip label="另存为本地文件" position="bottom">
                <button
                  type="button"
                  onClick={() => void handleSaveAs()}
                  className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg transition hover:bg-white/10"
                >
                  {saved ? <Check className="h-4 w-4 text-emerald-400" /> : <Download className="h-4 w-4" />}
                </button>
              </Tooltip>
              <Tooltip label="关闭全屏" position="bottom">
                <button
                  type="button"
                  onClick={() => setFullscreen(false)}
                  className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg transition hover:bg-white/10"
                >
                  <X className="h-4 w-4" />
                </button>
              </Tooltip>
            </div>
          </div>
          <iframe
            srcDoc={previewDoc}
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            title="HTML Fullscreen Preview"
            className="min-h-0 flex-1 rounded-b-2xl border-0 bg-white"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </>
  );
}

function safeUrlTransform(url: string, key: string): string {
  const trimmed = (url || '').trim();
  // Allow inline raster images ONLY on <img src="..."> (never SVG/HTML/href)
  if (key === 'src' && /^data:image\/(png|jpe?g|gif|webp);base64,/i.test(trimmed)) {
    return trimmed;
  }
  return defaultUrlTransform(url);
}

const SAFE_IMAGE_MIME_RE = /^image\/(png|jpe?g|gif|webp|avif|bmp)\b/i;
const MAX_FALLBACK_IMAGE_BYTES = 20 * 1024 * 1024;

function ChatImage({ src, alt }: { src: string; alt: string }) {
  const [failed, setFailed] = useState(false);
  const [failReason, setFailReason] = useState('');
  const [fallbackSrc, setFallbackSrc] = useState<string | null>(null);
  const [fallbackLoading, setFallbackLoading] = useState(false);
  const [fallbackAttempted, setFallbackAttempted] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const useLocalProxy = useChatStore((s) => s.settings.useLocalProxy);
  const proxyMode = useChatStore((s) => s.settings.proxyMode);
  const proxyUrl = useChatStore((s) => s.settings.proxyUrl);
  const proxyBypass = useChatStore((s) => s.settings.proxyBypass);

  useEffect(() => {
    setFailed(false);
    setFailReason('');
    setFallbackAttempted(false);
    setFallbackLoading(false);
    setFallbackSrc((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
  }, [src]);

  useEffect(() => {
    return () => {
      if (fallbackSrc) URL.revokeObjectURL(fallbackSrc);
    };
  }, [fallbackSrc]);

  useEffect(() => {
    if (!zoomed) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setZoomed(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [zoomed]);

  const isHttp = /^https?:\/\//i.test(src);
  const effectiveSrc = fallbackSrc || src;

  const tryProxyFallback = async (force = false) => {
    if (!isHttp || (!force && (fallbackAttempted || fallbackLoading))) {
      setFailed(true);
      return;
    }
    setFallbackAttempted(true);
    setFallbackLoading(true);
    setFailReason('');
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 25_000);
    try {
      const res = await smartFetch(
        src,
        {
          method: 'GET',
          headers: { Accept: 'image/avif,image/webp,image/png,image/*,*/*;q=0.8' },
          signal: controller.signal,
        },
        {
          useLocalProxy,
          proxy: {
            mode: proxyMode ?? 'system',
            url: proxyUrl ?? '',
            bypass: proxyBypass ?? 'localhost,127.0.0.1,::1',
          },
        },
      );
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const ctype = (res.headers.get('content-type') || '').trim();
      if (ctype && !SAFE_IMAGE_MIME_RE.test(ctype) && !/octet-stream/i.test(ctype)) {
        throw new Error(`不支持的图片格式 (${ctype.split(';')[0]})`);
      }
      const blob = await res.blob();
      if (blob.size === 0) throw new Error('返回图片为空');
      if (blob.size > MAX_FALLBACK_IMAGE_BYTES) throw new Error('图片超过 20MB 限制');
      const finalBlob = SAFE_IMAGE_MIME_RE.test(blob.type)
        ? blob
        : new Blob([blob], { type: 'image/png' });
      const objUrl = URL.createObjectURL(finalBlob);
      setFallbackSrc(objUrl);
      setFailed(false);
    } catch (err) {
      const msg =
        (err as { name?: string })?.name === 'AbortError'
          ? '代理加载超时'
          : err instanceof Error
            ? err.message
            : String(err);
      setFailReason(msg);
      setFailed(true);
    } finally {
      window.clearTimeout(timer);
      setFallbackLoading(false);
    }
  };

  const handleDownload = (e: React.MouseEvent) => {
    e.stopPropagation();
    const a = document.createElement('a');
    a.href = effectiveSrc;
    const ext =
      effectiveSrc.match(/^data:image\/(png|jpe?g|gif|webp)/i)?.[1]?.replace('jpeg', 'jpg') ||
      src.match(/\.(png|jpe?g|gif|webp)(\?|$)/i)?.[1]?.toLowerCase() ||
      'png';
    a.download = `${safeFilename(alt || 'noriless-image')}.${ext}`;
    if (!fallbackSrc && isHttp) a.target = '_blank';
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  if (fallbackLoading) {
    return (
      <div
        className="my-2 inline-flex max-w-full items-center gap-2 rounded-xl border px-3 py-2 text-xs"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-secondary)',
        }}
      >
        <span>正在通过内置通道加载图片...</span>
      </div>
    );
  }

  if (failed) {
    return (
      <div
        className="my-2 inline-flex max-w-full flex-wrap items-center gap-2 rounded-xl border px-3 py-2 text-xs"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-subtle)',
          color: 'var(--text-secondary)',
        }}
      >
        <span>
          图片加载失败{alt ? `（${alt}）` : ''}
          {failReason ? `：${failReason}` : ''}
        </span>
        {isHttp && (
          <>
            <button
              type="button"
              onClick={() => {
                setFallbackAttempted(false);
                setFailed(false);
                void tryProxyFallback(true);
              }}
              className="cursor-pointer rounded-md border px-1.5 py-0.5 text-[11px] transition hover:bg-[var(--bg-hover)]"
              style={{ borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}
            >
              重试
            </button>
            <a
              href={src}
              target="_blank"
              rel="noopener noreferrer nofollow"
              onClick={(e) => {
                e.preventDefault();
                void openExternalUrl(src);
              }}
              className="inline-flex cursor-pointer items-center gap-1 underline"
              style={{ color: 'var(--accent)' }}
            >
              <span>打开原图</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </>
        )}
      </div>
    );
  }

  return (
    <>
      <span className="group/img relative my-2 inline-block max-w-full overflow-hidden rounded-xl border align-top" style={{ borderColor: 'var(--border-subtle)' }}>
        <img
          src={effectiveSrc}
          alt={alt}
          referrerPolicy="no-referrer"
          onError={() => {
            if (!fallbackSrc && !fallbackAttempted && isHttp) {
              void tryProxyFallback();
            } else {
              setFailed(true);
            }
          }}
          onClick={() => setZoomed(true)}
          className="block max-h-[520px] max-w-full cursor-zoom-in object-contain"
        />
        <span className="pointer-events-none absolute top-2 right-2 flex items-center gap-1 opacity-0 transition-opacity group-hover/img:pointer-events-auto group-hover/img:opacity-100">
          {isHttp && (
            <a
              href={src}
              target="_blank"
              rel="noopener noreferrer nofollow"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                void openExternalUrl(src);
              }}
              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg bg-black/60 text-white backdrop-blur-sm transition hover:bg-black/80"
              title="在新窗口打开原图"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg bg-black/60 text-white backdrop-blur-sm transition hover:bg-black/80"
            title="保存图片"
          >
            <Download className="h-3.5 w-3.5" />
          </button>
        </span>
      </span>

      {zoomed && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          onClick={() => setZoomed(false)}
        >
          <img
            src={effectiveSrc}
            alt={alt}
            referrerPolicy="no-referrer"
            className="max-h-[90vh] max-w-[92vw] rounded-xl object-contain shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
          <div className="fixed top-4 right-4 flex items-center gap-2">
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-white/15 px-3 py-1.5 text-xs text-white backdrop-blur transition hover:bg-white/25"
            >
              <Download className="h-3.5 w-3.5" />
              <span>保存图片</span>
            </button>
            <button
              type="button"
              onClick={() => setZoomed(false)}
              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-white/15 text-white backdrop-blur transition hover:bg-white/25"
              aria-label="关闭预览"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </>
  );
}

export const MarkdownRenderer = memo(function MarkdownRenderer({
  content,
  codeWrap = false,
  preserveLineBreaks = true,
  isStreaming = false,
}: MarkdownRendererProps) {
  return (
    <div className="markdown-body">
      <ReactMarkdown
        urlTransform={safeUrlTransform}
        remarkPlugins={
          preserveLineBreaks ? [remarkGfm, remarkBreaks, remarkMath] : [remarkGfm, remarkMath]
        }
        rehypePlugins={[rehypeKatex, [rehypeHighlight, { detect: true, ignoreMissing: true }]]}
        components={{
          pre({ children }) {
            return <>{children}</>;
          },
          code({ className, children, ...rest }) {
            const isBlock =
              Boolean(className && /language-|hljs/.test(className)) ||
              extractText(children).includes('\n');
            if (isBlock) {
              return (
                <CodeBlock className={className} codeWrap={codeWrap} isStreaming={isStreaming}>
                  {children}
                </CodeBlock>
              );
            }
            return (
              <code className={className} {...rest}>
                {children}
              </code>
            );
          },
          a({ href, children }) {
            // Security: strictly allow only safe web/mail protocols (blocks javascript:, data:, file:, custom RCE schemes)
            const rawHref = (href || '').trim();
            const isSafe = /^(https?:\/\/|mailto:|#)/i.test(rawHref);
            if (!isSafe) {
              return (
                <span
                  className="rounded px-1 py-0.5 text-xs line-through opacity-60"
                  style={{ backgroundColor: 'var(--bg-elevated)' }}
                  title={`已拦截不安全链接协议: ${rawHref.slice(0, 60)}`}
                >
                  {children}
                </span>
              );
            }
            // Auto-render inline playable video card for direct HTTPS/HTTP video links
            if (/^https?:\/\/.+\.(mp4|webm|mov)(\?.*)?$/i.test(rawHref)) {
              return (
                <span
                  className="my-2 block max-w-full overflow-hidden rounded-2xl border"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    backgroundColor: 'var(--bg-elevated)',
                  }}
                >
                  <video
                    src={rawHref}
                    controls
                    preload="metadata"
                    className="block max-h-[420px] w-full"
                    style={{ backgroundColor: 'var(--bg-surface)' }}
                  />
                  <span
                    className="flex items-center justify-between gap-2 border-t px-3 py-1.5 text-[11px]"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    <span className="truncate opacity-80">{children}</span>
                    <span className="flex shrink-0 items-center gap-1">
                      <a
                        href={rawHref}
                        download
                        className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] transition hover:bg-[var(--bg-hover)]"
                        style={{ color: 'var(--text-secondary)', textDecoration: 'none' }}
                      >
                        <Download className="h-3 w-3" />
                        <span>下载</span>
                      </a>
                      <a
                        href={rawHref}
                        target="_blank"
                        rel="noopener noreferrer nofollow"
                        onClick={(e) => {
                          e.preventDefault();
                          void openExternalUrl(rawHref);
                        }}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 text-[11px] transition hover:bg-[var(--bg-hover)]"
                        style={{ color: 'var(--accent)', textDecoration: 'none' }}
                      >
                        <span>打开</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </span>
                  </span>
                </span>
              );
            }
            return (
              <a
                href={rawHref}
                target="_blank"
                rel="noopener noreferrer nofollow"
                onClick={
                  /^https?:\/\//i.test(rawHref)
                    ? (e) => {
                        e.preventDefault();
                        void openExternalUrl(rawHref);
                      }
                    : undefined
                }
              >
                {children}
              </a>
            );
          },
          img({ src, alt }) {
            const rawSrc = (src || '').trim();
            const isSafeImg =
              /^https?:\/\//i.test(rawSrc) ||
              /^data:image\/(png|jpe?g|gif|webp);base64,/i.test(rawSrc);
            if (!isSafeImg) {
              return (
                <span className="text-xs opacity-60">
                  [已拦截不安全图片: {alt || 'image'}]
                </span>
              );
            }
            return <ChatImage src={rawSrc} alt={alt || ''} />;
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
});
