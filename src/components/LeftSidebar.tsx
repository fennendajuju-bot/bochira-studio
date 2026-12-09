import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus,
  Clapperboard,
  Users,
  Cpu,
  Pencil,
  Trash2,
  Check,
  X,
  MessageSquare,
  Search,
  Pin,
  Folder,
  FolderOpen,
  FolderPlus,
  ChevronRight,
  ChevronDown,
  GripVertical,
  FolderOutput,
  SlidersHorizontal,
  Settings,
} from 'lucide-react';
import { getProjectColorMeta, PROJECT_COLORS } from '../../shared/types';
import type {
  CreateProjectPayload,
  ProjectColorId,
  ProjectGroup,
  RoleConfig,
  Scene,
  StudioSkin,
  UpdateProjectPayload,
} from '../../shared/types';
import { Avatar } from './Avatar';
import { WorkbenchLogo } from './WorkbenchLogo';
import { isMockMode } from '../lib/api';

export type NavTab = 'stage' | 'roles' | 'engines' | 'settings';

const STORAGE_COLLAPSED_PROJECTS = 'bochira.collapsedProjects.v1';
const STORAGE_PROJECTS_SECTION_COLLAPSED = 'bochira.projectsSectionCollapsed.v1';
const SCENE_DRAG_MIME = 'application/x-bochira-scene';

type DropTarget = { type: 'project'; projectId: string } | { type: 'unassigned' } | null;
type ProjectEditor = { type: 'create' } | { type: 'edit'; projectId: string };

interface SceneContextMenuState {
  sceneId: string;
  x: number;
  y: number;
}

function loadCollapsedProjects(): Set<string> {
  try {
    const raw = window.localStorage.getItem(STORAGE_COLLAPSED_PROJECTS);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((id): id is string => typeof id === 'string'));
    }
  } catch {
    // ignore storage errors
  }
  return new Set();
}

function saveCollapsedProjects(ids: Set<string>): void {
  try {
    window.localStorage.setItem(STORAGE_COLLAPSED_PROJECTS, JSON.stringify([...ids]));
  } catch {
    // ignore storage errors
  }
}

function loadProjectsSectionCollapsed(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_PROJECTS_SECTION_COLLAPSED) === 'true';
  } catch {
    return false;
  }
}

function saveProjectsSectionCollapsed(collapsed: boolean): void {
  try {
    window.localStorage.setItem(STORAGE_PROJECTS_SECTION_COLLAPSED, String(collapsed));
  } catch {
    // ignore storage errors
  }
}

function getDirectoryLabel(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

interface ProjectFormProps {
  project?: ProjectGroup;
  onPickWorkspaceDir: () => Promise<string | null>;
  onSave: (name: string, color: ProjectColorId | null, workspacePath: string | null) => Promise<void>;
  onClose: () => void;
}

function ProjectForm({ project, onPickWorkspaceDir, onSave, onClose }: ProjectFormProps) {
  const [name, setName] = useState(project?.name ?? '');
  const [color, setColor] = useState<ProjectColorId | null>(project?.color ?? null);
  const [workspacePath, setWorkspacePath] = useState<string | null>(project?.workspacePath ?? null);
  const [previewColor, setPreviewColor] = useState<ProjectColorId | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState('');
  const busy = submitting || picking;
  const colorMeta = getProjectColorMeta(previewColor ?? color);

  const pickWorkspace = async () => {
    setPicking(true);
    setError('');
    try {
      const picked = await onPickWorkspaceDir();
      if (picked) setWorkspacePath(picked);
    } catch {
      setError('无法打开目录选择器，请重试。');
    } finally {
      setPicking(false);
    }
  };

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setSubmitting(true);
    setError('');
    try {
      await onSave(name.trim(), color, workspacePath);
      onClose();
    } catch {
      setError(project ? '保存项目组失败，请重试。' : '创建项目组失败，请重试。');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form
      onSubmit={submit}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.nativeEvent.isComposing && !busy) {
          e.stopPropagation();
          onClose();
        }
      }}
      className="p-2 space-y-2 rounded-xl bg-[#16161A] border-[1.5px] border-white comic-shadow-sm"
    >
      <div className="flex items-center gap-1">
        <Folder className="w-3.5 h-3.5 text-zinc-300 shrink-0" />
        <input
          type="text"
          aria-label="项目组名称"
          placeholder="输入项目组名称..."
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoFocus
          disabled={busy}
          className="flex-1 min-w-0 px-2 py-1 text-xs rounded bg-[#0A0A0B] border border-[#3F3F46] focus:border-white text-white placeholder:text-zinc-500 focus:outline-none"
        />
        <button
          type="submit"
          disabled={busy || !name.trim()}
          className="p-1 rounded bg-white text-[#0A0A0B] disabled:opacity-40"
          aria-label={project ? '保存项目组' : '创建项目组'}
        >
          <Check className="w-3 h-3" />
        </button>
        <button
          type="button"
          onClick={onClose}
          disabled={busy}
          className="p-1 rounded bg-[#27272A] text-zinc-300 hover:text-white disabled:opacity-40"
          aria-label={project ? '取消编辑项目组' : '取消新建项目组'}
        >
          <X className="w-3 h-3" />
        </button>
      </div>
      <fieldset disabled={busy} className="min-w-0">
        <legend className="text-[10px] text-zinc-400">颜色标记 · 按明亮度自动排重要度</legend>
        <div className="flex items-center gap-0.5 mt-1" onMouseLeave={() => setPreviewColor(null)}>
          {PROJECT_COLORS.map((option) => {
            const label = `${option.label} · ${option.priorityLabel}`;
            return (
              <button
                key={option.id}
                type="button"
                title={label}
                aria-label={label}
                aria-pressed={color === option.id}
                onMouseEnter={() => setPreviewColor(option.id)}
                onFocus={() => setPreviewColor(option.id)}
                onBlur={() => setPreviewColor(null)}
                onClick={() => setColor(option.id)}
                className={`w-6 h-6 rounded-full border flex items-center justify-center hover:border-zinc-400 disabled:opacity-50 ${
                  color === option.id ? 'border-white bg-white/10' : 'border-transparent'
                }`}
              >
                <span className="w-3.5 h-3.5 rounded-full" style={{ backgroundColor: option.hex }} />
              </button>
            );
          })}
          <button
            type="button"
            aria-pressed={color === null}
            onMouseEnter={() => setPreviewColor(null)}
            onFocus={() => setPreviewColor(null)}
            onClick={() => setColor(null)}
            className={`shrink-0 px-1.5 py-0.5 rounded border text-[10px] hover:border-zinc-400 disabled:opacity-50 ${
              color === null ? 'border-white text-white' : 'border-[#3F3F46] text-zinc-400'
            }`}
          >
            无标记
          </button>
        </div>
        <p className="mt-0.5 min-h-4 text-[10px] text-zinc-300">
          {colorMeta && `${colorMeta.label} · ${colorMeta.priorityLabel}`}
        </p>
      </fieldset>
      <div className="text-[10px]">
        <p className="text-zinc-400">默认工作目录</p>
        <div className="mt-1 flex items-center gap-1.5">
          <span title={workspacePath ?? undefined} className="min-w-0 flex-1 truncate text-zinc-300">
            {workspacePath ? getDirectoryLabel(workspacePath) : '未绑定'}
          </span>
          <button
            type="button"
            onClick={() => void pickWorkspace()}
            disabled={busy}
            className="shrink-0 rounded border border-[#3F3F46] px-1.5 py-0.5 text-zinc-300 hover:border-white hover:text-white disabled:opacity-40"
          >
            {picking ? '选择中…' : workspacePath ? '更换目录' : '选择目录'}
          </button>
          {workspacePath && (
            <button
              type="button"
              onClick={() => setWorkspacePath(null)}
              disabled={busy}
              aria-label="清除默认工作目录"
              title="清除默认工作目录"
              className="p-1 rounded bg-[#27272A] text-zinc-300 hover:text-white disabled:opacity-40"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>
      {error && <p role="alert" className="text-[11px] text-zinc-200">{error}</p>}
    </form>
  );
}

interface LeftSidebarProps {
  skin: StudioSkin;
  blackboard: boolean;
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  projects: ProjectGroup[];
  scenes: Scene[];
  activeSceneId: string | null;
  unreadSceneIds: Set<string>;
  onSelectScene: (sceneId: string) => void;
  onNewScene: (projectId?: string | null) => void;
  onOpenNewSceneModal?: (projectId?: string | null) => void;
  onRenameScene: (sceneId: string, newTitle: string) => Promise<void>;
  onTogglePinScene: (sceneId: string) => Promise<void>;
  onDeleteScene: (sceneId: string) => Promise<void>;
  onCreateProject: (payload: CreateProjectPayload) => Promise<void>;
  onUpdateProject: (payload: UpdateProjectPayload) => Promise<void>;
  onPickWorkspaceDir: () => Promise<string | null>;
  onDeleteProject: (projectId: string) => Promise<void>;
  onMoveSceneToProject: (sceneId: string, projectId: string | null) => Promise<void>;
  roles: RoleConfig[];
}

export const LeftSidebar: React.FC<LeftSidebarProps> = ({
  skin,
  blackboard,
  activeTab,
  onSelectTab,
  projects,
  scenes,
  activeSceneId,
  unreadSceneIds,
  onSelectScene,
  onNewScene,
  onOpenNewSceneModal,
  onRenameScene,
  onTogglePinScene,
  onDeleteScene,
  onCreateProject,
  onUpdateProject,
  onPickWorkspaceDir,
  onDeleteProject,
  onMoveSceneToProject,
  roles,
}) => {
  const [editingSceneId, setEditingSceneId] = useState<string | null>(null);
  const [editingSceneTitle, setEditingSceneTitle] = useState('');
  const [projectEditor, setProjectEditor] = useState<ProjectEditor | null>(null);
  const creatingProject = projectEditor?.type === 'create';
  const [searchQuery, setSearchQuery] = useState('');
  const [projectsSectionCollapsed, setProjectsSectionCollapsed] = useState<boolean>(
    loadProjectsSectionCollapsed,
  );
  const [collapsedProjects, setCollapsedProjects] = useState<Set<string>>(loadCollapsedProjects);
  const [draggingSceneId, setDraggingSceneId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget>(null);
  const [contextMenu, setContextMenu] = useState<SceneContextMenuState | null>(null);
  const contextMenuRef = useRef<HTMLDivElement | null>(null);

  const projectIdSet = useMemo(() => new Set(projects.map((p) => p.id)), [projects]);
  const draggingScene = useMemo(
    () => (draggingSceneId ? scenes.find((s) => s.id === draggingSceneId) || null : null),
    [draggingSceneId, scenes],
  );
  const normalizedQuery = searchQuery.trim().toLowerCase();

  const matchesScene = (scene: Scene, q: string): boolean => {
    if (!q) return true;
    if (scene.title.toLowerCase().includes(q)) return true;
    if (scene.workspacePath.toLowerCase().includes(q)) return true;
    return scene.messages.some((m) => m.content.toLowerCase().includes(q));
  };

  const { scenesByProject, unassignedScenes, totalMatchedCount } = useMemo(() => {
    const grouped = new Map<string, Scene[]>();
    for (const p of projects) {
      grouped.set(p.id, []);
    }
    const unassigned: Scene[] = [];

    for (const scene of scenes) {
      const pid = scene.projectId && projectIdSet.has(scene.projectId) ? scene.projectId : undefined;
      if (pid) {
        grouped.get(pid)?.push(scene);
      } else {
        unassigned.push(scene);
      }
    }

    if (!normalizedQuery) {
      return {
        scenesByProject: grouped,
        unassignedScenes: unassigned,
        totalMatchedCount: scenes.length,
      };
    }

    const filteredGrouped = new Map<string, Scene[]>();
    let matchedCount = 0;
    for (const p of projects) {
      const list = grouped.get(p.id) || [];
      const projectNameMatched = p.name.toLowerCase().includes(normalizedQuery);
      const matchedList = projectNameMatched
        ? list
        : list.filter((scene) => matchesScene(scene, normalizedQuery));
      if (projectNameMatched || matchedList.length > 0) {
        filteredGrouped.set(p.id, matchedList);
        matchedCount += matchedList.length;
      }
    }

    const filteredUnassigned = unassigned.filter((scene) => matchesScene(scene, normalizedQuery));
    matchedCount += filteredUnassigned.length;

    return {
      scenesByProject: filteredGrouped,
      unassignedScenes: filteredUnassigned,
      totalMatchedCount: matchedCount,
    };
  }, [projects, projectIdSet, scenes, normalizedQuery]);

  const visibleProjects = useMemo(() => {
    if (!normalizedQuery) return projects;
    return projects.filter((p) => scenesByProject.has(p.id));
  }, [projects, scenesByProject, normalizedQuery]);

  // Close context menu on outside click or Escape
  useEffect(() => {
    if (!contextMenu) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (contextMenuRef.current && !contextMenuRef.current.contains(e.target as Node)) {
        setContextMenu(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContextMenu(null);
    };
    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [contextMenu]);

  const toggleProjectsSectionCollapsed = () => {
    setProjectsSectionCollapsed((prev) => {
      const next = !prev;
      saveProjectsSectionCollapsed(next);
      return next;
    });
  };

  const toggleProjectCollapsed = (projectId: string) => {
    setCollapsedProjects((prev) => {
      const next = new Set(prev);
      if (next.has(projectId)) {
        next.delete(projectId);
      } else {
        next.add(projectId);
      }
      saveCollapsedProjects(next);
      return next;
    });
  };

  const expandProject = (projectId: string) => {
    setCollapsedProjects((prev) => {
      if (!prev.has(projectId)) return prev;
      const next = new Set(prev);
      next.delete(projectId);
      saveCollapsedProjects(next);
      return next;
    });
  };

  // --- Scene actions ---
  const startRenameScene = (scene: Scene, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setContextMenu(null);
    setProjectEditor(null);
    setEditingSceneId(scene.id);
    setEditingSceneTitle(scene.title);
  };

  const commitRenameScene = async (sceneId: string) => {
    const trimmed = editingSceneTitle.trim();
    if (trimmed) {
      await onRenameScene(sceneId, trimmed);
    }
    setEditingSceneId(null);
  };

  const handleTogglePin = async (scene: Scene, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setContextMenu(null);
    await onTogglePinScene(scene.id);
  };

  const handleDeleteSceneClick = async (scene: Scene, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setContextMenu(null);
    if (window.confirm(`确定删除场次「${scene.title}」吗？该场次的本地对话记录将被移除。`)) {
      await onDeleteScene(scene.id);
    }
  };

  // --- Project actions ---
  const startCreateProject = () => {
    setEditingSceneId(null);
    if (projectsSectionCollapsed) {
      setProjectsSectionCollapsed(false);
      saveProjectsSectionCollapsed(false);
    }
    setProjectEditor((current) => current?.type === 'create' ? current : { type: 'create' });
  };

  const closeProjectEditor = () => {
    setProjectEditor((current) => current === projectEditor ? null : current);
  };

  const startEditProject = (project: ProjectGroup, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingSceneId(null);
    setProjectEditor({ type: 'edit', projectId: project.id });
  };

  const handleDeleteProjectClick = async (project: ProjectGroup, count: number, e: React.MouseEvent) => {
    e.stopPropagation();
    const hint =
      count > 0
        ? `组内 ${count} 个场次对话不会被删除，将自动移回「未分类场次」。`
        : '删除后不可恢复。';
    if (window.confirm(`确定删除项目组「${project.name}」吗？${hint}`)) {
      await onDeleteProject(project.id);
    }
  };

  // --- Drag & Drop helpers ---
  const resolveDraggedSceneId = (e: React.DragEvent): string | null => {
    const fromMime = e.dataTransfer.getData(SCENE_DRAG_MIME);
    if (fromMime && scenes.some((s) => s.id === fromMime)) return fromMime;
    if (draggingSceneId && scenes.some((s) => s.id === draggingSceneId)) return draggingSceneId;
    const fromText = e.dataTransfer.getData('text/plain');
    if (fromText && scenes.some((s) => s.id === fromText)) return fromText;
    return null;
  };

  const handleSceneDragStart = (scene: Scene, e: React.DragEvent) => {
    setContextMenu(null);
    setDraggingSceneId(scene.id);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData(SCENE_DRAG_MIME, scene.id);
    e.dataTransfer.setData('text/plain', scene.id);
  };

  const handleSceneDragEnd = () => {
    setDraggingSceneId(null);
    setDropTarget(null);
  };

  const handleProjectDragOver = (projectId: string, e: React.DragEvent) => {
    if (!draggingSceneId) return;
    if (draggingScene?.projectId === projectId) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    if (dropTarget?.type !== 'project' || dropTarget.projectId !== projectId) {
      setDropTarget({ type: 'project', projectId });
    }
  };

  const handleProjectDragLeave = (projectId: string, e: React.DragEvent) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setDropTarget((prev) =>
      prev?.type === 'project' && prev.projectId === projectId ? null : prev,
    );
  };

  const handleProjectDrop = async (projectId: string, e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const sceneId = resolveDraggedSceneId(e);
    setDraggingSceneId(null);
    setDropTarget(null);
    if (!sceneId) return;
    const targetScene = scenes.find((s) => s.id === sceneId);
    if (!targetScene || targetScene.projectId === projectId) return;
    expandProject(projectId);
    await onMoveSceneToProject(sceneId, projectId);
  };

  const handleUnassignedDragOver = (e: React.DragEvent) => {
    if (!draggingSceneId) return;
    const currentProjectId =
      draggingScene?.projectId && projectIdSet.has(draggingScene.projectId)
        ? draggingScene.projectId
        : undefined;
    if (!currentProjectId) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    if (dropTarget?.type !== 'unassigned') {
      setDropTarget({ type: 'unassigned' });
    }
  };

  const handleUnassignedDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setDropTarget((prev) => (prev?.type === 'unassigned' ? null : prev));
  };

  const handleUnassignedDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const sceneId = resolveDraggedSceneId(e);
    setDraggingSceneId(null);
    setDropTarget(null);
    if (!sceneId) return;
    const targetScene = scenes.find((s) => s.id === sceneId);
    if (!targetScene?.projectId) return;
    await onMoveSceneToProject(sceneId, null);
  };

  const openSceneContextMenu = (scene: Scene, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const menuWidth = 196;
    const approxHeight = 140 + projects.length * 30;
    const x = Math.min(e.clientX, Math.max(8, window.innerWidth - menuWidth - 8));
    const y = Math.min(e.clientY, Math.max(8, window.innerHeight - approxHeight - 8));
    setContextMenu({ sceneId: scene.id, x, y });
  };

  const navItems: { id: NavTab; label: string; icon: React.ReactNode }[] = [
    { id: 'stage', label: '主控台', icon: <Clapperboard className="w-4 h-4" /> },
    { id: 'roles', label: '员工职位库', icon: <Users className="w-4 h-4" /> },
    { id: 'engines', label: '双引擎状态', icon: <Cpu className="w-4 h-4" /> },
  ];

  const renderSceneCard = (scene: Scene, nested: boolean) => {
    const isSelected = activeTab === 'stage' && scene.id === activeSceneId;
    const activeRoleCount = Object.keys(scene.roleSessions || {}).length;
    const isRunning = scene.messages.some((m) => m.status === 'running');
    const hasUnread = unreadSceneIds.has(scene.id);
    const isEditing = editingSceneId === scene.id;
    const isDragging = draggingSceneId === scene.id;

    return (
      <div
        key={scene.id}
        draggable={!isEditing}
        onDragStart={(e) => handleSceneDragStart(scene, e)}
        onDragEnd={handleSceneDragEnd}
        onContextMenu={(e) => openSceneContextMenu(scene, e)}
        onClick={() => {
          onSelectScene(scene.id);
          onSelectTab('stage');
        }}
        className={`group relative rounded-xl transition-all ${
          nested ? 'px-2.5 py-2' : 'px-3 py-2.5'
        } ${
          isEditing ? 'cursor-default' : 'cursor-pointer'
        } ${
          isDragging
            ? 'opacity-45 border-[1.5px] border-dashed border-zinc-400 bg-[#121214]'
            : isSelected
              ? 'bg-[#18181C] border-[1.5px] border-[#F4F4F5] comic-shadow-sm'
              : 'bg-[#121214]/85 border-[1.5px] border-[#222226] hover:border-[#3F3F46]'
        }`}
      >
        {isEditing ? (
          <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
            <input
              type="text"
              value={editingSceneTitle}
              onChange={(e) => setEditingSceneTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void commitRenameScene(scene.id);
                if (e.key === 'Escape') setEditingSceneId(null);
              }}
              autoFocus
              className="flex-1 min-w-0 px-2 py-1 text-xs rounded bg-[#0A0A0B] border border-white text-white focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void commitRenameScene(scene.id)}
              className="p-1 rounded bg-white text-[#0A0A0B]"
              aria-label="保存名称"
            >
              <Check className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => setEditingSceneId(null)}
              className="p-1 rounded bg-[#27272A] text-zinc-300"
              aria-label="取消"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        ) : (
          <>
            <div className="flex items-start justify-between gap-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <GripVertical
                  className="w-3 h-3 text-zinc-600 opacity-0 group-hover:opacity-100 transition-opacity shrink-0 -ml-1 cursor-grab active:cursor-grabbing"
                  aria-hidden="true"
                />
                {isRunning ? (
                  <span
                    className="w-2 h-2 rounded-full bg-white animate-comic-pulse shrink-0"
                    title="执行中"
                  />
                ) : hasUnread ? (
                  <span
                    className="w-2 h-2 rounded-full bg-emerald-400 shrink-0"
                    title="后台场次有新完成回复"
                  />
                ) : null}
                {scene.pinned && (
                  <Pin className="w-3 h-3 text-zinc-300 shrink-0 fill-current" />
                )}
                <span
                  className={`text-xs font-bold truncate ${
                    isSelected ? 'text-white' : 'text-zinc-200'
                  }`}
                >
                  {scene.title}
                </span>
              </div>
              <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                <button
                  type="button"
                  onClick={(e) => void handleTogglePin(scene, e)}
                  title={scene.pinned ? '取消置顶' : '置顶场次'}
                  className={`p-1 rounded hover:bg-[#27272A] ${
                    scene.pinned ? 'text-white' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  <Pin className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={(e) => startRenameScene(scene, e)}
                  title="重命名场次"
                  className="p-1 rounded hover:bg-[#27272A] text-zinc-400 hover:text-white"
                >
                  <Pencil className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={(e) => void handleDeleteSceneClick(scene, e)}
                  title="删除场次"
                  className="p-1 rounded hover:bg-[#27272A] text-zinc-400 hover:text-white"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            </div>

            <div className="mt-1.5 flex items-center justify-between text-[10px] text-zinc-400">
              <span className="inline-flex items-center gap-1">
                <Users className="w-3 h-3" />
                {activeRoleCount > 0 ? `${activeRoleCount} 位已进组` : `${roles.length} 位待命`}
              </span>
              <span className="inline-flex items-center gap-1 font-mono">
                <MessageSquare className="w-2.5 h-2.5" />
                {scene.messages.length}
              </span>
            </div>
          </>
        )}
      </div>
    );
  };

  const contextMenuScene = contextMenu
    ? scenes.find((s) => s.id === contextMenu.sceneId) || null
    : null;
  const isUnassignedDropActive = dropTarget?.type === 'unassigned';
  const draggingFromProject = Boolean(
    draggingScene?.projectId && projectIdSet.has(draggingScene.projectId),
  );

  return (
    <aside
      className={`w-[260px] shrink-0 h-full border-r-[1.5px] border-[#26262A] flex flex-col select-none ${blackboard ? 'sidebar-blackboard-bg' : 'comic-dot-bg'}`}
      style={
        blackboard
          ? { backgroundImage: `url("${import.meta.env.BASE_URL}backgrounds/bg-a-left.png")` }
          : undefined
      }
    >
      {/* Brand Header */}
      <div className={`px-4 pb-3 border-b border-[#222226] ${isMockMode ? 'pt-4' : 'pt-10 app-drag'}`}>
        <div className="flex items-center gap-3 app-no-drag">
          <WorkbenchLogo skin={skin} className="h-10 w-10" />
          <div className="min-w-0">
            <h1 className="text-[15px] font-extrabold tracking-tight text-white truncate">
              BochiraStudio
            </h1>
            <p className="text-[11px] font-mono text-zinc-400 tracking-wide truncate">
              Antigravity × Codex
            </p>
            {isMockMode && (
              <span className="inline-block mt-1 px-1.5 py-0.5 rounded bg-[#18181C] border border-[#323238] text-[9px] font-mono text-zinc-300">
                Web 预览模式
              </span>
            )}
          </div>
        </div>

        {/* High-contrast CTA */}
        <div className="app-no-drag mt-3.5 flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onNewScene(null)}
            title="直接新建对话，发首条消息后自动命名"
            className="flex-1 py-2.5 px-3 rounded-xl comic-btn-primary text-xs font-extrabold flex items-center justify-center gap-1.5"
          >
            <Plus className="w-4 h-4 stroke-[2.5]" />
            新建剧组场次
          </button>
          {onOpenNewSceneModal && (
            <button
              type="button"
              onClick={() => onOpenNewSceneModal(null)}
              title="自定义目录/角色新建场次"
              aria-label="自定义新建场次"
              className="p-2.5 rounded-xl comic-btn-outline text-zinc-300 hover:text-white shrink-0"
            >
              <SlidersHorizontal className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Navigation Tabs */}
      <nav className="px-3 py-3 space-y-1 border-b border-[#222226]">
        {navItems.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-bold transition-all ${
                active
                  ? 'bg-white text-[#0A0A0B] border-[1.5px] border-white comic-shadow-muted'
                  : 'text-zinc-300 border-[1.5px] border-transparent hover:bg-[#18181C] hover:text-white hover:border-[#2E2E32]'
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Search + Projects + Unassigned Scenes */}
      <div className="flex-1 min-h-0 flex flex-col px-3 pt-3">
        {/* Search Box */}
        <div className="relative mb-2.5">
          <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="搜索项目组、场次或聊天..."
            className="w-full pl-8 pr-7 py-1.5 rounded-xl bg-[#0A0A0B] border border-[#26262A] focus:border-white focus:outline-none text-xs text-zinc-100 placeholder:text-zinc-500"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-white"
              aria-label="清空搜索"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto pb-3 pr-0.5 space-y-3">
          {normalizedQuery && visibleProjects.length === 0 && unassignedScenes.length === 0 ? (
            <div className="px-3 py-6 text-center rounded-xl border border-dashed border-[#2E2E32] text-xs text-zinc-500">
              未找到匹配的项目组或场次
            </div>
          ) : (
            <>
              {/* Section 1: Project Groups */}
              {(() => {
                const isProjectsSectionCollapsed =
                  !normalizedQuery && !creatingProject && projectsSectionCollapsed;
                const anyProjectRunning = projects.some((p) =>
                  (scenesByProject.get(p.id) || []).some((s) =>
                    s.messages.some((m) => m.status === 'running'),
                  ),
                );
                const anyProjectUnread = projects.some((p) =>
                  (scenesByProject.get(p.id) || []).some((s) => unreadSceneIds.has(s.id)),
                );
                return (
              <section aria-label="项目组">
                <div
                  onDragOver={(e) => {
                    if (draggingSceneId && isProjectsSectionCollapsed) {
                      e.preventDefault();
                      setProjectsSectionCollapsed(false);
                      saveProjectsSectionCollapsed(false);
                    }
                  }}
                  className="flex items-center justify-between px-1 mb-1.5"
                >
                  <button
                    type="button"
                    onClick={toggleProjectsSectionCollapsed}
                    aria-expanded={!isProjectsSectionCollapsed}
                    title={isProjectsSectionCollapsed ? '展开全部项目组' : '整体收起项目组'}
                    className="flex items-center gap-1.5 text-left group/sec hover:text-white transition-colors"
                  >
                    {isProjectsSectionCollapsed ? (
                      <ChevronRight className="w-3.5 h-3.5 text-zinc-400 group-hover/sec:text-white shrink-0" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 text-zinc-400 group-hover/sec:text-white shrink-0" />
                    )}
                    <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400 group-hover/sec:text-zinc-200">
                      项目组
                    </span>
                    <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-[#18181B] border border-[#2E2E32] text-zinc-400">
                      {projects.length}
                    </span>
                    {isProjectsSectionCollapsed && anyProjectRunning && (
                      <span
                        className="w-1.5 h-1.5 rounded-full bg-white animate-comic-pulse shrink-0"
                        title="项目组内有场次执行中"
                      />
                    )}
                    {isProjectsSectionCollapsed && !anyProjectRunning && anyProjectUnread && (
                      <span
                        className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0"
                        title="项目组内有未读完成回复"
                      />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={startCreateProject}
                    title="新建项目组"
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-lg text-[10px] font-bold text-zinc-300 border border-[#2E2E32] bg-[#141418] hover:border-white hover:text-white transition-colors"
                  >
                    <FolderPlus className="w-3 h-3" />
                    新建
                  </button>
                </div>

                {!isProjectsSectionCollapsed && (
                  <>
                {creatingProject && (
                  <div className="mb-2">
                    <ProjectForm
                      onPickWorkspaceDir={onPickWorkspaceDir}
                      onSave={(name, color, workspacePath) =>
                        onCreateProject({
                          name,
                          color: color ?? undefined,
                          workspacePath: workspacePath ?? undefined,
                        })
                      }
                      onClose={closeProjectEditor}
                    />
                  </div>
                )}

                {visibleProjects.length === 0 && !creatingProject ? (
                  !normalizedQuery && (
                    <button
                      type="button"
                      onClick={startCreateProject}
                      className="w-full px-3 py-2.5 text-left rounded-xl border border-dashed border-[#2E2E32] hover:border-zinc-400 bg-[#101013]/60 text-[11px] text-zinc-400 hover:text-zinc-200 transition-colors flex items-center gap-2"
                    >
                      <FolderPlus className="w-3.5 h-3.5 shrink-0 text-zinc-400" />
                      <span>新建项目组，把相关场次拖进来归类</span>
                    </button>
                  )
                ) : (
                  <div className="space-y-1.5">
                    {visibleProjects.map((project) => {
                      const projectScenes = scenesByProject.get(project.id) || [];
                      const isCollapsed = !normalizedQuery && collapsedProjects.has(project.id);
                      const isEditingProject =
                        projectEditor?.type === 'edit' && projectEditor.projectId === project.id;
                      const colorMeta = getProjectColorMeta(project.color);
                      const ProjectFolder = isCollapsed ? Folder : FolderOpen;
                      const isDropActive =
                        dropTarget?.type === 'project' && dropTarget.projectId === project.id;
                      const hasRunning = projectScenes.some((s) =>
                        s.messages.some((m) => m.status === 'running'),
                      );
                      const hasUnread = projectScenes.some((s) => unreadSceneIds.has(s.id));

                      return (
                        <div
                          key={project.id}
                          onDragOver={(e) => handleProjectDragOver(project.id, e)}
                          onDragLeave={(e) => handleProjectDragLeave(project.id, e)}
                          onDrop={(e) => void handleProjectDrop(project.id, e)}
                          className={`rounded-xl transition-all border-[1.5px] ${
                            isDropActive
                              ? 'border-white bg-[#1B1B22] comic-shadow-sm'
                              : 'border-[#242429] bg-[#101013]/80'
                          }`}
                        >
                          {isEditingProject ? (
                            <ProjectForm
                              project={project}
                              onPickWorkspaceDir={onPickWorkspaceDir}
                              onSave={(name, color, workspacePath) =>
                                onUpdateProject({ id: project.id, name, color, workspacePath })
                              }
                              onClose={closeProjectEditor}
                            />
                          ) : (
                            <div
                              onClick={() => toggleProjectCollapsed(project.id)}
                              className="group/proj relative flex items-center justify-between gap-1 px-2.5 py-2 cursor-pointer rounded-t-xl hover:bg-[#17171C] transition-colors"
                            >
                              {colorMeta && (
                                <span
                                  className="absolute left-0 top-2 bottom-2 w-0.5 rounded-full"
                                  style={{ backgroundColor: colorMeta.hex }}
                                  title={`${colorMeta.label} · ${colorMeta.priorityLabel}`}
                                />
                              )}
                              <div className="flex items-center gap-1.5 min-w-0">
                                {isCollapsed ? (
                                  <ChevronRight className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                                ) : (
                                  <ChevronDown className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                                )}
                                <ProjectFolder
                                  className={`w-3.5 h-3.5 shrink-0 ${isCollapsed ? 'text-zinc-300' : 'text-white'}`}
                                  style={{ color: colorMeta?.hex }}
                                />
                                <div className="min-w-0">
                                  <span className="block text-xs font-extrabold text-zinc-100 truncate">
                                    {project.name}
                                  </span>
                                  {project.workspacePath && (
                                    <span
                                      className="block truncate text-[10px] text-zinc-400"
                                      title={project.workspacePath}
                                    >
                                      {getDirectoryLabel(project.workspacePath)}
                                    </span>
                                  )}
                                </div>
                                {isCollapsed && hasRunning && (
                                  <span
                                    className="w-1.5 h-1.5 rounded-full bg-white animate-comic-pulse shrink-0"
                                    title="组内有场次执行中"
                                  />
                                )}
                                {isCollapsed && !hasRunning && hasUnread && (
                                  <span
                                    className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0"
                                    title="组内有未读完成回复"
                                  />
                                )}
                              </div>

                              {isDropActive ? (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-white text-[#0A0A0B] shrink-0">
                                  移入此组
                                </span>
                              ) : (
                                <div className="flex items-center shrink-0">
                                  <span className="text-[10px] font-mono text-zinc-500 px-1 group-hover/proj:hidden">
                                    {projectScenes.length}
                                  </span>
                                  <div className="hidden group-hover/proj:flex items-center gap-0.5">
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        expandProject(project.id);
                                        onNewScene(project.id);
                                      }}
                                      title={`在「${project.name}」内新建场次`}
                                      className="p-1 rounded hover:bg-[#27272A] text-zinc-400 hover:text-white"
                                    >
                                      <Plus className="w-3 h-3" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={(e) => startEditProject(project, e)}
                                      title="编辑项目组"
                                      className="p-1 rounded hover:bg-[#27272A] text-zinc-400 hover:text-white"
                                    >
                                      <Pencil className="w-3 h-3" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={(e) =>
                                        void handleDeleteProjectClick(
                                          project,
                                          projectScenes.length,
                                          e,
                                        )
                                      }
                                      title="删除项目组"
                                      className="p-1 rounded hover:bg-[#27272A] text-zinc-400 hover:text-white"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          )}

                          {/* Project Children Scenes */}
                          {!isCollapsed && (
                            <div className="px-2 pb-2 pt-0.5">
                              <div className="ml-2 pl-2 border-l border-[#2A2A30] space-y-1.5">
                                {projectScenes.length === 0 ? (
                                  <div
                                    className={`px-2.5 py-2 rounded-lg border border-dashed text-[11px] text-center transition-colors ${
                                      isDropActive
                                        ? 'border-white text-white bg-white/5'
                                        : 'border-[#2A2A30] text-zinc-500'
                                    }`}
                                  >
                                    {isDropActive ? '松手移入该项目组' : '将场次拖入此处'}
                                  </div>
                                ) : (
                                  projectScenes.map((scene) => renderSceneCard(scene, true))
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
                  </>
                )}
              </section>
                );
              })()}

              {/* Divider between Project Groups and Unassigned Scenes */}
              <div className="border-t border-[#242429]" />

              {/* Section 2: Unassigned Scenes (Drop Zone to move out of Project Groups) */}
              <section
                aria-label="未分类场次"
                onDragOver={handleUnassignedDragOver}
                onDragLeave={handleUnassignedDragLeave}
                onDrop={(e) => void handleUnassignedDrop(e)}
                className={`rounded-xl transition-all ${
                  isUnassignedDropActive
                    ? 'p-1.5 -mx-1.5 bg-[#18181E] border-[1.5px] border-dashed border-white'
                    : draggingFromProject
                      ? 'p-1.5 -mx-1.5 border-[1.5px] border-dashed border-[#3F3F46]'
                      : ''
                }`}
              >
                <div className="flex items-center justify-between px-1 mb-1.5">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                    未分类场次
                  </span>
                  {isUnassignedDropActive ? (
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-white text-[#0A0A0B]">
                      松手移出项目组
                    </span>
                  ) : (
                    <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-[#18181B] border border-[#2E2E32] text-zinc-400">
                      {normalizedQuery
                        ? `${unassignedScenes.length}/${totalMatchedCount}`
                        : unassignedScenes.length}
                    </span>
                  )}
                </div>

                <div className="space-y-1.5">
                  {unassignedScenes.length === 0 ? (
                    <div
                      className={`px-3 py-4 text-center rounded-xl border border-dashed text-[11px] transition-colors ${
                        isUnassignedDropActive
                          ? 'border-white text-white bg-white/5'
                          : 'border-[#2E2E32] text-zinc-500'
                      }`}
                    >
                      {isUnassignedDropActive
                        ? '松手将场次移回未分类'
                        : scenes.length === 0
                          ? '暂无场次，点击上方按钮新建'
                          : projects.length > 0
                            ? '全部场次已归入项目组，拖回此处可取消分类'
                            : '暂无未分类场次'}
                    </div>
                  ) : (
                    unassignedScenes.map((scene) => renderSceneCard(scene, false))
                  )}
                </div>
              </section>
            </>
          )}
        </div>
      </div>

      {/* Footer Crew Summary */}
      <div className="relative px-4 py-3 border-t border-[#222226] bg-[#0B0B0D]/85 flex flex-col items-start gap-2 hover:bg-[#141417] transition-colors">
        <div className="flex items-center -space-x-1">
          {roles.slice(0, 7).map((role) => (
            <Avatar key={role.id} src={role.avatarPath} alt={role.handle} size="sm" />
          ))}
        </div>
        <button
          type="button"
          onClick={() => onSelectTab('roles')}
          className="text-[11px] font-bold text-zinc-200 text-left after:absolute after:inset-0"
          title="管理员工职位库"
        >
          {roles.length} 位员工就位
        </button>
      </div>

      <div className="shrink-0 px-2.5 py-2 border-t border-[#222226] bg-[#0B0B0D]/85">
        <button
          type="button"
          aria-current={activeTab === 'settings' ? 'page' : undefined}
          onClick={() => onSelectTab('settings')}
          className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-semibold transition-colors ${
            activeTab === 'settings' ? 'bg-[#232327] text-white' : 'text-zinc-400 hover:bg-[#18181C] hover:text-white'
          }`}
        >
          <Settings className="h-4 w-4" />
          设置
        </button>
      </div>

      {/* Right-Click Quick Move / Manage Context Menu */}
      {contextMenu && contextMenuScene && (
        <div
          ref={contextMenuRef}
          style={{ left: contextMenu.x, top: contextMenu.y }}
          className="fixed z-50 w-48 rounded-xl bg-[#141418] border-[1.5px] border-[#F4F4F5] comic-shadow py-1.5 text-xs text-zinc-200"
        >
          <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-zinc-500">
            归类到项目组
          </div>
          {projects.length === 0 ? (
            <button
              type="button"
              onClick={() => {
                setContextMenu(null);
                startCreateProject();
              }}
              className="w-full px-2.5 py-1.5 text-left flex items-center gap-2 hover:bg-[#23232A] text-zinc-300"
            >
              <FolderPlus className="w-3.5 h-3.5 text-zinc-400" />
              <span>新建项目组...</span>
            </button>
          ) : (
            projects.map((project) => {
              const inThisProject = contextMenuScene.projectId === project.id;
              return (
                <button
                  key={project.id}
                  type="button"
                  onClick={() => {
                    setContextMenu(null);
                    if (!inThisProject) {
                      expandProject(project.id);
                      void onMoveSceneToProject(contextMenuScene.id, project.id);
                    }
                  }}
                  className="w-full px-2.5 py-1.5 text-left flex items-center justify-between gap-2 hover:bg-[#23232A]"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <Folder className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                    <span className="truncate">{project.name}</span>
                  </span>
                  {inThisProject && <Check className="w-3.5 h-3.5 text-white shrink-0" />}
                </button>
              );
            })
          )}
          {contextMenuScene.projectId && (
            <button
              type="button"
              onClick={() => {
                setContextMenu(null);
                void onMoveSceneToProject(contextMenuScene.id, null);
              }}
              className="w-full px-2.5 py-1.5 text-left flex items-center gap-2 hover:bg-[#23232A] text-zinc-300"
            >
              <FolderOutput className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
              <span>移出项目组</span>
            </button>
          )}
          <div className="my-1 border-t border-[#26262C]" />
          <button
            type="button"
            onClick={() => void handleTogglePin(contextMenuScene)}
            className="w-full px-2.5 py-1.5 text-left flex items-center gap-2 hover:bg-[#23232A]"
          >
            <Pin className="w-3.5 h-3.5 text-zinc-400" />
            <span>{contextMenuScene.pinned ? '取消置顶' : '置顶场次'}</span>
          </button>
          <button
            type="button"
            onClick={() => startRenameScene(contextMenuScene)}
            className="w-full px-2.5 py-1.5 text-left flex items-center gap-2 hover:bg-[#23232A]"
          >
            <Pencil className="w-3.5 h-3.5 text-zinc-400" />
            <span>重命名场次</span>
          </button>
          <button
            type="button"
            onClick={() => void handleDeleteSceneClick(contextMenuScene)}
            className="w-full px-2.5 py-1.5 text-left flex items-center gap-2 hover:bg-[#23232A] text-zinc-300 hover:text-white"
          >
            <Trash2 className="w-3.5 h-3.5 text-zinc-400" />
            <span>删除场次</span>
          </button>
        </div>
      )}
    </aside>
  );
};
