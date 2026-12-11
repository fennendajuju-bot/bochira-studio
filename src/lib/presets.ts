import { AVATAR_LABELS, AVATAR_SET_PREFIX, STUDIO_SKINS } from '../../shared/types';
import type { AvatarSet, CodexModelEntry, EngineId, StudioSkin } from '../../shared/types';

export interface EngineModelPreset {
  key: string;
  engine: EngineId;
  model: string;
  label: string;
  shortLabel: string;
}

export interface PresetGroup {
  label: string;
  items: EngineModelPreset[];
}

export interface RoleModelOptionGroup {
  label: string;
  options: { value: string; label: string }[];
}

export const AGY_MODEL_PRESETS: EngineModelPreset[] = [
  {
    key: 'agy::gemini-4-neon-high',
    engine: 'agy',
    model: 'gemini-4-neon-high',
    label: 'AGY · gemini-4-neon-high',
    shortLabel: 'AGY · Neon High',
  },
  {
    key: 'agy::gemini-4-neon-medium',
    engine: 'agy',
    model: 'gemini-4-neon-medium',
    label: 'AGY · gemini-4-neon-medium',
    shortLabel: 'AGY · Neon Med',
  },
  {
    key: 'agy::claude-opus-5-5-high',
    engine: 'agy',
    model: 'claude-opus-5-5-high',
    label: 'AGY · claude-opus-5-5-high',
    shortLabel: 'AGY · Opus High',
  },
  {
    key: 'agy::',
    engine: 'agy',
    model: '',
    label: 'AGY · 默认模型',
    shortLabel: 'AGY · 默认',
  },
];

export const DEFAULT_CODEX_MODELS: CodexModelEntry[] = [
  {
    slug: 'gpt-6.2-sol',
    displayName: 'GPT-6.2-Sol',
    defaultReasoningLevel: 'medium',
    supportedReasoningLevels: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
    priority: 1,
  },
  {
    slug: 'gpt-6.2-astra',
    displayName: 'GPT-6.2-Astra',
    defaultReasoningLevel: 'medium',
    supportedReasoningLevels: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
    priority: 2,
  },
  {
    slug: 'gpt-6.1-terra',
    displayName: 'GPT-6.1 Terra',
    defaultReasoningLevel: 'medium',
    supportedReasoningLevels: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
    priority: 3,
  },
  {
    slug: 'gpt-6.1-sol',
    displayName: 'GPT-6.1-Sol',
    defaultReasoningLevel: 'medium',
    supportedReasoningLevels: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
    priority: 5,
  },
  {
    slug: 'gpt-6-astra',
    displayName: 'GPT-6-Astra',
    defaultReasoningLevel: 'medium',
    supportedReasoningLevels: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
    priority: 6,
  },
  {
    slug: 'gpt-6-sol',
    displayName: 'GPT-6-Sol',
    defaultReasoningLevel: 'medium',
    supportedReasoningLevels: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
    priority: 7,
  },
  {
    slug: 'gpt-6-luna',
    displayName: 'GPT-6-Luna',
    defaultReasoningLevel: 'medium',
    supportedReasoningLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    priority: 8,
  },
  {
    slug: 'gpt-5.6-luna',
    displayName: 'GPT-5.6-Luna',
    defaultReasoningLevel: 'medium',
    supportedReasoningLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    priority: 11,
  },
];

const EFFORT_SHORT_LABEL: Record<string, string> = {
  low: 'Low',
  medium: 'Med',
  high: 'High',
  xhigh: 'XHigh',
  max: 'Max',
  ultra: 'Ultra',
};

function shortCodexName(slug: string): string {
  return slug.replace(/^gpt-/i, '');
}

/**
 * 为主流 Codex 模型生成安全的常用推理档位组合（避开 max/ultra 防止误烧配额）。
 */
function pickFeaturedCodexSpecs(
  codexModels: CodexModelEntry[],
  skin: StudioSkin = 'standard',
): { slug: string; effort: string; note?: string }[] {
  const available = new Map(codexModels.map((m) => [m.slug, m]));
  const result: { slug: string; effort: string; note?: string }[] = [];
  const seen = new Set<string>();

  const pushIfSupported = (slug: string, effort: string, note?: string) => {
    const entry = available.get(slug);
    if (!entry) return;
    if (
      entry.supportedReasoningLevels.length > 0 &&
      !entry.supportedReasoningLevels.includes(effort)
    ) {
      return;
    }
    const key = `${slug}:${effort}`;
    if (seen.has(key)) return;
    seen.add(key);
    result.push({ slug, effort, note });
  };

  // 取前 3 个最高优先级主流模型生成常用档位
  const topModels = codexModels.slice(0, 3);
  for (let i = 0; i < topModels.length; i += 1) {
    const m = topModels[i];
    if (i === 0) {
      pushIfSupported(m.slug, 'high', `推荐 @${STUDIO_SKINS[skin].coder}`);
      pushIfSupported(m.slug, 'medium', '推荐生图/日常');
      pushIfSupported(m.slug, 'xhigh', '重度攻坚');
      pushIfSupported(m.slug, 'low', '轻量快速');
    } else if (i === 1) {
      pushIfSupported(m.slug, 'high', '旗舰高推理');
      pushIfSupported(m.slug, 'medium', '旗舰均衡');
      pushIfSupported(m.slug, 'xhigh', '旗舰深度');
    } else {
      pushIfSupported(m.slug, 'high', '视觉/综合高推理');
      pushIfSupported(m.slug, 'medium', '视觉/综合均衡');
    }
  }

  // 补充本机最轻量高速的 luna 模型（如果存在且不在前 3 中）
  const luna = codexModels.find((m) => m.slug.includes('luna'));
  if (luna) {
    pushIfSupported(luna.slug, 'medium', '高速轻量');
    pushIfSupported(luna.slug, 'low', '极速轻量');
  }

  return result;
}

export function buildQuickSwitchGroups(codexModels: CodexModelEntry[]): PresetGroup[] {
  const effectiveCodex = codexModels.length > 0 ? codexModels : DEFAULT_CODEX_MODELS;
  const featuredSpecs = pickFeaturedCodexSpecs(effectiveCodex);

  const featuredItems: EngineModelPreset[] = featuredSpecs.map(({ slug, effort }) => {
    const model = `${slug}:${effort}`;
    const effShort = EFFORT_SHORT_LABEL[effort] ?? effort;
    return {
      key: getPresetKey('codex', model),
      engine: 'codex',
      model,
      label: `Codex · ${slug} (${effort})`,
      shortLabel: `CDX · ${shortCodexName(slug)} ${effShort}`,
    };
  });

  const allCodexItems: EngineModelPreset[] = [
    {
      key: 'codex::',
      engine: 'codex',
      model: '',
      label: 'Codex · 默认模型',
      shortLabel: 'CDX · 默认',
    },
    ...effectiveCodex.map((m) => ({
      key: getPresetKey('codex', m.slug),
      engine: 'codex' as const,
      model: m.slug,
      label: `Codex · ${m.displayName}`,
      shortLabel: `CDX · ${shortCodexName(m.slug)}`,
    })),
  ];

  return [
    {
      label: 'Antigravity (AGY)',
      items: AGY_MODEL_PRESETS,
    },
    {
      label: 'Codex · 主流推荐（含推理档位）',
      items: featuredItems,
    },
    {
      label: 'Codex · 本机全部可见模型',
      items: allCodexItems,
    },
  ];
}

export function buildRoleModelGroups(
  engine: EngineId,
  codexModels: CodexModelEntry[],
  skin: StudioSkin = 'standard',
): RoleModelOptionGroup[] {
  if (engine === 'agy') {
    return [
      {
        label: 'Antigravity (AGY) 预设',
        options: [
          { value: 'gemini-4-neon-high', label: `gemini-4-neon-high（推荐 @${STUDIO_SKINS[skin].director} / 构思 / 写作）` },
          { value: 'gemini-4-neon-medium', label: 'gemini-4-neon-medium（快速调研）' },
          { value: 'claude-opus-5-5-high', label: 'claude-opus-5-5-high（高阶审计）' },
          { value: '', label: '留空（使用 AGY CLI 默认模型）' },
        ],
      },
    ];
  }

  const effectiveCodex = codexModels.length > 0 ? codexModels : DEFAULT_CODEX_MODELS;
  const featuredSpecs = pickFeaturedCodexSpecs(effectiveCodex, skin);

  return [
    {
      label: '主流推荐（模型 + 推理档位）',
      options: featuredSpecs.map(({ slug, effort, note }) => ({
        value: `${slug}:${effort}`,
        label: note ? `${slug} (${effort})（${note}）` : `${slug} (${effort})`,
      })),
    },
    {
      label: '本机 Codex 全部可见模型（沿用 CLI 默认档位）',
      options: [
        ...effectiveCodex.map((m) => ({
          value: m.slug,
          label: `${m.slug}${m.displayName && m.displayName.toLowerCase() !== m.slug.toLowerCase() ? ` · ${m.displayName}` : ''}`,
        })),
        { value: '', label: '留空（使用 Codex CLI 默认模型）' },
      ],
    },
  ];
}

const AVATAR_SET_LABELS: Record<AvatarSet, string> = {
  c3: 'C3 粗线疯感涂鸦',
  c2: 'C2 复古器物',
};

export const AVATAR_GROUPS = (Object.keys(AVATAR_SET_PREFIX) as AvatarSet[]).map((id) => ({
  id,
  label: AVATAR_SET_LABELS[id],
  options: Object.entries(AVATAR_LABELS).map(([key, label]) => ({
    id: key,
    path: AVATAR_SET_PREFIX[id] + key + '.png',
    label,
  })),
}));

export function formatEngineModel(engine?: EngineId, model?: string): string {
  if (!engine) return '';
  const engineLabel = engine === 'agy' ? 'AGY' : 'Codex';
  const trimmed = model?.trim();
  if (!trimmed) return `${engineLabel} · 默认`;
  if (engine === 'codex') {
    const match = trimmed.match(/^(.+?):(minimal|low|medium|high|xhigh|max|ultra)$/i);
    if (match) {
      return `${engineLabel} · ${match[1].trim()} (${match[2].toLowerCase()})`;
    }
  }
  return `${engineLabel} · ${trimmed}`;
}

export function getPresetKey(engine: EngineId, model: string): string {
  return `${engine}::${model || ''}`;
}

export function getModelContextWindow(
  engine: EngineId,
  model: string | undefined,
  codexModels: CodexModelEntry[] = [],
): number {
  const trimmed = (model || '').trim().toLowerCase();
  if (engine === 'agy') {
    if (trimmed.includes('claude')) return 200_000;
    return 1_000_000;
  }
  const baseSlug = trimmed.replace(/:(minimal|low|medium|high|xhigh|max|ultra)$/i, '');
  const matched = codexModels.find((m) => m.slug.toLowerCase() === baseSlug);
  if (matched?.contextWindow && matched.contextWindow > 0) {
    return matched.contextWindow;
  }
  if (baseSlug.includes('astra') || baseSlug.includes('luna')) return 272_000;
  return 500_000;
}
