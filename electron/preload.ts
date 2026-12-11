import { contextBridge, ipcRenderer, webUtils } from 'electron';
import {
  BochiraAPI,
  CreateProjectPayload,
  CreateScenePayload,
  RoleConfig,
  SendMessagePayload,
  SideChatStreamEvent,
  StreamEvent,
  UpdateProjectPayload,
  UpdateScenePayload,
} from '../shared/types';

const api: BochiraAPI = {
  getTelegramStatus: () => ipcRenderer.invoke('telegram:get-status'),
  saveTelegramConfig: (payload) => ipcRenderer.invoke('telegram:save-config', payload),
  getPreferences: () => ipcRenderer.invoke('preferences:get'),
  updatePreferences: (patch) => ipcRenderer.invoke('preferences:update', patch),
  setSkin: (skin, unlockCode) => ipcRenderer.invoke('preferences:set-skin', skin, unlockCode),

  listProjects: () => ipcRenderer.invoke('projects:list'),
  createProject: (payload: CreateProjectPayload) => ipcRenderer.invoke('projects:create', payload),
  updateProject: (payload: UpdateProjectPayload) => ipcRenderer.invoke('projects:update', payload),
  deleteProject: (projectId: string) => ipcRenderer.invoke('projects:delete', projectId),

  listScenes: () => ipcRenderer.invoke('scenes:list'),
  getScene: (sceneId: string) => ipcRenderer.invoke('scenes:get', sceneId),
  createScene: (payload: CreateScenePayload) => ipcRenderer.invoke('scenes:create', payload),
  updateScene: (payload: UpdateScenePayload) => ipcRenderer.invoke('scenes:update', payload),
  deleteScene: (sceneId: string) => ipcRenderer.invoke('scenes:delete', sceneId),
  clearSceneMessages: (sceneId: string) => ipcRenderer.invoke('scenes:clear', sceneId),
  deleteMessage: (sceneId: string, messageId: string) =>
    ipcRenderer.invoke('scenes:delete-message', sceneId, messageId),
  resetRoleSession: (sceneId: string, roleId: string) =>
    ipcRenderer.invoke('scenes:reset-role-session', sceneId, roleId),

  listRoles: () => ipcRenderer.invoke('roles:list'),
  saveRole: (role: RoleConfig) => ipcRenderer.invoke('roles:save', role),
  deleteRole: (roleId: string) => ipcRenderer.invoke('roles:delete', roleId),
  resetRoles: () => ipcRenderer.invoke('roles:reset'),
  setAvatarSet: (set) => ipcRenderer.invoke('roles:set-avatar-set', set),
  importAvatar: () => ipcRenderer.invoke('roles:import-avatar'),

  sendMessage: (payload: SendMessagePayload) => ipcRenderer.invoke('chat:send', payload),
  stopRun: (sceneId: string, messageId?: string) =>
    ipcRenderer.invoke('chat:stop', sceneId, messageId),
  onStreamEvent: (callback: (event: StreamEvent) => void) => {
    const listener = (_ipcEvent: Electron.IpcRendererEvent, data: StreamEvent) => {
      callback(data);
    };
    ipcRenderer.on('bochira:stream', listener);
    return () => {
      ipcRenderer.removeListener('bochira:stream', listener);
    };
  },
  sendSideChat: (payload) => ipcRenderer.invoke('sidechat:send', payload),
  stopSideChat: (messageId) => ipcRenderer.invoke('sidechat:stop', messageId),
  onSideChatEvent: (callback) => {
    const listener = (_ipcEvent: Electron.IpcRendererEvent, event: SideChatStreamEvent) => callback(event);
    ipcRenderer.on('bochira:sidechat-stream', listener);
    return () => ipcRenderer.removeListener('bochira:sidechat-stream', listener);
  },

  pickWorkspaceDir: () => ipcRenderer.invoke('workspace:pick'),
  createWorkspaceSubfolder: (parentDir: string, folderName: string) =>
    ipcRenderer.invoke('workspace:create-subfolder', parentDir, folderName),
  pickFiles: (defaultPath?: string) => ipcRenderer.invoke('workspace:pick-files', defaultPath),
  pickImages: (defaultPath?: string) => ipcRenderer.invoke('workspace:pick-images', defaultPath),
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },
  readClipboardFiles: () => {
    try {
      const res = ipcRenderer.sendSync('clipboard:read-files');
      return Array.isArray(res) ? res.filter((p): p is string => typeof p === 'string' && p.length > 0) : [];
    } catch {
      return [];
    }
  },
  saveClipboardImage: (payload: {
    sceneId: string;
    name?: string;
    mimeType: string;
    base64: string;
  }) => ipcRenderer.invoke('attachments:save-clipboard-image', payload),
  saveClipboardFile: (payload: {
    sceneId: string;
    name: string;
    mimeType?: string;
    base64: string;
  }) => ipcRenderer.invoke('attachments:save-clipboard-file', payload),
  importAttachmentPaths: (paths: string[]) =>
    ipcRenderer.invoke('attachments:import-paths', paths),
  getWorkspaceInfo: (workspacePath: string) =>
    ipcRenderer.invoke('workspace:info', workspacePath),
  createGitWorktree: (workspacePath: string, label?: string) =>
    ipcRenderer.invoke('workspace:createWorktree', workspacePath, label),
  removeGitWorktree: (sourceRepoPath: string, worktreePath: string) =>
    ipcRenderer.invoke('workspace:removeWorktree', sourceRepoPath, worktreePath),
  getGitDiff: (workspacePath: string, filePath?: string) =>
    ipcRenderer.invoke('workspace:git-diff', workspacePath, filePath),
  openInFinder: (targetPath: string) => ipcRenderer.invoke('workspace:finder', targetPath),
  openFile: (targetPath: string) => ipcRenderer.invoke('workspace:open-file', targetPath),
  openExternal: (url: string) => ipcRenderer.invoke('workspace:open-external', url),
  openInTerminal: (targetPath: string) => ipcRenderer.invoke('workspace:terminal', targetPath),
  openDataDir: () => ipcRenderer.invoke('workspace:data-dir'),

  pickSkillFile: () => ipcRenderer.invoke('skills:pick'),
  listSharedSkills: () => ipcRenderer.invoke('skills:list'),
  getEgoBrowserStatus: () => ipcRenderer.invoke('tools:egoBrowserStatus'),

  getEngineStatuses: () => ipcRenderer.invoke('engines:status'),
  listCodexModels: () => ipcRenderer.invoke('engines:codex-models'),
  startAgyWebLogin: () => ipcRenderer.invoke('engines:agy-web-login'),
};

contextBridge.exposeInMainWorld('bochiraAPI', api);
