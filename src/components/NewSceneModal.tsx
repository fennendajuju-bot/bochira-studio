import React, { useState } from 'react';
import { FolderOpen, X, Clapperboard } from 'lucide-react';
import type { CreateScenePayload, ProjectGroup, RoleConfig, StudioPreferences } from '../../shared/types';

interface NewSceneModalProps {
  roles: RoleConfig[];
  projects: ProjectGroup[];
  initialProjectId?: string | null;
  preferences: StudioPreferences;
  onPickDir: () => Promise<string | null>;
  onCreateSubfolder: (parentDir: string, folderName: string) => Promise<string>;
  onUpdatePreferences: (patch: Partial<StudioPreferences>) => Promise<void>;
  onCreate: (payload: CreateScenePayload) => Promise<void>;
  onClose: () => void;
}

export const NewSceneModal: React.FC<NewSceneModalProps> = ({
  roles,
  projects,
  initialProjectId,
  preferences,
  onPickDir,
  onCreateSubfolder,
  onUpdatePreferences,
  onCreate,
  onClose,
}) => {
  const unlockedRoles = roles.filter((r) => !r.locked);
  const [title, setTitle] = useState('');
  const [selectedProjectId, setSelectedProjectId] = useState<string>(
    initialProjectId && projects.some((p) => p.id === initialProjectId) ? initialProjectId : '',
  );
  const initialProject = projects.find((p) => p.id === selectedProjectId);
  const [selectedPath, setSelectedPath] = useState<string | null>(initialProject?.workspacePath ?? null);
  const [manualPath, setManualPath] = useState<string | null>(null);
  const [selectedRoleId, setSelectedRoleId] = useState<string>();
  const [saveAsDefault, setSaveAsDefault] = useState(false);
  const [autoCreateSubfolder, setAutoCreateSubfolder] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const workspacePath = selectedPath ?? preferences.defaultWorkspacePath;
  const pathOverride = selectedPath?.trim();
  const workspaceChanged = Boolean(pathOverride && pathOverride !== preferences.defaultWorkspacePath);
  const defaultRoleId = selectedRoleId ?? preferences.defaultRoleId;
  const sanitizedSubfolder = title.trim()
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/^\.+/, '')
    .trim();

  const selectManualPath = (path: string) => {
    setManualPath(path);
    setSelectedPath(path);
  };

  const handlePick = async () => {
    setError('');
    try {
      const picked = await onPickDir();
      if (!picked) return;
      selectManualPath(picked);
      if (!title.trim()) {
        const folderName = picked.split('/').filter(Boolean).pop();
        if (folderName) setTitle(`${folderName} · 工作场次`);
      }
    } catch {
      setError('无法打开目录选择器，请重试。');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError('');
    try {
      if (pathOverride && workspaceChanged && saveAsDefault) {
        try {
          await onUpdatePreferences({ defaultWorkspacePath: pathOverride });
        } catch {
          setError('默认输出目录保存失败，请重试。');
          return;
        }
      }
      let finalWorkspacePath = pathOverride || undefined;
      if (autoCreateSubfolder && sanitizedSubfolder) {
        try {
          finalWorkspacePath = await onCreateSubfolder(workspacePath, sanitizedSubfolder);
        } catch (err) {
          setError(err instanceof Error ? err.message : '自动创建子文件夹失败，请重试。');
          return;
        }
      }
      await onCreate({
        title: title.trim() || '新对话',
        workspacePath: finalWorkspacePath,
        defaultRoleId: selectedRoleId,
        projectId: selectedProjectId || undefined,
      });
      onClose();
    } catch {
      setError('场次创建失败，请重试。');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
      <div className="w-full max-w-lg rounded-2xl bg-[#121214] border-2 border-[#F4F4F5] comic-shadow overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#2E2E32]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-white text-[#0A0A0B] flex items-center justify-center">
              <Clapperboard className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">新建剧组场次</h2>
              <p className="text-xs text-zinc-300">已填入默认输出工作区，除非本次要改目录，否则直接点「开机建场」即可。</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors"
            aria-label="关闭"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div>
            <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
              场次名称（可选，留空将根据首条对话自动命名）
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="留空即可，发消息后自动起名"
              autoFocus
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#0A0A0B] border-[1.5px] border-[#2E2E32] focus:border-white focus:outline-none text-sm text-white placeholder:text-zinc-500"
            />
          </div>

          {projects.length > 0 && (
            <div>
              <label htmlFor="new-scene-project" className="block text-xs font-semibold text-zinc-300 mb-1.5">
                所属项目组
              </label>
              <select
                id="new-scene-project"
                value={selectedProjectId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setSelectedProjectId(nextId);
                  const nextProj = projects.find((p) => p.id === nextId);
                  setSelectedPath(nextProj?.workspacePath ?? manualPath);
                }}
                disabled={submitting}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#0A0A0B] border-[1.5px] border-[#2E2E32] focus:border-white focus:outline-none text-sm text-white"
              >
                <option value="">未分类场次</option>
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label htmlFor="new-scene-workspace" className="block text-xs font-semibold text-zinc-300 mb-1.5">
              输出工作区
            </label>
            <div className="flex gap-2">
              <input
                id="new-scene-workspace"
                type="text"
                value={workspacePath}
                onChange={(e) => selectManualPath(e.target.value)}
                placeholder={preferences.defaultWorkspacePath}
                className="min-w-0 flex-1 px-3.5 py-2.5 rounded-xl bg-[#0A0A0B] border-[1.5px] border-[#2E2E32] focus:border-white focus:outline-none text-xs font-mono text-zinc-200 placeholder:text-zinc-500"
              />
              <button
                type="button"
                onClick={handlePick}
                className="px-3.5 py-2 rounded-xl comic-btn-outline text-xs font-semibold flex items-center gap-1.5 shrink-0"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                选择目录
              </button>
            </div>
            <label className="mt-2.5 flex items-center gap-2 text-xs text-zinc-300">
              <input
                type="checkbox"
                checked={autoCreateSubfolder}
                onChange={(event) => setAutoCreateSubfolder(event.target.checked)}
                disabled={submitting}
                className="h-4 w-4 accent-white"
              />
              在工作区下自动新建同名专属子文件夹（避免各场次输出混在一起）
            </label>
            {autoCreateSubfolder && sanitizedSubfolder && (
              <p className="mt-1 pl-6 font-mono text-[11px] text-zinc-400 truncate" title={`${workspacePath.replace(/\/+$/, '')}/${sanitizedSubfolder}`}>
                将输出到：{workspacePath.replace(/\/+$/, '')}/{sanitizedSubfolder}
              </p>
            )}
            <label className="mt-2 flex items-center gap-2 text-xs text-zinc-300">
              <input
                type="checkbox"
                checked={workspaceChanged && saveAsDefault}
                onChange={(event) => setSaveAsDefault(event.target.checked)}
                disabled={!workspaceChanged || submitting}
                className="h-4 w-4 accent-white"
              />
              同时设为以后新建场次的默认输出目录
            </label>
          </div>

          <div>
            <label htmlFor="new-scene-role" className="block text-xs font-semibold text-zinc-300 mb-1.5">
              本场次默认干活角色（未输入 @ 呼号时自动接单）
            </label>
            <select
              id="new-scene-role"
              value={defaultRoleId}
              onChange={(e) => setSelectedRoleId(e.target.value)}
              disabled={unlockedRoles.length === 0}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#0A0A0B] border-[1.5px] border-[#2E2E32] focus:border-white focus:outline-none text-sm text-white"
            >
              {!unlockedRoles.some((role) => role.id === defaultRoleId) && (
                <option value={defaultRoleId} disabled>
                  {unlockedRoles.length > 0 ? '使用全局默认角色' : '暂无可自动接单的角色'}
                </option>
              )}
              {unlockedRoles.map((role) => (
                <option key={role.id} value={role.id}>
                  @{role.handle} · {role.engine}{role.id === preferences.defaultRoleId ? '（全局默认）' : ''} — {role.title}
                </option>
              ))}
            </select>
          </div>

          {error && <p role="alert" className="text-xs text-white">{error}</p>}

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl comic-btn-outline text-xs font-semibold"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 rounded-xl comic-btn-primary text-xs font-bold"
            >
              {submitting ? '创建中...' : '开机建场'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
