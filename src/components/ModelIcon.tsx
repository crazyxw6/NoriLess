import anthropicIcon from '@lobehub/icons-static-svg/icons/anthropic.svg';
import azureIcon from '@lobehub/icons-static-svg/icons/azure-color.svg';
import baichuanIcon from '@lobehub/icons-static-svg/icons/baichuan-color.svg';
import bytedanceIcon from '@lobehub/icons-static-svg/icons/bytedance-color.svg';
import cerebrasIcon from '@lobehub/icons-static-svg/icons/cerebras-color.svg';
import chatglmIcon from '@lobehub/icons-static-svg/icons/chatglm-color.svg';
import claudeIcon from '@lobehub/icons-static-svg/icons/claude-color.svg';
import cohereIcon from '@lobehub/icons-static-svg/icons/cohere-color.svg';
import deepseekIcon from '@lobehub/icons-static-svg/icons/deepseek-color.svg';
import doubaoIcon from '@lobehub/icons-static-svg/icons/doubao-color.svg';
import fireworksIcon from '@lobehub/icons-static-svg/icons/fireworks-color.svg';
import fluxIcon from '@lobehub/icons-static-svg/icons/flux.svg';
import geminiIcon from '@lobehub/icons-static-svg/icons/gemini-color.svg';
import googleIcon from '@lobehub/icons-static-svg/icons/google-color.svg';
import grokIcon from '@lobehub/icons-static-svg/icons/grok.svg';
import groqIcon from '@lobehub/icons-static-svg/icons/groq.svg';
import huggingfaceIcon from '@lobehub/icons-static-svg/icons/huggingface-color.svg';
import hunyuanIcon from '@lobehub/icons-static-svg/icons/hunyuan-color.svg';
import kimiIcon from '@lobehub/icons-static-svg/icons/kimi-color.svg';
import klingIcon from '@lobehub/icons-static-svg/icons/kling-color.svg';
import lumaIcon from '@lobehub/icons-static-svg/icons/luma-color.svg';
import metaIcon from '@lobehub/icons-static-svg/icons/meta-color.svg';
import midjourneyIcon from '@lobehub/icons-static-svg/icons/midjourney.svg';
import minimaxIcon from '@lobehub/icons-static-svg/icons/minimax-color.svg';
import mistralIcon from '@lobehub/icons-static-svg/icons/mistral-color.svg';
import moonshotIcon from '@lobehub/icons-static-svg/icons/moonshot.svg';
import nvidiaIcon from '@lobehub/icons-static-svg/icons/nvidia-color.svg';
import ollamaIcon from '@lobehub/icons-static-svg/icons/ollama.svg';
import openaiIcon from '@lobehub/icons-static-svg/icons/openai.svg';
import openrouterIcon from '@lobehub/icons-static-svg/icons/openrouter.svg';
import perplexityIcon from '@lobehub/icons-static-svg/icons/perplexity-color.svg';
import qwenIcon from '@lobehub/icons-static-svg/icons/qwen-color.svg';
import runwayIcon from '@lobehub/icons-static-svg/icons/runway.svg';
import sambanovaIcon from '@lobehub/icons-static-svg/icons/sambanova-color.svg';
import siliconcloudIcon from '@lobehub/icons-static-svg/icons/siliconcloud-color.svg';
import soraIcon from '@lobehub/icons-static-svg/icons/sora-color.svg';
import sparkIcon from '@lobehub/icons-static-svg/icons/spark-color.svg';
import stepfunIcon from '@lobehub/icons-static-svg/icons/stepfun-color.svg';
import sunoIcon from '@lobehub/icons-static-svg/icons/suno.svg';
import togetherIcon from '@lobehub/icons-static-svg/icons/together-color.svg';
import viduIcon from '@lobehub/icons-static-svg/icons/vidu-color.svg';
import xaiIcon from '@lobehub/icons-static-svg/icons/xai.svg';
import yiIcon from '@lobehub/icons-static-svg/icons/yi-color.svg';
import zhipuIcon from '@lobehub/icons-static-svg/icons/zhipu-color.svg';

interface IconMatch {
  src: string;
  mono?: boolean; // invert in dark theme
}

const MODEL_ICON_RULES: Array<{ pattern: RegExp; icon: IconMatch }> = [
  // Model-specific matches first so e.g. "anthropic/claude-sonnet-4" shows Claude icon
  { pattern: /(^|[/:_\-\s])claude([/:_\-\s.]|$)|claude-/i, icon: { src: claudeIcon } },
  { pattern: /deepseek|ds-r1|ds-v3/i, icon: { src: deepseekIcon } },
  { pattern: /gemini|gemma/i, icon: { src: geminiIcon } },
  { pattern: /sora/i, icon: { src: soraIcon } },
  { pattern: /(^|[/:_\-\s])(gpt|chatgpt|o1|o3|o4|whisper|dall-e|tts-|text-embedding|codex)/i, icon: { src: openaiIcon, mono: true } },
  { pattern: /qwen|qwq|tongyi|千问|通义/i, icon: { src: qwenIcon } },
  { pattern: /ollama/i, icon: { src: ollamaIcon, mono: true } },
  { pattern: /(^|[/:_\-\s])(llama|meta-llama)/i, icon: { src: metaIcon } },
  { pattern: /grok/i, icon: { src: grokIcon, mono: true } },
  { pattern: /kimi/i, icon: { src: kimiIcon } },
  { pattern: /moonshot|月之暗面/i, icon: { src: moonshotIcon, mono: true } },
  { pattern: /chatglm|glm-|^glm$|glmv/i, icon: { src: chatglmIcon } },
  { pattern: /zhipu|智谱|bigmodel/i, icon: { src: zhipuIcon } },
  { pattern: /minimax|abab/i, icon: { src: minimaxIcon } },
  { pattern: /mistral|mixtral|codestral|pixtral|ministral/i, icon: { src: mistralIcon } },
  { pattern: /doubao|豆包/i, icon: { src: doubaoIcon } },
  { pattern: /hunyuan|混元/i, icon: { src: hunyuanIcon } },
  { pattern: /baichuan|百川/i, icon: { src: baichuanIcon } },
  { pattern: /step-|stepfun|阶跃/i, icon: { src: stepfunIcon } },
  { pattern: /yi-|01-ai|零一万物/i, icon: { src: yiIcon } },
  { pattern: /spark|星火|讯飞|xfyun/i, icon: { src: sparkIcon } },
  { pattern: /flux/i, icon: { src: fluxIcon, mono: true } },
  { pattern: /midjourney/i, icon: { src: midjourneyIcon, mono: true } },
  { pattern: /kling|可灵/i, icon: { src: klingIcon } },
  { pattern: /vidu/i, icon: { src: viduIcon } },
  { pattern: /luma/i, icon: { src: lumaIcon } },
  { pattern: /runway/i, icon: { src: runwayIcon, mono: true } },
  { pattern: /suno/i, icon: { src: sunoIcon, mono: true } },
  { pattern: /cohere|command-r/i, icon: { src: cohereIcon } },
  { pattern: /perplexity|sonar/i, icon: { src: perplexityIcon } },
  { pattern: /nvidia|nemotron/i, icon: { src: nvidiaIcon } },
  { pattern: /huggingface|hf\//i, icon: { src: huggingfaceIcon } },

  // Provider-level matches
  { pattern: /^anthropic$|anthropic/i, icon: { src: anthropicIcon, mono: true } },
  { pattern: /^openai$|openai/i, icon: { src: openaiIcon, mono: true } },
  { pattern: /google/i, icon: { src: googleIcon } },
  { pattern: /\bxai\b|x-ai/i, icon: { src: xaiIcon, mono: true } },
  { pattern: /siliconflow|siliconcloud|硅基/i, icon: { src: siliconcloudIcon } },
  { pattern: /openrouter/i, icon: { src: openrouterIcon, mono: true } },
  { pattern: /bytedance|字节|volc|火山/i, icon: { src: bytedanceIcon } },
  { pattern: /azure/i, icon: { src: azureIcon } },
  { pattern: /groq/i, icon: { src: groqIcon, mono: true } },
  { pattern: /together/i, icon: { src: togetherIcon } },
  { pattern: /fireworks/i, icon: { src: fireworksIcon } },
  { pattern: /cerebras/i, icon: { src: cerebrasIcon } },
  { pattern: /sambanova/i, icon: { src: sambanovaIcon } },
];

function matchOfficialIcon(name: string, fallbackName?: string): IconMatch | null {
  // Check primary name first (so model ID takes precedence over provider name)
  for (const rule of MODEL_ICON_RULES) {
    if (rule.pattern.test(name)) return rule.icon;
  }
  if (fallbackName) {
    for (const rule of MODEL_ICON_RULES) {
      if (rule.pattern.test(fallbackName)) return rule.icon;
    }
  }
  return null;
}

function getFallbackStyle(label: string): { bg: string; letter: string } {
  const palette = [
    '#3f7d58',
    '#4f46e5',
    '#0f766e',
    '#b45309',
    '#7c3aed',
    '#be123c',
    '#0369a1',
    '#52525b',
  ];
  const cleaned = label.trim().replace(/^[^a-zA-Z0-9\u4e00-\u9fa5]+/, '');
  const letter = (cleaned[0] || 'M').toUpperCase();
  let hash = 0;
  for (let i = 0; i < label.length; i += 1) {
    hash = (hash * 31 + label.charCodeAt(i)) >>> 0;
  }
  return {
    bg: palette[hash % palette.length],
    letter,
  };
}

interface ModelIconProps {
  name: string;
  fallbackName?: string;
  size?: number;
  className?: string;
}

export function ModelIcon({
  name,
  fallbackName,
  size = 20,
  className = '',
}: ModelIconProps) {
  const matched = matchOfficialIcon(name, fallbackName);

  if (matched) {
    return (
      <img
        src={matched.src}
        alt=""
        width={size}
        height={size}
        aria-hidden="true"
        draggable={false}
        className={`inline-block shrink-0 select-none object-contain ${
          matched.mono ? 'dark:invert' : ''
        } ${className}`}
        style={{ width: `${size}px`, height: `${size}px` }}
      />
    );
  }

  const fallback = getFallbackStyle(name || fallbackName || 'M');
  const radius = Math.max(5, Math.round(size * 0.28));

  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center font-semibold text-white select-none ${className}`}
      style={{
        width: `${size}px`,
        height: `${size}px`,
        borderRadius: `${radius}px`,
        backgroundColor: fallback.bg,
        fontSize: `${Math.max(10, Math.round(size * 0.54))}px`,
        lineHeight: 1,
      }}
      aria-hidden="true"
    >
      {fallback.letter}
    </span>
  );
}
