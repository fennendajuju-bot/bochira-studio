import fs from 'fs';
import path from 'path';
import os from 'os';
import crypto from 'crypto';
import {
  AVATAR_SET_PREFIX,
  AvatarSet,
  ChatMessage,
  CreateProjectPayload,
  CreateScenePayload,
  DEFAULT_ROLES,
  DIRECTOR_DISPATCH_ROUTING_LINE,
  LEGACY_DIRECTOR_DISPATCH_ROUTING_LINE,
  ProjectGroup,
  REVIEWER_EVIDENCE_MARKER,
  REVIEWER_EVIDENCE_RULES,
  RoleConfig,
  Scene,
  SkinChange,
  StudioPreferences,
  StudioSkin,
  TelegramBridgeConfig,
  UpdateProjectPayload,
  UpdateScenePayload,
  V7_DIRECTOR_DISPATCH_ROUTING_LINE,
  STUDIO_SKINS,
  applyStudioSkinToRoles,
  normalizeProjectColor,
  resolveSkinChange,
  sortProjectsByBrightness,
  switchAvatarSet,
} from '../shared/types';

interface PersistedData {
  version: number;
  roles: RoleConfig[];
  projects: ProjectGroup[];
  scenes: Scene[];
  preferences: StudioPreferences;
}

const CURRENT_DATA_VERSION = 9;

const LEGACY_V7_ROUTING_LINE = V7_DIRECTOR_DISPATCH_ROUTING_LINE.replaceAll(
  STUDIO_SKINS.standard.coder, STUDIO_SKINS.edgy.coder,
);

export function migrateRolesToV8(existingRoles: RoleConfig[]): RoleConfig[] {
  const roles = existingRoles.map((role) => {
    if (role.id !== 'director') return role;
    const systemPrompt = role.systemPrompt.replaceAll(
      V7_DIRECTOR_DISPATCH_ROUTING_LINE, DIRECTOR_DISPATCH_ROUTING_LINE,
    ).replaceAll(LEGACY_V7_ROUTING_LINE, DIRECTOR_DISPATCH_ROUTING_LINE);
    return systemPrompt === role.systemPrompt ? role : { ...role, systemPrompt };
  });
  if (roles.some((role) => role.id === 'inspector' || role.handle === '常规审查')) return roles;
  const inspector = DEFAULT_ROLES.find((role) => role.id === 'inspector');
  if (inspector) {
    const reviewerIndex = roles.findIndex((role) => role.id === 'reviewer');
    const useRetro = roles.some((role) => role.avatarPath.startsWith('/avatars/retro/'));
    roles.splice(reviewerIndex < 0 ? roles.length : reviewerIndex, 0, {
      ...inspector,
      avatarPath: useRetro ? inspector.avatarPath : '/avatars/inspector.png',
    });
  }
  return roles;
}

/**
 * v7：把 @大文豪 和 @资料调研 补齐到导演默认派单路由指引中，
 * 只精准替换旧版路由行，不覆盖用户其他自定义提示词。
 */
export function migrateRolesToV7(existingRoles: RoleConfig[]): RoleConfig[] {
  return existingRoles.map((role) => {
    if (role.id !== 'director') return role;
    if (role.systemPrompt.includes('@大文豪') && role.systemPrompt.includes('@资料调研')) {
      return role;
    }
    if (role.systemPrompt.includes(LEGACY_DIRECTOR_DISPATCH_ROUTING_LINE)) {
      return {
        ...role,
        systemPrompt: role.systemPrompt.replace(
          LEGACY_DIRECTOR_DISPATCH_ROUTING_LINE,
          DIRECTOR_DISPATCH_ROUTING_LINE,
        ),
      };
    }
    const olderLine =
      '不要在终端调用 codex 代替 @汁男-代码。需要编程请派给 @汁男-代码，需要构思请派给 @点子王，需要视觉提示词请派给 @生图策划。';
    if (role.systemPrompt.includes(olderLine)) {
      return {
        ...role,
        systemPrompt: role.systemPrompt.replace(olderLine, DIRECTOR_DISPATCH_ROUTING_LINE),
      };
    }
    return role;
  });
}

/**
 * v6：增量加入 @IT检修，并给 @严苛审查 追加防盲猜铁律。
 * 不覆盖用户已改过的呼号、头像、模型；头像跟随当前套系（c3 / c2 复古）。
 */
export function migrateRolesToV6(existingRoles: RoleConfig[]): RoleConfig[] {
  let roles = existingRoles.map((role) => {
    if (role.id !== 'reviewer' || role.systemPrompt.includes(REVIEWER_EVIDENCE_MARKER)) return role;
    return { ...role, systemPrompt: `${role.systemPrompt.trim()}\n\n${REVIEWER_EVIDENCE_RULES}` };
  });
  const hasDebugger = roles.some((role) => role.id === 'debugger' || role.handle === 'IT检修');
  const debuggerDefault = DEFAULT_ROLES.find((role) => role.id === 'debugger');
  if (!hasDebugger && debuggerDefault) {
    const useRetro = roles.some((role) => role.avatarPath.startsWith('/avatars/retro/'));
    const added: RoleConfig = {
      ...structuredClone(debuggerDefault),
      avatarPath: useRetro ? debuggerDefault.avatarPath : '/avatars/debugger.png',
    };
    const coderIdx = roles.findIndex((role) => role.id === 'coder');
    roles = [...roles];
    roles.splice(coderIdx >= 0 ? coderIdx + 1 : roles.length, 0, added);
  }
  return roles;
}

function resolveDefaultRoleId(roles: RoleConfig[]): string {
  const unlocked = roles.filter((role) => !role.locked);
  return (
    unlocked.find((role) => role.id === 'director') ??
    unlocked.find((role) => role.id === 'coder') ??
    unlocked[0] ??
    roles[0]
  ).id;
}

function migrateRolesToV2(existingRoles: RoleConfig[]): RoleConfig[] {
  const defaultById = new Map(DEFAULT_ROLES.map((r) => [r.id, r]));
  const migrated = existingRoles.map((role) => {
    if (role.id === 'writer') {
      const writerDefault = defaultById.get('writer');
      if (writerDefault) {
        return { ...structuredClone(writerDefault), avatarPath: role.avatarPath || writerDefault.avatarPath };
      }
    }
    if (role.id === 'coder') {
      const coderDefault = defaultById.get('coder');
      return {
        ...role,
        engine: 'codex' as const,
        model: 'gpt-6.2-sol:high',
        description: coderDefault?.description ?? role.description,
      };
    }
    if (role.id === 'designer') {
      const designerDefault = defaultById.get('designer');
      return {
        ...role,
        engine: 'codex' as const,
        model: 'gpt-6.2-sol:medium',
        description: designerDefault?.description ?? role.description,
      };
    }
    return role;
  });

  const hasIdeator = migrated.some((r) => r.id === 'ideator' || r.handle === '点子王');
  const ideatorDefault = defaultById.get('ideator');
  if (!hasIdeator && ideatorDefault) {
    const directorIdx = migrated.findIndex((r) => r.id === 'director');
    const insertAt = directorIdx >= 0 ? directorIdx + 1 : 0;
    migrated.splice(insertAt, 0, structuredClone(ideatorDefault));
  }

  return migrated;
}

export class StudioStore {
  private userDataDir: string;
  private filePath: string;
  private data: PersistedData;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private dirty = false;

  constructor(userDataDir: string) {
    this.userDataDir = userDataDir;
    fs.mkdirSync(userDataDir, { recursive: true });
    this.filePath = path.join(userDataDir, 'bochira-studio-data.json');
    this.data = this.load();
  }

  getDataDir(): string {
    return this.userDataDir;
  }

  flush(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (this.dirty) {
      this.saveData();
    }
  }

  private scheduleSave(delayMs = 1200): void {
    this.dirty = true;
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      if (this.dirty) {
        this.saveData();
      }
    }, delayMs);
  }

  private createInitialScene(preferences: StudioPreferences): Scene {
    return {
      id: crypto.randomUUID(),
      title: '默认工作区',
      workspacePath: preferences.defaultWorkspacePath,
      defaultRoleId: preferences.defaultRoleId,
      autoDispatch: true,
      messages: [],
      roleSessions: {},
      totalTokens: 0,
      updatedAt: Date.now(),
    };
  }

  private load(): PersistedData {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<PersistedData>;
        const prevVersion = typeof parsed.version === 'number' ? parsed.version : 1;
        let roles =
          Array.isArray(parsed.roles) && parsed.roles.length > 0
            ? parsed.roles
            : structuredClone(DEFAULT_ROLES);
        let resetWriterSession = false;
        if (prevVersion < 2) {
          resetWriterSession = roles.some((r) => r.id === 'writer' && r.handle === '论文方案');
          roles = migrateRolesToV2(roles);
        }
        if (prevVersion < 4) {
          roles = roles.map((role) =>
            role.id === 'ideator' && role.avatarPath === '/avatars/logo.png'
              ? { ...role, avatarPath: '/avatars/ideator.png' }
              : role,
          );
        }
        if (prevVersion < 6) {
          roles = migrateRolesToV6(roles);
        }
        if (prevVersion < 7) {
          roles = migrateRolesToV7(roles);
        }
        if (prevVersion < 8) {
          roles = migrateRolesToV8(roles);
        }
        const edgySkinUnlocked = parsed.preferences?.edgySkinUnlocked === true;
        const skin = edgySkinUnlocked && parsed.preferences?.skin === 'edgy' ? 'edgy' : 'standard';
        if (prevVersion < 9 || parsed.preferences?.skin !== skin || !parsed.roles?.length) {
          roles = applyStudioSkinToRoles(roles, skin);
        }
        const savedWorkspacePath = parsed.preferences?.defaultWorkspacePath;
        const sharedSkillsDir = parsed.preferences?.sharedSkillsDir;
        const telegram = parsed.preferences?.telegram;
        const preferences: StudioPreferences = {
          ...(telegram && typeof telegram.enabled === 'boolean' ? {
            telegram: {
              enabled: telegram.enabled,
              botToken: telegram.botToken,
              activeSceneId: telegram.activeSceneId,
              // Legacy allowedChatId was assigned without verifying a pairing code.
              ...(telegram.pairedChatId ? {
                pairedChatId: telegram.pairedChatId,
                boundUserLabel: telegram.boundUserLabel,
              } : {}),
            },
          } : {}),
          skin,
          edgySkinUnlocked,
          ...(typeof sharedSkillsDir === 'string' && sharedSkillsDir.trim()
            ? { sharedSkillsDir: sharedSkillsDir.trim() } : {}),
          defaultWorkspacePath:
            (typeof savedWorkspacePath === 'string' && savedWorkspacePath.trim()) ||
            os.homedir(),
          defaultRoleId:
            roles.find((role) => role.id === parsed.preferences?.defaultRoleId && !role.locked)
              ?.id ?? resolveDefaultRoleId(roles),
        };
        const projects: ProjectGroup[] = Array.isArray(parsed.projects)
          ? parsed.projects
              .filter(
                (p): p is ProjectGroup =>
                  Boolean(p && typeof p.id === 'string' && p.id.trim() && typeof p.name === 'string' && p.name.trim()),
              )
              .map((p) => {
                const createdAt = typeof p.createdAt === 'number' ? p.createdAt : Date.now();
                const updatedAt = typeof p.updatedAt === 'number' ? p.updatedAt : createdAt;
                const workspacePath =
                  typeof p.workspacePath === 'string' && p.workspacePath.trim()
                    ? p.workspacePath.trim()
                    : undefined;
                const color = normalizeProjectColor(p.color);
                return {
                  id: p.id.trim(),
                  name: p.name.trim(),
                  ...(workspacePath ? { workspacePath } : {}),
                  ...(color ? { color } : {}),
                  createdAt,
                  updatedAt,
                };
              })
          : [];
        const validProjectIds = new Set(projects.map((p) => p.id));

        const migratePreferences = prevVersion < 3;
        const scenes =
          Array.isArray(parsed.scenes) && parsed.scenes.length > 0
            ? parsed.scenes.map((scene) => {
                const nextSessions = { ...(scene.roleSessions ?? {}) };
                if (resetWriterSession) {
                  delete nextSessions.writer;
                }
                const messages = Array.isArray(scene.messages)
                  ? scene.messages.map((m) =>
                      m.status === 'running' ? { ...m, status: 'stopped' as const } : m,
                    )
                  : [];
                const migrateScene =
                  migratePreferences &&
                  scene.title === '默认工作区' &&
                  messages.length === 0 &&
                  scene.workspacePath === os.homedir();
                const normalizedProjectId =
                  typeof scene.projectId === 'string' && validProjectIds.has(scene.projectId)
                    ? scene.projectId
                    : undefined;
                const nextScene: Scene = {
                  ...scene,
                  autoDispatch: scene.autoDispatch === true,
                  workspacePath: migrateScene ? preferences.defaultWorkspacePath : scene.workspacePath,
                  defaultRoleId: migrateScene ? preferences.defaultRoleId : scene.defaultRoleId,
                  messages,
                  roleSessions:
                    migrateScene && preferences.defaultWorkspacePath !== scene.workspacePath
                      ? {}
                      : nextSessions,
                  totalTokens: typeof scene.totalTokens === 'number' ? scene.totalTokens : 0,
                  updatedAt: typeof scene.updatedAt === 'number' ? scene.updatedAt : Date.now(),
                };
                if (normalizedProjectId) {
                  nextScene.projectId = normalizedProjectId;
                } else {
                  delete nextScene.projectId;
                }
                if (typeof scene.worktreeSourcePath === 'string' && scene.worktreeSourcePath.trim()) {
                  nextScene.worktreeSourcePath = scene.worktreeSourcePath.trim();
                } else {
                  delete nextScene.worktreeSourcePath;
                }
                return nextScene;
              })
            : [this.createInitialScene(preferences)];

        const loaded: PersistedData = {
          version: CURRENT_DATA_VERSION,
          roles,
          projects,
          scenes,
          preferences,
        };
        if (prevVersion < CURRENT_DATA_VERSION) {
          this.saveData(loaded);
        }
        return loaded;
      }
    } catch {
      // JSON parse errors can echo persisted credentials.
      console.error('[StudioStore] Failed to load persisted data, backing up before reset.');
      try {
        if (fs.existsSync(this.filePath)) {
          const backupPath = `${this.filePath}.corrupt.${Date.now()}.bak`;
          fs.copyFileSync(this.filePath, backupPath);
          fs.chmodSync(backupPath, 0o600);
          console.error('[StudioStore] Corrupted data backed up to:', backupPath);
        }
      } catch (backupErr) {
        console.error('[StudioStore] Failed to backup corrupted file:', backupErr);
      }
    }

    const roles = structuredClone(DEFAULT_ROLES);
    const preferences: StudioPreferences = {
      skin: 'standard',
      edgySkinUnlocked: false,
      defaultWorkspacePath: os.homedir(),
      defaultRoleId: resolveDefaultRoleId(roles),
    };
    const initial: PersistedData = {
      version: CURRENT_DATA_VERSION,
      roles,
      projects: [],
      scenes: [this.createInitialScene(preferences)],
      preferences,
    };
    this.saveData(initial);
    return initial;
  }

  private saveData(data: PersistedData = this.data): void {
    const tmpPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), { encoding: 'utf-8', mode: 0o600 });
    fs.chmodSync(tmpPath, 0o600);
    fs.renameSync(tmpPath, this.filePath);
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.dirty = false;
  }

  getPreferences(): StudioPreferences {
    const { telegram, ...preferences } = this.data.preferences;
    if (!telegram) return preferences;
    const { botToken: _token, ...publicTelegram } = telegram;
    return { ...preferences, telegram: publicTelegram };
  }

  getTelegramConfig(): TelegramBridgeConfig {
    return { enabled: false, ...this.data.preferences.telegram };
  }

  setTelegramConfig(telegram: TelegramBridgeConfig): void {
    const preferences = { ...this.data.preferences, telegram: { ...telegram } };
    this.saveData({ ...this.data, preferences });
    this.data.preferences = preferences;
  }

  updatePreferences(patch: Partial<StudioPreferences>): StudioPreferences {
    const preferences = { ...this.data.preferences };
    if (patch.defaultWorkspacePath !== undefined) {
      const workspacePath = patch.defaultWorkspacePath.trim();
      if (!workspacePath) throw new Error('默认输出工作区不能为空');
      preferences.defaultWorkspacePath = workspacePath;
    }
    if (patch.defaultRoleId !== undefined) {
      const role = this.getRole(patch.defaultRoleId);
      if (!role || role.locked) throw new Error('请选择未锁定的默认干活角色');
      preferences.defaultRoleId = role.id;
    }
    if (patch.sharedSkillsDir !== undefined) {
      const dir = patch.sharedSkillsDir.trim();
      if (dir) preferences.sharedSkillsDir = dir;
      else delete preferences.sharedSkillsDir;
    }
    this.saveData({ ...this.data, preferences });
    this.data.preferences = preferences;
    return this.getPreferences();
  }

  setSkin(skin: StudioSkin, unlockCode?: string): SkinChange | null {
    const change = resolveSkinChange(this.data.preferences, this.data.roles, skin, unlockCode);
    if (!change) return null;
    const nextData = { ...this.data, ...change };
    this.saveData(nextData);
    this.data = nextData;
    return { preferences: this.getPreferences(), roles: this.listRoles() };
  }

  // --- Roles ---

  listRoles(): RoleConfig[] {
    return structuredClone(this.data.roles);
  }

  getRole(roleId: string): RoleConfig | undefined {
    return this.data.roles.find((r) => r.id === roleId);
  }

  saveRole(role: RoleConfig): RoleConfig[] {
    const skin = this.data.preferences.skin ?? 'standard';
    const normalized: RoleConfig = {
      ...role,
      id: role.id?.trim() || crypto.randomUUID(),
      handle: role.handle.replace(/^@+/, '').trim() || '新角色',
      title: role.title.trim() || role.handle.trim(),
      model: role.model.trim(),
      ...(role.skillPath !== undefined ? { skillPath: role.skillPath.trim() || undefined } : {}),
      avatarPath: role.avatarPath.trim() || `${AVATAR_SET_PREFIX[STUDIO_SKINS[skin].avatarSet]}director.png`,
    };
    const idx = this.data.roles.findIndex((r) => r.id === normalized.id);
    if (idx >= 0) {
      const prevRole = this.data.roles[idx];
      this.data.roles[idx] = normalized;
      // 切换底层引擎后，自动清理旧引擎的会话绑定，防止把 codex 线程 ID 传给 agy 或反之
      if (prevRole.engine !== normalized.engine) {
        for (const scene of this.data.scenes) {
          if (scene.roleSessions[normalized.id]) {
            delete scene.roleSessions[normalized.id];
          }
        }
      }
    } else {
      this.data.roles.push(normalized);
    }
    if (this.getRole(this.data.preferences.defaultRoleId)?.locked) {
      this.data.preferences.defaultRoleId = resolveDefaultRoleId(this.data.roles);
    }
    this.saveData();
    return this.listRoles();
  }

  setAvatarSet(set: AvatarSet): RoleConfig[] {
    const roles = switchAvatarSet(this.data.roles, set);
    if (roles.some((role, index) => role !== this.data.roles[index])) {
      const nextData = { ...this.data, roles };
      this.saveData(nextData);
      this.data = nextData;
    }
    return this.listRoles();
  }

  deleteRole(roleId: string): RoleConfig[] {
    if (this.data.roles.length <= 1) {
      return this.listRoles();
    }
    this.data.roles = this.data.roles.filter((r) => r.id !== roleId);
    if (roleId === this.data.preferences.defaultRoleId) {
      this.data.preferences.defaultRoleId = resolveDefaultRoleId(this.data.roles);
    }
    const fallback = this.data.roles.find((r) => !r.locked) ?? this.data.roles[0];
    for (const scene of this.data.scenes) {
      if (scene.defaultRoleId === roleId && fallback) {
        scene.defaultRoleId = fallback.id;
      }
    }
    this.saveData();
    return this.listRoles();
  }

  resetRoles(): RoleConfig[] {
    this.data.roles = applyStudioSkinToRoles(structuredClone(DEFAULT_ROLES), this.data.preferences.skin ?? 'standard');
    const preferredRole = this.getRole(this.data.preferences.defaultRoleId);
    if (!preferredRole || preferredRole.locked) {
      this.data.preferences.defaultRoleId = resolveDefaultRoleId(this.data.roles);
    }
    this.saveData();
    return this.listRoles();
  }

  // --- Projects ---

  listProjects(): ProjectGroup[] {
    return sortProjectsByBrightness(structuredClone(this.data.projects));
  }

  getProject(projectId: string): ProjectGroup | null {
    const found = this.data.projects.find((p) => p.id === projectId);
    return found ? structuredClone(found) : null;
  }

  createProject(payload: CreateProjectPayload): ProjectGroup {
    const name = payload.name.trim();
    if (!name) {
      throw new Error('项目组名称不能为空');
    }
    const workspacePath = payload.workspacePath?.trim() || undefined;
    const color = normalizeProjectColor(payload.color);
    const now = Date.now();
    const project: ProjectGroup = {
      id: crypto.randomUUID(),
      name,
      ...(workspacePath ? { workspacePath } : {}),
      ...(color ? { color } : {}),
      createdAt: now,
      updatedAt: now,
    };
    this.data.projects.unshift(project);
    this.saveData();
    return structuredClone(project);
  }

  updateProject(payload: UpdateProjectPayload): ProjectGroup {
    const project = this.data.projects.find((p) => p.id === payload.id);
    if (!project) {
      throw new Error(`项目组不存在: ${payload.id}`);
    }
    if (typeof payload.name === 'string') {
      const trimmed = payload.name.trim();
      if (!trimmed) throw new Error('项目组名称不能为空');
      project.name = trimmed;
    }
    if (payload.workspacePath === null || payload.workspacePath === '') {
      delete project.workspacePath;
    } else if (typeof payload.workspacePath === 'string' && payload.workspacePath.trim()) {
      project.workspacePath = payload.workspacePath.trim();
    }
    if (payload.color === null || payload.color === ('' as unknown)) {
      delete project.color;
    } else if (payload.color !== undefined) {
      const normalized = normalizeProjectColor(payload.color);
      if (normalized) {
        project.color = normalized;
      } else {
        delete project.color;
      }
    }
    project.updatedAt = Date.now();
    this.saveData();
    return structuredClone(project);
  }

  deleteProject(projectId: string): boolean {
    const before = this.data.projects.length;
    this.data.projects = this.data.projects.filter((p) => p.id !== projectId);
    if (this.data.projects.length === before) return false;
    for (const scene of this.data.scenes) {
      if (scene.projectId === projectId) {
        delete scene.projectId;
      }
    }
    this.saveData();
    return true;
  }

  // --- Scenes ---

  listScenes(): Scene[] {
    return structuredClone(this.data.scenes).sort((a, b) => {
      const pinDiff = (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0);
      if (pinDiff !== 0) return pinDiff;
      return b.updatedAt - a.updatedAt;
    });
  }

  getScene(sceneId: string): Scene | null {
    const found = this.data.scenes.find((s) => s.id === sceneId);
    return found ? structuredClone(found) : null;
  }

  createScene(payload: CreateScenePayload): Scene {
    const { defaultWorkspacePath, defaultRoleId } = this.data.preferences;
    const targetProject = payload.projectId
      ? this.data.projects.find((p) => p.id === payload.projectId)
      : undefined;
    if (payload.projectId && !targetProject) {
      throw new Error(`项目组不存在: ${payload.projectId}`);
    }
    const workspacePath =
      payload.workspacePath?.trim() || targetProject?.workspacePath || defaultWorkspacePath;
    const requestedDefault = payload.defaultRoleId
      ? this.data.roles.find((r) => r.id === payload.defaultRoleId && !r.locked)
      : undefined;
    const scene: Scene = {
      id: crypto.randomUUID(),
      title: payload.title.trim() || path.basename(workspacePath) || '新建场景',
      workspacePath,
      defaultRoleId: requestedDefault?.id ?? defaultRoleId,
      ...(targetProject ? { projectId: targetProject.id } : {}),
      autoDispatch: true,
      messages: [],
      roleSessions: {},
      totalTokens: 0,
      updatedAt: Date.now(),
    };
    this.data.scenes.unshift(scene);
    this.saveData();
    return structuredClone(scene);
  }

  updateScene(payload: UpdateScenePayload): Scene {
    const scene = this.data.scenes.find((s) => s.id === payload.id);
    if (!scene) {
      throw new Error(`场景不存在: ${payload.id}`);
    }
    let touchUpdatedAt = false;
    if (typeof payload.title === 'string' && payload.title.trim()) {
      scene.title = payload.title.trim();
      touchUpdatedAt = true;
    }
    if (typeof payload.workspacePath === 'string' && payload.workspacePath.trim()) {
      if (scene.workspacePath !== payload.workspacePath.trim()) {
        scene.workspacePath = payload.workspacePath.trim();
        // 切换工作目录后重置底层 CLI 会话绑定，避免跨目录上下文错乱
        scene.roleSessions = {};
        touchUpdatedAt = true;
      }
    }
    if (typeof payload.defaultRoleId === 'string') {
      const targetRole = this.data.roles.find((r) => r.id === payload.defaultRoleId);
      if (targetRole && !targetRole.locked) {
        scene.defaultRoleId = targetRole.id;
        touchUpdatedAt = true;
      }
    }
    if (payload.projectId === null || payload.projectId === '') {
      delete scene.projectId;
    } else if (typeof payload.projectId === 'string') {
      const exists = this.data.projects.some((p) => p.id === payload.projectId);
      if (!exists) {
        throw new Error(`项目组不存在: ${payload.projectId}`);
      }
      scene.projectId = payload.projectId;
    }
    if (payload.worktreeSourcePath !== undefined) {
      const sourcePath = payload.worktreeSourcePath?.trim();
      if (sourcePath) scene.worktreeSourcePath = sourcePath;
      else delete scene.worktreeSourcePath;
      touchUpdatedAt = true;
    }
    if (typeof payload.pinned === 'boolean') {
      scene.pinned = payload.pinned;
      touchUpdatedAt = true;
    }
    if (typeof payload.autoDispatch === 'boolean') {
      scene.autoDispatch = payload.autoDispatch;
      touchUpdatedAt = true;
    }
    if (typeof payload.enableEgoBrowser === 'boolean') {
      scene.enableEgoBrowser = payload.enableEgoBrowser;
      touchUpdatedAt = true;
    }
    if (touchUpdatedAt) {
      scene.updatedAt = Date.now();
    }
    this.saveData();
    return structuredClone(scene);
  }

  deleteScene(sceneId: string): boolean {
    const before = this.data.scenes.length;
    this.data.scenes = this.data.scenes.filter((s) => s.id !== sceneId);
    if (this.data.scenes.length === 0) {
      this.data.scenes.push(this.createInitialScene(this.data.preferences));
    }
    this.saveData();
    return this.data.scenes.length !== before;
  }

  clearSceneMessages(sceneId: string): Scene {
    const scene = this.data.scenes.find((s) => s.id === sceneId);
    if (!scene) {
      throw new Error(`场景不存在: ${sceneId}`);
    }
    scene.messages = [];
    scene.roleSessions = {};
    scene.totalTokens = 0;
    scene.updatedAt = Date.now();
    this.saveData();
    return structuredClone(scene);
  }

  deleteMessage(sceneId: string, messageId: string): Scene | null {
    const scene = this.data.scenes.find((s) => s.id === sceneId);
    if (!scene) return null;
    const before = scene.messages.length;
    scene.messages = scene.messages.filter((m) => m.id !== messageId);
    if (scene.messages.length === before) return structuredClone(scene);
    scene.totalTokens = scene.messages.reduce((sum, m) => sum + (m.tokens ?? 0), 0);
    scene.updatedAt = Date.now();
    this.saveData();
    return structuredClone(scene);
  }

  resetRoleSession(sceneId: string, roleId: string): Scene | null {
    const scene = this.data.scenes.find((s) => s.id === sceneId);
    if (!scene) return null;
    if (scene.roleSessions[roleId]) {
      delete scene.roleSessions[roleId];
      scene.updatedAt = Date.now();
      this.saveData();
    }
    return structuredClone(scene);
  }

  maybeAutoTitleScene(sceneId: string, firstUserText: string): Scene | null {
    const scene = this.data.scenes.find((s) => s.id === sceneId);
    if (!scene) return null;
    const userMsgCount = scene.messages.filter((m) => m.roleId === 'user').length;
    if (userMsgCount > 1) return null;
    const isDefaultTitle =
      scene.title === '新对话' ||
      scene.title === '默认工作区' ||
      scene.title === '新建剧组场次' ||
      scene.title === '新建场景' ||
      scene.title.endsWith(' · 工作场次');
    if (!isDefaultTitle) return null;

    const firstLine = firstUserText
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/@[^\s,，。.:：;；!！?？)\]}）】]+/g, '')
      .replace(/https?:\/\/\S+/g, '')
      .replace(/[*_`~#>]/g, '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean) ?? '';
    const cleaned = firstLine
      .replace(/^(?:你好|嗨|哈喽|请问|请帮我|麻烦帮我|帮我|帮忙|麻烦|请|能不能|可以|我想让你|我想|我要)[，,：:\s]*/u, '')
      .replace(/\s+/g, ' ')
      .trim() || firstLine.replace(/\s+/g, ' ').trim();
    if (!cleaned) return null;
    const autoTitle = cleaned.length > 20 ? `${cleaned.slice(0, 20).trimEnd()}…` : cleaned;
    scene.title = autoTitle;
    scene.updatedAt = Date.now();
    this.saveData();
    return structuredClone(scene);
  }

  // --- Messages & Session State ---

  appendMessage(sceneId: string, message: ChatMessage): Scene {
    const scene = this.data.scenes.find((s) => s.id === sceneId);
    if (!scene) {
      throw new Error(`场景不存在: ${sceneId}`);
    }
    scene.messages.push(structuredClone(message));
    scene.updatedAt = Date.now();
    this.saveData();
    return structuredClone(scene);
  }

  appendMessageLog(sceneId: string, messageId: string, line: string): void {
    const scene = this.data.scenes.find((s) => s.id === sceneId);
    const msg = scene?.messages.find((m) => m.id === messageId);
    if (!msg) return;
    msg.logs.push(line);
    if (msg.logs.length > 500) {
      msg.logs.splice(0, msg.logs.length - 500);
    }
    this.scheduleSave();
  }

  updateMessage(
    sceneId: string,
    messageId: string,
    patch: Partial<
      Pick<
        ChatMessage,
        | 'content'
        | 'status'
        | 'tokens'
        | 'contextTokens'
        | 'contextWindow'
        | 'logs'
        | 'durationMs'
        | 'warning'
        | 'requiresAgyLogin'
      >
    >,
    persist = true,
  ): Scene | null {
    const scene = this.data.scenes.find((s) => s.id === sceneId);
    if (!scene) return null;
    const msg = scene.messages.find((m) => m.id === messageId);
    if (!msg) return null;

    if (typeof patch.contextTokens === 'number') {
      msg.contextTokens = patch.contextTokens;
    }
    if (typeof patch.contextWindow === 'number') {
      msg.contextWindow = patch.contextWindow;
    }
    if (typeof patch.content === 'string') {
      msg.content = patch.content;
    }
    if (patch.status) {
      msg.status = patch.status;
    }
    if (typeof patch.tokens === 'number' && patch.tokens > 0) {
      const prev = msg.tokens ?? 0;
      msg.tokens = patch.tokens;
      scene.totalTokens += Math.max(0, patch.tokens - prev);
    }
    if (typeof patch.durationMs === 'number' && patch.durationMs >= 0) {
      msg.durationMs = patch.durationMs;
    }
    if (typeof patch.warning === 'string') {
      msg.warning = patch.warning;
    }
    if (patch.requiresAgyLogin !== undefined) {
      msg.requiresAgyLogin = patch.requiresAgyLogin;
    }
    if (patch.logs) {
      msg.logs = patch.logs;
    }
    scene.updatedAt = Date.now();
    if (persist) {
      this.saveData();
    } else {
      this.scheduleSave();
    }
    return structuredClone(scene);
  }

  claimDispatch(sceneId: string, messageId: string): boolean {
    const scene = this.data.scenes.find((s) => s.id === sceneId);
    const message = scene?.messages.find((entry) => entry.id === messageId);
    if (
      scene?.autoDispatch !== true ||
      !message ||
      message.roleId !== 'director' ||
      message.status !== 'done' ||
      message.warning ||
      message.origin === 'auto-dispatch' ||
      (message.dispatchDepth ?? 0) >= 1 ||
      message.dispatchHandledAt !== undefined
    ) {
      return false;
    }

    message.dispatchHandledAt = Date.now();
    try {
      this.saveData();
      return true;
    } catch (error) {
      delete message.dispatchHandledAt;
      throw error;
    }
  }

  setRoleSession(sceneId: string, roleId: string, sessionId: string): void {
    const scene = this.data.scenes.find((s) => s.id === sceneId);
    if (!scene || !sessionId) return;
    scene.roleSessions[roleId] = sessionId;
    scene.updatedAt = Date.now();
    this.saveData();
  }
}
