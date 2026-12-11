/// <reference types="vite/client" />
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FolderOpen,
  Terminal,
  Square,
  ChevronRight,
  ChevronDown,
  Lock,
  Shield,
  Send,
  Loader2,
  Trash2,
  AlertTriangle,
  Sparkles,
  Copy,
  Check,
  RotateCw,
  Pencil,
  Reply,
  Paperclip,
  Image as ImageIcon,
  Download,
  PanelRightClose,
  PanelRightOpen,
  Brain,
  X,
  Users,
  RotateCcw,
  Globe,
  LayoutGrid,
  Columns3,
  MessageSquare,
  MessageCircleQuestion,
  ArrowDown,
} from 'lucide-react';
import { getProjectColorMeta, MAX_SELECTED_SKILLS, STUDIO_SKINS, type StudioSkin, type ChatMessage, type MessageAttachment, type ProjectGroup, type RoleConfig, type Scene, type SharedSkillEntry } from '../../shared/types';
import { Avatar } from './Avatar';
import { WorkbenchLogo } from './WorkbenchLogo';
import { MarkdownContent } from './MarkdownContent';
import { MonitorViews } from './MonitorViews';
import { formatEngineModel } from '../lib/presets';
import { api, isMockMode } from '../lib/api';
import {
  buildSceneMonitorList,
  deriveMessageProgress,
  isNearBottom,
  type StageViewMode,
} from '../lib/stageMonitor';

interface MainStageProps {
  skin: StudioSkin;
  stageTheme: 'bg-a' | 'dots';
  scene: Scene | null;
  projects: ProjectGroup[];
  onMoveSceneToProject: (sceneId: string, projectId: string | null) => Promise<void>;
  roles: RoleConfig[];
  draft: string;
  attachments: MessageAttachment[];
  sharedSkills: SharedSkillEntry[];
  egoBrowserAvailable: boolean;
  onDraftChange: (sceneId: string, value: string | ((prev: string) => string)) => void;
  onAttachmentsChange: (
    sceneId: string,
    updater: MessageAttachment[] | ((prev: MessageAttachment[]) => MessageAttachment[]),
  ) => void;
  inspectorOpen: boolean;
  onToggleInspector: () => void;
  sideChatOpen: boolean;
  sideChatRunning: boolean;
  onToggleSideChat: () => void;
  onSideChatTopChange: (top: number) => void;
  onSendMessage: (
    sceneId: string,
    content: string,
    attachments?: MessageAttachment[],
    skillSlugs?: string[],
  ) => Promise<void>;
  onStopRun: (messageId?: string) => Promise<void>;
  onDeleteMessage: (messageId: string) => Promise<void>;
  onRegenerateMessage: (msg: ChatMessage) => Promise<void>;
  onResetRoleSession: (roleId: string) => Promise<void>;
  onChangeDefaultRole: (roleId: string) => Promise<void>;
  onToggleEgoBrowser: (sceneId: string, enabled: boolean) => Promise<void>;
  onToggleAutoDispatch: (sceneId: string, enabled: boolean) => Promise<void>;
  onPickFiles: () => Promise<string[]>;
  onPickImages: () => Promise<MessageAttachment[]>;
  onSaveClipboardImage: (payload: {
    sceneId: string;
    name?: string;
    mimeType: string;
    base64: string;
  }) => Promise<MessageAttachment>;
  onImportAttachmentPaths: (paths: string[]) => Promise<MessageAttachment[]>;
  onRevealAttachment: (filePath: string) => Promise<void>;
  onOpenLocalFile: (filePath: string) => Promise<void>;
  onOpenExternalUrl: (url: string) => Promise<void>;
  onExportMarkdown: () => void;
  onOpenFinder: () => Promise<void>;
  onOpenTerminal: () => Promise<void>;
  onAgyWebLogin: () => Promise<void>;
  onClearMessages: () => Promise<void>;
  onCreateFirstScene: () => void;
  warnings: string[];
  onDismissWarnings: () => void;
}

function getAttachmentImageSrc(att: MessageAttachment): string {
  if (att.previewUrl) return att.previewUrl;
  if (isMockMode) return '';
  return `bochira-media://local?path=${encodeURIComponent(att.path)}`;
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('读取文件失败'));
    reader.readAsDataURL(blob);
  });
}

function isExternalFileDrag(dt: DataTransfer | null): boolean {
  if (!dt) return false;
  const types = Array.from(dt.types || []);
  if (types.some((t) => t.startsWith('application/x-bochira-'))) return false;
  return types.includes('Files') || types.includes('text/uri-list') || types.includes('public.file-url');
}

function extractPathsFromUriList(uriList: string): string[] {
  if (!uriList) return [];
  const paths: string[] = [];
  for (const rawLine of uriList.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (/^file:\/\//i.test(line)) {
      try {
        const u = new URL(line);
        const decoded = decodeURIComponent(u.pathname);
        if (decoded) paths.push(decoded);
      } catch {
        // ignore malformed URI
      }
    }
  }
  return paths;
}

function getFileTypeBadge(fileName: string): { label: string; badgeClass: string } {
  const ext = (fileName.split('.').pop() || '').toLowerCase();
  if (ext === 'pdf') return { label: 'PDF', badgeClass: 'bg-rose-500/20 text-rose-300 border-rose-500/40' };
  if (['doc', 'docx', 'rtf', 'pages'].includes(ext)) return { label: 'DOC', badgeClass: 'bg-sky-500/20 text-sky-300 border-sky-500/40' };
  if (['xls', 'xlsx', 'csv', 'numbers'].includes(ext)) return { label: 'XLS', badgeClass: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' };
  if (['ppt', 'pptx', 'key'].includes(ext)) return { label: 'PPT', badgeClass: 'bg-amber-500/20 text-amber-300 border-amber-500/40' };
  if (['md', 'txt', 'json', 'yaml', 'yml'].includes(ext)) return { label: ext.toUpperCase(), badgeClass: 'bg-violet-500/20 text-violet-300 border-violet-500/40' };
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) return { label: 'ZIP', badgeClass: 'bg-orange-500/20 text-orange-300 border-orange-500/40' };
  if (ext && ext.length <= 4) return { label: ext.toUpperCase(), badgeClass: 'bg-zinc-700/60 text-zinc-200 border-zinc-600' };
  return { label: 'FILE', badgeClass: 'bg-zinc-700/60 text-zinc-200 border-zinc-600' };
}

function summarizeLogs(logs: string[]) {
  let thoughts = 0;
  let commands = 0;
  let steps = 0;
  let errors = 0;
  for (const line of logs) {
    if (line.startsWith('[思考]')) thoughts += 1;
    else if (line.startsWith('[命令]')) commands += 1;
    else if (line.startsWith('[步骤]') || line.startsWith('[事件]')) steps += 1;
    if (
      line.startsWith('[错误]') ||
      line.startsWith('[失败]') ||
      line.startsWith('[引擎错误]') ||
      line.startsWith('[警告]') ||
      line.includes('(ERROR)') ||
      line.includes('(FAILED)')
    ) {
      errors += 1;
    }
  }
  return { thoughts, commands, steps, errors };
}

function classifyLogLine(line: string): string {
  if (
    line.startsWith('[错误]') ||
    line.startsWith('[失败]') ||
    line.startsWith('[引擎错误]') ||
    line.startsWith('[stderr]') ||
    line.includes('(ERROR)') ||
    line.includes('(FAILED)')
  ) {
    return 'text-amber-300';
  }
  if (line.startsWith('[警告]')) return 'text-amber-200';
  if (line.startsWith('[命令]') || line.startsWith('[命令完成]')) return 'text-zinc-100';
  if (line.startsWith('[思考]')) return 'text-zinc-300 italic';
  if (line.startsWith('[完成]') || line.startsWith('[结束]')) return 'text-zinc-200 font-semibold';
  return 'text-zinc-400';
}

const MessageLogDrawer: React.FC<{
  logs: string[];
  isRunning: boolean;
  durationMs?: number;
}> = ({ logs, isRunning, durationMs }) => {
  const [open, setOpen] = useState(isRunning);
  const logBoxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isRunning) setOpen(true);
  }, [isRunning]);

  // 仅滚动日志抽屉自身内部，避免 scrollIntoView 冒泡把外层聊天记录拽回最底部
  useEffect(() => {
    if (open && isRunning && logBoxRef.current) {
      logBoxRef.current.scrollTop = logBoxRef.current.scrollHeight;
    }
  }, [logs.length, open, isRunning]);

  const stats = useMemo(() => summarizeLogs(logs || []), [logs]);

  if (!logs || logs.length === 0) return null;

  const summaryParts: string[] = [];
  if (stats.thoughts > 0) summaryParts.push(`思考 ${stats.thoughts}`);
  if (stats.steps > 0) summaryParts.push(`步骤 ${stats.steps}`);
  if (stats.commands > 0) summaryParts.push(`命令 ${stats.commands}`);
  if (stats.errors > 0) summaryParts.push(`告警 ${stats.errors}`);
  if (typeof durationMs === 'number' && durationMs > 0) {
    summaryParts.push(`${(durationMs / 1000).toFixed(1)}s`);
  }

  return (
    <div className="mt-2.5 rounded-xl border border-[#2A2A2F] bg-[#09090B] overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between gap-2 px-3 py-1.5 text-[11px] font-mono text-zinc-400 hover:text-white hover:bg-[#141418] transition-colors"
      >
        <span className="flex items-center gap-1.5 min-w-0 truncate">
          {open ? (
            <ChevronDown className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 shrink-0" />
          )}
          <Brain className="w-3 h-3 shrink-0 text-zinc-300" />
          <span className="font-sans font-semibold text-zinc-200">思考与执行轨迹</span>
          <span className="px-1.5 py-0.5 rounded bg-[#1C1C20] text-[10px] text-zinc-300 truncate">
            {summaryParts.length > 0 ? summaryParts.join(' · ') : `${logs.length} 行`}
          </span>
        </span>
        {isRunning ? (
          <span className="inline-flex items-center gap-1 text-[10px] text-white shrink-0">
            <span className="w-1.5 h-1.5 rounded-full bg-white animate-comic-pulse" />
            实时流
          </span>
        ) : (
          <span className="text-[10px] text-zinc-500 shrink-0">{logs.length} 行</span>
        )}
      </button>
      {open && (
        <div
          ref={logBoxRef}
          className="px-3 py-2 border-t border-[#222226] max-h-56 overflow-y-auto font-mono text-[11px] leading-relaxed space-y-0.5"
        >
          {logs.map((line, idx) => (
            <div key={idx} className={`whitespace-pre-wrap break-all ${classifyLogLine(line)}`}>
              {line}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

function ProjectPicker({ projects, projectId, disabled, openUp, onSelect }: {
  projects: ProjectGroup[];
  projectId?: string;
  disabled: boolean;
  openUp?: boolean;
  onSelect: (projectId: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const selected = projects.find((project) => project.id === projectId) ?? null;
  const renderProject = (project: ProjectGroup | null) => {
    const color = getProjectColorMeta(project?.color)?.hex;
    const path = project?.workspacePath;
    const directory = path?.split(/[\\/]/).filter(Boolean).pop() || path;
    return (
      <>
        <span className="h-2 w-2 shrink-0 rounded-full bg-zinc-600" style={{ backgroundColor: color }} />
        <span className="truncate">{project?.name ?? '未分类场次'}</span>
        {directory && <span className="truncate text-zinc-400" title={path}>{directory}</span>}
      </>
    );
  };

  return (
    <div
      className="relative inline-flex max-w-full min-w-0 flex-wrap items-center gap-1.5 text-xs"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          event.stopPropagation();
          setOpen(false);
          buttonRef.current?.focus();
        }
      }}
    >
      <span className="shrink-0 font-semibold text-zinc-400">所属项目组</span>
      <button
        ref={buttonRef}
        type="button"
        aria-label={`所属项目组，${selected?.name ?? '未分类场次'}`}
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen(!open)}
        className="inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-lg border border-[#323238] bg-[#0A0A0B] px-2 py-1 text-zinc-100 enabled:hover:border-white disabled:opacity-40"
      >
        {renderProject(selected)}
        <ChevronDown className="h-3 w-3 shrink-0 text-zinc-400" />
      </button>
      {open && (
        <div className={`absolute left-0 z-30 max-h-48 w-64 overflow-y-auto rounded-xl border border-[#3F3F46] bg-[#121214] p-1 text-left shadow-lg ${openUp ? 'bottom-full mb-2' : 'top-full mt-2'}`}>
          {[null, ...projects].map((project) => (
            <button
              key={project?.id ?? 'unassigned'}
              type="button"
              aria-pressed={selected === project}
              onClick={() => {
                setOpen(false);
                buttonRef.current?.focus();
                if (selected !== project) onSelect(project?.id ?? null);
              }}
              className="flex w-full min-w-0 items-center gap-2 rounded-lg px-2 py-1.5 text-left text-zinc-200 hover:bg-[#23232A]"
            >
              {renderProject(project)}
              {selected === project && <Check className="ml-auto h-3 w-3 shrink-0 text-white" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export const MainStage: React.FC<MainStageProps> = ({
  skin,
  stageTheme,
  scene,
  projects,
  onMoveSceneToProject,
  roles,
  draft,
  attachments,
  onDraftChange,
  onAttachmentsChange,
  inspectorOpen,
  onToggleInspector,
  sideChatOpen,
  sideChatRunning,
  onToggleSideChat,
  onSideChatTopChange,
  onSendMessage,
  onStopRun,
  onDeleteMessage,
  onRegenerateMessage,
  onResetRoleSession,
  onChangeDefaultRole,
  onToggleAutoDispatch,
  onToggleEgoBrowser,
  sharedSkills,
  egoBrowserAvailable,
  onPickFiles,
  onPickImages,
  onSaveClipboardImage,
  onImportAttachmentPaths,
  onRevealAttachment,
  onOpenLocalFile,
  onOpenExternalUrl,
  onExportMarkdown,
  onOpenFinder,
  onOpenTerminal,
  onAgyWebLogin,
  onClearMessages,
  onCreateFirstScene,
  warnings,
  onDismissWarnings,
}) => {
  const [showSkills, setShowSkills] = useState(false);
  const [skillSlugs, setSkillSlugs] = useState<string[]>([]);
  const selectedSkills = skillSlugs.filter((slug) => sharedSkills.some((skill) => skill.slug === slug));
  const skillButtonRef = useRef<HTMLButtonElement>(null);
  const skillPopoverRef = useRef<HTMLDivElement>(null);
  const [sending, setSending] = useState(false);
  const [pastingImage, setPastingImage] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<MessageAttachment | null>(null);
  const [showCrewPopover, setShowCrewPopover] = useState(false);
  const [viewMode, setViewMode] = useState<StageViewMode>('timeline');
  const [expandedRoleId, setExpandedRoleId] = useState<string | null>(null);
  const [movingProject, setMovingProject] = useState(false);
  const [hasUnreadBelow, setHasUnreadBelow] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const sendingRef = useRef(false);
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const prevSceneIdRef = useRef<string | null>(null);
  const stickToBottomRef = useRef(true);
  const crewPopoverRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const hasScene = Boolean(scene);

  useEffect(() => {
    const header = headerRef.current;
    if (!header) return;
    const measure = () => onSideChatTopChange(header.getBoundingClientRect().bottom);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    return () => observer.disconnect();
  }, [hasScene, onSideChatTopChange]);

  const runningRoleIds = new Set(
    scene?.messages.filter((message) => message.status === 'running').map((message) => message.roleId),
  );
  const isAnyRunning = runningRoleIds.size > 0;
  const roleMap = useMemo(() => new Map(roles.map((r) => [r.id, r])), [roles]);
  const unlockedRoles = useMemo(() => roles.filter((r) => !r.locked), [roles]);
  const timelineRunningSummaries = useMemo(() => {
    if (!scene || viewMode !== 'timeline') return [];
    return buildSceneMonitorList(scene, roles).filter(
      (s) => s.status === 'running' || s.status === 'queued',
    );
  }, [scene, roles, viewMode]);

  // 统计当前对话中已参与的员工（发过言或已有会话）
  const sceneCrew = useMemo(() => {
    if (!scene) return { active: [], standby: roles };
    const statsByRole = new Map<
      string,
      { msgCount: number; tokens: number; isRunning: boolean; hasSession: boolean }
    >();
    for (const [rid, sid] of Object.entries(scene.roleSessions || {})) {
      if (sid) {
        statsByRole.set(rid, { msgCount: 0, tokens: 0, isRunning: false, hasSession: true });
      }
    }
    for (const m of scene.messages) {
      if (m.roleId === 'user' || m.roleId === 'system') continue;
      const curr = statsByRole.get(m.roleId) || {
        msgCount: 0,
        tokens: 0,
        isRunning: false,
        hasSession: Boolean(scene.roleSessions?.[m.roleId]),
      };
      curr.msgCount += 1;
      curr.tokens += m.tokens || 0;
      if (m.status === 'running') curr.isRunning = true;
      statsByRole.set(m.roleId, curr);
    }

    const active = roles
      .filter((r) => statsByRole.has(r.id))
      .map((r) => ({ role: r, ...statsByRole.get(r.id)! }));
    const standby = roles.filter((r) => !statsByRole.has(r.id));
    return { active, standby };
  }, [scene, roles]);

  // 切换场次时清理临时交互浮层状态，并恢复该场次记忆的视图模式
  useEffect(() => {
    setMentionQuery(null);
    setDraggingFiles(false);
    setShowCrewPopover(false);
    setShowSkills(false);
    setSkillSlugs([]);
    setHasUnreadBelow(false);
    setExpandedRoleId(null);
    stickToBottomRef.current = true;
    if (!scene?.id) return;
    try {
      const saved = window.localStorage.getItem(`bochira.stageViewMode.${scene.id}`);
      if (saved === 'timeline' || saved === 'grid' || saved === 'columns') {
        setViewMode(saved);
      } else {
        setViewMode('timeline');
      }
    } catch {
      setViewMode('timeline');
    }
  }, [scene?.id]);

  const handleChangeViewMode = (nextMode: StageViewMode, roleId: string | null = null) => {
    setViewMode(nextMode);
    setExpandedRoleId(roleId);
    if (scene?.id) {
      try {
        window.localStorage.setItem(`bochira.stageViewMode.${scene.id}`, nextMode);
      } catch {
        // ignore storage errors
      }
    }
  };

  const handleSelectProject = async (projectId: string | null) => {
    if (!scene || movingProject || sendingRef.current) return;
    setMovingProject(true);
    try {
      await onMoveSceneToProject(scene.id, projectId);
    } finally {
      setMovingProject(false);
    }
  };

  useEffect(() => {
    if (!showCrewPopover && !showSkills) return;
    const onOutsideClick = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return;
      if (showCrewPopover && !crewPopoverRef.current?.contains(event.target)) setShowCrewPopover(false);
      if (showSkills && !skillPopoverRef.current?.contains(event.target)) setShowSkills(false);
    };
    document.addEventListener('pointerdown', onOutsideClick);
    return () => document.removeEventListener('pointerdown', onOutsideClick);
  }, [showCrewPopover, showSkills]);

  // 自动调整输入框高度（最小 68px，最大 220px）
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const nextHeight = Math.min(220, Math.max(68, el.scrollHeight));
    el.style.height = `${nextHeight}px`;
  }, [draft, scene?.id]);

  // 智能贴底锁：切场次时跳底；同场次流式更新/新消息仅当贴底时跟随，用户向上翻看绝不抢滚动条
  const timelineFingerprint = useMemo(() => {
    if (!scene || scene.messages.length === 0) return '0';
    const last = scene.messages[scene.messages.length - 1];
    return `${scene.messages.length}:${last.id}:${last.content.length}:${last.status}`;
  }, [scene]);

  useEffect(() => {
    if (!scene || viewMode !== 'timeline') return;
    const container = scrollAreaRef.current;
    const isSceneSwitch = prevSceneIdRef.current !== scene.id;
    prevSceneIdRef.current = scene.id;
    if (isSceneSwitch) {
      stickToBottomRef.current = true;
      setHasUnreadBelow(false);
      if (container) container.scrollTop = container.scrollHeight;
      return;
    }
    if (!container) return;
    if (stickToBottomRef.current) {
      container.scrollTop = container.scrollHeight;
      setHasUnreadBelow(false);
    } else {
      setHasUnreadBelow(true);
    }
  }, [scene?.id, timelineFingerprint, viewMode]);

  const handleTimelineScroll = () => {
    const container = scrollAreaRef.current;
    if (!container) return;
    const near = isNearBottom(
      container.scrollTop,
      container.clientHeight,
      container.scrollHeight,
    );
    stickToBottomRef.current = near;
    if (near) setHasUnreadBelow(false);
  };

  const scrollTimelineToBottom = () => {
    const container = scrollAreaRef.current;
    if (!container) return;
    stickToBottomRef.current = true;
    setHasUnreadBelow(false);
    container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
  };

  // @ 弹窗候选过滤
  const mentionCandidates = useMemo(() => {
    if (mentionQuery === null) return [];
    const q = mentionQuery.toLowerCase();
    return roles.filter(
      (r) =>
        r.handle.toLowerCase().includes(q) ||
        r.title.toLowerCase().includes(q) ||
        r.id.toLowerCase().includes(q),
    );
  }, [mentionQuery, roles]);

  useEffect(() => {
    setMentionIndex(0);
  }, [mentionQuery]);

  const updateMentionState = (text: string, cursorPos: number | null) => {
    const pos = cursorPos ?? text.length;
    const beforeCursor = text.slice(0, pos);
    const match = beforeCursor.match(/(?:^|\s)@([^\s@]*)$/);
    if (match) {
      setMentionQuery(match[1]);
    } else {
      setMentionQuery(null);
    }
  };

  const applyMentionSelection = (handle: string) => {
    if (!scene) return;
    const el = textareaRef.current;
    const cursorPos = el?.selectionStart ?? draft.length;
    const beforeCursor = draft.slice(0, cursorPos);
    const afterCursor = draft.slice(cursorPos);
    const replaced = beforeCursor.replace(/@([^\s@]*)$/, `@${handle} `);
    const nextVal = `${replaced}${afterCursor}`;
    onDraftChange(scene.id, nextVal);
    setMentionQuery(null);
    requestAnimationFrame(() => {
      if (el) {
        el.focus();
        el.setSelectionRange(replaced.length, replaced.length);
      }
    });
  };

  const insertMention = (handle: string) => {
    if (!scene) return;
    const token = `@${handle} `;
    if (!draft) {
      onDraftChange(scene.id, token);
    } else {
      const needsSpace = !draft.endsWith(' ') && !draft.endsWith('\n');
      onDraftChange(scene.id, `${draft}${needsSpace ? ' ' : ''}${token}`);
    }
    setMentionQuery(null);
    textareaRef.current?.focus();
  };

  const addAttachments = (targetSceneId: string, items: MessageAttachment[]) => {
    if (!items || items.length === 0) return;
    onAttachmentsChange(targetSceneId, (prev) => {
      const existingPaths = new Set(prev.map((a) => a.path));
      const deduped = items.filter((it) => !existingPaths.has(it.path));
      return [...prev, ...deduped];
    });
  };

  const handleRemoveAttachment = (attId: string) => {
    if (!scene) return;
    onAttachmentsChange(scene.id, (prev) => prev.filter((a) => a.id !== attId));
  };

  const handleAttachImages = async () => {
    if (!scene) return;
    const targetSceneId = scene.id;
    const picked = await onPickImages();
    addAttachments(targetSceneId, picked);
    textareaRef.current?.focus();
  };

  const handleAttachFiles = async () => {
    if (!scene) return;
    const targetSceneId = scene.id;
    const picked = await onPickFiles();
    await importFilePaths(targetSceneId, picked);
  };

  const importFilePaths = async (targetSceneId: string, paths: string[]) => {
    const uniquePaths = Array.from(new Set(paths.map((p) => p.trim()).filter(Boolean)));
    if (uniquePaths.length === 0) return;
    const imported = await onImportAttachmentPaths(uniquePaths);
    if (imported.length > 0) {
      addAttachments(targetSceneId, imported);
      textareaRef.current?.focus();
    }
  };

  const saveDroppedOrPastedFiles = async (targetSceneId: string, files: File[]) => {
    if (files.length === 0) return;
    setPastingImage(true);
    try {
      const saved: MessageAttachment[] = [];
      for (const file of files) {
        const dataUrl = await readBlobAsDataUrl(file);
        if (file.type.startsWith('image/')) {
          const att = await onSaveClipboardImage({
            sceneId: targetSceneId,
            name: file.name && file.name !== 'image.png' ? file.name : `截图-${Date.now()}.png`,
            mimeType: file.type || 'image/png',
            base64: dataUrl,
          });
          saved.push(att);
        } else if (typeof api.saveClipboardFile === 'function') {
          const att = await api.saveClipboardFile({
            sceneId: targetSceneId,
            name: file.name || `文件-${Date.now()}`,
            mimeType: file.type || undefined,
            base64: dataUrl,
          });
          saved.push(att);
        }
      }
      addAttachments(targetSceneId, saved);
    } catch (err) {
      console.error('[MainStage] save pasted/dropped file failed:', err);
    } finally {
      setPastingImage(false);
    }
  };

  const handlePaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    if (!scene) return;
    const targetSceneId = scene.id;

    // 1. 优先同步读取 macOS 原生剪贴板里的真实文件路径（访达 / 微信复制的文件）
    const nativeClipboardPaths = api.readClipboardFiles?.() || [];
    if (nativeClipboardPaths.length > 0) {
      e.preventDefault();
      await importFilePaths(targetSceneId, nativeClipboardPaths);
      return;
    }

    // 2. 兜底读取浏览器 clipboardData 中的文件（截图、微信复制的图片/文件 Blob）
    const pastedFiles: File[] = [];
    const items = Array.from(e.clipboardData?.items || []);
    for (const item of items) {
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) pastedFiles.push(f);
      }
    }
    if (pastedFiles.length === 0 && e.clipboardData?.files?.length) {
      pastedFiles.push(...Array.from(e.clipboardData.files));
    }
    if (pastedFiles.length === 0) return;

    // 拦截默认粘贴，避免把文件名字符串贴进输入框
    e.preventDefault();
    const resolvedPaths: string[] = [];
    const fallbackBlobs: File[] = [];
    for (const file of pastedFiles) {
      const p = api.getPathForFile?.(file) || (file as File & { path?: string }).path;
      if (p) resolvedPaths.push(p);
      else fallbackBlobs.push(file);
    }
    if (resolvedPaths.length > 0) {
      await importFilePaths(targetSceneId, resolvedPaths);
    }
    if (fallbackBlobs.length > 0) {
      await saveDroppedOrPastedFiles(targetSceneId, fallbackBlobs);
    }
  };

  const handleDropFiles = async (e: React.DragEvent) => {
    setDraggingFiles(false);
    if (!isExternalFileDrag(e.dataTransfer)) return;
    e.preventDefault();
    e.stopPropagation();
    if (!scene) return;
    const targetSceneId = scene.id;

    const files = Array.from(e.dataTransfer.files || []);
    const uriPaths = extractPathsFromUriList(
      e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('public.file-url') || '',
    );

    const nativePaths: string[] = [...uriPaths];
    const fallbackBlobs: File[] = [];
    try {
      for (const file of files) {
        const filePath = api.getPathForFile?.(file) || (file as File & { path?: string }).path;
        if (filePath) {
          nativePaths.push(filePath);
        } else {
          fallbackBlobs.push(file);
        }
      }

      if (nativePaths.length > 0) {
        await importFilePaths(targetSceneId, nativePaths);
      }
      if (fallbackBlobs.length > 0) {
        await saveDroppedOrPastedFiles(targetSceneId, fallbackBlobs);
      }
    } catch (error) {
      console.error('[MainStage] drop files failed:', error);
    }
  };

  const handleCopyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => {
        setCopiedId((curr) => (curr === id ? null : curr));
      }, 1500);
    } catch {
      // ignore
    }
  };

  const handleQuoteMessage = (msg: ChatMessage) => {
    if (!scene) return;
    const speaker =
      msg.roleId === 'user'
        ? '我'
        : `@${roleMap.get(msg.roleId)?.handle || msg.roleId}`;
    const excerpt = msg.content.trim().slice(0, 160).replace(/\n+/g, ' ');
    const quoteBlock = `> 引用 ${speaker}：${excerpt}${msg.content.trim().length > 160 ? '…' : ''}\n\n`;
    onDraftChange(scene.id, `${quoteBlock}${draft}`);
    textareaRef.current?.focus();
  };

  const handleSend = async () => {
    if (!scene || sendingRef.current || movingProject || pastingImage) return;
    const targetSceneId = scene.id;
    const trimmed = draft.trim();
    const pendingAttachments = [...attachments];
    const pendingSkills = selectedSkills;
    if (!trimmed && pendingAttachments.length === 0) return;

    sendingRef.current = true;
    setSending(true);
    setShowSkills(false);
    setMentionQuery(null);
    stickToBottomRef.current = true;
    setHasUnreadBelow(false);
    onDraftChange(targetSceneId, '');
    onAttachmentsChange(targetSceneId, []);
    try {
      await onSendMessage(
        targetSceneId,
        trimmed,
        pendingAttachments.length > 0 ? pendingAttachments : undefined,
        pendingSkills.length > 0 ? pendingSkills : undefined,
      );
      setSkillSlugs([]);
    } catch (err) {
      // 发送失败时恢复到原 targetSceneId，绝不写到切换后的其它场次
      onDraftChange(targetSceneId, trimmed);
      onAttachmentsChange(targetSceneId, pendingAttachments);
      console.error('[MainStage] sendMessage failed:', err);
    } finally {
      sendingRef.current = false;
      setSending(false);
      textareaRef.current?.focus();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (mentionQuery !== null && mentionCandidates.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setMentionIndex((i) => (i + 1) % mentionCandidates.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setMentionIndex((i) => (i - 1 + mentionCandidates.length) % mentionCandidates.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        applyMentionSelection(mentionCandidates[mentionIndex].handle);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setMentionQuery(null);
        return;
      }
    }

    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      handleSend();
    }
  };

  const formatTime = (ts: number) => {
    const d = new Date(ts);
    return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  };

  const stageBackground = stageTheme === 'bg-a' ? 'stage-blackboard-bg' : 'comic-dot-bg';
  const stageBackgroundStyle: React.CSSProperties | undefined =
    stageTheme === 'bg-a'
      ? { backgroundImage: `url("${import.meta.env.BASE_URL}backgrounds/bg-a-blackboard.png")` }
      : undefined;
  const sideChatToggle = (
    <button
      type="button"
      aria-expanded={sideChatOpen}
      aria-controls="side-chat-drawer"
      onClick={onToggleSideChat}
      title={sideChatRunning ? '临时侧聊回复中' : '临时侧聊'}
      className={`inline-flex items-center gap-1.5 rounded-xl px-2 py-1.5 text-xs ${
        sideChatOpen ? 'bg-white text-zinc-950' : 'comic-btn-outline text-zinc-300 hover:text-white'
      }`}
    >
      <MessageCircleQuestion className="size-3.5" aria-hidden="true" />
      临时侧聊
      {sideChatRunning && <span className="size-1.5 rounded-full bg-emerald-400 motion-safe:animate-comic-pulse" aria-label="回复中" />}
    </button>
  );
  if (!scene) {
    return (
      <main
        style={stageBackgroundStyle}
        className={`relative flex-1 h-full flex flex-col items-center justify-center p-8 text-center ${stageBackground}`}
      >
        <header ref={headerRef} className="absolute inset-x-0 top-0 flex justify-end px-4 py-2">
          {sideChatToggle}
        </header>
        <div className="max-w-md rounded-2xl bg-[#121214] border-2 border-[#F4F4F5] comic-shadow p-8">
          <div className="flex justify-center mb-4">
            <WorkbenchLogo skin={skin} className="h-16 w-16" />
          </div>
          <h2 className="text-lg font-extrabold text-white">欢迎进入 BochiraStudio</h2>
          <p className="mt-2 text-xs text-zinc-400 leading-relaxed">
            创建一个剧组场次并绑定本地文件夹，即可同时调度 Antigravity 与 Codex 双引擎的多位角色协同工作。
          </p>
          <button
            type="button"
            onClick={onCreateFirstScene}
            className="mt-5 px-5 py-2.5 rounded-xl comic-btn-primary text-xs font-extrabold"
          >
            + 新建首个剧组场次
          </button>
        </div>
      </main>
    );
  }

  return (
    <>
      <main className="flex-1 min-w-0 h-full flex flex-col bg-[#0A0A0B]">
        {/* Top Bar */}
        <header ref={headerRef} className="min-h-14 shrink-0 px-4 py-2 border-b-[1.5px] border-[#26262A] bg-[#0E0E10] flex flex-wrap items-center gap-x-3 gap-y-2">
          <div className="min-w-0 flex flex-[1_1_13rem] items-center gap-2">
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-2">
                <h2 className="text-sm font-extrabold text-white truncate">{scene.title}</h2>
                {isAnyRunning && (
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-white text-[#0A0A0B] text-[10px] font-extrabold shrink-0">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#0A0A0B] animate-comic-pulse" />
                    拍摄中
                  </span>
                )}
              </div>
              <p className="text-[11px] font-mono text-zinc-400 truncate" title={scene.workspacePath}>
                {scene.workspacePath}
              </p>
            </div>

            {/* 当前对话在组员工胶囊 & 浮层 */}
            <div ref={crewPopoverRef} className="relative min-w-0 max-w-[60%]">
              <button
                type="button"
                onClick={() => setShowCrewPopover((v) => !v)}
                className="inline-flex max-w-full items-center gap-1.5 px-2 py-1 rounded-full bg-[#16161A] border border-[#2E2E34] hover:border-white transition-colors"
                title="查看当前对话已参与的员工，或快速邀请待命员工"
              >
                {sceneCrew.active.length > 0 ? (
                  <>
                    <div className="flex items-center -space-x-1.5">
                      {sceneCrew.active.slice(0, 4).map(({ role, isRunning }) => (
                        <Avatar
                          key={role.id}
                          src={role.avatarPath}
                          alt={role.handle}
                          size="xs"
                          running={isRunning}
                        />
                      ))}
                    </div>
                    <span className="min-w-0 truncate text-[11px] font-bold text-zinc-200">
                      {sceneCrew.active.length} 位在组
                    </span>
                  </>
                ) : (
                  <>
                    <Users className="w-3.5 h-3.5 text-zinc-400" />
                    <span className="min-w-0 truncate text-[11px] font-semibold text-zinc-400">暂无在组员工</span>
                  </>
                )}
                <ChevronDown className="w-3 h-3 shrink-0 text-zinc-400" />
              </button>

              {showCrewPopover && (
                <div className="absolute right-0 top-full mt-2 w-80 rounded-2xl bg-[#121214] border-2 border-[#F4F4F5] comic-shadow overflow-hidden z-40">
                  <div className="px-3.5 py-2.5 bg-[#18181C] border-b border-[#2A2A2F] flex items-center justify-between">
                    <span className="text-xs font-extrabold text-white">
                      当前对话成员（{sceneCrew.active.length}/{roles.length}）
                    </span>
                    <span className="text-[10px] font-mono text-zinc-400">点击 @ 即可点名</span>
                  </div>

                  <div className="p-2.5 max-h-80 overflow-y-auto space-y-2.5">
                    <div>
                      <div className="px-1 mb-1.5 text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                        本场已进组
                      </div>
                      {sceneCrew.active.length > 0 ? (
                        <div className="space-y-1.5">
                          {sceneCrew.active.map(({ role, msgCount, tokens, isRunning, hasSession }) => (
                            <div
                              key={role.id}
                              className="flex items-center gap-2 p-2 rounded-xl bg-[#0A0A0B] border border-[#26262A]"
                            >
                              <Avatar
                                src={role.avatarPath}
                                alt={role.handle}
                                size="xs"
                                locked={role.locked}
                                running={isRunning}
                              />
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                  <span className="text-xs font-extrabold text-white truncate">
                                    @{role.handle}
                                  </span>
                                  {isRunning && (
                                    <span className="text-[9px] px-1 py-0.2 rounded bg-white text-[#0A0A0B] font-extrabold">
                                      运行中
                                    </span>
                                  )}
                                </div>
                                <div className="text-[10px] font-mono text-zinc-400 truncate">
                                  {formatEngineModel(role.engine, role.model)} · {msgCount} 条
                                  {tokens > 0 ? ` · ${tokens.toLocaleString()} tok` : ''}
                                </div>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    insertMention(role.handle);
                                    setShowCrewPopover(false);
                                  }}
                                  className="px-2 py-1 rounded-lg bg-[#1A1A20] hover:bg-white hover:text-[#0A0A0B] text-[10px] font-bold text-zinc-200 transition-colors"
                                >
                                  @点名
                                </button>
                                {hasSession && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (
                                        window.confirm(
                                          `确定重置 @${role.handle} 在本场的底层会话记忆吗？`
                                        )
                                      ) {
                                        onResetRoleSession(role.id);
                                      }
                                    }}
                                    title="重置该员工记忆"
                                    className="p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-[#1E1E24]"
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="px-2.5 py-3 rounded-xl bg-[#0A0A0B] border border-dashed border-[#26262A] text-[11px] text-zinc-500 text-center">
                          本场还没有员工发言，发一条消息或下方点名邀请进组
                        </div>
                      )}
                    </div>

                    {sceneCrew.standby.length > 0 && (
                      <div>
                        <div className="px-1 mb-1.5 text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                          待命员工（点击邀请进组）
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {sceneCrew.standby.map((role) => (
                            <button
                              key={role.id}
                              type="button"
                              onClick={() => {
                                insertMention(role.handle);
                                setShowCrewPopover(false);
                              }}
                              className="inline-flex items-center gap-1.5 px-2 py-1 rounded-xl bg-[#0A0A0B] border border-[#26262A] hover:border-white text-[11px] text-zinc-300 hover:text-white transition-colors"
                            >
                              <Avatar
                                src={role.avatarPath}
                                alt={role.handle}
                                size="xs"
                                locked={role.locked}
                              />
                              <span className="font-semibold">@{role.handle}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-1.5 whitespace-nowrap">
            <button
              type="button"
              aria-pressed={scene.autoDispatch === true}
              onClick={() => void onToggleAutoDispatch(scene.id, scene.autoDispatch !== true)}
              className={`px-2 py-1.5 rounded-xl border-2 text-xs font-extrabold transition-colors ${
                scene.autoDispatch === true
                  ? 'border-white bg-white text-[#0A0A0B] hover:bg-zinc-200'
                  : 'comic-btn-outline text-zinc-300'
              }`}
            >
              自动派单：{scene.autoDispatch === true ? '开' : '关'}
            </button>
            {isAnyRunning && (
              <button
                type="button"
                onClick={() => onStopRun()}
                className="px-2 py-1.5 rounded-xl bg-white text-[#0A0A0B] border-2 border-white comic-shadow-muted text-xs font-extrabold flex items-center gap-1.5 hover:bg-zinc-200 transition-colors"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                全部喊卡
              </button>
            )}
            <button
              type="button"
              onClick={onOpenFinder}
              className="px-2 py-1.5 rounded-xl comic-btn-outline text-xs font-semibold flex items-center gap-1.5"
              title="在访达中打开当前工作目录"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              目录
            </button>
            <div
              className="inline-flex items-center gap-0.5 p-0.5 rounded-xl bg-[#16161A] border border-[#2E2E36]"
              role="group"
              aria-label="视图模式切换"
            >
              <button
                type="button"
                onClick={() => handleChangeViewMode('timeline')}
                className={`px-2 py-1 rounded-lg text-xs font-bold flex items-center gap-1 transition-colors ${
                  viewMode === 'timeline'
                    ? 'bg-white text-[#0A0A0B]'
                    : 'text-zinc-300 hover:text-white'
                }`}
                title="群聊时间线视图"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                时间线
              </button>
              <button
                type="button"
                onClick={() => handleChangeViewMode('grid')}
                className={`px-2 py-1 rounded-lg text-xs font-bold flex items-center gap-1 transition-colors ${
                  viewMode === 'grid'
                    ? 'bg-white text-[#0A0A0B]'
                    : 'text-zinc-300 hover:text-white'
                }`}
                title="全面监控：多卡片查看所有在组员工进度与小标题"
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                全面监控
              </button>
              <button
                type="button"
                onClick={() => handleChangeViewMode('columns')}
                className={`px-2 py-1 rounded-lg text-xs font-bold flex items-center gap-1 transition-colors ${
                  viewMode === 'columns'
                    ? 'bg-white text-[#0A0A0B]'
                    : 'text-zinc-300 hover:text-white'
                }`}
                title="横向多栏：Orca 风格一栏一个角色拉满整屏"
              >
                <Columns3 className="w-3.5 h-3.5" />
                横向多栏
              </button>
            </div>
            <button
              type="button"
              onClick={onExportMarkdown}
              disabled={scene.messages.length === 0}
              className="p-1.5 rounded-xl comic-btn-outline text-zinc-300 hover:text-white disabled:opacity-40"
              title="导出当前场次为 Markdown 文件"
            >
              <Download className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                if (scene.messages.length > 0 && window.confirm('确定清空当前场次的对话记录与会话池吗？')) {
                  onClearMessages();
                }
              }}
              disabled={scene.messages.length === 0 || isAnyRunning}
              className="p-1.5 rounded-xl comic-btn-outline text-zinc-400 hover:text-white disabled:opacity-40"
              title="清空当前场次记录"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
            {sideChatToggle}
            <button
              type="button"
              onClick={onToggleInspector}
              className="p-1.5 rounded-xl comic-btn-outline text-zinc-300 hover:text-white"
              title={inspectorOpen ? '收起右侧检视面板' : '展开右侧检视面板'}
            >
              {inspectorOpen ? (
                <PanelRightClose className="w-3.5 h-3.5" />
              ) : (
                <PanelRightOpen className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </header>

        {/* Warnings Banner */}
        {warnings.length > 0 && (
          <div className="px-5 py-2 bg-[#18181B] border-b border-[#2E2E32] flex items-center justify-between gap-2 text-xs text-zinc-200">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-3.5 h-3.5 text-white shrink-0" />
              <span>{warnings.join('；')}</span>
            </div>
            <button
              type="button"
              onClick={onDismissWarnings}
              className="text-[11px] text-zinc-400 hover:text-white underline"
            >
              知道了
            </button>
          </div>
        )}

        {/* Main Content: Timeline vs Grid Monitor vs Horizontal Columns */}
        {viewMode !== 'timeline' ? (
          <MonitorViews
            mode={viewMode}
            expandedRoleId={expandedRoleId}
            onExpandRole={setExpandedRoleId}
            scene={scene}
            roles={roles}
            stageBackground={stageBackground}
            stageBackgroundStyle={stageBackgroundStyle}
            onSendToRole={async (role, text, cardAttachments) => {
              const prompt = text.trim()
                ? text.startsWith(`@${role.handle}`)
                  ? text
                  : `@${role.handle} ${text}`
                : `@${role.handle}`;
              await onSendMessage(scene.id, prompt, cardAttachments);
            }}
            onStopRun={onStopRun}
            onRegenerateMessage={onRegenerateMessage}
            onAgyWebLogin={onAgyWebLogin}
            onOpenTerminal={onOpenTerminal}
            onPreviewImage={(imagePath, name) =>
              setLightboxImage({
                id: `md-${imagePath}`,
                kind: 'image',
                name,
                path: imagePath,
              })
            }
            onOpenLocalFile={onOpenLocalFile}
            onRevealAttachment={onRevealAttachment}
            onOpenExternalUrl={onOpenExternalUrl}
          />
        ) : (
          <div
            className="flex flex-1 min-h-0 flex-col"
            onDragOver={(event) => {
              if (!isExternalFileDrag(event.dataTransfer)) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = 'copy';
              setDraggingFiles(true);
            }}
            onDragLeave={(event) => {
              if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
                setDraggingFiles(false);
              }
            }}
            onDrop={handleDropFiles}
          >
          <div className="relative flex-1 min-h-0 flex flex-col">
            {timelineRunningSummaries.length > 0 && (
              <div className="px-5 py-2 bg-[#0E0E11]/95 border-b border-[#24242A] shrink-0">
                <div className="flex flex-wrap items-center gap-2.5">
                  {timelineRunningSummaries.map((item) => {
                    const isQueued = item.status === 'queued';
                    return (
                      <button
                        key={item.role.id}
                        type="button"
                        title={`点击单独查看 @${item.role.handle} 的进度与输出`}
                        onClick={() => handleChangeViewMode('grid', item.role.id)}
                        className="flex-1 min-w-[200px] max-w-[340px] rounded-xl bg-[#141418] border border-[#2C2C34] px-2.5 py-1.5 text-left transition-colors hover:border-zinc-400 hover:bg-[#202026] focus-visible:border-white"
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="flex items-center gap-1.5 min-w-0">
                            <Avatar
                              src={item.role.avatarPath}
                              alt={item.role.handle}
                              size="xs"
                              running
                            />
                            <span className="font-extrabold text-white truncate">
                              @{item.role.handle}
                            </span>
                          </span>
                          <span className="font-mono text-[10px] text-zinc-300 shrink-0">
                            {item.progressStage} · {item.progress}%
                          </span>
                        </div>
                        <div className="mt-1.5 h-1.5 w-full rounded-full bg-[#24242A] overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${
                              isQueued ? 'bg-amber-300' : 'bg-emerald-400'
                            }`}
                            style={{ width: `${Math.max(8, item.progress)}%` }}
                          />
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
        {/* Group-Chat Message Stream */}
        <div
          ref={scrollAreaRef}
          onScroll={handleTimelineScroll}
          style={stageBackgroundStyle}
          className={`flex-1 min-h-0 overflow-y-auto px-5 py-5 space-y-5 ${stageBackground}`}
        >
          {scene.messages.length === 0 ? (
            <div className="min-h-full flex flex-col items-center justify-center text-center py-12">
              <div className="max-w-lg rounded-2xl bg-[#121214] border-[1.5px] border-[#2E2E32] p-6">
                <WorkbenchLogo skin={skin} className="mx-auto mb-3 h-14 w-14" />
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#1C1C20] border border-[#323238] text-[11px] font-bold text-zinc-200 mb-3">
                  <Sparkles className="w-3 h-3" />
                  场次已就绪 · 支持多角色协同与直接发图
                </div>
                <h3 className="text-sm font-extrabold text-white">
                  直接输入指令、Cmd+V 粘贴截图，或键入 @ 精准点名接力
                </h3>
                <p className="mt-1.5 text-xs text-zinc-400 leading-relaxed">
                  支持多图粘贴/拖拽发送给 AGY 与 Codex 识别分析；每个场次的草稿、待发图片和历史记录完全独立隔离。
                </p>
                <div className="mt-4">
                  <ProjectPicker
                    key={scene.id}
                    projects={projects}
                    projectId={scene.projectId}
                    disabled={movingProject || sending}
                    onSelect={handleSelectProject}
                  />
                </div>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  {[
                    `@${roles.find((role) => role.id === 'director')?.handle ?? STUDIO_SKINS[skin].director} 梳理当前目录结构并给出下一步执行计划`,
                    `@${roles.find((role) => role.id === 'coder')?.handle ?? STUDIO_SKINS[skin].coder} 为现有功能补充单元测试`,
                    '@资料调研 快速盘点这个目录里的核心文件',
                    '@严苛审查 只读检查当前方案的风险与遗漏点',
                  ].map((sample) => (
                    <button
                      key={sample}
                      type="button"
                      onClick={() => {
                        onDraftChange(scene.id, sample);
                        textareaRef.current?.focus();
                      }}
                      className="px-3 py-1.5 rounded-xl bg-[#0A0A0B] border border-[#2E2E32] hover:border-white text-[11px] text-zinc-300 hover:text-white transition-colors text-left"
                    >
                      {sample}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            scene.messages.map((msg: ChatMessage) => {
              if (msg.roleId === 'user') {
                const msgImages = (msg.attachments || []).filter((a) => a.kind === 'image');
                const msgFiles = (msg.attachments || []).filter((a) => a.kind !== 'image');

                return (
                  <div key={msg.id} className="group flex flex-col items-end">
                    <div className="max-w-[78%] rounded-2xl rounded-tr-sm bg-[#1A1A1F] border-[1.5px] border-[#F4F4F5] comic-shadow-muted px-4 py-3">
                      <div className="flex items-center justify-end gap-2 mb-1">
                        <span className="text-[10px] font-mono text-zinc-400">
                          {formatTime(msg.timestamp)}
                        </span>
                        <span className="text-[11px] font-extrabold text-white">我（导演）</span>
                      </div>

                      {msgImages.length > 0 && (
                        <div className="mb-2 flex flex-wrap justify-end gap-2">
                          {msgImages.map((img) => {
                            const src = getAttachmentImageSrc(img);
                            return (
                              <button
                                key={img.id}
                                type="button"
                                onClick={() => setLightboxImage(img)}
                                className="group/img relative rounded-xl overflow-hidden border border-[#3F3F46] hover:border-white bg-[#0A0A0B] transition-colors"
                                title={`点击放大查看：${img.name}`}
                              >
                                {src ? (
                                  <img
                                    src={src}
                                    alt={img.name}
                                    className="max-h-44 max-w-[240px] object-cover block"
                                  />
                                ) : (
                                  <div className="px-3 py-2 text-[11px] text-zinc-300 flex items-center gap-1.5">
                                    <ImageIcon className="w-3.5 h-3.5" />
                                    {img.name}
                                  </div>
                                )}
                                <span className="absolute bottom-1 left-1 right-1 px-1.5 py-0.5 rounded bg-black/75 text-[10px] text-zinc-200 truncate opacity-0 group-hover/img:opacity-100 transition-opacity">
                                  {img.name}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {msgFiles.length > 0 && (
                        <div className="mb-2 flex flex-wrap justify-end gap-1.5">
                          {msgFiles.map((f) => (
                            <span
                              key={f.id}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#0A0A0B] border border-[#323238] text-[11px] font-mono text-zinc-300"
                              title={f.path}
                            >
                              <Paperclip className="w-3 h-3" />
                              {f.name}
                            </span>
                          ))}
                        </div>
                      )}

                      {msg.content && (
                        <div className="text-sm text-zinc-100 whitespace-pre-wrap leading-relaxed">
                          {msg.content}
                        </div>
                      )}
                    </div>

                    {/* User message hover actions */}
                    <div className="mt-1 flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                      {msg.content && (
                        <button
                          type="button"
                          onClick={() => handleCopyText(msg.id, msg.content)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#141418] border border-[#2A2A2F] hover:border-white text-[10px] text-zinc-300 hover:text-white"
                          title="复制消息"
                        >
                          {copiedId === msg.id ? (
                            <Check className="w-3 h-3" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          {copiedId === msg.id ? '已复制' : '复制'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          onDraftChange(scene.id, msg.content);
                          if (msg.attachments && msg.attachments.length > 0) {
                            onAttachmentsChange(scene.id, msg.attachments);
                          }
                          textareaRef.current?.focus();
                        }}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#141418] border border-[#2A2A2F] hover:border-white text-[10px] text-zinc-300 hover:text-white"
                        title="回填输入框编辑重发"
                      >
                        <Pencil className="w-3 h-3" />
                        编辑重发
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteMessage(msg.id)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#141418] border border-[#2A2A2F] hover:border-white text-[10px] text-zinc-400 hover:text-white"
                        title="删除此条消息"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              }

              if (msg.roleId === 'system') {
                return (
                  <div key={msg.id} className="flex justify-center">
                    <div className="px-3.5 py-1.5 rounded-full bg-[#16161A] border border-[#2E2E32] text-[11px] text-zinc-300">
                      {msg.content}
                    </div>
                  </div>
                );
              }

              const role = roleMap.get(msg.roleId);
              const handle = role ? `@${role.handle}` : `@${msg.roleId}`;
              const isRunning = msg.status === 'running';
              const retryDisabled = runningRoleIds.has(msg.roleId);
              const engine = msg.engine ?? role?.engine;
              const engineLabel = formatEngineModel(engine, msg.model ?? role?.model);
              const msgProgress = deriveMessageProgress(msg);
              const progressBarClass =
                msgProgress.status === 'queued'
                  ? 'bg-amber-300'
                  : msgProgress.status === 'error'
                    ? 'bg-rose-400'
                    : msgProgress.status === 'running'
                      ? 'bg-emerald-400'
                      : 'bg-white';

              return (
                <div key={msg.id} className="group flex items-start gap-3">
                  <Avatar
                    src={role?.avatarPath}
                    alt={handle}
                    size="md"
                    locked={role?.locked}
                    running={isRunning}
                    className="mt-0.5"
                  />

                  <div className="flex-1 min-w-0 max-w-[85%]">
                    {/* Header Meta Row */}
                    <div className="flex flex-wrap items-center gap-2 mb-1.5">
                      <span className="text-xs font-extrabold text-white">{handle}</span>
                      {engineLabel && (
                        <span className="px-2 py-0.5 rounded-md bg-[#18181C] border border-[#323238] font-mono text-[10px] text-zinc-200">
                          {engineLabel}
                        </span>
                      )}
                      {role?.readOnly && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-[#18181C] border border-[#3F3F46] text-[10px] font-semibold text-zinc-300">
                          <Shield className="w-2.5 h-2.5" />
                          只读
                        </span>
                      )}
                      {role?.locked && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-white text-[#0A0A0B] text-[10px] font-extrabold">
                          <Lock className="w-2.5 h-2.5" />
                          手动锁定
                        </span>
                      )}
                      {isRunning && (
                        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/40 text-[10px] font-bold text-emerald-200">
                          <Loader2 className="w-3 h-3 animate-spin" />
                          {msgProgress.stage} · {msgProgress.progress}%
                        </span>
                      )}
                      {msg.status === 'stopped' && (
                        <span className="px-1.5 py-0.5 rounded bg-[#27272A] text-[10px] font-bold text-zinc-300">
                          已喊卡停止
                        </span>
                      )}
                      {msg.status === 'error' && (
                        <span className="px-1.5 py-0.5 rounded bg-white text-[#0A0A0B] text-[10px] font-extrabold">
                          执行异常
                        </span>
                      )}
                      <span className="text-[10px] font-mono text-zinc-500 ml-auto">
                        {msg.durationMs ? `${(msg.durationMs / 1000).toFixed(1)}s · ` : ''}
                        {msg.tokens ? `${msg.tokens.toLocaleString()} tok · ` : ''}
                        {formatTime(msg.timestamp)}
                      </span>
                    </div>

                    {/* Message Card */}
                    <div
                      className={`rounded-2xl rounded-tl-sm px-4 py-3 ${
                        isRunning
                          ? 'bg-[#141418] border-[1.5px] border-white'
                          : 'bg-[#121214] border-[1.5px] border-[#2C2C31]'
                      }`}
                    >
                      {isRunning && (
                        <div className="mb-2.5 space-y-1">
                          <div className="flex items-center justify-between text-[10px] font-mono text-zinc-400">
                            <span>{msgProgress.stage}</span>
                            <span>{msgProgress.progress}%</span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-[#24242A] overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all duration-300 ${progressBarClass}`}
                              style={{ width: `${Math.max(8, msgProgress.progress)}%` }}
                            />
                          </div>
                        </div>
                      )}
                      {msg.content ? (
                        <MarkdownContent
                          content={msg.content}
                          workspacePath={scene.workspacePath}
                          onPreviewImage={(imagePath, name) =>
                            setLightboxImage({
                              id: `md-${imagePath}`,
                              kind: 'image',
                              name,
                              path: imagePath,
                            })
                          }
                          onOpenLocalFile={onOpenLocalFile}
                          onRevealInFinder={onRevealAttachment}
                          onOpenExternal={onOpenExternalUrl}
                        />
                      ) : isRunning ? (
                        <div className="flex items-center gap-2 text-xs text-zinc-400 py-1">
                          <span className="w-2 h-2 rounded-full bg-white animate-comic-pulse" />
                          {msg.logs.length === 1 && msg.logs[0].startsWith('[排队]')
                            ? '已排队，等该角色完成上一条任务后开始。'
                            : `正在等待 ${engine === 'codex' ? 'Codex' : 'AGY'} 返回结果，可展开执行轨迹查看进度…`}
                        </div>
                      ) : (
                        <div className="text-xs text-zinc-500 italic">（无正文输出）</div>
                      )}

                      {msg.requiresAgyLogin && !isRunning && (
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={onAgyWebLogin}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white text-[#0A0A0B] text-xs font-extrabold hover:bg-zinc-200"
                          >
                            <Globe className="w-3.5 h-3.5" />
                            网页登录 AGY
                          </button>
                          <button
                            type="button"
                            onClick={onOpenTerminal}
                            className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border border-zinc-600 text-xs text-zinc-300 hover:border-zinc-300 hover:text-white"
                          >
                            <Terminal className="w-3.5 h-3.5" />
                            打开终端
                          </button>
                        </div>
                      )}

                      {/* Partial/Tool-error warning bar */}
                      {msg.warning && !isRunning && (
                        <div className="mt-2.5 px-3 py-2 rounded-xl bg-[#1A1610] border border-amber-400/40 flex items-center justify-between gap-2 text-[11px] text-amber-200">
                          <span className="flex items-center gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-300" />
                            {msg.warning}
                          </span>
                          <button
                            type="button"
                            disabled={retryDisabled}
                            onClick={() => onRegenerateMessage(msg)}
                            className="px-2 py-0.5 rounded-lg bg-amber-300 text-[#0A0A0B] font-extrabold shrink-0 enabled:hover:bg-amber-200 disabled:opacity-40 disabled:cursor-not-allowed"
                          >
                            立即重试
                          </button>
                        </div>
                      )}

                      <MessageLogDrawer
                        logs={msg.logs}
                        isRunning={isRunning}
                        durationMs={msg.durationMs}
                      />
                    </div>

                    {/* Assistant message action toolbar */}
                    <div className="mt-1.5 flex items-center gap-1.5 opacity-80 group-hover:opacity-100 transition-opacity">
                      {isRunning ? (
                        <button
                          type="button"
                          onClick={() => onStopRun(msg.id)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white text-[#0A0A0B] text-[10px] font-extrabold hover:bg-zinc-200"
                          title="仅停止该角色的本次执行"
                        >
                          <Square className="w-2.5 h-2.5 fill-current" />
                          停止本条
                        </button>
                      ) : (
                        <>
                          {msg.content && (
                            <button
                              type="button"
                              onClick={() => handleCopyText(msg.id, msg.content)}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#141418] border border-[#2A2A2F] hover:border-white text-[10px] text-zinc-300 hover:text-white"
                              title="复制正文"
                            >
                              {copiedId === msg.id ? (
                                <Check className="w-3 h-3" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                              {copiedId === msg.id ? '已复制' : '复制'}
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={retryDisabled}
                            onClick={() => onRegenerateMessage(msg)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#141418] border border-[#2A2A2F] enabled:hover:border-white text-[10px] text-zinc-300 enabled:hover:text-white disabled:opacity-40 disabled:cursor-not-allowed"
                            title={retryDisabled ? '该角色正在执行' : '让该角色按原指令重新生成'}
                          >
                            <RotateCw className="w-3 h-3" />
                            重试
                          </button>
                          {msg.content && (
                            <button
                              type="button"
                              onClick={() => handleQuoteMessage(msg)}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#141418] border border-[#2A2A2F] hover:border-white text-[10px] text-zinc-300 hover:text-white"
                              title="引用本条回复继续追问"
                            >
                              <Reply className="w-3 h-3" />
                              引用
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onDeleteMessage(msg.id)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#141418] border border-[#2A2A2F] hover:border-white text-[10px] text-zinc-400 hover:text-white"
                            title="删除本条消息"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
          <div ref={bottomRef} />
        </div>

        {hasUnreadBelow && (
          <button
            type="button"
            onClick={scrollTimelineToBottom}
            className="absolute right-6 bottom-4 z-20 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white text-[#0A0A0B] border-2 border-[#0A0A0B] comic-shadow text-xs font-extrabold hover:bg-zinc-200 transition-colors"
          >
            <ArrowDown className="w-3.5 h-3.5" />
            有新消息 · 回到底部
          </button>
        )}
          </div>

        {/* Bottom Composer Area */}
        <div className="relative shrink-0 border-t-[1.5px] border-[#26262A] bg-[#0E0E10] px-5 pt-3 pb-4">
          {/* @ Mention Autocomplete Popup */}
          {mentionQuery !== null && mentionCandidates.length > 0 && (
            <div className="absolute left-5 bottom-full mb-2 w-72 rounded-2xl bg-[#121214] border-2 border-[#F4F4F5] comic-shadow overflow-hidden z-30">
              <div className="px-3 py-1.5 bg-[#18181C] border-b border-[#2A2A2F] flex items-center justify-between text-[10px] text-zinc-400">
                <span className="font-bold text-zinc-200">选择点名员工</span>
                <span className="font-mono">↑↓ 选择 · Enter 填入</span>
              </div>
              <div className="max-h-56 overflow-y-auto py-1">
                {mentionCandidates.map((role, idx) => (
                  <button
                    key={role.id}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      applyMentionSelection(role.handle);
                    }}
                    className={`w-full px-3 py-2 flex items-center gap-2.5 text-left transition-colors ${
                      idx === mentionIndex
                        ? 'bg-white text-[#0A0A0B]'
                        : 'text-zinc-200 hover:bg-[#1C1C22]'
                    }`}
                  >
                    <Avatar src={role.avatarPath} alt={role.handle} size="xs" locked={role.locked} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-extrabold truncate">@{role.handle}</span>
                        {role.locked && <Lock className="w-2.5 h-2.5 shrink-0" />}
                      </div>
                      <p
                        className={`text-[10px] truncate ${
                          idx === mentionIndex ? 'text-zinc-700' : 'text-zinc-400'
                        }`}
                      >
                        {role.title}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {scene.messages.length === 0 && (
            <div className="mb-2.5">
              <ProjectPicker
                key={scene.id}
                projects={projects}
                projectId={scene.projectId}
                disabled={movingProject || sending}
                openUp
                onSelect={handleSelectProject}
              />
            </div>
          )}

          {/* Quick @Mention Pills */}
          <div className="flex items-center gap-1.5 flex-wrap mb-2.5">
            <span className="text-[10px] font-bold text-zinc-500 mr-1">快捷点名</span>
            {roles.map((role) =>
              role.locked ? (
                <button
                  key={role.id}
                  type="button"
                  onClick={() => insertMention(role.handle)}
                  title="锁定角色：仅手动 @ 才会唤醒，防止日常派单误消耗额度"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#18181C] border-[1.5px] border-dashed border-white text-[11px] font-extrabold text-white hover:bg-white hover:text-[#0A0A0B] transition-colors"
                >
                  <Lock className="w-3 h-3" />
                  <span>@{role.handle}</span>
                </button>
              ) : (
                <button
                  key={role.id}
                  type="button"
                  onClick={() => insertMention(role.handle)}
                  title={role.description}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#16161A] border border-[#323238] hover:border-white text-[11px] font-semibold text-zinc-200 hover:text-white transition-colors"
                >
                  <span>@{role.handle}</span>
                </button>
              ),
            )}
          </div>

          {/* Composer Box */}
          <div
            className={`rounded-2xl bg-[#121214] border-[1.5px] transition-colors p-3 ${
              draggingFiles
                ? 'border-white bg-[#1A1A20]'
                : 'border-[#323238] focus-within:border-white'
            }`}
          >
            {/* Pending Image / Attachment Strip (Codex-style cards, isolated per scene!) */}
            {(attachments.length > 0 || pastingImage) && (
              <div className="mb-2.5 flex items-stretch gap-2 flex-wrap">
                {attachments.map((att) => {
                  const imgSrc = att.kind === 'image' ? getAttachmentImageSrc(att) : '';
                  const fileBadge = att.kind !== 'image' ? getFileTypeBadge(att.name) : null;
                  return (
                    <div
                      key={att.id}
                      className="group/att relative rounded-xl border border-[#323238] hover:border-zinc-400 bg-[#0A0A0B] overflow-hidden flex flex-col w-[112px] shrink-0 transition-colors"
                      title={att.path}
                    >
                      {att.kind === 'image' && imgSrc ? (
                        <button
                          type="button"
                          onClick={() => setLightboxImage(att)}
                          className="block w-full h-16 overflow-hidden bg-[#141418]"
                        >
                          <img
                            src={imgSrc}
                            alt={att.name}
                            className="w-full h-full object-cover"
                          />
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void onOpenLocalFile(att.path)}
                          className="w-full h-14 flex flex-col items-center justify-center gap-1 bg-[#16161B] hover:bg-[#1E1E24] transition-colors px-2"
                          title={`点击打开文件：${att.path}`}
                        >
                          <span
                            className={`px-1.5 py-0.5 rounded border text-[10px] font-extrabold font-mono tracking-wider ${fileBadge?.badgeClass}`}
                          >
                            {fileBadge?.label}
                          </span>
                        </button>
                      )}
                      <div className="px-2 py-1.5 bg-[#101014] border-t border-[#24242A]">
                        <div className="text-[11px] font-semibold text-zinc-100 truncate">
                          {att.name}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveAttachment(att.id)}
                        className="absolute top-1 right-1 p-0.5 rounded-full bg-black/80 hover:bg-white text-zinc-200 hover:text-[#0A0A0B] transition-colors"
                        title="移除附件"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  );
                })}
                {pastingImage && (
                  <div className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#0A0A0B] border border-dashed border-zinc-400 text-[11px] text-zinc-300">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    正在处理文件...
                  </div>
                )}
              </div>
            )}

            {/* key={scene.id} 彻底隔离各场次的输入框 DOM 与中文输入法 composition 缓冲区 */}
            <textarea
              key={scene.id}
              ref={textareaRef}
              rows={2}
              value={draft}
              onChange={(e) => {
                onDraftChange(scene.id, e.target.value);
                updateMentionState(e.target.value, e.target.selectionStart);
              }}
              onPaste={handlePaste}
              onClick={(e) => updateMentionState(draft, e.currentTarget.selectionStart)}
              onKeyDown={handleKeyDown}
              placeholder={
                draggingFiles
                  ? '松开鼠标即可添加图片或引用文件到当前场次...'
                  : '输入指令，支持 Cmd+V 直接粘贴截图、拖拽图片，敲 @ 联想员工（Enter 发送 / Shift+Enter 换行）'
              }
              className="w-full bg-transparent resize-none text-sm text-white placeholder:text-zinc-500 focus:outline-none leading-relaxed"
            />

            <div className="mt-2 pt-2 border-t border-[#222226] flex items-center justify-between gap-3">
              {/* Bottom-left Controls */}
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={handleAttachImages}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0A0A0B] border border-[#323238] hover:border-white text-xs font-semibold text-zinc-100 hover:text-white transition-colors"
                  title="选择本地图片发送（也支持 Cmd+V 粘贴截图或直接拖拽）"
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  发图片
                </button>

                <button
                  type="button"
                  onClick={handleAttachFiles}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0A0A0B] border border-[#323238] hover:border-white text-xs font-semibold text-zinc-200 hover:text-white transition-colors"
                  title="选择本地文件引用到当前对话"
                >
                  <Paperclip className="w-3.5 h-3.5" />
                  引用文件
                </button>

                <div
                  ref={skillPopoverRef}
                  className="relative"
                  onKeyDown={(event) => {
                    if (event.key === 'Escape' && showSkills) {
                      setShowSkills(false);
                      skillButtonRef.current?.focus();
                    }
                  }}
                >
                  <button
                    ref={skillButtonRef}
                    type="button"
                    disabled={sending}
                    aria-expanded={showSkills}
                    aria-controls={showSkills ? 'composer-skills' : undefined}
                    onClick={() => setShowSkills((open) => !open)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0A0A0B] border border-[#323238] hover:border-white text-xs font-semibold text-zinc-100 disabled:opacity-40"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    技能
                    {selectedSkills.length > 0 && (
                      <span className="rounded-full bg-white px-1.5 text-[10px] text-black">{selectedSkills.length}</span>
                    )}
                  </button>
                  {showSkills && (
                    <fieldset id="composer-skills" className="absolute bottom-full left-0 z-20 mb-2 w-64 max-h-56 overflow-auto rounded-xl bg-[#121214] border border-[#3F3F46] p-2 shadow-lg">
                      <legend className="sr-only">本轮共享技能，最多 {MAX_SELECTED_SKILLS} 个</legend>
                      <p className="px-2 py-1 text-[11px] text-zinc-400">
                        {sharedSkills.length ? `本轮最多选 ${MAX_SELECTED_SKILLS} 个技能` : '暂无共享技能，可在设置页选择目录。'}
                      </p>
                      {sharedSkills.map((skill) => {
                        const checked = selectedSkills.includes(skill.slug);
                        return (
                          <label key={skill.slug} className="flex items-start gap-2 rounded-lg px-2 py-1.5 text-xs text-zinc-200 hover:bg-zinc-800 has-[:disabled]:opacity-40">
                            <input
                              type="checkbox"
                              className="mt-0.5 accent-white"
                              checked={checked}
                              disabled={!checked && selectedSkills.length >= MAX_SELECTED_SKILLS}
                              onChange={() => setSkillSlugs(checked
                                ? selectedSkills.filter((slug) => slug !== skill.slug)
                                : [...selectedSkills, skill.slug])}
                            />
                            <span className="min-w-0 break-words">
                              {skill.name}
                              {skill.summary && <span className="block text-[11px] text-zinc-400">{skill.summary}</span>}
                            </span>
                          </label>
                        );
                      })}
                    </fieldset>
                  )}
                </div>

                <span title={egoBrowserAvailable ? '为本场次启用 Ego Lite 浏览器' : 'Ego Lite 浏览器不可用，请在引擎页查看探测状态'}>
                  <button
                    type="button"
                    disabled={!egoBrowserAvailable}
                    aria-pressed={egoBrowserAvailable && scene.enableEgoBrowser === true}
                    aria-label={egoBrowserAvailable ? 'Ego 浏览器' : 'Ego 浏览器不可用'}
                    onClick={() => void onToggleEgoBrowser(scene.id, scene.enableEgoBrowser !== true)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-xs font-semibold disabled:opacity-40 ${
                      egoBrowserAvailable && scene.enableEgoBrowser
                        ? 'bg-white border-white text-black'
                        : 'bg-[#0A0A0B] border-[#323238] text-zinc-200 enabled:hover:border-white'
                    }`}
                  >
                    <Globe className="w-3.5 h-3.5" />
                    Ego 浏览器 · {egoBrowserAvailable && scene.enableEgoBrowser ? '开' : '关'}
                  </button>
                </span>

                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-zinc-400 shrink-0">默认主控</span>
                  <select
                    value={scene.defaultRoleId}
                    onChange={(e) => onChangeDefaultRole(e.target.value)}
                    className="px-2 py-1 rounded-lg bg-[#0A0A0B] border border-[#323238] focus:border-white focus:outline-none text-xs font-semibold text-zinc-100"
                  >
                    {unlockedRoles.map((role) => (
                      <option key={role.id} value={role.id}>
                        @{role.handle} ({role.engine})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Bottom-right Character Count + Send Button */}
              <div className="flex items-center gap-2.5 shrink-0">
                {(draft.length > 0 || attachments.length > 0) && (
                  <span className="text-[10px] font-mono text-zinc-500">
                    {attachments.length > 0 ? `${attachments.length} 图 · ` : ''}
                    {draft.length} 字 · 本场已独立暂存
                  </span>
                )}
                <button
                  type="button"
                  onClick={handleSend}
                  disabled={(!draft.trim() && attachments.length === 0) || sending || pastingImage || movingProject}
                  className="px-4 py-2 rounded-xl comic-btn-primary text-xs font-extrabold inline-flex items-center gap-1.5"
                >
                  {sending ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      派单中...
                    </>
                  ) : (
                    <>
                      <Send className="w-3.5 h-3.5" />
                      {isAnyRunning ? '追加派单 ↵' : '开拍派单 ↵'}
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
          </div>
        )}
      </main>

      {/* Lightbox Full Image Preview Modal */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-sm p-6"
          onClick={() => setLightboxImage(null)}
        >
          <div
            className="max-w-[90vw] max-h-[88vh] flex flex-col rounded-2xl bg-[#121214] border-2 border-[#F4F4F5] comic-shadow overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="shrink-0 px-4 py-2.5 border-b border-[#2A2A2F] flex items-center justify-between gap-4">
              <div className="min-w-0 text-xs font-extrabold text-white truncate">
                {lightboxImage.name}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onOpenLocalFile(lightboxImage.path)}
                  className="px-2.5 py-1 rounded-lg comic-btn-primary text-[11px] font-extrabold"
                >
                  系统预览打开
                </button>
                <button
                  type="button"
                  onClick={() => setLightboxImage(null)}
                  className="p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-[#27272A]"
                  aria-label="关闭预览"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-4 bg-[#09090B] flex items-center justify-center overflow-auto">
              <img
                src={getAttachmentImageSrc(lightboxImage)}
                alt={lightboxImage.name}
                className="max-w-full max-h-[75vh] object-contain rounded-lg"
              />
            </div>
            <div className="shrink-0 flex items-center justify-between gap-3 border-t border-[#2A2A2F] px-4 py-2.5">
              <span
                className="min-w-0 select-text break-all font-mono text-xs text-zinc-300"
                title={lightboxImage.path}
              >
                {lightboxImage.path}
              </span>
              <button
                type="button"
                onClick={() => void onRevealAttachment(lightboxImage.path)}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg comic-btn-outline px-2.5 py-1 text-[11px] font-bold"
              >
                <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                在访达中显示
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
