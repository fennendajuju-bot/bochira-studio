import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  sortProjectsByBrightness,
  type ChatMessage,
  type CodexModelEntry,
  type CreateProjectPayload,
  type CreateScenePayload,
  type EgoBrowserStatus,
  type EngineId,
  type EngineStatus,
  type MessageAttachment,
  type ProjectGroup,
  type RoleConfig,
  type Scene,
  type SharedSkillEntry,
  type StreamEvent,
  type StudioPreferences,
  type StudioSkin,
  type UpdateProjectPayload,
  type WorkspaceInfo,
} from '../shared/types';
import { api, DEFAULT_PREVIEW_PREFERENCES, isMockMode } from './lib/api';
import { DEFAULT_CODEX_MODELS } from './lib/presets';
import { LeftSidebar, type NavTab } from './components/LeftSidebar';
import { MainStage } from './components/MainStage';
import { SideChatDrawer } from './components/SideChatDrawer';
import { RightInspector } from './components/RightInspector';
import { RolesView } from './components/RolesView';
import { EnginesView } from './components/EnginesView';
import { SettingsView } from './components/SettingsView';
import { getWorkbenchLogoUrl } from './components/WorkbenchLogo';
import { NewSceneModal } from './components/NewSceneModal';

const STORAGE_ACTIVE_SCENE = 'bochira.activeSceneId.v1';
const STORAGE_SCENE_DRAFTS = 'bochira.sceneDrafts.v1';
const STORAGE_SCENE_ATTACHMENTS = 'bochira.sceneAttachments.v1';
const STORAGE_INSPECTOR_OPEN = 'bochira.inspectorOpen.v1';

function sortScenes(list: Scene[]): Scene[] {
  return list.slice().sort((a, b) => {
    const pinDiff = (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0);
    if (pinDiff !== 0) return pinDiff;
    return b.updatedAt - a.updatedAt;
  });
}

function loadDraftsFromStorage(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(STORAGE_SCENE_DRAFTS);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object') {
      return parsed as Record<string, string>;
    }
  } catch {
    // ignore
  }
  return {};
}

function loadAttachmentsFromStorage(): Record<string, MessageAttachment[]> {
  try {
    const raw = window.localStorage.getItem(STORAGE_SCENE_ATTACHMENTS);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object') {
      return parsed as Record<string, MessageAttachment[]>;
    }
  } catch {
    // ignore
  }
  return {};
}

function loadInspectorOpen(): boolean {
  try {
    const raw = window.localStorage.getItem(STORAGE_INSPECTOR_OPEN);
    if (raw === 'false') return false;
  } catch {
    // ignore
  }
  return true;
}

const STAGE_THEME_KEY = 'bochira.stageTheme.v1';

function readStageTheme(): 'bg-a' | 'dots' {
  try {
    if (window.localStorage.getItem(STAGE_THEME_KEY) === 'dots') return 'dots';
  } catch {
    // Local storage can be unavailable in restricted browser contexts.
  }
  return 'bg-a';
}

export const App: React.FC = () => {
  const [stageTheme, setStageTheme] = useState(readStageTheme);
  const [activeTab, setActiveTab] = useState<NavTab>('stage');
  const [projects, setProjects] = useState<ProjectGroup[]>([]);
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [activeSceneId, setActiveSceneId] = useState<string | null>(null);
  const [unreadSceneIds, setUnreadSceneIds] = useState<Set<string>>(() => new Set());
  const [draftsByScene, setDraftsByScene] = useState<Record<string, string>>(loadDraftsFromStorage);
  const [attachmentsByScene, setAttachmentsByScene] = useState<
    Record<string, MessageAttachment[]>
  >(loadAttachmentsFromStorage);
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(loadInspectorOpen);
  const [sideChatOpen, setSideChatOpen] = useState(false);
  const [sideChatRunning, setSideChatRunning] = useState(false);
  const [sideChatTop, setSideChatTop] = useState(56);
  const [roles, setRoles] = useState<RoleConfig[]>([]);
  const [sharedSkills, setSharedSkills] = useState<SharedSkillEntry[]>([]);
  const [egoBrowser, setEgoBrowser] = useState<EgoBrowserStatus>({ available: false, path: null, skillPath: null });
  const [preferences, setPreferences] = useState<StudioPreferences>(DEFAULT_PREVIEW_PREFERENCES);
  const [engines, setEngines] = useState<EngineStatus[]>([]);
  const [codexModels, setCodexModels] = useState<CodexModelEntry[]>(DEFAULT_CODEX_MODELS);
  const [workspaceSnapshot, setWorkspaceSnapshot] = useState<{ path: string; info: WorkspaceInfo } | null>(null);
  const [worktreePending, setWorktreePending] = useState(false);
  const [worktreeError, setWorktreeError] = useState<{ sceneId: string; message: string } | null>(null);
  const [showNewSceneModal, setShowNewSceneModal] = useState(false);
  const [newSceneProjectId, setNewSceneProjectId] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);

  const activeSceneIdRef = useRef<string | null>(null);
  const workspaceRequestRef = useRef(0);
  const skillToolsRequestRef = useRef(0);
  const regeneratingRef = useRef(new Set<string>());
  const skinChangedRef = useRef(false);
  activeSceneIdRef.current = activeSceneId;

  const skin = preferences.skin ?? 'standard';
  useEffect(() => {
    document.getElementById('workbench-favicon')?.setAttribute('href', getWorkbenchLogoUrl(skin));
  }, [skin]);

  const activeScene = scenes.find((s) => s.id === activeSceneId) || null;
  const workspaceInfo = workspaceSnapshot && workspaceSnapshot.path === activeScene?.workspacePath
    ? workspaceSnapshot.info
    : null;
  const activeDraft = activeSceneId ? draftsByScene[activeSceneId] || '' : '';
  const activeAttachments = activeSceneId ? attachmentsByScene[activeSceneId] || [] : [];

  const updateDraftForScene = useCallback((sceneId: string, value: string | ((prev: string) => string)) => {
    setDraftsByScene((prev) => {
      const current = prev[sceneId] || '';
      const nextValue = typeof value === 'function' ? value(current) : value;
      if (current === nextValue) return prev;
      const updated = { ...prev };
      if (nextValue) {
        updated[sceneId] = nextValue;
      } else {
        delete updated[sceneId];
      }
      try {
        window.localStorage.setItem(STORAGE_SCENE_DRAFTS, JSON.stringify(updated));
      } catch {
        // ignore quota errors
      }
      return updated;
    });
  }, []);

  const updateAttachmentsForScene = useCallback(
    (sceneId: string, updater: MessageAttachment[] | ((prev: MessageAttachment[]) => MessageAttachment[])) => {
      setAttachmentsByScene((prev) => {
        const current = prev[sceneId] || [];
        const nextList = typeof updater === 'function' ? updater(current) : updater;
        const updated = { ...prev };
        if (nextList.length > 0) {
          updated[sceneId] = nextList;
        } else {
          delete updated[sceneId];
        }
        try {
          // 仅持久化本地路径信息，避免把大数据 URL 塞满 localStorage
          const serializable: Record<string, MessageAttachment[]> = {};
          for (const [sid, items] of Object.entries(updated)) {
            serializable[sid] = items.map(({ previewUrl: _drop, ...rest }) => rest);
          }
          window.localStorage.setItem(STORAGE_SCENE_ATTACHMENTS, JSON.stringify(serializable));
        } catch {
          // ignore
        }
        return updated;
      });
    },
    [],
  );

  const appendToActiveDraft = useCallback(
    (snippet: string) => {
      const targetId = activeSceneIdRef.current;
      if (!targetId) return;
      updateDraftForScene(targetId, (current) => {
        const needsSpace = current.length > 0 && !current.endsWith(' ') && !current.endsWith('\n');
        return `${current}${needsSpace ? '\n' : ''}${snippet}`;
      });
    },
    [updateDraftForScene],
  );

  const toggleInspector = useCallback(() => {
    setInspectorOpen((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(STORAGE_INSPECTOR_OPEN, String(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const refreshWorkspace = useCallback(async (path?: string) => {
    const request = ++workspaceRequestRef.current;
    if (!path) {
      setWorkspaceSnapshot(null);
      return;
    }
    try {
      const info = await api.getWorkspaceInfo(path);
      if (request === workspaceRequestRef.current) setWorkspaceSnapshot({ path, info });
    } catch {
      if (request === workspaceRequestRef.current) setWorkspaceSnapshot(null);
    }
  }, []);

  const refreshSkillTools = useCallback(async () => {
    const request = ++skillToolsRequestRef.current;
    const [skills, ego] = await Promise.allSettled([
      Promise.resolve().then(() => api.listSharedSkills()),
      Promise.resolve().then(() => api.getEgoBrowserStatus()),
    ]);
    if (request !== skillToolsRequestRef.current) return;
    if (skills.status === 'fulfilled') setSharedSkills(skills.value);
    if (ego.status === 'fulfilled') setEgoBrowser(ego.value);
  }, []);

  useEffect(() => {
    void refreshSkillTools();
  }, [refreshSkillTools, preferences.sharedSkillsDir]);

  const refreshEngines = useCallback(async () => {
    const tools = refreshSkillTools();
    try {
      const list = await api.getEngineStatuses();
      setEngines(list);
    } catch {
      // ignore
    }
    try {
      if (typeof api.listCodexModels === 'function') {
        const models = await api.listCodexModels();
        if (Array.isArray(models) && models.length > 0) {
          setCodexModels(models);
        }
      }
    } catch {
      // keep fallback codex models
    }
    await tools;
  }, [refreshSkillTools]);

  // Persist activeSceneId to localStorage whenever it changes
  useEffect(() => {
    if (!activeSceneId) return;
    try {
      window.localStorage.setItem(STORAGE_ACTIVE_SCENE, activeSceneId);
    } catch {
      // ignore
    }
  }, [activeSceneId]);

  // Initial load — 每个接口独立容错，确保单个非核心 IPC 失败绝不影响历史场景加载
  useEffect(() => {
    let mounted = true;
    (async () => {
      const [projectsRes, scenesRes, rolesRes, enginesRes, modelsRes, preferencesRes] =
        await Promise.allSettled([
          typeof api.listProjects === 'function' ? api.listProjects() : Promise.resolve([]),
          api.listScenes(),
          api.listRoles(),
          api.getEngineStatuses(),
          typeof api.listCodexModels === 'function'
            ? api.listCodexModels()
            : Promise.resolve(DEFAULT_CODEX_MODELS),
          Promise.resolve().then(() => api.getPreferences()),
        ]);
      if (!mounted) return;

      if (projectsRes.status === 'fulfilled' && Array.isArray(projectsRes.value)) {
        setProjects(sortProjectsByBrightness(projectsRes.value));
      }

      if (scenesRes.status === 'fulfilled') {
        const loadedScenes = sortScenes(scenesRes.value);
        setScenes(loadedScenes);
        if (loadedScenes.length > 0) {
          let savedId: string | null = null;
          try {
            savedId = window.localStorage.getItem(STORAGE_ACTIVE_SCENE);
          } catch {
            // ignore
          }
          const matched = savedId && loadedScenes.some((s) => s.id === savedId);
          setActiveSceneId(matched ? savedId : loadedScenes[0].id);
        }
      }
      if (!skinChangedRef.current && rolesRes.status === 'fulfilled') {
        setRoles(rolesRes.value);
      }
      if (enginesRes.status === 'fulfilled') {
        setEngines(enginesRes.value);
      }
      if (modelsRes.status === 'fulfilled' && Array.isArray(modelsRes.value) && modelsRes.value.length > 0) {
        setCodexModels(modelsRes.value);
      }
      if (!skinChangedRef.current && preferencesRes.status === 'fulfilled') {
        setPreferences(preferencesRes.value);
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  // Refresh workspace info when active scene path changes
  useEffect(() => {
    refreshWorkspace(activeScene?.workspacePath);
  }, [activeScene?.id, activeScene?.workspacePath, refreshWorkspace]);

  // Subscribe to streaming events from Electron main (or mock)
  useEffect(() => {
    const unsubscribe = api.onStreamEvent((event: StreamEvent) => {
      if (event.type === 'scene-updated') {
        setScenes((prev) => {
          const exists = prev.some((s) => s.id === event.scene.id);
          const next = exists
            ? prev.map((s) => (s.id === event.scene.id ? event.scene : s))
            : [event.scene, ...prev];
          return sortScenes(next);
        });
        return;
      }

      setScenes((prev) =>
        prev.map((scene) => {
          if (scene.id !== event.sceneId) return scene;

          if (event.type === 'message-created') {
            const exists = scene.messages.some((m) => m.id === event.message.id);
            if (exists) {
              return {
                ...scene,
                messages: scene.messages.map((m) =>
                  m.id === event.message.id ? event.message : m
                ),
              };
            }
            return {
              ...scene,
              messages: [...scene.messages, event.message],
              updatedAt: Date.now(),
            };
          }

          if (event.type === 'log') {
            return {
              ...scene,
              messages: scene.messages.map((m) =>
                m.id === event.messageId ? { ...m, logs: [...m.logs, event.line] } : m
              ),
            };
          }

          if (event.type === 'content') {
            return {
              ...scene,
              messages: scene.messages.map((m) =>
                m.id === event.messageId
                  ? {
                      ...m,
                      content: event.append ? m.content + event.content : event.content,
                    }
                  : m
              ),
            };
          }

          if (event.type === 'status') {
            const nextRoleSessions =
              event.sessionId && event.roleId
                ? { ...scene.roleSessions, [event.roleId]: event.sessionId }
                : scene.roleSessions;
            return {
              ...scene,
              roleSessions: nextRoleSessions,
              messages: scene.messages.map((m) =>
                m.id === event.messageId
                  ? {
                      ...m,
                      status: event.status,
                      content: event.content !== undefined ? event.content : m.content,
                      tokens: event.tokens !== undefined ? event.tokens : m.tokens,
                      durationMs: event.durationMs !== undefined ? event.durationMs : m.durationMs,
                      warning: event.warning !== undefined ? event.warning : m.warning,
                      requiresAgyLogin: event.requiresAgyLogin ?? m.requiresAgyLogin,
                    }
                  : m
              ),
            };
          }

          return scene;
        })
      );

      if (event.type === 'status' && event.status !== 'running') {
        if (event.sceneId === activeSceneIdRef.current) {
          // 仅刷新当前前台场次对应的右侧工作区面板，避免后台场次串台
          api.getScene(event.sceneId).then((latest) => {
            if (latest && latest.id === activeSceneIdRef.current) {
              refreshWorkspace(latest.workspacePath);
            }
          }).catch(() => {});
        } else {
          // 后台场次完成时打上未读完成提醒
          setUnreadSceneIds((prev) => {
            const next = new Set(prev);
            next.add(event.sceneId);
            return next;
          });
        }
      }
    });

    return unsubscribe;
  }, [refreshWorkspace]);

  // Handlers
  const handleSelectScene = useCallback(async (sceneId: string) => {
    setActiveSceneId(sceneId);
    setWarnings([]);
    setUnreadSceneIds((prev) => {
      if (!prev.has(sceneId)) return prev;
      const next = new Set(prev);
      next.delete(sceneId);
      return next;
    });
    // 切换场次时同步主进程权威副本，确保消息与会话绝对与磁盘一致
    try {
      const fresh = await api.getScene(sceneId);
      if (fresh) {
        setScenes((prev) => {
          const exists = prev.some((s) => s.id === fresh.id);
          return exists ? prev.map((s) => (s.id === fresh.id ? fresh : s)) : [fresh, ...prev];
        });
      }
    } catch {
      // ignore
    }
  }, []);

  const handleUpdatePreferences = async (patch: Partial<StudioPreferences>) => {
    setPreferences(await api.updatePreferences(patch));
  };

  const handleSetSkin = async (nextSkin: StudioSkin, unlockCode?: string) => {
    const change = await api.setSkin(nextSkin, unlockCode);
    if (!change) return false;
    skinChangedRef.current = true;
    setPreferences(change.preferences);
    setRoles(change.roles);
    return true;
  };

  const handleOpenNewSceneModal = (projectId?: string | null) => {
    setNewSceneProjectId(projectId ?? null);
    setShowNewSceneModal(true);
  };

  const handleQuickCreateScene = async (projectId?: string | null) => {
    try {
      await handleCreateScene({
        title: '新对话',
        projectId: projectId || undefined,
      });
    } catch (error) {
      setWarnings([error instanceof Error ? error.message : '新建对话失败，请重试。']);
    }
  };

  const handleCreateProject = async (payload: CreateProjectPayload) => {
    const created = await api.createProject(payload);
    setProjects((prev) => sortProjectsByBrightness([created, ...prev.filter((p) => p.id !== created.id)]));
  };

  const handleUpdateProject = async (payload: UpdateProjectPayload) => {
    const updated = await api.updateProject(payload);
    setProjects((prev) => sortProjectsByBrightness(prev.map((p) => (p.id === payload.id ? updated : p))));
  };

  const handleDeleteProject = async (projectId: string) => {
    const deleted = await api.deleteProject(projectId);
    if (!deleted) return;
    setProjects((prev) => prev.filter((p) => p.id !== projectId));
    setScenes((prev) =>
      prev.map((scene) => {
        if (scene.projectId !== projectId) return scene;
        const { projectId: _drop, ...rest } = scene;
        return rest;
      }),
    );
  };

  const handleMoveSceneToProject = async (sceneId: string, projectId: string | null) => {
    const scene = scenes.find((item) => item.id === sceneId);
    if (!scene) return;
    const workspacePath = projects.find((project) => project.id === projectId)?.workspacePath;
    try {
      const updated = await api.updateScene({
        id: sceneId,
        projectId,
        ...(scene.messages.length === 0 && workspacePath && workspacePath !== scene.workspacePath
          ? { workspacePath, worktreeSourcePath: null }
          : {}),
      });
      setScenes((prev) => sortScenes(prev.map((item) => (item.id === sceneId ? updated : item))));
    } catch (error) {
      setWarnings([error instanceof Error ? error.message : '移动场次失败，请重试。']);
    }
  };

  const handleCreateScene = async (payload: CreateScenePayload) => {
    const created = await api.createScene(payload);
    setScenes((prev) => sortScenes([created, ...prev.filter((s) => s.id !== created.id)]));
    setActiveSceneId(created.id);
    setActiveTab('stage');
  };

  const handleRenameScene = async (sceneId: string, newTitle: string) => {
    const updated = await api.updateScene({ id: sceneId, title: newTitle });
    setScenes((prev) => sortScenes(prev.map((s) => (s.id === sceneId ? updated : s))));
  };

  const handleTogglePinScene = async (sceneId: string) => {
    const target = scenes.find((s) => s.id === sceneId);
    if (!target) return;
    const updated = await api.updateScene({ id: sceneId, pinned: !target.pinned });
    setScenes((prev) => sortScenes(prev.map((s) => (s.id === sceneId ? updated : s))));
  };

  const handleDeleteScene = async (sceneId: string) => {
    await api.deleteScene(sceneId);
    updateDraftForScene(sceneId, '');
    updateAttachmentsForScene(sceneId, []);
    // 重新从后端拉取完整列表，避免删掉最后一个场次后前后端脱节
    const latestScenes = sortScenes(await api.listScenes());
    setScenes(latestScenes);
    if (activeSceneId === sceneId) {
      setActiveSceneId(latestScenes[0]?.id || null);
    }
  };

  const handleSendMessage = async (
    sceneId: string,
    content: string,
    attachments?: MessageAttachment[],
    skillSlugs?: string[],
  ) => {
    setWarnings([]);
    const res = await api.sendMessage({ sceneId, content, attachments, skillSlugs });
    if (res.warnings && res.warnings.length > 0) {
      setWarnings(res.warnings);
    }
  };

  const handleStopRun = async (messageId?: string) => {
    if (!activeScene) return;
    await api.stopRun(activeScene.id, messageId);
  };

  const handleDeleteMessage = async (messageId: string) => {
    if (!activeScene || typeof api.deleteMessage !== 'function') return;
    const updated = await api.deleteMessage(activeScene.id, messageId);
    if (updated) {
      setScenes((prev) => prev.map((s) => (s.id === activeScene.id ? updated : s)));
    }
  };

  const handleRegenerateMessage = async (msg: ChatMessage) => {
    if (!activeScene || msg.roleId === 'user' || msg.roleId === 'system') return;
    const { id: sceneId, messages } = activeScene;
    const retryKey = `${sceneId}:${msg.roleId}`;
    if (regeneratingRef.current.has(retryKey)) return;
    if (messages.some((message) => message.roleId === msg.roleId && message.status === 'running')) return;
    regeneratingRef.current.add(retryKey);
    setWarnings([]);
    try {
      if (msg.origin === 'auto-dispatch' && msg.dispatchTask) {
        await api.sendMessage({
          sceneId,
          content: '',
          retryDispatchMessageId: msg.id,
        });
        return;
      }
      const index = messages.findIndex((message) => message.id === msg.id);
      if (index === -1) return;
      const original = messages.find((message) => message.roleId === 'user' && message.id === msg.parentMessageId) ??
        messages.slice(0, index).reverse().find((message) => message.roleId === 'user');
      if (!original || (!original.content.trim() && !original.attachments?.length)) return;
      await api.sendMessage({
        sceneId,
        content: original.content,
        attachments: original.attachments,
        overrideRoleIds: [msg.roleId],
        skipUserMessage: true,
        retryMessageId: msg.id,
      });
    } catch (error) {
      setWarnings([error instanceof Error ? error.message : String(error)]);
    } finally {
      regeneratingRef.current.delete(retryKey);
    }
  };

  const handleToggleAutoDispatch = async (sceneId: string, enabled: boolean) => {
    try {
      await api.updateScene({ id: sceneId, autoDispatch: enabled });
    } catch (error) {
      setWarnings([error instanceof Error ? error.message : String(error)]);
    }
  };

  const handleToggleEgoBrowser = async (sceneId: string, enabled: boolean) => {
    try {
      await api.updateScene({ id: sceneId, enableEgoBrowser: enabled });
    } catch (error) {
      setWarnings([error instanceof Error ? error.message : String(error)]);
    }
  };

  const handleChangeDefaultRole = async (roleId: string) => {
    if (!activeScene) return;
    const updated = await api.updateScene({ id: activeScene.id, defaultRoleId: roleId });
    setScenes((prev) => prev.map((s) => (s.id === activeScene.id ? updated : s)));
  };

  const handleChangeWorkspaceDir = async () => {
    if (!activeScene) return;
    const picked = await api.pickWorkspaceDir();
    if (!picked) return;
    const updated = await api.updateScene({
      id: activeScene.id,
      workspacePath: picked,
      ...(picked !== activeScene.workspacePath ? { worktreeSourcePath: null } : {}),
    });
    setScenes((prev) => prev.map((s) => (s.id === activeScene.id ? updated : s)));
    setWorktreeError((error) => error?.sceneId === activeScene.id ? null : error);
    if (activeSceneIdRef.current === activeScene.id) await refreshWorkspace(picked);
  };

  const handleCreateWorkspaceSubfolder = async (folderName: string) => {
    if (!activeScene) return;
    const createdPath = await api.createWorkspaceSubfolder(activeScene.workspacePath, folderName);
    const updated = await api.updateScene({ id: activeScene.id, workspacePath: createdPath });
    setScenes((prev) => prev.map((s) => (s.id === activeScene.id ? updated : s)));
    if (activeSceneIdRef.current === activeScene.id) await refreshWorkspace(createdPath);
  };

  const handleWorktreeAction = async (action: 'create' | 'switch' | 'remove') => {
    if (!activeScene || worktreePending) return;
    const { id, workspacePath, title } = activeScene;
    const source = activeScene.worktreeSourcePath ?? workspaceInfo?.mainRepoPath;
    if (action === 'remove' && !window.confirm('移除整个工作树目录及其中的文件，并切回主仓库？')) {
      return;
    }

    setWorktreePending(true);
    setWorktreeError(null);
    let createdPath: string | undefined;
    try {
      let updated: Scene;
      if (action === 'create') {
        const worktree = await api.createGitWorktree(workspacePath, title);
        createdPath = worktree.worktreePath;
        updated = await api.updateScene({
          id,
          workspacePath: createdPath,
          worktreeSourcePath: worktree.sourceRepoPath,
        });
      } else {
        if (!source) throw new Error('找不到主仓库路径，请先刷新工作区。');
        if (action === 'remove' && !await api.removeGitWorktree(source, workspacePath)) {
          throw new Error('工作树移除失败，请刷新工作区后重试。');
        }
        updated = await api.updateScene({ id, workspacePath: source, worktreeSourcePath: null });
      }
      setScenes((prev) => sortScenes(prev.map((scene) => (scene.id === id ? updated : scene))));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setWorktreeError({
        sceneId: id,
        message: createdPath ? `已创建工作树 ${createdPath}，切换场次失败。${message}` : message,
      });
    } finally {
      setWorktreePending(false);
    }
  };

  const handleClearMessages = async () => {
    if (!activeScene) return;
    const updated = await api.clearSceneMessages(activeScene.id);
    setScenes((prev) => prev.map((s) => (s.id === activeScene.id ? updated : s)));
  };

  const handleResetRoleSession = async (roleId: string) => {
    if (!activeScene || typeof api.resetRoleSession !== 'function') return;
    const updated = await api.resetRoleSession(activeScene.id, roleId);
    if (updated) {
      setScenes((prev) => prev.map((s) => (s.id === activeScene.id ? updated : s)));
    }
  };

  const handleExportSceneMarkdown = () => {
    if (!activeScene) return;
    const roleMap = new Map(roles.map((r) => [r.id, r]));
    const header = [
      `# ${activeScene.title}`,
      '',
      `- 工作目录：\`${activeScene.workspacePath}\``,
      `- 导出时间：${new Date().toLocaleString('zh-CN')}`,
      `- 累计 Token：${activeScene.totalTokens.toLocaleString()}`,
      '',
      '---',
      '',
    ];
    const body = activeScene.messages.map((m) => {
      const time = new Date(m.timestamp).toLocaleString('zh-CN');
      const speaker =
        m.roleId === 'user'
          ? '我（导演）'
          : m.roleId === 'system'
            ? '系统提示'
            : `@${roleMap.get(m.roleId)?.handle || m.roleId}`;
      return `## ${speaker}（${time}）\n\n${m.content || '（无正文）'}\n`;
    });
    const md = [...header, ...body].join('\n');
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const safeTitle = activeScene.title.replace(/[\\/:*?"<>|]/g, '_');
    a.download = `${safeTitle || 'scene'}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const refreshPreferences = async () => {
    try {
      setPreferences(await api.getPreferences());
    } catch {
      // 保留当前偏好，角色管理可继续使用。
    }
  };

  const handleSaveRole = async (role: RoleConfig) => {
    const updated = await api.saveRole(role);
    setRoles(updated);
    if (!updated.some((item) => item.id === preferences.defaultRoleId && !item.locked)) {
      await refreshPreferences();
    }
    // 切换引擎后后端可能已清理对应旧会话，刷新当前场次同步
    if (activeSceneId) {
      const fresh = await api.getScene(activeSceneId).catch(() => null);
      if (fresh) {
        setScenes((prev) => prev.map((s) => (s.id === fresh.id ? fresh : s)));
      }
    }
  };

  const handleQuickSwitchRoleModel = async (
    role: RoleConfig,
    engine: EngineId,
    model: string
  ) => {
    await handleSaveRole({ ...role, engine, model });
  };

  const handleDeleteRole = async (roleId: string) => {
    const updated = await api.deleteRole(roleId);
    setRoles(updated);
    if (roleId === preferences.defaultRoleId) await refreshPreferences();
  };

  const handleResetRoles = async () => {
    const updated = await api.resetRoles();
    setRoles(updated);
    await refreshPreferences();
  };

  const handleAuditGitChanges = async (filePath?: string) => {
    if (!activeScene) return;
    const reviewer = roles.find((r) => r.id === 'reviewer') || roles.find((r) => r.readOnly);
    const mention = reviewer ? `@${reviewer.handle}` : '@严苛审查';
    const prompt = filePath
      ? `${mention} 请只读审查当前工作区改动文件 \`${filePath}\` 的 Git Diff，按严重程度指出逻辑漏洞、边界条件与改进建议。`
      : `${mention} 请只读审查当前工作区全部未提交的 Git 改动，按严重程度指出潜在风险、逻辑漏洞与遗漏点。`;
    setActiveTab('stage');
    await handleSendMessage(activeScene.id, prompt);
  };

  const toggleStageTheme = () => {
    const nextTheme = stageTheme === 'bg-a' ? 'dots' : 'bg-a';
    setStageTheme(nextTheme);
    try {
      window.localStorage.setItem(STAGE_THEME_KEY, nextTheme);
    } catch {
      // Keep the in-memory theme if storage is unavailable.
    }
  };

  return (
    <div className="h-screen w-screen overflow-hidden flex bg-[#0A0A0B] text-[#F4F4F5] relative">
      {/* Left Sidebar */}
      <LeftSidebar
        skin={skin}
        blackboard={stageTheme === 'bg-a'}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        projects={projects}
        scenes={scenes}
        activeSceneId={activeSceneId}
        unreadSceneIds={unreadSceneIds}
        onSelectScene={handleSelectScene}
        onNewScene={(projectId) => void handleQuickCreateScene(projectId)}
        onOpenNewSceneModal={handleOpenNewSceneModal}
        onRenameScene={handleRenameScene}
        onTogglePinScene={handleTogglePinScene}
        onDeleteScene={handleDeleteScene}
        onCreateProject={handleCreateProject}
        onUpdateProject={handleUpdateProject}
        onPickWorkspaceDir={api.pickWorkspaceDir}
        onDeleteProject={handleDeleteProject}
        onMoveSceneToProject={handleMoveSceneToProject}
        roles={roles}
      />

      {/* Main Stage + Right Inspector: 始终保持挂载（切 Tab 用 hidden 隐藏），避免草稿/滚动位置/折叠态丢失 */}
      <div className={activeTab === 'stage' ? 'flex flex-1 min-w-0 h-full' : 'hidden'}>
        <MainStage
          skin={skin}
          stageTheme={stageTheme}
          scene={activeScene}
          projects={projects}
          onMoveSceneToProject={handleMoveSceneToProject}
          roles={roles}
          draft={activeDraft}
          attachments={activeAttachments}
          onDraftChange={updateDraftForScene}
          onAttachmentsChange={updateAttachmentsForScene}
          inspectorOpen={inspectorOpen}
          onToggleInspector={toggleInspector}
          sideChatOpen={sideChatOpen}
          sideChatRunning={sideChatRunning}
          onToggleSideChat={() => setSideChatOpen((open) => !open)}
          onSideChatTopChange={setSideChatTop}
          onSendMessage={handleSendMessage}
          onStopRun={handleStopRun}
          onDeleteMessage={handleDeleteMessage}
          onRegenerateMessage={handleRegenerateMessage}
          onResetRoleSession={handleResetRoleSession}
          onChangeDefaultRole={handleChangeDefaultRole}
          onToggleAutoDispatch={handleToggleAutoDispatch}
          onToggleEgoBrowser={handleToggleEgoBrowser}
          egoBrowserAvailable={egoBrowser.available}
          sharedSkills={sharedSkills}
          onPickFiles={async () => {
            if (typeof api.pickFiles !== 'function') return [];
            return api.pickFiles(activeScene?.workspacePath);
          }}
          onPickImages={async () => {
            if (typeof api.pickImages !== 'function') return [];
            return api.pickImages(activeScene?.workspacePath);
          }}
          onSaveClipboardImage={async (payload) => {
            return api.saveClipboardImage(payload);
          }}
          onImportAttachmentPaths={async (paths) => {
            if (typeof api.importAttachmentPaths !== 'function') return [];
            return api.importAttachmentPaths(paths);
          }}
          onRevealAttachment={async (filePath) => {
            await api.openInFinder(filePath);
          }}
          onOpenLocalFile={async (filePath) => {
            if (typeof api.openFile === 'function') {
              await api.openFile(filePath);
            } else {
              await api.openInFinder(filePath);
            }
          }}
          onOpenExternalUrl={async (url) => {
            if (typeof api.openExternal === 'function') {
              await api.openExternal(url);
            } else {
              window.open(url, '_blank', 'noreferrer');
            }
          }}
          onExportMarkdown={handleExportSceneMarkdown}
          onOpenFinder={async () => {
            if (activeScene?.workspacePath) {
              await api.openInFinder(activeScene.workspacePath);
            }
          }}
          onOpenTerminal={async () => {
            if (!activeScene?.workspacePath) return;
            try {
              if (await api.openInTerminal(activeScene.workspacePath)) return;
            } catch (error) {
              console.error('[BochiraStudio] 打开终端失败', error);
            }
            setWarnings(['无法打开终端，请手动打开 macOS 的「终端」。']);
          }}
          onAgyWebLogin={async () => {
            try {
              const res = await api.startAgyWebLogin();
              if (res?.ok) return;
              setWarnings([res?.error || '无法拉起 AGY 网页登录，请点击「打开终端」手动登录。']);
            } catch (error) {
              console.error('[BochiraStudio] 拉起 AGY 网页登录失败', error);
              setWarnings(['无法拉起 AGY 网页登录，请点击「打开终端」手动登录。']);
            }
          }}
          onClearMessages={handleClearMessages}
          onCreateFirstScene={() => void handleQuickCreateScene(null)}
          warnings={warnings}
          onDismissWarnings={() => setWarnings([])}
        />
        {inspectorOpen && (
          <RightInspector
            blackboard={stageTheme === 'bg-a'}
            scene={activeScene}
            allScenes={scenes}
            roles={roles}
            engines={engines}
            codexModels={codexModels}
            workspaceInfo={workspaceInfo}
            worktreePending={worktreePending}
            worktreeError={worktreeError?.sceneId === activeScene?.id ? worktreeError?.message : undefined}
            onWorktreeAction={handleWorktreeAction}
            onQuickSwitchRoleModel={handleQuickSwitchRoleModel}
            onChangeWorkspaceDir={handleChangeWorkspaceDir}
            onCreateWorkspaceSubfolder={handleCreateWorkspaceSubfolder}
            onRefreshWorkspace={() => refreshWorkspace(activeScene?.workspacePath)}
            onRefreshEngines={refreshEngines}
            onResetRoleSession={handleResetRoleSession}
            onInviteRole={(handle) => {
              const targetId = activeSceneIdRef.current;
              if (!targetId) return;
              const current = draftsByScene[targetId] || '';
              const token = `@${handle} `;
              const needsSpace = current.length > 0 && !current.endsWith(' ') && !current.endsWith('\n');
              updateDraftForScene(targetId, `${current}${needsSpace ? ' ' : ''}${token}`);
            }}
            onReferenceFile={(relPath) => {
              appendToActiveDraft(`请参考文件：\`${relPath}\` `);
            }}
            onAttachWorkspaceImage={async (fullPath) => {
              const targetId = activeSceneIdRef.current;
              if (!targetId || typeof api.importAttachmentPaths !== 'function') return;
              const items = await api.importAttachmentPaths([fullPath]);
              if (items.length > 0) {
                updateAttachmentsForScene(targetId, (prev) => {
                  const existing = new Set(prev.map((a) => a.path));
                  return [...prev, ...items.filter((i) => !existing.has(i.path))];
                });
              }
            }}
            onOpenWorkspaceFile={async (fullPath) => {
              if (typeof api.openFile === 'function') {
                await api.openFile(fullPath);
              } else {
                await api.openInFinder(fullPath);
              }
            }}
            onRevealWorkspaceFile={async (fullPath) => {
              await api.openInFinder(fullPath);
            }}
            onGetGitDiff={async (filePath) => {
              if (!activeScene?.workspacePath || typeof api.getGitDiff !== 'function') {
                return '当前环境不支持查看 Git Diff。';
              }
              return api.getGitDiff(activeScene.workspacePath, filePath);
            }}
            onAuditGitChanges={handleAuditGitChanges}
            onCollapse={toggleInspector}
          />
        )}
      </div>

      <SideChatDrawer
        open={activeTab === 'stage' && sideChatOpen}
        top={sideChatTop}
        scene={activeScene}
        roles={roles}
        defaultWorkspacePath={preferences.defaultWorkspacePath}
        onClose={() => setSideChatOpen(false)}
        onRunningChange={setSideChatRunning}
        onFillDraft={activeScene ? (content) => {
          updateDraftForScene(activeScene.id, (current) => current ? `${current}\n\n${content}` : content);
          setSideChatOpen(false);
        } : undefined}
      />

      {activeTab === 'roles' && (
        <RolesView
          skin={skin}
          stageTheme={stageTheme}
          roles={roles}
          codexModels={codexModels}
          onSaveRole={handleSaveRole}
          onDeleteRole={handleDeleteRole}
          onResetRoles={handleResetRoles}
          onSetAvatarSet={async (set) => setRoles(await api.setAvatarSet(set))}
          onPickSkillFile={isMockMode ? undefined : api.pickSkillFile}
          onImportAvatar={isMockMode ? undefined : api.importAvatar}
        />
      )}

      {activeTab === 'engines' && (
        <EnginesView
          skin={skin}
          engines={engines}
          egoBrowser={egoBrowser}
          onRefresh={refreshEngines}
        />
      )}

      {activeTab === 'settings' && (
        <SettingsView
          stageTheme={stageTheme}
          onToggleStageTheme={toggleStageTheme}
          sharedSkillCount={sharedSkills.length}
          roles={roles}
          preferences={preferences}
          onPickDir={api.pickWorkspaceDir}
          onUpdatePreferences={handleUpdatePreferences}
          onOpenDataDir={api.openDataDir}
          onSetSkin={handleSetSkin}
          activeSceneId={activeSceneId}
          getTelegramStatus={api.getTelegramStatus}
          saveTelegramConfig={api.saveTelegramConfig}
        />
      )}

      {/* New Scene Modal */}
      {showNewSceneModal && (
        <NewSceneModal
          roles={roles}
          projects={projects}
          initialProjectId={newSceneProjectId}
          preferences={preferences}
          onPickDir={() => api.pickWorkspaceDir()}
          onCreateSubfolder={(parentDir, folderName) =>
            api.createWorkspaceSubfolder(parentDir, folderName)
          }
          onUpdatePreferences={handleUpdatePreferences}
          onCreate={handleCreateScene}
          onClose={() => {
            setShowNewSceneModal(false);
            setNewSceneProjectId(null);
          }}
        />
      )}
    </div>
  );
};

export default App;
