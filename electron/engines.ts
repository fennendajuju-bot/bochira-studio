import fs from 'fs';
import path from 'path';
import os from 'os';
import { ChildProcess, execFile, spawn } from 'child_process';
import { setTimeout as wait } from 'timers/promises';
import { promisify } from 'util';
import {
  CodexModelEntry,
  DEFAULT_ROLES,
  getDirectorDispatchInstructions,
  EngineId,
  EngineQuotaBucket,
  EngineStatus,
  MessageAttachment,
  RoleConfig,
  SharedSkillEntry,
} from '../shared/types';
import { buildEgoBrowserPromptSection, buildSkillPromptSection, detectEgoBrowser, isEgoBrowserSkill } from './skills';

const execFileAsync = promisify(execFile);

const CODEX_CANDIDATES = [
  path.join(os.homedir(), '.local/bin/codex'),
  '/opt/homebrew/bin/codex',
  '/usr/local/bin/codex',
];

const AGY_FIXED_CANDIDATE = path.join(
  os.homedir(),
  'Library/Application Support/orca/agent-runtimes/agy/1.5.17/agy',
);

export function buildChildEnv(): NodeJS.ProcessEnv {
  const extraPaths = [
    path.join(os.homedir(), '.local/bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin',
  ];
  const currentPath = process.env.PATH ?? '';
  const merged = Array.from(
    new Set([...extraPaths, ...currentPath.split(':').filter(Boolean)]),
  ).join(':');
  return {
    ...process.env,
    PATH: merged,
    FORCE_COLOR: '0',
    NO_COLOR: '1',
  };
}

function isExecutable(filePath: string): boolean {
  try {
    fs.accessSync(filePath, fs.constants.X_OK);
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

async function whichBinary(name: string): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync('which', [name], {
      env: buildChildEnv(),
      timeout: 2000,
    });
    const resolved = stdout.trim().split(/\r?\n/)[0];
    return resolved && isExecutable(resolved) ? resolved : null;
  } catch {
    return null;
  }
}

function findAgyInRuntimeDir(): string | null {
  if (isExecutable(AGY_FIXED_CANDIDATE)) {
    return AGY_FIXED_CANDIDATE;
  }
  const baseDir = path.join(
    os.homedir(),
    'Library/Application Support/orca/agent-runtimes/agy',
  );
  try {
    if (!fs.existsSync(baseDir)) return null;
    const versions = fs
      .readdirSync(baseDir)
      .filter((v) => !v.startsWith('.'))
      .sort()
      .reverse();
    for (const ver of versions) {
      const candidate = path.join(baseDir, ver, 'agy');
      if (isExecutable(candidate)) {
        return candidate;
      }
    }
  } catch {
    // ignore
  }
  return null;
}

export async function resolveEnginePath(engine: EngineId): Promise<string | null> {
  if (engine === 'codex') {
    for (const candidate of CODEX_CANDIDATES) {
      if (isExecutable(candidate)) return candidate;
    }
    return whichBinary('codex');
  }

  const runtimeAgy = findAgyInRuntimeDir();
  if (runtimeAgy) return runtimeAgy;
  return whichBinary('agy');
}

async function probeVersion(engine: EngineId, binPath: string): Promise<string | undefined> {
  try {
    const args = engine === 'codex' ? ['--version'] : ['--version'];
    const { stdout, stderr } = await execFileAsync(binPath, args, {
      env: buildChildEnv(),
      timeout: 3000,
    });
    const text = (stdout || stderr).trim().split(/\r?\n/)[0];
    if (text && !text.toLowerCase().includes('unknown flag')) {
      return text;
    }
  } catch {
    // fallback below
  }

  if (engine === 'agy') {
    const match = binPath.match(/\/agy\/([^/]+)\/agy$/);
    if (match) return `agy ${match[1]}`;
  }
  return undefined;
}

const FALLBACK_CODEX_MODELS: CodexModelEntry[] = [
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

/**
 * 纯本地只读解析 ~/.codex/models_cache.json 中 visibility === 'list' 的官方公开模型列表。
 * 不访问任何鉴权文件、不发起网络请求；读取失败时回退到静态主流清单。
 */
export function readLocalCodexModels(): CodexModelEntry[] {
  const cachePath = path.join(os.homedir(), '.codex', 'models_cache.json');
  try {
    if (!fs.existsSync(cachePath)) {
      return structuredClone(FALLBACK_CODEX_MODELS);
    }
    const raw = fs.readFileSync(cachePath, 'utf-8');
    const parsed = JSON.parse(raw) as { models?: unknown };
    if (!Array.isArray(parsed.models)) {
      return structuredClone(FALLBACK_CODEX_MODELS);
    }

    const entries: CodexModelEntry[] = [];
    const seen = new Set<string>();

    for (const item of parsed.models) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      if (obj.visibility !== 'list') continue;
      const slug = typeof obj.slug === 'string' ? obj.slug.trim() : '';
      if (!slug || seen.has(slug)) continue;
      seen.add(slug);

      const displayName =
        typeof obj.display_name === 'string' && obj.display_name.trim()
          ? obj.display_name.trim()
          : slug;
      const defaultReasoningLevel =
        typeof obj.default_reasoning_level === 'string' && obj.default_reasoning_level.trim()
          ? obj.default_reasoning_level.trim().toLowerCase()
          : undefined;
      const supportedReasoningLevels = Array.isArray(obj.supported_reasoning_levels)
        ? obj.supported_reasoning_levels
            .map((lvl) => {
              if (typeof lvl === 'string') return lvl.trim().toLowerCase();
              if (lvl && typeof lvl === 'object') {
                const eff = (lvl as Record<string, unknown>).effort;
                return typeof eff === 'string' ? eff.trim().toLowerCase() : '';
              }
              return '';
            })
            .filter(Boolean)
        : [];
      const priority = typeof obj.priority === 'number' ? obj.priority : 999;
      const contextWindow =
        typeof obj.context_window === 'number' && obj.context_window > 0
          ? obj.context_window
          : undefined;

      entries.push({
        slug,
        displayName,
        defaultReasoningLevel,
        supportedReasoningLevels,
        contextWindow,
        priority,
      });
    }

    if (entries.length === 0) {
      return structuredClone(FALLBACK_CODEX_MODELS);
    }

    entries.sort((a, b) => (a.priority ?? 999) - (b.priority ?? 999));
    return entries;
  } catch {
    return structuredClone(FALLBACK_CODEX_MODELS);
  }
}

async function probeAgyQuotas(binPath: string): Promise<EngineQuotaBucket[]> {
  try {
    const { stdout } = await execFileAsync(binPath, ['usage', '--json'], {
      env: buildChildEnv(),
      timeout: 15000,
    });
    const jsonStart = stdout.indexOf('{');
    if (jsonStart === -1) return [];
    const parsed = JSON.parse(stdout.slice(jsonStart)) as Record<string, unknown>;
    const findGroups = (node: unknown): Array<Record<string, unknown>> => {
      if (!node || typeof node !== 'object') return [];
      const obj = node as Record<string, unknown>;
      if (Array.isArray(obj.groups)) return obj.groups as Array<Record<string, unknown>>;
      for (const val of Object.values(obj)) {
        const found = findGroups(val);
        if (found.length > 0) return found;
      }
      return [];
    };
    const groups = findGroups(parsed);
    const result: EngineQuotaBucket[] = [];
    for (const group of groups) {
      const groupName = typeof group.name === 'string' ? group.name : '';
      const shortGroup = /gemini/i.test(groupName)
        ? 'Gemini'
        : /claude/i.test(groupName)
          ? 'Claude'
          : groupName || 'AGY';
      const buckets = Array.isArray(group.buckets) ? (group.buckets as Array<Record<string, unknown>>) : [];
      for (const b of buckets) {
        const frac = typeof b.remaining_fraction === 'number' ? b.remaining_fraction : null;
        if (frac === null) continue;
        const win = typeof b.window === 'string' ? b.window.toLowerCase() : '';
        const winLabel = win === '5h' ? '5小时' : win === 'weekly' ? '周额度' : (typeof b.name === 'string' ? b.name : win);
        result.push({
          id: typeof b.id === 'string' ? b.id : `${shortGroup}-${win}`,
          label: `${shortGroup} · ${winLabel}`,
          remainingPercent: Math.max(0, Math.min(100, Math.round(frac * 100))),
          resetAt: typeof b.reset_time === 'string' ? b.reset_time : undefined,
        });
      }
    }
    return result;
  } catch {
    return [];
  }
}

export function readCodexSessionContext(
  sessionId: string,
): { usedTokens: number; windowTokens?: number } | null {
  if (!sessionId || !sessionId.trim()) return null;
  const sessionsRoot = path.join(os.homedir(), '.codex', 'sessions');
  try {
    if (!fs.existsSync(sessionsRoot)) return null;
    const suffix = `${sessionId.trim()}.jsonl`;
    let targetFile: string | null = null;
    const walk = (dir: string, depth: number) => {
      if (targetFile || depth > 4) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full, depth + 1);
        } else if (entry.isFile() && entry.name.endsWith(suffix)) {
          targetFile = full;
          return;
        }
      }
    };
    walk(sessionsRoot, 0);
    if (!targetFile) return null;
    const lines = fs.readFileSync(targetFile, 'utf-8').split(/\r?\n/);
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const line = lines[i];
      if (!line || !line.includes('last_token_usage')) continue;
      try {
        const obj = JSON.parse(line) as Record<string, unknown>;
        const info = (obj.payload as Record<string, unknown> | undefined)?.info as Record<string, unknown> | undefined;
        const lastUsage = info?.last_token_usage as Record<string, unknown> | undefined;
        const usedTokens = typeof lastUsage?.total_tokens === 'number' ? lastUsage.total_tokens : 0;
        if (usedTokens > 0) {
          const windowTokens =
            typeof info?.model_context_window === 'number' && info.model_context_window > 0
              ? info.model_context_window
              : undefined;
          return { usedTokens, windowTokens };
        }
      } catch {
        // ignore malformed line
      }
    }
  } catch {
    // ignore fs errors
  }
  return null;
}

export function readLocalCodexQuotas(): { quotas: EngineQuotaBucket[]; planLabel?: string } {
  const sessionsRoot = path.join(os.homedir(), '.codex', 'sessions');
  try {
    if (!fs.existsSync(sessionsRoot)) return { quotas: [] };
    const candidates: { filePath: string; mtimeMs: number }[] = [];
    const walk = (dir: string, depth: number) => {
      if (depth > 4) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full, depth + 1);
        } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
          try {
            candidates.push({ filePath: full, mtimeMs: fs.statSync(full).mtimeMs });
          } catch {
            // ignore
          }
        }
      }
    };
    walk(sessionsRoot, 0);
    candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);

    for (const item of candidates.slice(0, 6)) {
      const content = fs.readFileSync(item.filePath, 'utf-8');
      const lines = content.split(/\r?\n/);
      for (let i = lines.length - 1; i >= 0; i -= 1) {
        const line = lines[i];
        if (!line || !line.includes('rate_limits')) continue;
        try {
          const obj = JSON.parse(line) as Record<string, unknown>;
          const payload = obj.payload && typeof obj.payload === 'object' ? (obj.payload as Record<string, unknown>) : obj;
          const rl = payload.rate_limits as Record<string, unknown> | undefined;
          if (!rl || typeof rl !== 'object') continue;
          const quotas: EngineQuotaBucket[] = [];
          const pushWindow = (key: 'primary' | 'secondary') => {
            const w = rl[key] as Record<string, unknown> | undefined;
            if (!w || typeof w !== 'object' || typeof w.used_percent !== 'number') return;
            const mins = typeof w.window_minutes === 'number' ? w.window_minutes : 0;
            const winLabel =
              mins > 0 && mins <= 360
                ? `${Math.round(mins / 60)}小时`
                : mins >= 10000
                  ? '7天周额度'
                  : mins > 0
                    ? `${Math.round(mins / 60)}小时`
                    : key === 'primary'
                      ? '主周期'
                      : '副周期';
            const resetAt =
              typeof w.resets_at === 'number' && w.resets_at > 0
                ? new Date(w.resets_at * 1000).toISOString()
                : undefined;
            quotas.push({
              id: `codex-${key}`,
              label: `Codex · ${winLabel}`,
              remainingPercent: Math.max(0, Math.min(100, Math.round(100 - w.used_percent))),
              resetAt,
            });
          };
          pushWindow('primary');
          pushWindow('secondary');
          if (quotas.length > 0) {
            const planLabel = typeof rl.plan_type === 'string' && rl.plan_type.trim() ? rl.plan_type.trim() : undefined;
            return { quotas, planLabel };
          }
        } catch {
          // ignore malformed line
        }
      }
    }
  } catch {
    // ignore fs errors
  }
  return { quotas: [] };
}

export async function detectEngines(): Promise<EngineStatus[]> {
  const [codexPath, agyPath] = await Promise.all([
    resolveEnginePath('codex'),
    resolveEnginePath('agy'),
  ]);

  const [codexVersion, agyVersion, agyQuotas] = await Promise.all([
    codexPath ? probeVersion('codex', codexPath) : Promise.resolve(undefined),
    agyPath ? probeVersion('agy', agyPath) : Promise.resolve(undefined),
    agyPath ? probeAgyQuotas(agyPath) : Promise.resolve([]),
  ]);
  const codexQuotaInfo = codexPath ? readLocalCodexQuotas() : { quotas: [] };

  return [
    {
      id: 'agy',
      name: 'Antigravity CLI (agy)',
      path: agyPath,
      available: Boolean(agyPath),
      version: agyVersion,
      quotas: agyQuotas.length > 0 ? agyQuotas : undefined,
      error: agyPath ? undefined : '未在本机检测到 agy 可执行文件',
    },
    {
      id: 'codex',
      name: 'Codex CLI (codex)',
      path: codexPath,
      available: Boolean(codexPath),
      version: codexVersion,
      planLabel: codexQuotaInfo.planLabel,
      quotas: codexQuotaInfo.quotas.length > 0 ? codexQuotaInfo.quotas : undefined,
      error: codexPath ? undefined : '未在本机检测到 codex 可执行文件',
    },
  ];
}

export interface RouteResult {
  roles: RoleConfig[];
  warnings: string[];
}

/**
 * 解析用户消息中的 @呼号 路由。
 * 规则：
 * 1. 若消息中显式包含已知角色的 @呼号，则按出现顺序派发给这些角色（去重）。
 * 2. 若未包含显式 @呼号，则派发给当前场景的 defaultRoleId。
 * 3. locked === true 的角色仅允许通过显式 @呼号 触发，禁止被默认路由自动调用。
 */
export function parseTargetRoles(
  content: string,
  roles: RoleConfig[],
  defaultRoleId: string,
): RouteResult {
  const warnings: string[] = [];
  if (roles.length === 0) {
    return { roles: [], warnings: ['当前没有任何可用角色，请先在角色设置中添加。'] };
  }

  // 按 handle 长度降序匹配，避免前缀碰撞
  const sorted = [...roles].sort((a, b) => b.handle.length - a.handle.length);
  const hits: { index: number; role: RoleConfig }[] = [];

  for (const role of sorted) {
    if (!role.handle) continue;
    const escaped = role.handle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`@${escaped}(?=$|[\\s,，。.:：;；!！?？\\)\\]）】])`, 'g');
    const match = regex.exec(content);
    if (match) {
      hits.push({ index: match.index, role });
    }
  }

  if (hits.length > 0) {
    hits.sort((a, b) => a.index - b.index);
    const seen = new Set<string>();
    const selected: RoleConfig[] = [];
    for (const hit of hits) {
      if (!seen.has(hit.role.id)) {
        seen.add(hit.role.id);
        selected.push(hit.role);
      }
    }
    return { roles: selected, warnings };
  }

  // 无显式 @呼号：走场景默认角色，并强制检查 locked 锁
  const defaultRole = roles.find((r) => r.id === defaultRoleId) ?? roles[0];
  if (defaultRole.locked) {
    const unlockedFallback = roles.find((r) => !r.locked);
    if (!unlockedFallback) {
      warnings.push(
        `默认角色 @${defaultRole.handle} 已锁定，且没有其他未锁定角色；请显式使用 @${defaultRole.handle} 触发。`,
      );
      return { roles: [], warnings };
    }
    warnings.push(
      `角色 @${defaultRole.handle} 已锁定（仅允许显式 @呼号 触发），本次已自动改由 @${unlockedFallback.handle} 处理。`,
    );
    return { roles: [unlockedFallback], warnings };
  }

  return { roles: [defaultRole], warnings };
}

interface RunResult {
  status: 'done' | 'error' | 'stopped';
  content: string;
  sessionId?: string;
  tokens?: number;
  contextTokens?: number;
  contextWindow?: number;
  durationMs?: number;
  warning?: string;
  error?: string;
  dispatchText?: string;
  requiresAgyLogin?: boolean;
  /** 只读角色发生工具权限报错时，标记清理旧会话以便下次重试走干净会话 */
  resetSession?: boolean;
  retryReason?: string;
}

/**
 * 从用户消息或上下文中提取明确引用的本地目录，用于跨目录透传 --add-dir。
 */
export function extractReferencedDirs(
  texts: Array<string | undefined>,
  excludeDir: string,
  resolveSymlinks = false,
): string[] {
  const dirs: string[] = [];
  const seen = new Set<string>();
  const normalize = (p: string): string => {
    const abs = path.resolve(p);
    if (!resolveSymlinks) return abs;
    try {
      return fs.realpathSync(abs);
    } catch {
      return abs;
    }
  };
  if (excludeDir) seen.add(normalize(excludeDir));

  const pathRe = /(?:~|\/(?:Users|Applications|Volumes|opt|private|tmp|var))\/[^\s`'"<>()[\]{}，。；：！？]+/g;
  for (const raw of texts) {
    if (!raw) continue;
    for (const match of raw.matchAll(pathRe)) {
      let candidate = match[0].replace(/[.,;:!?)'"`]+$/, '');
      if (candidate.startsWith('~/')) {
        candidate = path.join(os.homedir(), candidate.slice(2));
      }
      try {
        if (!fs.existsSync(candidate)) continue;
        const stat = fs.statSync(candidate);
        const dir = stat.isDirectory() ? candidate : path.dirname(candidate);
        const norm = normalize(dir);
        if (seen.has(norm)) continue;
        seen.add(norm);
        dirs.push(norm);
        if (dirs.length >= 6) return dirs;
      } catch {
        // ignore unreadable candidate
      }
    }
  }
  return dirs;
}

interface RunContext {
  sharedContext?: string;
  sessionId?: string;
  canAutoDispatch?: boolean;
  coderHandle?: string;
  selectedSkills?: SharedSkillEntry[];
  dispatchSkillSlugs?: string[];
  enableEgoBrowser?: boolean;
}

export interface RunRoleCallbacks {
  onLog: (line: string) => void;
  onContent: (content: string) => void;
  onComplete: (result: RunResult) => void;
}

export interface RunRoleOptions {
  sceneId: string;
  messageId: string;
  role: RoleConfig;
  workspacePath: string;
  userPrompt: string;
  /** 本条消息附带的图片/文件附件 */
  attachments?: MessageAttachment[];
  resolveContext: () => RunContext;
  autoDispatched?: boolean;
  reworkRound?: number;
  startBlockReason?: () => string | undefined;
  callbacks: RunRoleCallbacks;
}

interface ActiveRun {
  options: RunRoleOptions;
  start?: () => void;
  finish: (result: RunResult) => void;
  child?: ChildProcess;
  backoff?: AbortController;
  stopped: boolean;
}

const MANUAL_STOP = '（已手动停止执行）';
const STARTUP_RETRY_DELAYS = [1500, 2000];
const AGY_AUTH_ERROR = /\bauthentication (?:is )?(?:required|timed out|expired)\b/i;
const CODEX_RECONNECTING = /\breconnecting(?:\.{3}|…|\s+\d+\s*\/)/i;
const AGY_INVALID_MODEL = /\binvalid model selection\b/i;
const AGY_STARTUP_EOF = /\beligibility check failed[^\n]*\bEOF\b|\bunexpected EOF\b|^\s*EOF\s*$/im;

function startupRetryReason(role: RoleConfig, diagnostics: string): string | undefined {
  if (role.engine === 'codex' && /\b(?:workspace )?routing discovery failed\b/i.test(diagnostics)) {
    return 'Codex 路由发现失败';
  }
  if (role.engine === 'agy' && !AGY_AUTH_ERROR.test(diagnostics)) {
    if (AGY_STARTUP_EOF.test(diagnostics)) {
      return 'AGY 启动连接中断';
    }
    if (
      AGY_INVALID_MODEL.test(diagnostics) &&
      (/\b(?:transient|temporary|failed to (?:fetch|load|list) models)\b/i.test(diagnostics) ||
        DEFAULT_ROLES.some((preset) => preset.engine === 'agy' && preset.model === role.model))
    ) {
      return 'AGY 模型选择暂时失败';
    }
  }
}

/**
 * 统一权限判定：
 * - 显式 readOnly 角色保持只读；
 * - 所有「审查」角色（常规审查 / 严苛审查）始终只读；
 * - AGY 下的 Claude 模型始终只读；
 * - 其余 AGY / Codex 角色均为完全权限。
 */
export function isEffectiveReadOnly(
  role: Pick<RoleConfig, 'id' | 'handle' | 'engine' | 'model' | 'readOnly'>,
): boolean {
  if (role.readOnly) return true;
  if (role.id === 'inspector' || role.id === 'reviewer' || /审查/.test(role.handle || '')) {
    return true;
  }
  if (role.engine === 'agy' && /claude/i.test(role.model || '')) {
    return true;
  }
  return false;
}

function buildEffectivePrompt(
  role: RoleConfig,
  userPrompt: string,
  hasExistingSession: boolean,
  workspacePath: string,
  sharedContext?: string,
  attachments?: MessageAttachment[],
  context: RunContext = {},
): string {
  const effectiveReadOnly = isEffectiveReadOnly(role);
  const parts: string[] = [];
  if (!hasExistingSession && role.systemPrompt.trim()) {
    parts.push(`[角色设定: @${role.handle} (${role.title})]\n${role.systemPrompt.trim()}`);
  }
  if (hasExistingSession && (role.id === 'director' || role.id === 'coder')) {
    parts.push(`[当前角色] @${role.handle}（${role.title}）`);
  }
  if (!hasExistingSession && !effectiveReadOnly) {
    parts.push(
      `[默认输出工作区] 当前场次绑定目录为：${workspacePath}。除用户明确指定其他路径外，所有需要保存的输出文件、文档、代码和图片默认直接保存在该工作区内。`,
    );
  }
  if (role.id === 'director') {
    const instructions = getDirectorDispatchInstructions(context.coderHandle);
    if (hasExistingSession || !role.systemPrompt.includes(instructions)) {
      parts.push(instructions);
    }
    parts.push(context.canAutoDispatch
      ? '[导演自动派单协议] 本轮已开启。'
      : '[导演自动派单协议] 本轮已关闭。请直接回复，需要协作时提醒用户手动 @，本轮不要输出派单行。');
    if (context.canAutoDispatch && context.dispatchSkillSlugs?.length) {
      parts.push(`如需随单挂载共享技能，在呼号后、任务冒号前加 [技能: slug1, slug2]，每位员工最多 3 个。可选 slug：${context.dispatchSkillSlugs.join('、')}`);
    }
  }
  if (effectiveReadOnly) {
    parts.push(
      role.engine === 'agy'
        ? `[只读任务] 当前工作区为：${workspacePath}。只用内置只读文件工具（读取文件、列目录、搜索文本）获取证据；不要调用终端命令，也不要用 && 串联命令，否则会被权限拦截。禁止创建、修改、删除文件。若某个文件确实读不到，直接说明没读到哪个文件及原因，不要推测它的内容或风险；最后只交付已核实的结果。`
        : `[只读任务] 当前工作区为：${workspacePath}。用文件读取、rg、git --no-optional-locks diff 等只读操作获取证据。禁止创建、修改、删除文件，以及运行会写缓存或生成产物的安装、构建、测试和格式化命令。如果某项检查受限，改用可用的只读方式继续；若确实读不到，直接说明没读到哪个文件，不要推测其内容或风险；最后只交付已核实的结果。`,
    );
  }
  const skillSection = buildSkillPromptSection(
    effectiveReadOnly && role.skillPath && isEgoBrowserSkill(role.skillPath) ? undefined : role.skillPath,
    effectiveReadOnly
      ? context.selectedSkills?.filter((skill) => skill.slug !== 'ego-browser' && !isEgoBrowserSkill(skill.path))
      : context.selectedSkills,
  );
  if (skillSection) parts.push(skillSection);
  if (context.enableEgoBrowser && !effectiveReadOnly) {
    const egoSection = buildEgoBrowserPromptSection(detectEgoBrowser());
    if (egoSection) parts.push(egoSection);
  }
  if (sharedContext && sharedContext.trim()) {
    parts.push(sharedContext.trim());
  }
  const imageAttachments = (attachments ?? []).filter(
    (a) => a.kind === 'image' && a.path && fs.existsSync(a.path),
  );
  const fileAttachments = (attachments ?? []).filter(
    (a) => a.kind === 'file' && a.path && fs.existsSync(a.path),
  );
  if (imageAttachments.length > 0) {
    const imgLines = imageAttachments.map((img) => `- ${img.path} (${img.name})`).join('\n');
    if (role.engine === 'agy') {
      parts.push(
        `[用户附带图片，请务必使用 read_file 工具直接读取查看以下本地图片文件后再回答]\n${imgLines}`,
      );
    } else {
      parts.push(`[用户已通过 --image 附带以下本地图片]\n${imgLines}`);
    }
  }
  if (fileAttachments.length > 0) {
    const fileLines = fileAttachments.map((f) => `- ${f.path} (${f.name})`).join('\n');
    parts.push(`[用户附带参考文件]\n${fileLines}`);
  }
  parts.push(userPrompt.trim());
  return parts.join('\n\n');
}

function extractTextFromContentField(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    return value
      .map((item) => {
        if (typeof item === 'string') return item;
        if (item && typeof item === 'object') {
          const obj = item as Record<string, unknown>;
          if (typeof obj.text === 'string') return obj.text;
          if (typeof obj.content === 'string') return obj.content;
        }
        return '';
      })
      .filter(Boolean)
      .join('\n');
  }
  return '';
}

function extractTokens(obj: Record<string, unknown>): number | undefined {
  const usage = (obj.usage ??
    (obj.result && typeof obj.result === 'object'
      ? (obj.result as Record<string, unknown>).usage
      : undefined)) as Record<string, unknown> | undefined;
  if (!usage || typeof usage !== 'object') return undefined;

  if (typeof usage.total_tokens === 'number' && usage.total_tokens > 0) {
    return usage.total_tokens;
  }
  const input = typeof usage.input_tokens === 'number' ? usage.input_tokens : 0;
  const output = typeof usage.output_tokens === 'number' ? usage.output_tokens : 0;
  if (input + output > 0) {
    return input + output;
  }
  return undefined;
}

function extractSessionId(obj: Record<string, unknown>): string | undefined {
  const nestedResult =
    obj.result && typeof obj.result === 'object'
      ? (obj.result as Record<string, unknown>)
      : undefined;
  const nestedStep =
    obj.step_update && typeof obj.step_update === 'object'
      ? (obj.step_update as Record<string, unknown>)
      : undefined;
  const candidates = [
    obj.thread_id,
    obj.session_id,
    obj.sessionId,
    obj.conversation_id,
    obj.conversationId,
    nestedResult?.conversation_id,
    nestedStep?.conversation_id,
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim().length > 0) {
      return c.trim();
    }
  }
  return undefined;
}

export function parseCodexModelSpec(rawModel: string): {
  model: string;
  reasoningEffort?: string;
} {
  const trimmed = rawModel.trim();
  if (!trimmed) return { model: '' };
  const match = trimmed.match(/^(.+?):(minimal|low|medium|high|xhigh|max|ultra)$/i);
  if (match) {
    return {
      model: match[1].trim(),
      reasoningEffort: match[2].toLowerCase(),
    };
  }
  return { model: trimmed };
}

export class EngineRunner {
  private activeRuns = new Map<string, ActiveRun>();

  private runsForRole(sceneId: string, roleId: string): ActiveRun[] {
    return [...this.activeRuns.values()].filter(
      ({ options }) => options.sceneId === sceneId && options.role.id === roleId,
    );
  }

  isSceneBusy(sceneId: string): boolean {
    return [...this.activeRuns.values()].some(({ options }) => options.sceneId === sceneId);
  }

  isRoleBusy(sceneId: string, roleId: string): boolean {
    return this.runsForRole(sceneId, roleId).length > 0;
  }

  startRun(options: RunRoleOptions): void {
    const { sceneId, messageId, role, callbacks } = options;
    const busy = this.isRoleBusy(sceneId, role.id);
    const run: ActiveRun = {
      options,
      stopped: false,
      finish: (result) => {
        try {
          callbacks.onComplete(result);
        } finally {
          this.activeRuns.delete(messageId);
          if (!run.start) {
            // Completion persists the session before the next queued run reads it.
            this.runsForRole(sceneId, role.id).find((next) => !next.stopped)?.start?.();
          }
        }
      },
      start: () => {
        run.start = undefined;
        void this.execute(run);
      },
    };
    this.activeRuns.set(messageId, run);
    if (busy) {
      callbacks.onLog('[排队] 等待该角色完成上一条任务');
    } else {
      run.start?.();
    }
  }

  private async execute(run: ActiveRun): Promise<void> {
    const { options } = run;
    const startedAt = Date.now();
    let result: RunResult;
    try {
      const context = options.resolveContext();
      for (let attempt = 0; ; attempt += 1) {
        result = await new Promise<RunResult>((resolve, reject) => {
          this.launch(options, context, run, startedAt, resolve).catch(reject);
        });
        const delay = STARTUP_RETRY_DELAYS[attempt];
        if (run.stopped || !result.retryReason || delay === undefined) break;
        options.callbacks.onLog(
          `[自动重试] ${result.retryReason}，${delay / 1000} 秒后重试（${attempt + 1}/${STARTUP_RETRY_DELAYS.length}）`,
        );
        run.backoff = new AbortController();
        try {
          await wait(delay, undefined, { signal: run.backoff.signal });
        } finally {
          run.backoff = undefined;
        }
      }
      if (run.stopped && result.status !== 'stopped') {
        result = { status: 'stopped', content: MANUAL_STOP, durationMs: Date.now() - startedAt };
      }
    } catch (error) {
      const detail = `启动 ${options.role.engine} 失败：${error instanceof Error ? error.message : String(error)}`;
      result = run.stopped
        ? { status: 'stopped', content: MANUAL_STOP, durationMs: Date.now() - startedAt }
        : { status: 'error', content: detail, error: detail, durationMs: Date.now() - startedAt };
    }
    run.finish(result);
  }

  private async launch(
    options: RunRoleOptions,
    context: RunContext,
    run: ActiveRun,
    startedAt: number,
    finish: RunRoleCallbacks['onComplete'],
  ): Promise<void> {
    const {
      role,
      workspacePath,
      userPrompt,
      attachments,
      startBlockReason,
      callbacks,
    } = options;
    const { sharedContext, sessionId, canAutoDispatch } = context;
    const binPath = await resolveEnginePath(role.engine);
    const blockReason = run.stopped ? MANUAL_STOP : startBlockReason?.();
    if (blockReason) {
      finish({
        status: 'stopped',
        content: blockReason,
        durationMs: Date.now() - startedAt,
      });
      return;
    }
    if (!binPath) {
      const errMsg = `未找到 ${role.engine} CLI 可执行文件，请确认已正确安装。`;
      callbacks.onLog(`[错误] ${errMsg}`);
      finish({
        status: 'error',
        content: `执行失败：${errMsg}`,
        durationMs: Date.now() - startedAt,
        error: errMsg,
      });
      return;
    }

    const rawCwd = fs.existsSync(workspacePath) ? workspacePath : os.homedir();
    let effectiveCwd = rawCwd;
    if (role.engine === 'codex') {
      try {
        effectiveCwd = fs.realpathSync(rawCwd);
      } catch {
        effectiveCwd = rawCwd;
      }
    }
    const validImagePaths = (attachments ?? [])
      .filter((a) => a.kind === 'image' && a.path && fs.existsSync(a.path))
      .map((a) => a.path);
    const attachmentDirs = Array.from(
      new Set(
        (attachments ?? [])
          .filter((a) => a.path && fs.existsSync(a.path))
          .map((a) => path.dirname(a.path)),
      ),
    );
    const referencedDirs = extractReferencedDirs(
      [userPrompt, sharedContext],
      effectiveCwd,
      role.engine === 'codex',
    );
    const extraDirs = Array.from(new Set([...attachmentDirs, ...referencedDirs]));
    const prompt = buildEffectivePrompt(
      role,
      userPrompt,
      Boolean(sessionId),
      effectiveCwd,
      sharedContext,
      attachments,
      context,
    );

    const effectiveReadOnly = isEffectiveReadOnly(role);

    let args: string[];
    if (role.engine === 'codex') {
      const { model: codexModel, reasoningEffort } = parseCodexModelSpec(role.model);
      if (sessionId) {
        args = ['exec', 'resume', '--json', '--skip-git-repo-check'];
        if (codexModel) {
          args.push('-m', codexModel);
        }
        if (reasoningEffort) {
          args.push('-c', `model_reasoning_effort="${reasoningEffort}"`);
        }
        args.push(
          '-c',
          effectiveReadOnly ? 'sandbox_mode="read-only"' : 'sandbox_mode="danger-full-access"',
        );
        for (const imgPath of validImagePaths) {
          args.push('-i', imgPath);
        }
        // 使用 `--` 终止选项解析，防止 `-i <FILE>...` 吞掉位置参数或 prompt 以 `-` 开头被误判为选项
        args.push('--', sessionId, prompt);
      } else {
        args = [
          'exec',
          '--json',
          '--skip-git-repo-check',
          '-C',
          effectiveCwd,
          '-s',
          effectiveReadOnly ? 'read-only' : 'danger-full-access',
        ];
        if (codexModel) {
          args.push('-m', codexModel);
        }
        if (reasoningEffort) {
          args.push('-c', `model_reasoning_effort="${reasoningEffort}"`);
        }
        for (const dir of extraDirs) {
          args.push('--add-dir', dir);
        }
        for (const imgPath of validImagePaths) {
          args.push('-i', imgPath);
        }
        // 使用 `--` 终止选项解析，防止 `-i <FILE>...` 吞掉 prompt 导致 Codex 报 No prompt provided via stdin
        args.push('--', prompt);
      }
    } else {
      // agy CLI: --print takes the prompt as its flag value (--print=<prompt>)
      args = ['--output-format', 'stream-json'];
      if (sessionId) {
        args.push('--conversation', sessionId);
      }
      if (role.model) {
        args.push('--model', role.model);
      }
      for (const dir of extraDirs) {
        args.push('--add-dir', dir);
      }
      if (effectiveReadOnly) {
        // 保留 plan + sandbox 只读护栏，同时在非交互模式下放行只读工具审批，避免弹窗卡死直接拒掉
        args.push('--mode', 'plan', '--sandbox', '--dangerously-skip-permissions');
      } else {
        args.push('--dangerously-skip-permissions');
      }
      args.push(`--print=${prompt}`);
    }

    let logModelDesc = role.model || '默认模型';
    if (role.engine === 'codex') {
      const parsedSpec = parseCodexModelSpec(role.model);
      if (parsedSpec.model) {
        logModelDesc = parsedSpec.reasoningEffort
          ? `${parsedSpec.model} | effort=${parsedSpec.reasoningEffort}`
          : parsedSpec.model;
      }
    }

    callbacks.onLog(
      `[启动] ${role.engine} (${logModelDesc})${effectiveReadOnly ? ' [只读]' : ''}${
        sessionId ? ` [复用会话 ${sessionId.slice(0, 8)}]` : ''
      } @ ${effectiveCwd}`,
    );

    const child = spawn(binPath, args, {
      cwd: effectiveCwd,
      env: buildChildEnv(),
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    run.child = child;

    let detectedSessionId = sessionId;
    let totalTokens: number | undefined;
    let finalContent = '';
    let toolErrorCount = 0;
    let toolStarted = false;
    let providerFailed = false;
    let spawnError: string | undefined;
    let agyAgentReply: string | undefined;
    let completedCodexReply: string | undefined;
    let dispatchText: string | undefined;
    const plainStdoutLines: string[] = [];
    const stderrLines: string[] = [];
    let stdoutBuffer = '';
    let stderrBuffer = '';

    const handleStdoutLine = (rawLine: string) => {
      const line = rawLine.trim();
      if (!line) return;

      if (line.startsWith('{') && line.endsWith('}')) {
        try {
          const obj = JSON.parse(line) as Record<string, unknown>;
          const sid = extractSessionId(obj);
          if (sid) detectedSessionId = sid;

          const tokens = extractTokens(obj);
          if (typeof tokens === 'number') totalTokens = tokens;

          const evType = typeof obj.type === 'string' ? obj.type : '';
          const agyEvent = typeof obj.event === 'string' ? obj.event : '';

          // 0) AGY native stream-json events ("event": "init" | "step_update" | "result" | "error")
          if (agyEvent === 'init') {
            const initObj = obj.init as Record<string, unknown> | undefined;
            const initModel = typeof initObj?.model === 'string' ? initObj.model : '';
            callbacks.onLog(
              `[会话] 已建立 AGY 会话 ${detectedSessionId ?? ''}${initModel ? ` (${initModel})` : ''}`.trim(),
            );
            return;
          }
          if (agyEvent === 'step_update' && obj.step_update && typeof obj.step_update === 'object') {
            const su = obj.step_update as Record<string, unknown>;
            const stepType = typeof su.step_type === 'string' ? su.step_type : '';
            const state = typeof su.state === 'string' ? su.state : '';
            if (stepType === 'agent_response') {
              if (typeof su.text_delta === 'string' && su.text_delta.length > 0) {
                finalContent += su.text_delta;
                callbacks.onContent(finalContent);
              } else if (typeof su.text === 'string' && su.text.length > 0) {
                finalContent = su.text;
                callbacks.onContent(finalContent);
              }
              agyAgentReply = finalContent;
              return;
            }
            if (stepType === 'user_input') {
              return;
            }
            const toolName =
              typeof su.tool_name === 'string'
                ? su.tool_name
                : typeof su.name === 'string'
                  ? su.name
                  : '';
            if (toolName || /tool|command|mcp|file_(?:edit|write)/i.test(stepType)) toolStarted = true;
            if (state.toUpperCase() === 'ERROR' || state.toUpperCase() === 'FAILED') {
              toolErrorCount += 1;
            }
            callbacks.onLog(
              `[步骤] ${stepType || 'step'}${toolName ? `: ${toolName}` : ''}${state ? ` (${state})` : ''}`,
            );
            return;
          }
          if (agyEvent === 'result' && obj.result && typeof obj.result === 'object') {
            const resObj = obj.result as Record<string, unknown>;
            const resStatus = typeof resObj.status === 'string' ? resObj.status : 'DONE';
            const resultFailed = Boolean(resObj.error) || !/^(done|success|succeeded|completed|ok)$/i.test(resStatus);
            const response = typeof resObj.response === 'string' && resObj.response.trim()
              ? resObj.response
              : undefined;
            const diagnosticResponse = resultFailed && response && (
              AGY_AUTH_ERROR.test(response) || AGY_INVALID_MODEL.test(response) || AGY_STARTUP_EOF.test(response)
            );
            if (diagnosticResponse && response) stderrLines.push(response);
            if (response && !diagnosticResponse) {
              finalContent = response;
              callbacks.onContent(finalContent);
            }
            if (resultFailed) providerFailed = true;
            dispatchText = diagnosticResponse ? agyAgentReply : response ?? agyAgentReply;
            if (resObj.error) {
              const errText = typeof resObj.error === 'string' ? resObj.error : JSON.stringify(resObj.error);
              stderrLines.push(errText);
              callbacks.onLog(`[引擎错误] ${errText}`);
            } else {
              callbacks.onLog(`[完成] AGY 返回结果 (${resStatus})`);
            }
            return;
          }
          if (agyEvent === 'error') {
            providerFailed = true;
            const errText =
              typeof obj.error === 'string'
                ? obj.error
                : typeof obj.message === 'string'
                  ? obj.message
                  : line;
            stderrLines.push(errText);
            callbacks.onLog(`[引擎错误] ${errText}`);
            return;
          }

          // 1) Codex JSONL events
          if (evType === 'thread.started') {
            callbacks.onLog(`[会话] 已建立线程 ${detectedSessionId ?? ''}`.trim());
            return;
          }
          if (evType === 'turn.started') {
            callbacks.onLog('[执行] 开始思考与调度...');
            return;
          }
          if (evType === 'turn.completed') {
            dispatchText = completedCodexReply;
            return;
          }
          if (evType === 'item.completed' || evType === 'item.started' || evType === 'item.updated') {
            const item = obj.item as Record<string, unknown> | undefined;
            if (item && typeof item === 'object') {
              const itemType = typeof item.type === 'string' ? item.type : '';
              if (itemType === 'agent_message' || itemType === 'message') {
                const text =
                  typeof item.text === 'string'
                    ? item.text
                    : extractTextFromContentField(item.content);
                if (text) {
                  finalContent = text;
                  if (evType === 'item.completed' && item.phase !== 'commentary') {
                    completedCodexReply = text;
                  }
                  callbacks.onContent(finalContent);
                }
                return;
              }
              if (itemType === 'command_execution') {
                toolStarted = true;
                const cmd = typeof item.command === 'string' ? item.command : '';
                if (evType === 'item.started' && cmd) {
                  callbacks.onLog(`[命令] ${cmd}`);
                } else if (evType === 'item.completed') {
                  const exitCode = item.exit_code ?? '';
                  if (typeof exitCode === 'number' && exitCode !== 0) toolErrorCount += 1;
                  callbacks.onLog(`[命令完成] exit=${exitCode}`);
                }
                return;
              }
              if (itemType === 'reasoning') {
                const text = typeof item.text === 'string' ? item.text : '';
                if (text) {
                  callbacks.onLog(`[思考] ${text.slice(0, 160)}`);
                }
                return;
              }
              if (itemType) {
                if (itemType.includes('tool') || itemType === 'file_change') toolStarted = true;
                callbacks.onLog(`[事件] ${evType}: ${itemType}`);
                return;
              }
            }
          }

          // 2) AGY / Claude-style stream-json events
          if (evType === 'assistant' && obj.message && typeof obj.message === 'object') {
            const msg = obj.message as Record<string, unknown>;
            const text = extractTextFromContentField(msg.content);
            if (text) {
              finalContent = text;
              callbacks.onContent(finalContent);
            }
            return;
          }
          if (evType === 'content_block_delta' && obj.delta && typeof obj.delta === 'object') {
            const delta = obj.delta as Record<string, unknown>;
            if (typeof delta.text === 'string') {
              finalContent += delta.text;
              callbacks.onContent(finalContent);
            }
            return;
          }
          if (evType === 'text' && typeof obj.text === 'string') {
            finalContent += obj.text;
            callbacks.onContent(finalContent);
            return;
          }
          if (evType === 'result') {
            if (typeof obj.result === 'string' && obj.result.trim()) {
              finalContent = obj.result;
              callbacks.onContent(finalContent);
            } else if (typeof obj.text === 'string' && obj.text.trim()) {
              finalContent = obj.text;
              callbacks.onContent(finalContent);
            }
            if (obj.is_error === true || (typeof obj.subtype === 'string' && obj.subtype.startsWith('error'))) {
              providerFailed = true;
            }
            if (typeof obj.result === 'string' && obj.result.trim()) {
              dispatchText = obj.result;
            } else if (typeof obj.text === 'string' && obj.text.trim()) {
              dispatchText = obj.text;
            }
            callbacks.onLog('[完成] 收到最终结果');
            return;
          }
          if (evType === 'error' || evType === 'turn.failed') {
            const errText =
              typeof obj.message === 'string'
                ? obj.message
                : typeof obj.error === 'string'
                  ? obj.error
                  : line;
            const reconnecting = role.engine === 'codex' && evType === 'error' && CODEX_RECONNECTING.test(errText);
            if (!reconnecting) providerFailed = true;
            callbacks.onLog(`[${reconnecting ? '重连' : '引擎错误'}] ${errText}`);
            stderrLines.push(errText);
            return;
          }

          // 3) 通用文本字段兜底
          if (typeof obj.delta === 'string') {
            finalContent += obj.delta;
            callbacks.onContent(finalContent);
            return;
          }
          if (typeof obj.content === 'string' && !evType.includes('tool')) {
            finalContent = obj.content;
            callbacks.onContent(finalContent);
            return;
          }

          // 其余事件记入折叠日志
          const summary = evType ? `[${evType}]` : '[json]';
          callbacks.onLog(`${summary} ${line.slice(0, 200)}`);
          return;
        } catch {
          // fall through to plain text
        }
      }

      callbacks.onLog(line.slice(0, 240));
      if (
        startupRetryReason(role, line) ||
        (role.engine === 'agy' && (AGY_AUTH_ERROR.test(line) || AGY_INVALID_MODEL.test(line) || AGY_STARTUP_EOF.test(line))) ||
        (role.engine === 'codex' && CODEX_RECONNECTING.test(line))
      ) {
        stderrLines.push(line);
        return;
      }
      plainStdoutLines.push(rawLine);
      if (!finalContent) {
        callbacks.onContent(plainStdoutLines.join('\n'));
      }
    };

    child.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
      stdoutBuffer += chunk;
      const lines = stdoutBuffer.split(/\r?\n/);
      stdoutBuffer = lines.pop() ?? '';
      for (const line of lines) {
        handleStdoutLine(line);
      }
    });

    child.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
      stderrBuffer += chunk;
      const lines = stderrBuffer.split(/\r?\n/);
      stderrBuffer = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        stderrLines.push(trimmed);
        callbacks.onLog(`[stderr] ${trimmed.slice(0, 240)}`);
      }
    });

    child.once('error', (err) => {
      if (run.stopped) return;
      spawnError = `启动 ${role.engine} 失败：${err.message}`;
      callbacks.onLog(`[错误] ${spawnError}`);
    });

    child.once('close', (code, signal) => {
      run.child = undefined;
      if (stdoutBuffer.trim()) handleStdoutLine(stdoutBuffer);
      if (stderrBuffer.trim()) {
        stderrLines.push(stderrBuffer.trim());
        callbacks.onLog(`[stderr] ${stderrBuffer.trim().slice(0, 240)}`);
      }

      const durationMs = Date.now() - startedAt;
      const resolvedContent =
        finalContent.trim() || plainStdoutLines.join('\n').trim();

      if (run.stopped) {
        callbacks.onLog('[已停止] 用户手动终止了本次执行');
        finish({
          status: 'stopped',
          content: resolvedContent || MANUAL_STOP,
          sessionId: detectedSessionId,
          tokens: totalTokens,
          durationMs,
        });
        return;
      }

      const diagnostics = stderrLines.join('\n');
      const codexReplyIncomplete = role.engine === 'codex' &&
        (!dispatchText?.trim() || dispatchText.trim() !== resolvedContent);
      const exitedNormally = code === 0 && !signal && !spawnError;
      const requiresAgyLogin = role.engine === 'agy' && AGY_AUTH_ERROR.test(diagnostics) &&
        (!exitedNormally || providerFailed || !dispatchText?.trim());
      if (requiresAgyLogin) {
        const loginHint = 'AGY 需要重新登录。点击下方「网页登录 AGY」拉起浏览器完成登录，登录完成后回到这里点「重试」。';
        callbacks.onLog(`[登录] ${loginHint}`);
        finish({
          status: 'error',
          content: `${resolvedContent ? `${resolvedContent}\n\n` : ''}${loginHint}`,
          durationMs,
          error: loginHint,
          requiresAgyLogin: true,
        });
        return;
      }

      const retryReason = !resolvedContent && !toolStarted && (!exitedNormally || providerFailed || codexReplyIncomplete)
        ? startupRetryReason(role, diagnostics)
        : undefined;
      if (exitedNormally) {
        let warning: string | undefined;
        if (providerFailed) {
          warning = '引擎报告执行异常，回复可能不完整。';
        } else if (codexReplyIncomplete) {
          warning = 'Codex 未返回完整的最终回复，请查看执行记录或点击「重试」。';
        } else if (toolErrorCount > 0 && resolvedContent.length < 180) {
          warning = `执行过程中有 ${toolErrorCount} 次工具调用报错（例如只读沙箱受限），回复可能不完整，建议检查执行记录或点击「重试」。`;
        } else if (!resolvedContent) {
          warning = '引擎正常退出但未返回正文内容，建议展开执行记录排查或点击「重试」。';
        }
        if (warning) callbacks.onLog(`[警告] ${warning}`);
        const failed = role.engine === 'codex' && (providerFailed || codexReplyIncomplete);
        const shouldResetReadOnlySession = effectiveReadOnly && toolErrorCount > 0;
        const codexCtx =
          role.engine === 'codex' && detectedSessionId
            ? readCodexSessionContext(detectedSessionId)
            : null;
        callbacks.onLog(`[结束] 进程正常退出 (exit=0, ${(durationMs / 1000).toFixed(1)}s)`);
        finish({
          status: failed ? 'error' : 'done',
          content: resolvedContent || '（执行完成，未返回文本内容）',
          sessionId: shouldResetReadOnlySession ? undefined : detectedSessionId,
          resetSession: shouldResetReadOnlySession || undefined,
          tokens: totalTokens,
          contextTokens: codexCtx?.usedTokens,
          contextWindow: codexCtx?.windowTokens,
          durationMs,
          warning,
          error: failed ? warning : undefined,
          retryReason,
          dispatchText:
            (canAutoDispatch || role.id === 'inspector' || options.reworkRound) &&
              !warning && toolErrorCount === 0 && dispatchText?.trim() === resolvedContent
              ? dispatchText
              : undefined,
        });
      } else {
        const detail = stderrLines.slice(-6).join('\n');
        const errMsg = spawnError ?? `进程异常退出 (code=${code ?? 'null'}, signal=${signal ?? 'none'})`;
        callbacks.onLog(`[失败] ${errMsg}`);
        finish({
          status: 'error',
          content:
            resolvedContent ||
            `执行失败：${errMsg}${detail ? `\n\n\`\`\`\n${detail}\n\`\`\`` : ''}`,
          sessionId: detectedSessionId,
          tokens: totalTokens,
          durationMs,
          error: errMsg,
          retryReason,
        });
      }
    });
  }

  stopRun(sceneId: string, messageId?: string): boolean {
    return this.stopRuns(
      ({ options }) => options.sceneId === sceneId && (!messageId || options.messageId === messageId),
    );
  }

  cancelQueuedRuns(sceneId: string, onlyAutoDispatched: boolean, reworkOnly = false): boolean {
    return this.stopRuns(
      ({ options, start }) => Boolean(start) && options.sceneId === sceneId &&
        (!onlyAutoDispatched || options.autoDispatched === true) &&
        (!reworkOnly || (options.reworkRound ?? 0) > 0),
      onlyAutoDispatched ? '本条自动派单已取消。' : '工作区已切换，本条排队任务已取消。',
    );
  }

  stopAll(): void {
    this.stopRuns(() => true);
  }

  private stopRuns(matches: (run: ActiveRun) => boolean, content = MANUAL_STOP): boolean {
    const runs = [...this.activeRuns.values()].filter((run) => !run.stopped && matches(run));
    for (const run of runs) run.stopped = true;
    for (const run of runs) {
      if (run.start) run.finish({ status: 'stopped', content });
      if (run.child) this.killProcessTree(run.child);
      run.backoff?.abort();
    }
    return runs.length > 0;
  }

  private killProcessTree(child: ChildProcess): void {
    const pid = child.pid;
    if (!pid) return;
    try {
      // Because detached: true was set, -pid kills the whole process group on POSIX/macOS
      process.kill(-pid, 'SIGTERM');
    } catch {
      try {
        child.kill('SIGTERM');
      } catch {
        // already exited
      }
    }
    setTimeout(() => {
      try {
        process.kill(-pid, 0);
        process.kill(-pid, 'SIGKILL');
      } catch {
        // already terminated
      }
    }, 1500);
  }
}
