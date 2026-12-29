import type { ModelCapabilities } from '../types';
import { detectMediaModelKind } from './mediaGen';

const VISION_PATTERN =
  /(?:^|\/|-|_)(?:gpt-4o|gpt-4\.1|gpt-4-turbo|gpt-4-vision|gpt-5|gpt-6|o1|o3|o4|claude-(?:3|4|5|sonnet-|opus-|haiku-)|gemini|qwen[\w.-]*vl|qvq|glm-4v|glm-4\.5v|glm-5v|deepseek-v4|pixtral|llava|internvl|minicpm-v|llama-3\.2.*vision|llama-4|doubao-1\.5-vision|doubao-vision|grok-2-vision|grok-3|grok-4|kimi-vl|step-1v|vision|multimodal|omni)/i;

const REASONING_PATTERN =
  /(?:^|\/|-|_)(?:o1|o3|o4|gpt-5|gpt-6|deepseek-r1|deepseek-r2|deepseek-reasoner|deepseek-v3\.2|deepseek-v4|qwq|qvq|qwen3|qwen4|kimi-k1\.5|kimi-k2|kimi-k3|minimax-m1|minimax-m2|minimax-m3|step-?2|step-?3|step-?5|glm-4\.5|glm-4\.6|glm-5|grok-3-mini|grok-4|claude-(?:3[-.]7|4|5|sonnet-4|opus-4|opus-5|sonnet-5)|gemini-2\.5|gemini-3|thinking|reasoner|reasoning|r1|r2)/i;

const NON_VISION_EXCLUSION =
  /(?:deepseek-r1|deepseek-reasoner|deepseek-v3|deepseek-chat|qwen-coder|codex|embedding|bge-|rerank|whisper|tts-|audio-preview)/i;

export interface EffectiveCapabilities {
  vision: boolean;
  reasoning: boolean;
  isMedia: boolean;
  visionSource: 'auto' | 'manual';
  reasoningSource: 'auto' | 'manual';
}

export function detectVisionCapability(model: string): boolean {
  if (!model || detectMediaModelKind(model) !== null) return false;
  if (NON_VISION_EXCLUSION.test(model) && !/vl|vision|multimodal|omni/i.test(model)) {
    return false;
  }
  return VISION_PATTERN.test(model);
}

export function detectReasoningCapability(model: string): boolean {
  if (!model || detectMediaModelKind(model) !== null) return false;
  if (/embedding|rerank|whisper|tts-/i.test(model)) return false;
  return REASONING_PATTERN.test(model);
}

export function getEffectiveCapabilities(
  model: string,
  explicit?: ModelCapabilities,
): EffectiveCapabilities {
  const isMedia = detectMediaModelKind(model) !== null;
  const vision =
    explicit?.vision !== undefined ? explicit.vision : detectVisionCapability(model);
  const reasoning =
    explicit?.reasoning !== undefined ? explicit.reasoning : detectReasoningCapability(model);

  return {
    vision,
    reasoning,
    isMedia,
    visionSource: explicit?.vision !== undefined ? 'manual' : 'auto',
    reasoningSource: explicit?.reasoning !== undefined ? 'manual' : 'auto',
  };
}
