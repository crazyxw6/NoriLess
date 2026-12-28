import type { PrivacySettings } from '../types';

export interface RedactionContext {
  /** Maps sent token/shaped value -> original sensitive text */
  tokenToOriginal: Map<string, string>;
  /** Maps original sensitive text -> sent token/shaped value (consistent across turns) */
  originalToToken: Map<string, string>;
  /** Maps sent token/shaped value -> metadata (category, preview, method, occurrence count) */
  tokenMeta: Map<
    string,
    {
      category: string;
      preview: string;
      count: number;
      method: 'rule' | 'custom' | 'regex' | 'seen';
      restored: boolean;
      location: string;
    }
  >;
  /** Counts per category label for transparent UI feedback */
  counts: Record<string, number>;
  /** Total distinct sensitive items redacted */
  total: number;
  /** Total occurrences replaced (counting repeats) */
  totalOccurrences: number;
}

export const CATEGORY_META: Record<string, { label: string; labelEn: string; color: string }> = {
  SECRET: { label: '机密', labelEn: 'Secret', color: '#eab308' },
  PRIVATE_KEY: { label: '私钥', labelEn: 'Private Key', color: '#f59e0b' },
  JWT: { label: 'JWT', labelEn: 'JWT', color: '#f97316' },
  TOKEN: { label: '令牌', labelEn: 'Token', color: '#fbbf24' },
  PHONE: { label: '手机号', labelEn: 'Phone', color: '#3b82f6' },
  EMAIL: { label: '邮箱', labelEn: 'Email', color: '#14b8a6' },
  UUID: { label: 'UUID', labelEn: 'UUID', color: '#8b5cf6' },
  ID_CARD: { label: '身份证', labelEn: 'ID Card', color: '#10b981' },
  CARD: { label: '银行卡', labelEn: 'Card', color: '#06b6d4' },
  USCC: { label: '信用代码', labelEn: 'USCC', color: '#22c55e' },
  IP: { label: 'IP', labelEn: 'IP', color: '#38bdf8' },
  IPV6: { label: 'IPv6', labelEn: 'IPv6', color: '#0ea5e9' },
  MAC: { label: 'MAC', labelEn: 'MAC', color: '#6366f1' },
  ADDRESS: { label: '地址', labelEn: 'Address', color: '#f43f5e' },
  NUMBER: { label: '敏感数字', labelEn: 'Number', color: '#60a5fa' },
  CUSTOM: { label: '自定义', labelEn: 'Custom', color: '#a855f7' },
};

export function getCategoryMeta(cat: string, lang?: string): { label: string; color: string } {
  const entry = CATEGORY_META[cat];
  if (!entry) return { label: cat, color: '#a1a1aa' };
  return { label: lang === 'en' ? entry.labelEn : entry.label, color: entry.color };
}

/**
 * Generates a safe visual preview of a sensitive value (e.g. "m2a_65…6855" or "138••••5678")
 * so redaction logs can be browsed or screenshotted without exposing raw secrets.
 */
export function maskSensitivePreview(original: string): string {
  const clean = original.replace(/\s+/g, ' ').trim();
  if (clean.length <= 2) return '••';
  if (clean.length <= 5) return `${clean[0]}${'•'.repeat(Math.min(4, clean.length - 1))}`;
  if (clean.length <= 10) return `${clean.slice(0, 2)}${'•'.repeat(4)}${clean.slice(-2)}`;
  if (clean.length <= 14) return `${clean.slice(0, 3)}${'•'.repeat(4)}${clean.slice(-3)}`;
  return `${clean.slice(0, 5)}…${clean.slice(-4)}`;
}

export function createRedactionContext(): RedactionContext {
  return {
    tokenToOriginal: new Map(),
    originalToToken: new Map(),
    tokenMeta: new Map(),
    counts: {},
    total: 0,
    totalOccurrences: 0,
  };
}

// ---------------------------------------------------------------------------
// In-memory cross-turn known-value memory (inspired by magpie/internal/redact/known.go)
// NEVER persisted to localStorage / disk — cleared on page refresh.
// If a sensitive value is redacted once, it is caught again in later turns
// (including inside AI replies or prose with no surrounding label!) as `之前见过`.
// ---------------------------------------------------------------------------

const MIN_KNOWN_LEN = 6;
const MAX_KNOWN_ENTRIES = 2000;
const knownValuesMemory = new Map<string, { token: string; category: string }>();

function rememberKnownValue(original: string, token: string, category: string) {
  if (original.length < MIN_KNOWN_LEN) return;
  if (knownValuesMemory.size >= MAX_KNOWN_ENTRIES && !knownValuesMemory.has(original)) {
    const oldestKey = knownValuesMemory.keys().next().value;
    if (oldestKey !== undefined) knownValuesMemory.delete(oldestKey);
  }
  knownValuesMemory.set(original, { token, category });
}

export function clearKnownRedactionMemory(): void {
  knownValuesMemory.clear();
}

export function getKnownRedactionMemoryCount(): number {
  return knownValuesMemory.size;
}

// ---------------------------------------------------------------------------
// Checksum validators (reduce false positives like random IDs / order numbers)
// ---------------------------------------------------------------------------

function luhnCheck(digits: string): boolean {
  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let digit = digits.charCodeAt(i) - 48;
    if (digit < 0 || digit > 9) return false;
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

/** Chinese GB 11643-1999 18-digit ID card checksum */
function cnIdCardCheck(id: string): boolean {
  if (!/^\d{17}[\dXx]$/.test(id)) return false;
  const weights = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
  const codes = ['1', '0', 'X', '9', '8', '7', '6', '5', '4', '3', '2'];
  let sum = 0;
  for (let i = 0; i < 17; i += 1) {
    sum += (id.charCodeAt(i) - 48) * weights[i];
  }
  return id[17].toUpperCase() === codes[sum % 11];
}

/** Chinese GB 32100 18-char Unified Social Credit Code checksum (same math as magpie/uscc.go) */
const USCC_ALPHABET = '0123456789ABCDEFGHJKLMNPQRTUWXY';
function usccCheck(code: string): boolean {
  if (code.length !== 18) return false;
  const upper = code.toUpperCase();
  let sum = 0;
  let weight = 1;
  for (let i = 0; i < 17; i += 1) {
    const v = USCC_ALPHABET.indexOf(upper[i]);
    if (v < 0 || (i >= 2 && i < 8 && v >= 10)) return false;
    sum += v * weight;
    weight = (weight * 3) % 31;
  }
  return upper[17] === USCC_ALPHABET[(31 - (sum % 31)) % 31];
}

// ---------------------------------------------------------------------------
// Helpers & shape-preserving generator (inspired by magpie/internal/redact/shape.go)
// ---------------------------------------------------------------------------

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isPlaceholder(val: string): boolean {
  return /^\[[A-Z_]+_\d+\]$/.test(val.trim());
}

const KNOWN_KEY_PREFIXES = [
  'sk-ant-api03-',
  'sk-ant-oat01-',
  'sk-ant-',
  'sk-proj-',
  'sk-or-v1-',
  'sk-svcacct-',
  'github_pat_',
  'AGE-SECRET-KEY-1',
  'ed25519-priv-0x',
  'suiprivkey1',
  'pk-live-',
  'pk-test-',
  'glpat-',
  'nvapi-',
  'xoxb-',
  'xoxp-',
  'xoxa-',
  'xoxr-',
  'xoxs-',
  'sk-',
  'sk_',
  'pk-',
  'pk_',
  'ghp_',
  'gho_',
  'ghu_',
  'ghs_',
  'ghr_',
  'hf_',
  'gsk_',
  'csk_',
  'r8_',
  'AIza',
  'AKIA',
  'ASIA',
  'nsec1',
  'xprv',
];

function fnv1a32(str: string, seed = 2166136261): number {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/**
 * Generates a deterministic fake key preserving prefix, length, separators,
 * and character classes (so validators/format checks still pass while hiding the real key).
 */
function makeShapedSecret(original: string): string | null {
  if (original.length < 10 || !/^[A-Za-z0-9._-]+$/.test(original)) return null;

  let prefix = '';
  for (const p of KNOWN_KEY_PREFIXES) {
    if (original.startsWith(p)) {
      prefix = p;
      break;
    }
  }
  const rest = original.slice(prefix.length);
  if (rest.length < 6) return null;

  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnpqrstuvwxyz';
  const digits = '23456789';

  let state = fnv1a32(original, 0x811c9dc5);
  const nextRand = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state;
  };

  let out = prefix;
  for (let i = 0; i < rest.length; i += 1) {
    const ch = rest[i];
    if (ch >= 'A' && ch <= 'Z') {
      out += upper[nextRand() % upper.length];
    } else if (ch >= 'a' && ch <= 'z') {
      out += lower[nextRand() % lower.length];
    } else if (ch >= '0' && ch <= '9') {
      out += digits[nextRand() % digits.length];
    } else {
      out += ch; // keep '-', '_', '.'
    }
  }
  return out === original ? null : out;
}

function parseList(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/[\r\n,，]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function isLikelySafeRegex(pattern: string): boolean {
  if (pattern.length > 200) return false;
  // Reject classic catastrophic backtracking patterns like (a+)+, (.*)+, (a|aa)+
  if (/\([^)]*[+*][^)]*\)[+*{]/.test(pattern)) return false;
  if (/\([^)]*\|[^)]*\)[+*{]/.test(pattern)) return false;
  return true;
}

function parseCustomRegexRules(raw: string | undefined): Array<{ label: string; regex: RegExp }> {
  if (!raw) return [];
  const rules: Array<{ label: string; regex: RegExp }> = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    let label = 'RULE';
    let pattern = trimmed;
    if (eqIdx > 0 && eqIdx < 24) {
      const candidateLabel = trimmed.slice(0, eqIdx).trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
      if (candidateLabel) {
        label = candidateLabel;
        pattern = trimmed.slice(eqIdx + 1).trim();
      }
    }
    if (!pattern || !isLikelySafeRegex(pattern)) continue;
    try {
      rules.push({ label, regex: new RegExp(pattern, 'g') });
    } catch {
      // Safely ignore invalid user regex without crashing chat
    }
  }
  return rules;
}

/**
 * Redacts sensitive information locally before sending text to an LLM provider.
 * Uses deterministic per-conversation placeholders (or shape-preserving fake keys)
 * so AI replies referencing them are restored back to real values locally.
 */
export function redactText(
  input: string,
  settings: PrivacySettings,
  ctx: RedactionContext,
  location = 'input',
): string {
  if (!settings.enabled || !input) return input;

  const allowSet = new Set(parseList(settings.allowList).map((s) => s.toLowerCase()));
  const allowMatch = (val: string) => {
    const lower = val.toLowerCase();
    return allowSet.has(lower);
  };

  // Temporarily shield allowlisted values so later rules never touch them
  const shielded = new Map<string, string>();
  let shieldIdx = 0;
  let text = input;

  const shieldValue = (val: string): string => {
    const marker = `\u0000ALLOW_${shieldIdx++}\u0000`;
    shielded.set(marker, val);
    return marker;
  };

  for (const term of parseList(settings.allowList).sort((a, b) => b.length - a.length)) {
    const re = new RegExp(escapeRegExp(term), 'gi');
    text = text.replace(re, (m) => shieldValue(m));
  }

  const isKnownToken = (val: string) => isPlaceholder(val) || ctx.tokenToOriginal.has(val.trim());

  // Shield already-known replacement tokens from earlier turns (e.g. shape-preserved keys)
  // so no later regex rule can ever re-redact or shred them.
  if (ctx.tokenToOriginal.size > 0) {
    const existingTokens = [...ctx.tokenToOriginal.keys()].sort((a, b) => b.length - a.length);
    for (const tok of existingTokens) {
      if (tok && text.includes(tok)) {
        text = text.split(tok).join(shieldValue(tok));
      }
    }
  }

  // Shield inline raster image data URIs (e.g. AI image-gen outputs) so base64 bytes
  // are never shredded into [NUMBER_1] / [SECRET_1] placeholders.
  text = text.replace(
    /data:image\/(?:png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=]+/gi,
    (m) => shieldValue(m),
  );

  // Shield Markdown image/video URLs & direct HTTPS/HTTP media URLs so UUIDs/timestamps
  // inside generated media URLs are never redacted or corrupted (prevents broken images).
  text = text.replace(
    /(!\[[^\]]*\]\()(https?:\/\/[^\s)]+)(\))/gi,
    (_full, open: string, url: string, close: string) => `${open}${shieldValue(url)}${close}`,
  );
  text = text.replace(
    /(\[[^\]]*\]\()(https?:\/\/[^\s)]+\.(?:png|jpe?g|gif|webp|mp4|webm|mov)(?:\?[^\s)]*)?)(\))/gi,
    (_full, open: string, url: string, close: string) => `${open}${shieldValue(url)}${close}`,
  );
  text = text.replace(
    /https?:\/\/[^\s<>"')\]`]+\.(?:png|jpe?g|gif|webp|mp4|webm|mov)(?:\?[^\s<>"')\]`]*)?/gi,
    (m) => shieldValue(m),
  );

  const assignToken = (
    category: string,
    original: string,
    method: 'rule' | 'custom' | 'regex' | 'seen' = 'rule',
    preferredToken?: string,
  ): string => {
    if (allowMatch(original) || isKnownToken(original)) return original;
    if (original.includes('\u0000ALLOW_')) return original;

    ctx.totalOccurrences += 1;

    const existing = ctx.originalToToken.get(original);
    if (existing) {
      const meta = ctx.tokenMeta.get(existing);
      if (meta) {
        meta.count += 1;
      }
      return shieldValue(existing);
    }

    const nextIdx = (ctx.counts[category] ?? 0) + 1;
    ctx.counts[category] = nextIdx;
    ctx.total += 1;

    let replacement =
      preferredToken && !ctx.tokenToOriginal.has(preferredToken)
        ? preferredToken
        : `[${category}_${nextIdx}]`;
    if (
      !preferredToken &&
      settings.shapePreserving &&
      (category === 'SECRET' || category === 'TOKEN')
    ) {
      const shaped = makeShapedSecret(original);
      if (shaped && !ctx.tokenToOriginal.has(shaped)) {
        replacement = shaped;
      }
    }

    ctx.originalToToken.set(original, replacement);
    ctx.tokenToOriginal.set(replacement, original);
    ctx.tokenMeta.set(replacement, {
      category,
      preview: maskSensitivePreview(original),
      count: 1,
      method,
      restored: false,
      location,
    });
    rememberKnownValue(original, replacement, category);
    // Always shield the newly assigned token so subsequent regex passes never re-match or shred it!
    return shieldValue(replacement);
  };

  // 0. Cross-turn in-memory known values (longest first, inspired by magpie/known.go)
  //    Catches previously redacted secrets/info even when echoed by AI or pasted with no label!
  if (knownValuesMemory.size > 0) {
    const sortedKnown = [...knownValuesMemory.entries()].sort(
      (a, b) => b[0].length - a[0].length,
    );
    for (const [val, info] of sortedKnown) {
      if (allowMatch(val)) continue;
      if (!text.includes(val)) continue;
      const re = new RegExp(escapeRegExp(val), 'g');
      text = text.replace(re, (m) => assignToken(info.category, m, 'seen', info.token));
    }
  }

  // 1. Custom exact sensitive terms (longest first, case-insensitive)
  const customTerms = parseList(settings.customTerms)
    .filter((t) => t.length >= 2)
    .sort((a, b) => b.length - a.length);
  for (const term of customTerms) {
    const re = new RegExp(escapeRegExp(term), 'gi');
    text = text.replace(re, (m) => assignToken('CUSTOM', m, 'custom'));
  }

  // 2. Custom regex rules (user-defined `LABEL = regex`)
  for (const rule of parseCustomRegexRules(settings.customRegex)) {
    text = text.replace(rule.regex, (m) => {
      if (!m) return m;
      return assignToken(rule.label, m, 'regex');
    });
  }

  // 3. UUIDs FIRST (prevents phone/card rules from shredding pieces of a UUID!)
  //    If maskUuid is ON -> replace with [UUID_n]. If OFF -> shield UUID so other rules don't slice it.
  text = text.replace(
    /(?<![0-9a-fA-F])[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}(?![0-9a-fA-F])/g,
    (m) => (settings.maskUuid ? assignToken('UUID', m) : shieldValue(m)),
  );

  // 4. Secrets: PEM keys, crypto wallet keys, DB URLs, API keys, JWTs, Bearer, Markdown bold/plain key-value creds
  if (settings.maskSecrets) {
    // PEM private keys
    text = text.replace(
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]+?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
      (m) => assignToken('PRIVATE_KEY', m),
    );

    // Database / queue connection strings with passwords
    text = text.replace(
      /((?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|rediss?|amqps?|mssql)(?:\+[a-z0-9]+)?\:\/\/[^:\s/'"]+\:)([^@\s/'"]+)(\@)/gi,
      (_full, prefix: string, pass: string, at: string) =>
        isPlaceholder(pass) ? _full : `${prefix}${assignToken('SECRET', pass)}${at}`,
    );

    // JWT tokens
    text = text.replace(
      /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
      (m) => assignToken('JWT', m),
    );

    // Known vendor API keys & crypto private key prefixes (works standalone, glued to Chinese/English, or after "="/":")
    text = text.replace(
      /(?:sk-(?:ant-(?:api03-|oat01-)?|proj-|or-v1-|svcacct-)?[A-Za-z0-9_-]{16,}|pk-(?:live-|test-)?[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AIza[0-9A-Za-z_-]{20,}|(?:AKIA|ASIA)[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{16,}|hf_[A-Za-z0-9]{20,}|glpat-[A-Za-z0-9_-]{16,}|nvapi-[A-Za-z0-9_-]{16,}|gsk_[A-Za-z0-9_-]{16,}|csk-[A-Za-z0-9_-]{16,}|r8_[A-Za-z0-9_-]{16,}|AGE-SECRET-KEY-1[0-9A-Z]{50,}|nsec1[0-9a-z]{50,}|suiprivkey1[0-9a-z]{50,}|ed25519-priv-0x[0-9a-fA-F]{64}|xprv[1-9A-HJ-NP-Za-km-z]{90,})/g,
      (m) => assignToken('SECRET', m),
    );

    // Context-aware EVM / 64-hex private key (only when labeled, avoids masking SHA-256 / tx hashes)
    text = text.replace(
      /((?:private[-_ ]?key|私钥|私鑰|signer|wallet[-_ ]?key)\s*(?:\*{1,2}|_{1,2})?\s*[:=：]\s*["'`]?)(0x[0-9a-fA-F]{64}|[0-9a-fA-F]{64})(?![0-9a-fA-F])/gi,
      (_full, prefix: string, hexKey: string) =>
        `${prefix}${assignToken('PRIVATE_KEY', hexKey)}`,
    );

    // Authorization Bearer <token>
    text = text.replace(
      /(Bearer\s+)([A-Za-z0-9._~+/=-]{16,})/gi,
      (_full, prefix: string, tok: string) =>
        isPlaceholder(tok) ? _full : `${prefix}${assignToken('TOKEN', tok)}`,
    );

    // Generic key=value / Markdown bold label (**Password:** xxx, 我的密码：xxx, - **密码**：xxx, api_key=xxx)
    text = text.replace(
      /((?:(?:^|[\s&?;,"'(-])(?:\*{1,2}|_{1,2})?(?:[a-z0-9_]*_)?(?:api[-_]?key|access[-_]?token|refresh[-_]?token|auth[-_]?token|client[-_]?secret|secret[-_]?key|private[-_]?key|password|passwd|pwd|secret|token)|(?:\*{1,2}|_{1,2})?(?:密码|密碼|口令|密钥|密鑰|私钥|私鑰|令牌))(?:\*{1,2}|_{1,2})?\s*[:=：]\s*(?:\*{1,2}|_{1,2})?\s*["'`]?)([^\s&;,"'`\r\n}]{4,})/gi,
      (full, prefix: string, val: string) => {
        if (isPlaceholder(val) || val.includes('\u0000ALLOW_')) return full;
        if (/^(?:true|false|null|none|undefined|your[_-]?key|xxx+|example|<.*>)$/i.test(val)) {
          return full;
        }
        return `${prefix}${assignToken('SECRET', val)}`;
      },
    );
  }

  // 5. Email addresses
  if (settings.maskEmail) {
    text = text.replace(
      /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
      (m) => assignToken('EMAIL', m),
    );
  }

  // 6. Chinese Unified Social Credit Code (GB 32100, relaxed in strictMode)
  if (settings.maskUscc) {
    text = text.replace(
      /((?:统一社会信用代码|統一社會信用代碼|unified[ _-]?social[ _-]?credit[ _-]?code|\buscc\b)\s*(?:\*{1,2}|_{1,2})?\s*[:=：]?\s*["'`]?)([0-9A-HJ-NP-RT-UW-Y]{18})(?![0-9A-Za-z])/gi,
      (full, prefix: string, code: string) =>
        settings.strictMode || usccCheck(code) ? `${prefix}${assignToken('USCC', code)}` : full,
    );
  }

  // 7. Chinese mainland 18-digit ID card (GB 11643 checksum verified; relaxed in strictMode to catch test/typo IDs)
  if (settings.maskIdCard) {
    text = text.replace(
      /(?<!\d)[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?![0-9A-Za-z])/g,
      (m) => (settings.strictMode || cnIdCardCheck(m) ? assignToken('ID_CARD', m) : m),
    );
  }

  // 8. Bank cards (16-19 digits, optional spaces/dashes; Luhn verified unless strictMode is on)
  if (settings.maskBankCard) {
    text = text.replace(/(?<!\d)(?:\d[ -]?){15,18}\d(?!\d)/g, (m) => {
      const digits = m.replace(/[ -]/g, '');
      if (digits.length < 16 || digits.length > 19) return m;
      if (!settings.strictMode && !luhnCheck(digits)) return m;
      return assignToken('CARD', m);
    });
  }

  // 9. Phone numbers (plain, dashed, spaced, +86, glued to English/Chinese, international, landlines)
  if (settings.maskPhone) {
    text = text.replace(
      /(?<!\d)(?:\+?86[- ]?)?1[3-9]\d[- ]?\d{4}[- ]?\d{4}(?!\d)/g,
      (m) => assignToken('PHONE', m),
    );
    text = text.replace(
      /(?<!\d)(?:\+\d{1,3}[- ]?)(?:\(?\d{2,4}\)?[- ]?)\d{3,4}[- ]?\d{4}(?!\d)/g,
      (m) => assignToken('PHONE', m),
    );
    text = text.replace(
      /(?<!\d)0\d{2,3}-\d{7,8}(?!\d)/g,
      (m) => assignToken('PHONE', m),
    );
  }

  // 10. IPv4, IPv6 & MAC addresses (keeps loopback 127.0.0.1 / 0.0.0.0 / ::1 unmasked)
  if (settings.maskIp) {
    // MAC address
    text = text.replace(
      /(?<![0-9A-Fa-f:])(?:[0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}(?![0-9A-Fa-f:])/g,
      (m) => assignToken('MAC', m),
    );
    // IPv6 (full and compressed forms containing at least two colons)
    text = text.replace(
      /(?<![0-9A-Fa-f:])(?:[0-9A-Fa-f]{1,4}:){7}[0-9A-Fa-f]{1,4}|(?<![0-9A-Fa-f:])(?:[0-9A-Fa-f]{1,4}:){1,6}:[0-9A-Fa-f]{1,4}(?::[0-9A-Fa-f]{1,4}){0,4}(?![0-9A-Fa-f:])|(?<![0-9A-Fa-f:])fe80:(?::[0-9A-Fa-f]{1,4}){1,4}(?![0-9A-Fa-f:])/gi,
      (m) => (m === '::1' ? m : assignToken('IPV6', m)),
    );
    // IPv4
    text = text.replace(
      /(?<!\d)(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?!\d)/g,
      (m) => {
        if (m === '127.0.0.1' || m === '0.0.0.0') return m;
        return assignToken('IP', m);
      },
    );
  }

  // 11. Physical addresses (labeled addresses + Chinese structured street/building addresses)
  if (settings.maskAddress) {
    // Labeled address lines (Chinese & English)
    text = text.replace(
      /((?:收货地址|收貨地址|寄送地址|家庭住址|联系地址|聯絡地址|公司地址|办公地址|辦公地址|住址|地址|shipping\s+address|home\s+address|billing\s+address|street\s+address|address)\s*(?:\*{1,2}|_{1,2})?\s*[:=：]\s*(?:\*{1,2}|_{1,2})?\s*)([^\r\n]{6,120})/gi,
      (full, prefix: string, addr: string) => {
        const clean = addr.trim();
        if (!clean || isPlaceholder(clean) || clean.includes('\u0000ALLOW_')) return full;
        return `${prefix}${assignToken('ADDRESS', clean)}`;
      },
    );

    // Unlabeled Chinese physical addresses (Province/City/District + Road/Street/No./Room)
    text = text.replace(
      /(?:[\u4e00-\u9fa5]{2,7}(?:省|自治区|特别行政区))?[\u4e00-\u9fa5]{2,7}(?:市|州|盟)(?:[\u4e00-\u9fa5]{1,8}(?:区|县|旗|市))?(?:[\u4e00-\u9fa5]{1,10}(?:镇|乡|街道))?[\u4e00-\u9fa5A-Za-z0-9]{1,16}(?:路|街|大道|巷|弄|胡同|村|园区|花园|小区|大厦|广场|中心)[A-Za-z0-9\u4e00-\u9fa5\-号栋幢楼层单元室座]{1,24}/g,
      (m) => {
        if (m.length < 7 || m.includes('\u0000ALLOW_')) return m;
        // Require at least one digit or explicit house/room unit marker so casual phrases don't false-positive
        if (!/(?:\d|号|栋|幢|楼|单元|室|座|巷|弄)/.test(m)) return m;
        return assignToken('ADDRESS', m);
      },
    );
  }

  // 12. Strong catch-all protection (strictMode):
  //     - Labeled QQ / verification code / student ID / employee ID / account numbers
  //     - Any standalone 10-19 digit number (catches typos, foreign IDs, order/account numbers, 10-digit phones)
  //     - Unknown high-entropy secrets (20+ alphanumeric chars with mixed letters & digits, no known prefix)
  if (settings.strictMode) {
    text = text.replace(
      /((?:qq|微信|微信号|账号|账户|户号|学号|工号|卡号|证件号|护照号|验证码|校验码|动态码|pin|account|member\s*id|employee\s*id|student\s*id|order\s*id|passport)\s*(?:\*{1,2}|_{1,2})?\s*[:=：]?\s*["'`]?)([A-Za-z0-9_-]{5,32})(?![A-Za-z0-9_-])/gi,
      (full, prefix: string, val: string) => {
        if (isPlaceholder(val) || val.includes('\u0000ALLOW_')) return full;
        if (!/\d/.test(val)) return full;
        return `${prefix}${assignToken('NUMBER', val)}`;
      },
    );

    // Unknown prefix-less API keys / long hex hashes / random tokens (>= 20 chars mixing digits & letters, no path slashes)
    if (settings.maskSecrets) {
      text = text.replace(
        /(?<![A-Za-z0-9/_.\-])(?=[A-Za-z0-9_-]*[A-Za-z])(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{20,}(?![A-Za-z0-9/_.\-])/g,
        (m) => {
          if (isPlaceholder(m) || m.includes('\u0000ALLOW_')) return m;
          // Skip camelCase/snake_case code words with just a trailing digit or CSS/common tokens
          if (/^[a-z]+(?:_[a-z]+)+\d?$/i.test(m)) return m;
          const digitCount = (m.match(/\d/g) || []).length;
          if (digitCount < 3) return m;
          return assignToken('SECRET', m);
        },
      );
    }

    // Standalone 10-19 digit numbers (not inside longer words/paths)
    text = text.replace(/(?<!\d)\d{10,19}(?!\d)/g, (m) => {
      if (m.includes('\u0000ALLOW_')) return m;
      return assignToken('NUMBER', m);
    });
  }

  // Restore allowlisted and token shields back to their final text (reverse order handles nesting safely)
  if (shielded.size > 0) {
    const entries = [...shielded.entries()].reverse();
    for (const [marker, original] of entries) {
      text = text.split(marker).join(original);
    }
  }

  return text;
}

/**
 * Restores placeholders or shaped keys back to the real values locally after receiving the LLM reply.
 */
export function restoreText(text: string, ctx: RedactionContext): string {
  if (ctx.tokenToOriginal.size === 0 || !text) return text;
  let result = text;
  for (const [token, original] of ctx.tokenToOriginal.entries()) {
    if (result.includes(token)) {
      const meta = ctx.tokenMeta.get(token);
      if (meta) meta.restored = true;
      result = result.split(token).join(original);
    }
  }
  return result;
}

/**
 * Replaces tokens inside a redacted string with safely masked previews of their originals,
 * used by the left side of the Redaction Log side-by-side diff view.
 */
export function buildMaskedBeforeText(redactedText: string, ctx: RedactionContext): string {
  let out = redactedText;
  for (const [token, meta] of ctx.tokenMeta.entries()) {
    if (out.includes(token)) {
      out = out.split(token).join(`⟪${meta.preview}⟫`);
    }
  }
  return out;
}

/** Trims a snippet around its redacted tokens so log storage stays super lightweight. */
export function trimDiffSnippet(text: string, maxLen = 420): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen)}…`;
}
