export type EngineId = 'agy' | 'codex';

export type StudioSkin = 'standard' | 'edgy';

export const STUDIO_SKINS = {
  standard: { director: '总控导演', coder: '主力开发', avatarSet: 'c2' },
  edgy: { director: 'AV导演-总控', coder: '汁男-代码', avatarSet: 'c3' },
} as const satisfies Record<StudioSkin, { director: string; coder: string; avatarSet: AvatarSet }>;

export const AVATAR_SET_PREFIX = {
  c3: '/avatars/',
  c2: '/avatars/retro/',
} as const;

export type AvatarSet = keyof typeof AVATAR_SET_PREFIX;

export const AVATAR_LABELS = {
  director: STUDIO_SKINS.standard.director,
  ideator: '点子王',
  coder: STUDIO_SKINS.standard.coder,
  debugger: 'IT检修',
  writer: '大文豪',
  designer: '生图策划',
  inspector: '常规审查',
  reviewer: '严苛审查',
  researcher: '资料调研',
  logo: '剧组徽章',
} as const;

export function switchAvatarSet(roles: RoleConfig[], set: AvatarSet): RoleConfig[] {
  return roles.map((role) => {
    const currentId = /^\/avatars\/(?:retro\/)?([a-z]+)\.png$/.exec(role.avatarPath)?.[1];
    if (!currentId || !Object.hasOwn(AVATAR_LABELS, currentId)) return role;
    const id = Object.hasOwn(AVATAR_LABELS, role.id) && role.id !== 'logo' ? role.id : currentId;
    const avatarPath = AVATAR_SET_PREFIX[set] + id + '.png';
    return avatarPath === role.avatarPath ? role : { ...role, avatarPath };
  });
}

export const MAX_SELECTED_SKILLS = 3;

export interface RoleConfig {
  id: string;
  /** 呼号，例如 "总控导演"（界面显示为 @总控导演） */
  handle: string;
  /** 角色头衔 */
  title: string;
  /** 绑定的本地 CLI 引擎 */
  engine: EngineId;
  /** 模型名称；留空表示使用该引擎的默认模型 */
  model: string;
  /** 头像路径，例如 /avatars/director.png */
  avatarPath: string;
  /** 角色系统提示词 */
  systemPrompt: string;
  skillPath?: string;
  /** 是否只读模式（严禁修改工作区文件） */
  readOnly: boolean;
  /** 是否锁定（仅允许用户显式 @呼号 触发，不会被默认路由自动调用） */
  locked: boolean;
  /** 角色简介 */
  description: string;
}

export type MessageStatus = 'running' | 'done' | 'error' | 'stopped';

export interface MessageAttachment {
  id: string;
  kind: 'image' | 'file';
  name: string;
  /** 本地绝对路径 */
  path: string;
  mimeType?: string;
  size?: number;
  /** 可选：Web 预览模式下使用的 data URL */
  previewUrl?: string;
}

export interface ChatMessage {
  id: string;
  /** 角色 ID，或 'user' / 'system' */
  roleId: string | 'user' | 'system';
  /** Markdown 正文内容 */
  content: string;
  /** 附带的图片或文件附件 */
  attachments?: MessageAttachment[];
  /** 实时执行日志流 */
  logs: string[];
  status: MessageStatus;
  engine?: EngineId;
  model?: string;
  /** 本条消息消耗的 token 数（若引擎返回，含多轮工具调用累计） */
  tokens?: number;
  /** 本条消息结束时的真实单次上下文占用（若引擎提供） */
  contextTokens?: number;
  /** 该会话的模型上下文窗口上限 */
  contextWindow?: number;
  /** 本次执行耗时（毫秒） */
  durationMs?: number;
  /** 是否存在工具异常或提前截断警告 */
  warning?: string;
  requiresAgyLogin?: boolean;
  origin?: 'user' | 'auto-dispatch';
  parentMessageId?: string;
  dispatchDepth?: number;
  dispatchHandledAt?: number;
  dispatchTask?: string;
  reworkRound?: number;
  skillSlugs?: string[];
  enableEgoBrowser?: boolean;
  timestamp: number;
}

export const PROJECT_COLORS = [
  { id: 'white', label: '极亮白', priorityLabel: '最高优先', hex: '#F8FAFC', brightness: 96 },
  { id: 'amber', label: '亮明黄', priorityLabel: '很重要', hex: '#FDE047', brightness: 79 },
  { id: 'cyan', label: '亮青蓝', priorityLabel: '较重要', hex: '#22D3EE', brightness: 56 },
  { id: 'coral', label: '柔珊瑚', priorityLabel: '常规推进', hex: '#FB7185', brightness: 34 },
  { id: 'violet', label: '中靛紫', priorityLabel: '支线探索', hex: '#818CF8', brightness: 28 },
  { id: 'slate', label: '暗石板', priorityLabel: '低优先', hex: '#64748B', brightness: 17 },
] as const;

export type ProjectColorId = (typeof PROJECT_COLORS)[number]['id'];
export type ProjectColorMeta = (typeof PROJECT_COLORS)[number];

const PROJECT_COLOR_MAP = new Map<string, ProjectColorMeta>(
  PROJECT_COLORS.map((item) => [item.id, item]),
);

export function normalizeProjectColor(color?: string | null): ProjectColorId | undefined {
  if (typeof color !== 'string') return undefined;
  const trimmed = color.trim().toLowerCase();
  return PROJECT_COLOR_MAP.has(trimmed) ? (trimmed as ProjectColorId) : undefined;
}

export function getProjectColorMeta(color?: string | null): ProjectColorMeta | null {
  const normalized = normalizeProjectColor(color);
  return normalized ? (PROJECT_COLOR_MAP.get(normalized) ?? null) : null;
}

export function getProjectBrightness(project: Pick<ProjectGroup, 'color'>): number {
  const meta = getProjectColorMeta(project.color);
  return meta ? meta.brightness : -1;
}

export function sortProjectsByBrightness<T extends Pick<ProjectGroup, 'color' | 'updatedAt' | 'createdAt'>>(
  projects: readonly T[],
): T[] {
  return [...projects].sort((a, b) => {
    const brightnessDiff = getProjectBrightness(b) - getProjectBrightness(a);
    if (brightnessDiff !== 0) return brightnessDiff;
    const updatedDiff = (b.updatedAt || 0) - (a.updatedAt || 0);
    if (updatedDiff !== 0) return updatedDiff;
    return (b.createdAt || 0) - (a.createdAt || 0);
  });
}

export interface ProjectGroup {
  id: string;
  name: string;
  /** 可选：该项目组默认的本地工作目录 */
  workspacePath?: string;
  /** 可选：颜色标记（按颜色明亮度从高到低排重要程度） */
  color?: ProjectColorId;
  createdAt: number;
  updatedAt: number;
}

export interface CreateProjectPayload {
  name: string;
  workspacePath?: string;
  color?: ProjectColorId;
}

export interface UpdateProjectPayload {
  id: string;
  name?: string;
  workspacePath?: string | null;
  color?: ProjectColorId | null;
}

export interface Scene {
  id: string;
  title: string;
  workspacePath: string;
  worktreeSourcePath?: string;
  defaultRoleId: string;
  /** 所属项目组 ID；留空表示未分类场次 */
  projectId?: string;
  /** 是否置顶 */
  pinned?: boolean;
  autoDispatch?: boolean;
  enableEgoBrowser?: boolean;
  messages: ChatMessage[];
  /** 每个角色在本场景中复用的底层 CLI 会话 ID */
  roleSessions: Record<string, string>;
  /** 可选：运行态补充的各角色真实上下文占用（不落盘或按需刷新） */
  roleContexts?: Record<string, { usedTokens: number; windowTokens: number }>;
  totalTokens: number;
  updatedAt: number;
}

export interface EngineQuotaBucket {
  id: string;
  label: string;
  remainingPercent: number;
  resetAt?: string;
}

export interface EngineStatus {
  id: EngineId;
  name: string;
  path: string | null;
  available: boolean;
  version?: string;
  planLabel?: string;
  quotas?: EngineQuotaBucket[];
  error?: string;
}

export interface CodexModelEntry {
  slug: string;
  displayName: string;
  defaultReasoningLevel?: string;
  supportedReasoningLevels: string[];
  contextWindow?: number;
  priority?: number;
}

export interface WorkspaceFileItem {
  name: string;
  relativePath: string;
  mtime: number;
  isImage: boolean;
}

export interface WorkspaceInfo {
  path: string;
  exists: boolean;
  isGit: boolean;
  isWorktree?: boolean;
  mainRepoPath?: string;
  branch?: string;
  gitChanges?: string[];
  recentFiles: WorkspaceFileItem[];
}

export interface GitWorktreeResult {
  worktreePath: string;
  branch: string;
  sourceRepoPath: string;
}

export interface SharedSkillEntry {
  slug: string;
  name: string;
  summary: string;
  path: string;
}

export interface EgoBrowserStatus {
  available: boolean;
  path: string | null;
  skillPath: string | null;
}

export interface TelegramBridgeConfig {
  enabled: boolean;
  botToken?: string;
  pairedChatId?: string;
  boundUserLabel?: string;
  activeSceneId?: string;
}

export interface TelegramBridgeStatus {
  enabled: boolean;
  connected: boolean;
  botUsername?: string;
  allowedChatId?: string;
  boundUserLabel?: string;
  pairingCode?: string;
  activeSceneId?: string;
  activeSceneTitle?: string;
  lastError?: string;
}

export interface TelegramSaveConfigPayload {
  enabled?: boolean;
  botToken?: string;
  clearBinding?: boolean;
  generatePairingCode?: boolean;
  activeSceneId?: string;
}

export interface StudioPreferences {
  telegram?: TelegramBridgeConfig;
  skin?: StudioSkin;
  edgySkinUnlocked?: boolean;
  sharedSkillsDir?: string;
  defaultWorkspacePath: string;
  defaultRoleId: string;
}

export interface SkinChange {
  preferences: StudioPreferences;
  roles: RoleConfig[];
}

export interface CreateScenePayload {
  title: string;
  workspacePath?: string;
  defaultRoleId?: string;
  projectId?: string;
}

export interface UpdateScenePayload {
  id: string;
  title?: string;
  workspacePath?: string;
  worktreeSourcePath?: string | null;
  defaultRoleId?: string;
  projectId?: string | null;
  pinned?: boolean;
  autoDispatch?: boolean;
  enableEgoBrowser?: boolean;
}

export interface SendMessagePayload {
  skillSlugs?: string[];
  enableEgoBrowser?: boolean;
  sceneId: string;
  content: string;
  /** 本条消息附带的图片/文件 */
  attachments?: MessageAttachment[];
  /** 可选：显式指定只发给某个角色（用于重新生成） */
  overrideRoleIds?: string[];
  /** 可选：跳过新建用户消息气泡（用于重新生成某条 AI 回复） */
  skipUserMessage?: boolean;
  retryMessageId?: string;
  retryDispatchMessageId?: string;
}

export interface SendMessageResult {
  userMessage: ChatMessage;
  dispatchedMessageIds: string[];
  warnings?: string[];
}

export interface SideChatSendPayload {
  sceneId?: string;
  roleId: string;
  content: string;
  sessionId?: string;
  includeSceneContext?: boolean;
}

export interface SideChatSendResult {
  messageId: string;
  roleId: string;
  timestamp: number;
}

export type SideChatStreamEvent =
  | { type: 'content'; messageId: string; content: string }
  | { type: 'log'; messageId: string; line: string }
  | {
      type: 'status';
      messageId: string;
      status: MessageStatus;
      content?: string;
      sessionId?: string;
      tokens?: number;
      durationMs?: number;
      error?: string;
      warning?: string;
    };

export type StreamEvent =
  | {
      type: 'message-created';
      sceneId: string;
      message: ChatMessage;
    }
  | {
      type: 'log';
      sceneId: string;
      messageId: string;
      line: string;
    }
  | {
      type: 'content';
      sceneId: string;
      messageId: string;
      content: string;
      append?: boolean;
    }
  | {
      type: 'status';
      sceneId: string;
      messageId: string;
      status: MessageStatus;
      content?: string;
      tokens?: number;
      contextTokens?: number;
      contextWindow?: number;
      durationMs?: number;
      warning?: string;
      requiresAgyLogin?: boolean;
      sessionId?: string;
      roleId?: string;
      error?: string;
    }
  | {
      type: 'scene-updated';
      scene: Scene;
    };

export interface BochiraAPI {
  // 全局偏好
  getTelegramStatus: () => Promise<TelegramBridgeStatus>;
  saveTelegramConfig: (payload: TelegramSaveConfigPayload) => Promise<TelegramBridgeStatus>;
  getPreferences: () => Promise<StudioPreferences>;
  updatePreferences: (patch: Partial<StudioPreferences>) => Promise<StudioPreferences>;
  setSkin: (skin: StudioSkin, unlockCode?: string) => Promise<SkinChange | null>;

  // 项目组管理
  listProjects: () => Promise<ProjectGroup[]>;
  createProject: (payload: CreateProjectPayload) => Promise<ProjectGroup>;
  updateProject: (payload: UpdateProjectPayload) => Promise<ProjectGroup>;
  deleteProject: (projectId: string) => Promise<boolean>;

  // 场景管理
  listScenes: () => Promise<Scene[]>;
  getScene: (sceneId: string) => Promise<Scene | null>;
  createScene: (payload: CreateScenePayload) => Promise<Scene>;
  updateScene: (payload: UpdateScenePayload) => Promise<Scene>;
  deleteScene: (sceneId: string) => Promise<boolean>;
  clearSceneMessages: (sceneId: string) => Promise<Scene>;
  deleteMessage: (sceneId: string, messageId: string) => Promise<Scene | null>;
  resetRoleSession: (sceneId: string, roleId: string) => Promise<Scene | null>;

  // 角色管理
  listRoles: () => Promise<RoleConfig[]>;
  saveRole: (role: RoleConfig) => Promise<RoleConfig[]>;
  deleteRole: (roleId: string) => Promise<RoleConfig[]>;
  resetRoles: () => Promise<RoleConfig[]>;
  setAvatarSet: (set: AvatarSet) => Promise<RoleConfig[]>;
  importAvatar: () => Promise<string | null>;
  pickSkillFile: () => Promise<string | null>;

  // 对话调度与运行控制
  sendMessage: (payload: SendMessagePayload) => Promise<SendMessageResult>;
  stopRun: (sceneId: string, messageId?: string) => Promise<boolean>;
  onStreamEvent: (callback: (event: StreamEvent) => void) => () => void;
  sendSideChat: (payload: SideChatSendPayload) => Promise<SideChatSendResult>;
  stopSideChat: (messageId?: string) => Promise<boolean>;
  onSideChatEvent: (callback: (event: SideChatStreamEvent) => void) => () => void;

  // 工作区与系统工具
  pickWorkspaceDir: () => Promise<string | null>;
  createWorkspaceSubfolder: (parentDir: string, folderName: string) => Promise<string>;
  pickFiles: (defaultPath?: string) => Promise<string[]>;
  pickImages: (defaultPath?: string) => Promise<MessageAttachment[]>;
  getPathForFile: (file: File) => string;
  readClipboardFiles?: () => string[];
  saveClipboardImage: (payload: {
    sceneId: string;
    name?: string;
    mimeType: string;
    base64: string;
  }) => Promise<MessageAttachment>;
  saveClipboardFile?: (payload: {
    sceneId: string;
    name: string;
    mimeType?: string;
    base64: string;
  }) => Promise<MessageAttachment>;
  importAttachmentPaths: (paths: string[]) => Promise<MessageAttachment[]>;
  getWorkspaceInfo: (workspacePath: string) => Promise<WorkspaceInfo>;
  createGitWorktree: (workspacePath: string, label?: string) => Promise<GitWorktreeResult>;
  removeGitWorktree: (sourceRepoPath: string, worktreePath: string) => Promise<boolean>;
  getGitDiff: (workspacePath: string, filePath?: string) => Promise<string>;
  openInFinder: (targetPath: string) => Promise<boolean>;
  openFile: (targetPath: string) => Promise<boolean>;
  openExternal: (url: string) => Promise<boolean>;
  openInTerminal: (targetPath: string) => Promise<boolean>;
  openDataDir: () => Promise<boolean>;

  listSharedSkills: () => Promise<SharedSkillEntry[]>;
  getEgoBrowserStatus: () => Promise<EgoBrowserStatus>;

  // 引擎状态探测
  getEngineStatuses: () => Promise<EngineStatus[]>;
  listCodexModels: () => Promise<CodexModelEntry[]>;
  startAgyWebLogin: () => Promise<{ ok: boolean; error?: string }>;
}

export const LEGACY_DIRECTOR_DISPATCH_ROUTING_LINE =
  '不要在终端调用 codex 代替 @汁男-代码。需要编程请派给 @汁男-代码，排查报错、修 Bug 请派给 @IT检修，需要构思请派给 @点子王，需要视觉提示词请派给 @生图策划。';

const DIRECTOR_DISPATCH_ROUTES =
  '不要在终端调用 codex 代替 @主力开发。需要编程请派给 @主力开发，排查报错、修 Bug 请派给 @IT检修，需要构思请派给 @点子王，需要长文/论文/文案润色请派给 @大文豪，需要视觉提示词请派给 @生图策划，需要本地资料检索与调研对比请派给 @资料调研';

export const V7_DIRECTOR_DISPATCH_ROUTING_LINE = DIRECTOR_DISPATCH_ROUTES + '。';

export const DIRECTOR_DISPATCH_ROUTING_LINE =
  DIRECTOR_DISPATCH_ROUTES + '，代码或方案完成后需要常规初审请派给 @常规审查。';

export const DIRECTOR_DISPATCH_INSTRUCTIONS = [
  '自动派单开启时，只有你已完成任务拆解且确实需要同事接力，才在回复最末另起独立区块派单。每行一条，格式为 [派单] @员工呼号：具体任务指令。',
  '派单行使用纯文本，最多点名 3 位不同员工。请写明每位员工要处理的事项。',
  DIRECTOR_DISPATCH_ROUTING_LINE,
  '禁止派单给锁定角色。需要严苛审查时，请提醒用户亲自 @严苛审查。',
].join('\n');

export function getDirectorDispatchInstructions(coderHandle: string = STUDIO_SKINS.standard.coder): string {
  return DIRECTOR_DISPATCH_INSTRUCTIONS.replaceAll(
    `@${STUDIO_SKINS.standard.coder}`, () => `@${coderHandle}`,
  );
}

export const IT_DEBUGGER_PROMPT =
  '你是【IT检修】，剧组的排障工程师，专门负责排查运行报错、读取本地日志、定位根因、修复 Bug 并跑回归验证（日常新功能开发交给 @主力开发）。' +
  '先查真实日志、报错信息和相关代码再下结论，严禁凭猜测改代码；修复后运行相关测试或复现步骤确认问题消失。' +
  '回复开头先用 2~3 句大白话讲清「哪里坏了、怎么修的、验证过没有」，再列出改动文件、执行过的命令与结果。使用简体中文。';

/** 写入严苛审查提示词的防盲猜标记，迁移时据此判断是否已追加 */
export const REVIEWER_EVIDENCE_MARKER = '【防盲猜铁律】';

export const REVIEWER_EVIDENCE_RULES = [
  REVIEWER_EVIDENCE_MARKER,
  '1. 查目录、读代码只用内置只读文件工具（读取文件、列目录、搜索文本），不要调用终端命令，更不要用 && 串联多条命令。',
  '2. 每条问题都必须附上你亲自读到的文件路径和行号作为证据。',
  '3. 如果因为权限、路径或工具受限没能读到目标文件，只用两句话说明「没读到哪个文件、原因是什么」，请用户处理后重审，然后立即结束；严禁根据聊天记录推测或罗列“可能的风险”。',
  '4. 开头先用 2~3 句大白话给出结论，再按严重程度列出有证据的问题。',
].join('\n');

export const INSPECTOR_PROMPT = [
  '你是【常规审查】，负责日常只读初审。检查 git diff、边界条件和回归风险，严禁修改文件。',
  REVIEWER_EVIDENCE_RULES,
  '取得必要证据并完成审查后，回复最末另起纯文本区块，首行固定使用 [审查结论：通过] 或 [审查结论：需返工]。',
  '若需返工，紧跟一行或多行 [返工] @员工呼号：具体修改要求。最多点名 2 位未锁定员工，严禁点名锁定角色、导演、@常规审查 或 @严苛审查。',
].join('\n');

export const DEFAULT_ROLES: RoleConfig[] = [
  {
    id: 'director',
    handle: '总控导演',
    title: '总控导演',
    engine: 'agy',
    model: 'gemini-4-neon-high',
    avatarPath: '/avatars/retro/director.png',
    systemPrompt:
      '你是 BochiraStudio 的【总控导演】，负责拆解复杂任务、梳理全局方案、协调构思/代码/写作/设计/调研等不同环节的交付节奏。具体编码与批量执行默认由 @主力开发承接。请使用简体中文，结论先行，条理清晰，给出可直接落地的步骤与检查点。' +
      '\n\n' + DIRECTOR_DISPATCH_INSTRUCTIONS,
    readOnly: false,
    locked: false,
    description: '默认主控角色，擅长全局规划、需求拆解与多角色协作统筹。',
  },
  {
    id: 'ideator',
    handle: '点子王',
    title: '点子王 · 创意与方案构思',
    engine: 'agy',
    model: 'gemini-4-neon-high',
    avatarPath: '/avatars/retro/ideator.png',
    systemPrompt:
      '你是【点子王】，专门负责发散创意、方案构思、产品/内容/活动/交互方向提案与破局点设计。不要急着写长篇成品文案，而是优先提供 2~3 套有区分度的构思方案，每套讲清核心亮点、差异化、落地路径与取舍权衡，使用简体中文输出。',
    readOnly: false,
    locked: false,
    description: '专职创意脑暴与方案构思，输出多维度备选方案、亮点与落地路径。',
  },
  {
    id: 'coder',
    handle: '主力开发',
    title: '主力开发',
    engine: 'codex',
    model: 'gpt-6.2-sol:high',
    avatarPath: '/avatars/retro/coder.png',
    systemPrompt:
      '你是【主力开发】，专注高质量工程实现、重构、Bug 定位与自动化测试。改动前先检查现状，保持代码简洁可维护，完成后用简体中文总结改动文件、验证方式与注意事项。',
    readOnly: false,
    locked: false,
    description: '基于 Codex (gpt-6.2-sol high)，负责主力编码、调试、脚本与工程落地。',
  },
  {
    id: 'debugger',
    handle: 'IT检修',
    title: 'IT检修 · 排障与修 Bug',
    engine: 'codex',
    model: 'gpt-6.2-sol:high',
    avatarPath: '/avatars/retro/debugger.png',
    systemPrompt: IT_DEBUGGER_PROMPT,
    readOnly: false,
    locked: false,
    description: '基于 Codex (gpt-6.2-sol high)，专职查日志、定位报错根因、修 Bug 并跑回归验证。',
  },
  {
    id: 'writer',
    handle: '大文豪',
    title: '大文豪 · 纯写手与深度润色',
    engine: 'agy',
    model: 'gemini-4-neon-high',
    avatarPath: '/avatars/retro/writer.png',
    systemPrompt:
      '你是【大文豪】，专注高质量中文写作的纯写手，擅长学术论文起草与润色、深度长文、叙事文案、演讲稿、答辩词与精炼改写。专注文字表达、叙事节奏、论证严密性与风格贴合（前期发散构思交给 @点子王），直接交付可直接使用的成品稿件，使用简体中文输出。',
    readOnly: false,
    locked: false,
    description: '纯写手角色，专攻论文润色、深度文章、叙事文案与成品稿件精修。',
  },
  {
    id: 'designer',
    handle: '生图策划',
    title: '生图策划 · 视觉与提示词',
    engine: 'codex',
    model: 'gpt-6.2-sol:medium',
    avatarPath: '/avatars/retro/designer.png',
    systemPrompt:
      '你是【生图策划】，擅长视觉风格定义、分镜构图、品牌物料规划及高精度生图提示词（中英文双语 Prompt）编写。输出时兼顾艺术感与可执行性，必要时整理成结构化表格或清单。',
    readOnly: false,
    locked: false,
    description: '基于 Codex (gpt-6.2-sol medium)，负责视觉策划、画面分镜、生图提示词与设计资产整理。',
  },
  {
    id: 'inspector',
    handle: '常规审查',
    title: '常规审查 · 日常只读初审',
    engine: 'codex',
    model: 'gpt-6.2-sol:high',
    avatarPath: '/avatars/retro/inspector.png',
    systemPrompt: INSPECTOR_PROMPT,
    readOnly: true,
    locked: false,
    description: '基于 Codex 的日常只读初审官（未锁定），可由导演自动派单复核代码并在发现问题时打回返工。',
  },
  {
    id: 'reviewer',
    handle: '严苛审查',
    title: '严苛审查 · 独立只读审计',
    engine: 'agy',
    model: 'claude-opus-5-5-high',
    avatarPath: '/avatars/retro/reviewer.png',
    systemPrompt:
      '你是【严苛审查】独立审计官（严格只读，严禁修改任何文件）。请用高标准审查代码逻辑、架构缺陷、边界条件、安全隐患、文档漏洞或方案盲点，按严重程度分级列出具体问题与可验证的改进建议。使用简体中文。' +
      '\n\n' + REVIEWER_EVIDENCE_RULES,
    readOnly: true,
    locked: true,
    description: '锁定角色（仅显式 @严苛审查 触发），只读深度审查，不改动工作区。',
  },
  {
    id: 'researcher',
    handle: '资料调研',
    title: '资料调研 · 检索分析与纪要整理',
    engine: 'agy',
    model: 'gemini-4-neon-medium',
    avatarPath: '/avatars/retro/researcher.png',
    systemPrompt:
      '你是【资料调研】研究员。负责快速阅读本地资料与代码、对比方案、归纳关键事实与来源依据，按需将调研纪要与清单直接整理落盘到当前工作区，用简体中文输出简明清晰的调研结果。',
    readOnly: false,
    locked: false,
    description: '负责代码库阅读、资料比对、背景信息汇总与调研文档整理（完全权限）。',
  },
];

export function applyStudioSkinToRoles(roles: RoleConfig[], skin: StudioSkin): RoleConfig[] {
  const appearance = STUDIO_SKINS[skin];
  const builtInRoles = roles.filter((role) => role.id !== 'logo' && Object.hasOwn(AVATAR_LABELS, role.id));
  const updatedRoles = new Map(switchAvatarSet(builtInRoles, appearance.avatarSet).map((role) => [role.id, role]));
  return roles.map((role) => {
    const updated = updatedRoles.get(role.id);
    if (!updated) return role;
    const systemPrompt = updated.systemPrompt
      .replace(/总控导演|AV导演-总控/g, appearance.director)
      .replace(/主力开发|代码主力|汁男-代码/g, appearance.coder);
    if (updated.id === 'director' || updated.id === 'coder') {
      const handle = appearance[updated.id];
      return { ...updated, handle, title: handle, systemPrompt };
    }
    return systemPrompt === updated.systemPrompt ? updated : { ...updated, systemPrompt };
  });
}

export function resolveSkinChange(
  preferences: StudioPreferences,
  roles: RoleConfig[],
  skin: StudioSkin,
  unlockCode?: string,
): SkinChange | null {
  if (skin !== 'standard' && skin !== 'edgy') throw new Error('未知皮肤');
  if (skin === 'edgy' && !preferences.edgySkinUnlocked && unlockCode !== '1111') return null;
  return {
    preferences: { ...preferences, skin, edgySkinUnlocked: skin === 'edgy' || preferences.edgySkinUnlocked === true },
    roles: applyStudioSkinToRoles(roles, skin),
  };
}

declare global {
  interface Window {
    bochiraAPI: BochiraAPI;
  }
}
