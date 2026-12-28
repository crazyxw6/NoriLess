/**
 * Lightweight context window estimation & formatting helpers.
 * Uses real API TokenUsage when available; falls back to a CJK-aware heuristic.
 */

export function guessContextLimit(model: string): number {
  const m = (model || '').toLowerCase();
  if (/gemini-?(2\.|1\.5|pro|flash)/.test(m)) return 1_000_000;
  if (/gpt-4\.1/.test(m)) return 1_000_000;
  if (/glm-?5/.test(m)) return 1_000_000;
  if (/claude/.test(m)) return 200_000;
  if (/(^|[/:_\-])(o1|o3|o4)([/:_\-.]|$)/.test(m)) return 200_000;
  if (/qwen3|qwen2\.5|qwen-max|qwen-plus|qwen-turbo|qwq/.test(m)) return 128_000;
  if (/deepseek|gpt-4o|gpt-4-turbo|grok-3|grok-4|kimi|moonshot|glm-4|mistral|llama-3/.test(m)) {
    return 128_000;
  }
  if (/gpt-3\.5/.test(m)) return 16_385;
  return 128_000;
}

export function estimateTokensFromText(text: string): number {
  if (!text) return 0;
  let cjk = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x3040 && code <= 0x30ff) ||
      (code >= 0xac00 && code <= 0xd7af)
    ) {
      cjk += 1;
    }
  }
  const other = text.length - cjk;
  return Math.ceil(cjk * 1.15 + other * 0.27);
}

export function formatCompactTokens(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n >= 1_000_000) {
    const val = n / 1_000_000;
    return val % 1 === 0 ? `${val}M` : `${val.toFixed(1)}M`;
  }
  if (n >= 1_000) {
    const val = n / 1_000;
    return val >= 100 ? `${Math.round(val)}k` : `${val.toFixed(1).replace(/\.0$/, '')}k`;
  }
  return String(Math.round(n));
}

export function formatExactTokens(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}
