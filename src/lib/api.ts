import {
  DEFAULT_ROLES,
  applyStudioSkinToRoles,
  resolveSkinChange,
  normalizeProjectColor,
  sortProjectsByBrightness,
  switchAvatarSet,
  type BochiraAPI,
  type ChatMessage,
  type CodexModelEntry,
  type CreateProjectPayload,
  type CreateScenePayload,
  type EngineStatus,
  type GitWorktreeResult,
  type ProjectGroup,
  type RoleConfig,
  type Scene,
  type SendMessagePayload,
  type SendMessageResult,
  type SideChatStreamEvent,
  type StreamEvent,
  type StudioPreferences,
  type UpdateProjectPayload,
  type UpdateScenePayload,
  type WorkspaceInfo,
} from '../../shared/types';
import { DEFAULT_CODEX_MODELS } from './presets';

export const isMockMode = typeof window === 'undefined' || !window.bochiraAPI;

const MOCK_WORKSPACE_PATH = '~/workspace';
const MOCK_PROJECT_PATH = `${MOCK_WORKSPACE_PATH}/demo`;

export const DEFAULT_PREVIEW_PREFERENCES: StudioPreferences = {
  skin: 'standard',
  edgySkinUnlocked: false,
  defaultWorkspacePath: MOCK_WORKSPACE_PATH,
  defaultRoleId: 'director',
};

function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function createMockAPI(): BochiraAPI {
  const worktrees = new Map<string, GitWorktreeResult>();
  const findWorktree = (workspacePath: string) => [...worktrees.values()].find(({ worktreePath }) =>
    workspacePath === worktreePath || workspacePath.startsWith(`${worktreePath}/`),
  );
  let roles: RoleConfig[] = DEFAULT_ROLES.map((r) => ({ ...r }));
  let preferences: StudioPreferences = { ...DEFAULT_PREVIEW_PREFERENCES };
  const listeners = new Set<(event: StreamEvent) => void>();
  const activeTimers = new Map<string, ReturnType<typeof setTimeout>[]>();
  const sideChatListeners = new Set<(event: SideChatStreamEvent) => void>();
  const sideChatTimers = new Map<string, ReturnType<typeof setTimeout>[]>();
  const emitSideChat = (event: SideChatStreamEvent) => sideChatListeners.forEach((listener) => listener(event));

  const now = Date.now();

  let projects: ProjectGroup[] = [
    {
      id: 'proj_bochira',
      name: 'BochiraStudio',
      workspacePath: MOCK_PROJECT_PATH,
      createdAt: now - 1000 * 60 * 60,
      updatedAt: now - 1000 * 60 * 3,
    },
  ];

  let scenes: Scene[] = [
    {
      id: 'scene_studio_dev',
      title: 'BochiraStudio 双引擎联调',
      workspacePath: MOCK_PROJECT_PATH,
      defaultRoleId: 'director',
      projectId: 'proj_bochira',
      roleSessions: {
        director: 'agy-sess-8f3a19',
        coder: 'codex-thr-4c92e1',
      },
      totalTokens: 14820,
      updatedAt: now - 1000 * 60 * 3,
      messages: [
        {
          id: 'msg_init_1',
          roleId: 'user',
          content: '@总控导演 先梳理下当前双引擎联调的验证清单，确认哪些环节需要 @主力开发 补齐。',
          logs: [],
          status: 'done',
          timestamp: now - 1000 * 60 * 8,
        },
        {
          id: 'msg_init_2',
          roleId: 'director',
          content:
            '### 联调验证清单\n\n已核对当前工作区结构，建议按以下三步推进：\n\n1. **进程通信验证**：确认 `electron/preload.ts` 暴露的 `window.bochiraAPI` 与 `shared/types.ts` 完全对齐。\n2. **只读与锁定隔离**：`@严苛审查` 默认启用只读与手动 `@` 锁定，防止日常派单误消耗高阶模型额度。\n3. **前端实时流展示**：每条回复内置可折叠执行日志抽屉，方便随时排查 CLI 子进程输出。\n\n> 如需直接改代码，输入 `@主力开发` 即可派单；需要独立审计时请手动输入 `@严苛审查`。',
          logs: [
            '[agy] spawn: agy --model gemini-4-neon-high --session agy-sess-8f3a19',
            `[agy] cwd: ${MOCK_PROJECT_PATH}`,
            '[agy] reading shared/types.ts ... ok',
            '[agy] completed in 2.4s (tokens: 4,210)',
          ],
          status: 'done',
          engine: 'agy',
          model: 'gemini-4-neon-high',
          tokens: 4210,
          timestamp: now - 1000 * 60 * 7,
        },
        {
          id: 'msg_init_3',
          roleId: 'coder',
          content:
            '已接手联调检查。`electron/engines.ts` 已支持 `agy` 与 `codex` 双路流式输出及进程树中断（`喊卡停止`）：\n\n```ts\n// 只读角色会自动附加沙箱只读约束\nif (role.readOnly) {\n  args.push("--sandbox", "read-only");\n}\n```\n\n接下来可以直接点击下方 `@角色` 胶囊派单测试，或点击右上角切换工作目录。',
          logs: [
            `[codex] spawn: codex exec --json --cd ${MOCK_PROJECT_PATH}`,
            '[codex] session resumed: codex-thr-4c92e1',
            '[codex] inspected electron/engines.ts (312 lines)',
            '[codex] exit code 0 (tokens: 10,610)',
          ],
          status: 'done',
          engine: 'codex',
          model: '',
          tokens: 10610,
          timestamp: now - 1000 * 60 * 3,
        },
      ],
    },
    {
      id: 'scene_thesis',
      title: '示例场次 · 接口联调与测试',
      workspacePath: `${MOCK_WORKSPACE_PATH}/research-demo`,
      defaultRoleId: 'writer',
      roleSessions: {
        writer: 'agy-sess-21bd04',
      },
      totalTokens: 6340,
      updatedAt: now - 1000 * 60 * 42,
      messages: [
        {
          id: 'msg_thesis_1',
          roleId: 'writer',
          content:
            '当前已挂载论文课题目录。你可以直接让我润色章节、整理对照表格，或者 `@生图策划` 输出论文架构图提示词，完成后再手动 `@严苛审查` 做逻辑盲点核查。',
          logs: [
            '[agy] session initialized: agy-sess-21bd04',
            '[agy] scanned 4 markdown drafts and 2 figures',
          ],
          status: 'done',
          engine: 'agy',
          model: 'gemini-4-neon-high',
          tokens: 6340,
          timestamp: now - 1000 * 60 * 42,
        },
      ],
    },
  ];

  function emit(event: StreamEvent) {
    listeners.forEach((cb) => cb(event));
  }

  function cloneScene(s: Scene): Scene {
    return {
      ...s,
      roleSessions: { ...s.roleSessions },
      messages: s.messages.map((m) => ({ ...m, logs: [...m.logs] })),
    };
  }

  function clearTimersFor(sceneId: string) {
    const list = activeTimers.get(sceneId);
    if (list) {
      list.forEach((t) => clearTimeout(t));
      activeTimers.delete(sceneId);
    }
  }

  function refreshDefaultRole() {
    const unlocked = roles.filter((role) => !role.locked);
    if (unlocked.some((role) => role.id === preferences.defaultRoleId)) return;
    preferences.defaultRoleId = (
      unlocked.find((role) => role.id === 'director') ??
      unlocked.find((role) => role.id === 'coder') ??
      unlocked[0] ??
      roles[0]
    ).id;
  }

  return {
    async getTelegramStatus() {
      return { enabled: false, connected: false };
    },

    async saveTelegramConfig() {
      return { enabled: false, connected: false };
    },

    async getPreferences() {
      return { ...preferences };
    },

    async updatePreferences(patch) {
      const next = { ...preferences };
      if (patch.defaultWorkspacePath !== undefined) {
        const workspacePath = patch.defaultWorkspacePath.trim();
        if (!workspacePath) throw new Error('默认输出工作区不能为空');
        next.defaultWorkspacePath = workspacePath;
      }
      if (patch.defaultRoleId !== undefined) {
        const role = roles.find((item) => item.id === patch.defaultRoleId && !item.locked);
        if (!role) throw new Error('请选择未锁定的默认干活角色');
        next.defaultRoleId = role.id;
      }
      if (patch.sharedSkillsDir !== undefined) {
        const dir = patch.sharedSkillsDir.trim();
        if (dir) next.sharedSkillsDir = dir;
        else delete next.sharedSkillsDir;
      }
      preferences = next;
      return { ...preferences };
    },

    async setSkin(skin, unlockCode) {
      const change = resolveSkinChange(preferences, roles, skin, unlockCode);
      if (!change) return null;
      preferences = change.preferences;
      roles = change.roles;
      return { preferences: { ...preferences }, roles: structuredClone(roles) };
    },

    async listProjects() {
      return sortProjectsByBrightness(projects.map((p) => ({ ...p })));
    },

    async createProject(payload: CreateProjectPayload) {
      const name = payload.name.trim();
      if (!name) throw new Error('项目组名称不能为空');
      const nowTs = Date.now();
      const color = normalizeProjectColor(payload.color);
      const created: ProjectGroup = {
        id: uid('proj'),
        name,
        ...(payload.workspacePath?.trim() ? { workspacePath: payload.workspacePath.trim() } : {}),
        ...(color ? { color } : {}),
        createdAt: nowTs,
        updatedAt: nowTs,
      };
      projects = sortProjectsByBrightness([created, ...projects]);
      return { ...created };
    },

    async updateProject(payload: UpdateProjectPayload) {
      const idx = projects.findIndex((p) => p.id === payload.id);
      if (idx === -1) throw new Error('未找到指定项目组');
      const current = projects[idx];
      const next: ProjectGroup = {
        ...current,
        name: payload.name !== undefined ? payload.name.trim() || current.name : current.name,
        updatedAt: Date.now(),
      };
      if (payload.workspacePath === null || payload.workspacePath === '') {
        delete next.workspacePath;
      } else if (typeof payload.workspacePath === 'string' && payload.workspacePath.trim()) {
        next.workspacePath = payload.workspacePath.trim();
      }
      if (payload.color === null || payload.color === ('' as unknown)) {
        delete next.color;
      } else if (payload.color !== undefined) {
        const normalized = normalizeProjectColor(payload.color);
        if (normalized) {
          next.color = normalized;
        } else {
          delete next.color;
        }
      }
      projects[idx] = next;
      projects = sortProjectsByBrightness(projects);
      return { ...next };
    },

    async deleteProject(projectId: string) {
      const before = projects.length;
      projects = projects.filter((p) => p.id !== projectId);
      if (projects.length === before) return false;
      scenes = scenes.map((s) => {
        if (s.projectId !== projectId) return s;
        const { projectId: _drop, ...rest } = s;
        return rest;
      });
      return true;
    },

    async listScenes() {
      return scenes
        .slice()
        .sort((a, b) => {
          const pinDiff = (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0);
          if (pinDiff !== 0) return pinDiff;
          return b.updatedAt - a.updatedAt;
        })
        .map(cloneScene);
    },

    async getScene(sceneId: string) {
      const found = scenes.find((s) => s.id === sceneId);
      return found ? cloneScene(found) : null;
    },

    async createScene(payload: CreateScenePayload) {
      const targetProject = payload.projectId
        ? projects.find((p) => p.id === payload.projectId)
        : undefined;
      if (payload.projectId && !targetProject) throw new Error('未找到指定项目组');
      const created: Scene = {
        id: uid('scene'),
        title: payload.title.trim() || '新建剧组场次',
        workspacePath:
          payload.workspacePath?.trim() || targetProject?.workspacePath || preferences.defaultWorkspacePath,
        defaultRoleId:
          roles.find((role) => role.id === payload.defaultRoleId && !role.locked)?.id ??
          preferences.defaultRoleId,
        ...(targetProject ? { projectId: targetProject.id } : {}),
        autoDispatch: true,
        messages: [],
        roleSessions: {},
        totalTokens: 0,
        updatedAt: Date.now(),
      };
      scenes = [created, ...scenes];
      emit({ type: 'scene-updated', scene: cloneScene(created) });
      return cloneScene(created);
    },

    async updateScene(payload: UpdateScenePayload) {
      const idx = scenes.findIndex((s) => s.id === payload.id);
      if (idx === -1) throw new Error('未找到指定场次');
      const current = scenes[idx];
      let nextProjectId = current.projectId;
      if (payload.projectId === null || payload.projectId === '') {
        nextProjectId = undefined;
      } else if (typeof payload.projectId === 'string') {
        if (!projects.some((p) => p.id === payload.projectId)) {
          throw new Error('未找到指定项目组');
        }
        nextProjectId = payload.projectId;
      }
      const updated: Scene = {
        ...current,
        title: payload.title !== undefined ? payload.title : current.title,
        workspacePath:
          payload.workspacePath !== undefined ? payload.workspacePath : current.workspacePath,
        defaultRoleId:
          payload.defaultRoleId !== undefined ? payload.defaultRoleId : current.defaultRoleId,
        pinned: payload.pinned !== undefined ? payload.pinned : current.pinned,
        autoDispatch: payload.autoDispatch ?? current.autoDispatch,
        enableEgoBrowser: payload.enableEgoBrowser ?? current.enableEgoBrowser,
        updatedAt:
          payload.title !== undefined ||
          payload.workspacePath !== undefined ||
          payload.worktreeSourcePath !== undefined ||
          payload.defaultRoleId !== undefined ||
          payload.pinned !== undefined ||
          payload.autoDispatch !== undefined ||
          payload.enableEgoBrowser !== undefined
            ? Date.now()
            : current.updatedAt,
      };
      if (payload.worktreeSourcePath !== undefined) {
        const sourcePath = payload.worktreeSourcePath?.trim();
        if (sourcePath) updated.worktreeSourcePath = sourcePath;
        else delete updated.worktreeSourcePath;
      }
      if (nextProjectId) {
        updated.projectId = nextProjectId;
      } else {
        delete updated.projectId;
      }
      scenes[idx] = updated;
      emit({ type: 'scene-updated', scene: cloneScene(updated) });
      return cloneScene(updated);
    },

    async deleteScene(sceneId: string) {
      clearTimersFor(sceneId);
      scenes = scenes.filter((s) => s.id !== sceneId);
      return true;
    },

    async clearSceneMessages(sceneId: string) {
      clearTimersFor(sceneId);
      const idx = scenes.findIndex((s) => s.id === sceneId);
      if (idx === -1) throw new Error('未找到指定场次');
      scenes[idx] = {
        ...scenes[idx],
        messages: [],
        roleSessions: {},
        totalTokens: 0,
        updatedAt: Date.now(),
      };
      emit({ type: 'scene-updated', scene: cloneScene(scenes[idx]) });
      return cloneScene(scenes[idx]);
    },

    async deleteMessage(sceneId: string, messageId: string) {
      const idx = scenes.findIndex((s) => s.id === sceneId);
      if (idx === -1) return null;
      scenes[idx].messages = scenes[idx].messages.filter((m) => m.id !== messageId);
      scenes[idx].totalTokens = scenes[idx].messages.reduce((sum, m) => sum + (m.tokens ?? 0), 0);
      scenes[idx].updatedAt = Date.now();
      emit({ type: 'scene-updated', scene: cloneScene(scenes[idx]) });
      return cloneScene(scenes[idx]);
    },

    async resetRoleSession(sceneId: string, roleId: string) {
      const idx = scenes.findIndex((s) => s.id === sceneId);
      if (idx === -1) return null;
      delete scenes[idx].roleSessions[roleId];
      scenes[idx].updatedAt = Date.now();
      emit({ type: 'scene-updated', scene: cloneScene(scenes[idx]) });
      return cloneScene(scenes[idx]);
    },

    async listRoles() {
      return roles.map((r) => ({ ...r }));
    },

    async saveRole(role: RoleConfig) {
      const idx = roles.findIndex((r) => r.id === role.id);
      if (idx >= 0) {
        roles[idx] = { ...role };
      } else {
        roles = [...roles, { ...role }];
      }
      refreshDefaultRole();
      return roles.map((r) => ({ ...r }));
    },

    async deleteRole(roleId: string) {
      if (roles.length > 1) {
        roles = roles.filter((r) => r.id !== roleId);
        refreshDefaultRole();
      }
      return roles.map((r) => ({ ...r }));
    },

    async resetRoles() {
      roles = applyStudioSkinToRoles(structuredClone(DEFAULT_ROLES), preferences.skin ?? 'standard');
      refreshDefaultRole();
      return roles.map((r) => ({ ...r }));
    },

    async setAvatarSet(set) {
      roles = switchAvatarSet(roles, set);
      return roles.map((role) => ({ ...role }));
    },

    async importAvatar() {
      throw new Error('请在桌面端上传本地头像');
    },

    async sendMessage(payload: SendMessagePayload): Promise<SendMessageResult> {
      const scene = scenes.find((s) => s.id === payload.sceneId);
      if (!scene) throw new Error('场次不存在');

      const userMessage: ChatMessage = {
        id: uid('msg'),
        roleId: 'user',
        content: payload.content,
        attachments: payload.attachments?.length ? payload.attachments : undefined,
        logs: [],
        status: 'done',
        timestamp: Date.now(),
      };
      if (!payload.skipUserMessage) {
        scene.messages.push(userMessage);
        scene.updatedAt = Date.now();
        emit({ type: 'message-created', sceneId: scene.id, message: { ...userMessage } });
      }

      // Parse explicit @mentions or overrideRoleIds
      const mentionedRoles: RoleConfig[] = [];
      if (payload.overrideRoleIds && payload.overrideRoleIds.length > 0) {
        for (const rid of payload.overrideRoleIds) {
          const r = roles.find((item) => item.id === rid);
          if (r) mentionedRoles.push(r);
        }
      } else {
        for (const role of roles) {
          if (payload.content.includes(`@${role.handle}`)) {
            mentionedRoles.push(role);
          }
        }
      }

      const warnings: string[] = [];
      let targets: RoleConfig[] = mentionedRoles;
      if (targets.length === 0) {
        const def = roles.find((r) => r.id === scene.defaultRoleId && !r.locked);
        if (def) {
          targets = [def];
        } else {
          const fallback = roles.find((r) => !r.locked);
          if (fallback) {
            targets = [fallback];
            warnings.push(`默认主控已锁定或不存在，已自动回退到 @${fallback.handle}`);
          }
        }
      }

      const dispatchedMessageIds: string[] = [];
      const timers: ReturnType<typeof setTimeout>[] = activeTimers.get(scene.id) || [];

      targets.forEach((role, index) => {
        const assistantMsg: ChatMessage = {
          id: uid('msg'),
          roleId: role.id,
          content: '',
          logs: [`[${role.engine}] 正在唤起 @${role.handle} (${role.model || '默认模型'})...`],
          status: 'running',
          engine: role.engine,
          model: role.model,
          timestamp: Date.now() + index,
        };
        scene.messages.push(assistantMsg);
        dispatchedMessageIds.push(assistantMsg.id);
        emit({ type: 'message-created', sceneId: scene.id, message: { ...assistantMsg } });

        const delayBase = 450 + index * 350;
        const t1 = setTimeout(() => {
          const logLine = `[${role.engine}] cwd=${scene.workspacePath} | readOnly=${role.readOnly}`;
          assistantMsg.logs.push(logLine);
          emit({ type: 'log', sceneId: scene.id, messageId: assistantMsg.id, line: logLine });
        }, delayBase);

        const t2 = setTimeout(() => {
          const reply = `**@${role.handle}（预览模式响应）**\n\n已收到指令：\n> ${payload.content}\n\n- 引擎：\`${role.engine}\` / 模型：\`${role.model || '默认'}\`\n- 模式：${role.readOnly ? '只读安全模式（严禁修改文件）' : '读写协作模式'}\n- 当前工作目录：\`${scene.workspacePath}\``;
          assistantMsg.content = reply;
          const sid = scene.roleSessions[role.id] || `${role.engine}-mock-${role.id.slice(0, 4)}`;
          scene.roleSessions[role.id] = sid;
          const addedTokens = 860 + Math.floor(Math.random() * 600);
          assistantMsg.tokens = addedTokens;
          assistantMsg.status = 'done';
          scene.totalTokens += addedTokens;
          scene.updatedAt = Date.now();
          const doneLog = `[${role.engine}] done (session=${sid}, tokens=${addedTokens})`;
          assistantMsg.logs.push(doneLog);
          emit({ type: 'log', sceneId: scene.id, messageId: assistantMsg.id, line: doneLog });
          emit({
            type: 'status',
            sceneId: scene.id,
            messageId: assistantMsg.id,
            status: 'done',
            content: reply,
            tokens: addedTokens,
            sessionId: sid,
            roleId: role.id,
          });
          emit({ type: 'scene-updated', scene: cloneScene(scene) });
        }, delayBase + 750);

        timers.push(t1, t2);
      });

      activeTimers.set(scene.id, timers);
      return { userMessage, dispatchedMessageIds, warnings };
    },

    async stopRun(sceneId: string, messageId?: string) {
      clearTimersFor(sceneId);
      const scene = scenes.find((s) => s.id === sceneId);
      if (!scene) return false;
      for (const msg of scene.messages) {
        if (msg.status === 'running' && (!messageId || msg.id === messageId)) {
          msg.status = 'stopped';
          msg.logs.push('[system] 用户点击「喊卡停止」，已终止任务。');
          emit({
            type: 'status',
            sceneId,
            messageId: msg.id,
            status: 'stopped',
          });
        }
      }
      emit({ type: 'scene-updated', scene: cloneScene(scene) });
      return true;
    },

    onStreamEvent(callback: (event: StreamEvent) => void) {
      listeners.add(callback);
      return () => {
        listeners.delete(callback);
      };
    },

    async sendSideChat(payload) {
      const content = payload.content.trim();
      if (!content) throw new Error('请输入临时侧聊问题。');
      const role = roles.find(({ id, locked }) => id === payload.roleId && !locked);
      if (!role) throw new Error('请选择未锁定的角色。');
      const messageId = uid('sidechat');
      const timestamp = Date.now();
      const sessionId = payload.sessionId ?? uid('sidechat_session');
      const resumed = payload.sessionId ? '继续回答' : '收到你的临时问题';
      const opening = `### @${role.handle}\n\n${resumed}：${content}`;
      const reply = `${opening}\n\n这条回复来自本地预览。`;
      sideChatTimers.set(messageId, [
        setTimeout(() => emitSideChat({ type: 'log', messageId, line: '[预览] 开始模拟侧聊回复' }), 100),
        setTimeout(() => emitSideChat({ type: 'content', messageId, content: opening }), 300),
        setTimeout(() => {
          sideChatTimers.delete(messageId);
          emitSideChat({ type: 'status', messageId, status: 'done', content: reply, sessionId, durationMs: 850 });
        }, 850),
      ]);
      return { messageId, roleId: role.id, timestamp };
    },

    async stopSideChat(messageId) {
      let stopped = false;
      for (const [id, timers] of sideChatTimers) {
        if (messageId !== undefined && id !== messageId) continue;
        timers.forEach((timer) => clearTimeout(timer));
        sideChatTimers.delete(id);
        stopped = true;
        emitSideChat({ type: 'status', messageId: id, status: 'stopped' });
      }
      return stopped;
    },

    onSideChatEvent(callback) {
      sideChatListeners.add(callback);
      return () => { sideChatListeners.delete(callback); };
    },

    async pickWorkspaceDir() {
      const input = window.prompt('预览模式：请输入目标工作目录路径', preferences.defaultWorkspacePath);
      return input && input.trim() ? input.trim() : null;
    },

    async createWorkspaceSubfolder(parentDir: string, folderName: string) {
      const cleaned = folderName.replace(/[\\/:*?"<>|]/g, '-').trim() || '新建子目录';
      const base = (parentDir || preferences.defaultWorkspacePath).replace(/\/+$/, '');
      return `${base}/${cleaned}`;
    },

    async pickFiles() {
      const input = window.prompt('预览模式：请输入要引用的文件路径（多个用逗号分隔）', '');
      if (!input || !input.trim()) return [];
      return input
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    },

    async pickImages() {
      return [];
    },

    getPathForFile() {
      return '';
    },

    readClipboardFiles() {
      return [];
    },

    async saveClipboardFile(payload) {
      const isImage = Boolean(payload.mimeType?.startsWith('image/'));
      return {
        id: uid('att'),
        kind: isImage ? ('image' as const) : ('file' as const),
        name: payload.name || `file-${Date.now()}`,
        path: `/mock/attachments/${payload.name || 'file'}`,
        mimeType: payload.mimeType,
        previewUrl: isImage ? payload.base64 : undefined,
      };
    },

    async saveClipboardImage(payload) {
      return {
        id: uid('att'),
        kind: 'image' as const,
        name: payload.name || `clipboard-${Date.now()}.png`,
        path: `/tmp/${payload.name || 'clipboard.png'}`,
        mimeType: payload.mimeType,
        previewUrl: payload.base64.startsWith('data:')
          ? payload.base64
          : `data:${payload.mimeType};base64,${payload.base64}`,
      };
    },

    async importAttachmentPaths(paths) {
      return paths.map((p) => ({
        id: uid('att'),
        kind: /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/i.test(p) ? ('image' as const) : ('file' as const),
        name: p.split('/').pop() || p,
        path: p,
      }));
    },

    async getGitDiff(_workspacePath: string, filePath?: string) {
      return `diff --git a/${filePath || 'src/App.tsx'} b/${filePath || 'src/App.tsx'}\n--- a/${filePath || 'src/App.tsx'}\n+++ b/${filePath || 'src/App.tsx'}\n@@ -1,3 +1,5 @@\n+// 预览模式示例 Diff`;
    },

    async getWorkspaceInfo(workspacePath: string): Promise<WorkspaceInfo> {
      const worktree = findWorktree(workspacePath);
      if (worktree) {
        return {
          path: workspacePath,
          exists: true,
          isGit: true,
          isWorktree: true,
          mainRepoPath: worktree.sourceRepoPath,
          branch: worktree.branch,
          gitChanges: [],
          recentFiles: [],
        };
      }
      if (workspacePath.includes('/.bochira-worktrees/')) {
        return { path: workspacePath, exists: false, isGit: false, recentFiles: [] };
      }
      const isCodeRepo = workspacePath.includes('bochira-studio');
      if (isCodeRepo) {
        return {
          path: workspacePath,
          exists: true,
          isGit: true,
          branch: 'main',
          gitChanges: [
            'M  src/App.tsx',
            'M  src/components/MainStage.tsx',
            'A  public/avatars/director.png',
            'M  electron/engines.ts',
          ],
          recentFiles: [
            { name: 'App.tsx', relativePath: 'src/App.tsx', mtime: Date.now() - 60_000, isImage: false },
            { name: 'director.png', relativePath: 'public/avatars/director.png', mtime: Date.now() - 180_000, isImage: true },
          ],
        };
      }
      return {
        path: workspacePath,
        exists: true,
        isGit: false,
        recentFiles: [
          { name: 'design_spec_v2.md', relativePath: 'docs/design_spec_v2.md', mtime: Date.now() - 120_000, isImage: false },
          { name: '系统架构图_黑白线稿.png', relativePath: 'figures/系统架构图_黑白线稿.png', mtime: Date.now() - 480_000, isImage: true },
          { name: '实验对比数据表.xlsx', relativePath: 'data/实验对比数据表.xlsx', mtime: Date.now() - 960_000, isImage: false },
          { name: 'ui_preview.png', relativePath: 'figures/ui_preview.png', mtime: Date.now() - 1_800_000, isImage: true },
        ],
      };
    },

    async createGitWorktree(workspacePath: string, label?: string) {
      const existing = findWorktree(workspacePath);
      if (!existing && (!workspacePath.includes('bochira-studio') || workspacePath.includes('/.bochira-worktrees/'))) {
        throw new Error('工作区不在有效的 Git 仓库中。');
      }
      const sourceRepoPath = existing?.sourceRepoPath ?? workspacePath.replace(/\/+$/, '');
      const separator = sourceRepoPath.lastIndexOf('/');
      const safeLabel = label?.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '') || 'worktree';
      const suffix = `${safeLabel}-${Math.floor(Math.random() * 0x1000000).toString(16).padStart(6, '0')}`;
      const worktreePath = `${sourceRepoPath.slice(0, separator)}/.bochira-worktrees/${sourceRepoPath.slice(separator + 1)}-${suffix}`;
      const worktree = { worktreePath, branch: `bochira/${suffix}`, sourceRepoPath };
      worktrees.set(worktreePath, worktree);
      return worktree;
    },

    async removeGitWorktree(sourceRepoPath: string, worktreePath: string) {
      const worktree = findWorktree(worktreePath);
      if (worktree?.sourceRepoPath !== sourceRepoPath) {
        throw new Error('找不到属于该仓库的 Git 工作树，无法移除。');
      }
      return worktrees.delete(worktree.worktreePath);
    },

    async openInFinder() {
      return true;
    },

    async openFile() {
      return true;
    },

    async openExternal(url: string) {
      window.open(url, '_blank', 'noreferrer');
      return true;
    },

    async openInTerminal() {
      return true;
    },

    async openDataDir() {
      return true;
    },

    async pickSkillFile() {
      return null;
    },

    async listSharedSkills() {
      return [];
    },

    async getEgoBrowserStatus() {
      return { available: false, path: null, skillPath: null };
    },

    async getEngineStatuses(): Promise<EngineStatus[]> {
      return [
        {
          id: 'agy',
          name: 'Antigravity CLI (agy)',
          path: '~/.local/bin/agy',
          available: true,
          version: '1.5.17',
        },
        {
          id: 'codex',
          name: 'Codex CLI (codex)',
          path: '~/.local/bin/codex',
          available: true,
          version: 'codex-cli 0.172.0',
        },
      ];
    },

    async listCodexModels(): Promise<CodexModelEntry[]> {
      return DEFAULT_CODEX_MODELS.map((m) => ({
        ...m,
        supportedReasoningLevels: [...m.supportedReasoningLevels],
      }));
    },

    async startAgyWebLogin(): Promise<{ ok: boolean; error?: string }> {
      return { ok: true };
    },
  };
}

export const api: BochiraAPI =
  typeof window !== 'undefined' && window.bochiraAPI ? window.bochiraAPI : createMockAPI();
