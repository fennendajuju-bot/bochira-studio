import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ChevronLeft,
  ChevronRight,
  Globe,
  GripVertical,
  Maximize2,
  Minimize2,
  Plus,
  RotateCcw,
  RotateCw,
  Send,
  Square,
  Terminal,
  Paperclip,
  X,
} from 'lucide-react';
import type { ChatMessage, MessageAttachment, RoleConfig, Scene } from '../../shared/types';
import { api } from '../lib/api';
import { Avatar } from './Avatar';
import { MarkdownContent } from './MarkdownContent';
import { formatEngineModel } from '../lib/presets';
import {
  buildSceneMonitorList,
  isNearBottom,
  type RoleMonitorSummary,
} from '../lib/stageMonitor';

interface MonitorViewsProps {
  mode: 'grid' | 'columns';
  expandedRoleId: string | null;
  onExpandRole: (roleId: string | null) => void;
  scene: Scene;
  roles: RoleConfig[];
  stageBackground: string;
  stageBackgroundStyle?: React.CSSProperties;
  onSendToRole: (role: RoleConfig, text: string, attachments?: MessageAttachment[]) => Promise<void>;
  onStopRun: (messageId?: string) => Promise<void>;
  onRegenerateMessage: (message: ChatMessage) => Promise<void>;
  onAgyWebLogin: () => Promise<void>;
  onOpenTerminal: () => Promise<void>;
  onPreviewImage: (imagePath: string, name: string) => void;
  onOpenLocalFile: (filePath: string) => Promise<void>;
  onRevealAttachment: (filePath: string) => Promise<void>;
  onOpenExternalUrl: (url: string) => Promise<void>;
}

const STATUS_META: Record<
  RoleMonitorSummary['status'],
  { label: string; dotClass: string; barClass: string; badgeClass: string }
> = {
  running: {
    label: '执行中',
    dotClass: 'bg-emerald-400 animate-pulse',
    barClass: 'bg-emerald-400',
    badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/40',
  },
  queued: {
    label: '排队中',
    dotClass: 'bg-amber-300 animate-pulse',
    barClass: 'bg-amber-300',
    badgeClass: 'bg-amber-500/15 text-amber-200 border-amber-400/40',
  },
  error: {
    label: '异常',
    dotClass: 'bg-rose-400',
    barClass: 'bg-rose-400',
    badgeClass: 'bg-rose-500/15 text-rose-200 border-rose-400/40',
  },
  done: {
    label: '已完成',
    dotClass: 'bg-zinc-300',
    barClass: 'bg-white',
    badgeClass: 'bg-zinc-800 text-zinc-200 border-zinc-600',
  },
  idle: {
    label: '待命',
    dotClass: 'bg-zinc-600',
    barClass: 'bg-zinc-700',
    badgeClass: 'bg-zinc-900 text-zinc-400 border-zinc-700',
  },
};

const STORAGE_COL_WIDTHS = 'bochira.monitorColWidths.v1';
const STORAGE_GRID_SIZES = 'bochira.monitorGridSizes.v1';
const STORAGE_GRID_WEIGHTS = 'bochira.monitorGridWeights.v1';
const STORAGE_GRID_COLUMNS = 'bochira.monitorGridColumns.v1';
const STORAGE_ROLE_ORDER_PREFIX = 'bochira.monitorRoleOrder.v1.';
const COLUMN_DRAG_MIME = 'application/x-bochira-monitor-role';

const DEFAULT_COL_WIDTH = 420;
const MIN_COL_WIDTH = 260;
const MAX_COL_WIDTH = 1100;
const DEFAULT_GRID_HEIGHT = 430;
const MIN_GRID_WIDTH = 160;
const SPLITTER_WIDTH = 16;
const MIN_GRID_HEIGHT = 260;
const MAX_GRID_HEIGHT = 960;

interface GridCardSize {
  width?: number;
  height?: number;
}

function loadJsonStorage<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return (JSON.parse(raw) as T | null) ?? fallback;
  } catch {
    return fallback;
  }
}

function saveJsonStorage(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage errors
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

const WidthSplitter: React.FC<{
  label: string;
  minWidth: number;
  maxWidth?: number;
  onResize: (leftWidth: number, rightWidth: number, splitter: HTMLDivElement) => void;
}> = ({ label, minWidth, maxWidth = Infinity, onResize }) => {
  const drag = useRef<{ pointerId: number; startX: number; left: number; right: number } | null>(null);
  const [active, setActive] = useState(false);

  const measurePair = (splitter: HTMLDivElement) => {
    const left = splitter.previousElementSibling?.getBoundingClientRect().width;
    const right = splitter.nextElementSibling?.getBoundingClientRect().width;
    return left && right ? { left, right } : null;
  };

  const resizePair = (pair: { left: number; right: number }, target: number, splitter: HTMLDivElement) => {
    const total = pair.left + pair.right;
    const minimum = Math.max(minWidth, total - maxWidth);
    const maximum = Math.min(maxWidth, total - minWidth);
    if (minimum >= maximum) return;
    const left = clamp(target, minimum, maximum);
    onResize(left, total - left, splitter);
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      tabIndex={0}
      title="左右拖动调整宽度（双击恢复等宽）"
      style={{ width: SPLITTER_WIDTH }}
      className="group/splitter relative flex shrink-0 touch-none select-none items-center justify-center self-stretch cursor-col-resize focus-visible:outline focus-visible:outline-1 focus-visible:outline-white"
      onPointerDown={(event) => {
        if (event.button !== 0 || drag.current) return;
        const pair = measurePair(event.currentTarget);
        if (!pair) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { pointerId: event.pointerId, startX: event.clientX, ...pair };
        setActive(true);
      }}
      onPointerMove={(event) => {
        const start = drag.current;
        if (start?.pointerId === event.pointerId) {
          resizePair(start, start.left + event.clientX - start.startX, event.currentTarget);
        }
      }}
      onLostPointerCapture={(event) => {
        if (drag.current?.pointerId === event.pointerId) {
          drag.current = null;
          setActive(false);
        }
      }}
      onDoubleClick={(event) => {
        const pair = measurePair(event.currentTarget);
        if (pair) resizePair(pair, (pair.left + pair.right) / 2, event.currentTarget);
      }}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        const pair = measurePair(event.currentTarget);
        if (!pair) return;
        event.preventDefault();
        resizePair(pair, pair.left + (event.key === 'ArrowLeft' ? -16 : 16), event.currentTarget);
      }}
    >
      <span className={`pointer-events-none absolute inset-y-1 w-px transition-colors group-hover/splitter:bg-white group-focus-visible/splitter:bg-white ${active ? 'bg-white' : 'bg-zinc-600'}`} />
      <span className={`pointer-events-none relative rounded-full border bg-[#121214] py-1 transition-colors group-hover/splitter:border-white group-hover/splitter:text-white group-focus-visible/splitter:text-white ${active ? 'border-white text-white' : 'border-zinc-600 text-zinc-400'}`}>
        <GripVertical className="h-3.5 w-3" aria-hidden="true" />
      </span>
    </div>
  );
};

const RoleMonitorCard: React.FC<{
  summary: RoleMonitorSummary;
  scene: Scene;
  expanded: boolean;
  isColumnMode: boolean;
  columnWidth?: number;
  gridHeight?: number;
  canMoveLeft?: boolean;
  canMoveRight?: boolean;
  isDragOver?: boolean;
  onMoveColumn?: (delta: -1 | 1) => void;
  onColumnDragStart?: (e: React.DragEvent) => void;
  onColumnDragOver?: (e: React.DragEvent) => void;
  onColumnDragLeave?: () => void;
  onColumnDrop?: (e: React.DragEvent) => void;
  onColumnDragEnd?: () => void;
  onResizeGridHeight?: (height: number) => void;
  onResetGridHeight?: () => void;
  onToggleExpand: () => void;
  onSendToRole: (role: RoleConfig, text: string, attachments?: MessageAttachment[]) => Promise<void>;
  onStopRun: (messageId?: string) => Promise<void>;
  onRegenerateMessage: (message: ChatMessage) => Promise<void>;
  onAgyWebLogin: () => Promise<void>;
  onOpenTerminal: () => Promise<void>;
  onPreviewImage: (imagePath: string, name: string) => void;
  onOpenLocalFile: (filePath: string) => Promise<void>;
  onRevealAttachment: (filePath: string) => Promise<void>;
  onOpenExternalUrl: (url: string) => Promise<void>;
}> = ({
  summary,
  scene,
  expanded,
  isColumnMode,
  columnWidth,
  gridHeight,
  canMoveLeft = false,
  canMoveRight = false,
  isDragOver = false,
  onMoveColumn,
  onColumnDragStart,
  onColumnDragOver,
  onColumnDragLeave,
  onColumnDrop,
  onColumnDragEnd,
  onResizeGridHeight,
  onResetGridHeight,
  onToggleExpand,
  onSendToRole,
  onStopRun,
  onRegenerateMessage,
  onAgyWebLogin,
  onOpenTerminal,
  onPreviewImage,
  onOpenLocalFile,
  onRevealAttachment,
  onOpenExternalUrl,
}) => {
  const { role, status, taskTitle, progress, progressStage, latestMessage, messages } = summary;
  const meta = STATUS_META[status];
  const isRunning = status === 'running' || status === 'queued';

  const [input, setInput] = useState('');
  const [cardAttachments, setCardAttachments] = useState<MessageAttachment[]>([]);
  const [draggingCardFiles, setDraggingCardFiles] = useState(false);
  const [sending, setSending] = useState(false);
  const [hasUnreadBelow, setHasUnreadBelow] = useState(false);
  const cardRef = useRef<HTMLElement>(null);
  const heightDrag = useRef<{ pointerId: number; startY: number; height: number } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  const prevSceneIdRef = useRef(scene.id);

  // 智能贴底锁：切场次时滚底；同场次更新仅在贴底时跟随，用户上翻绝不拽回
  const contentFingerprint = useMemo(() => {
    const last = messages[messages.length - 1];
    return `${messages.length}:${last?.id ?? ''}:${last?.content.length ?? 0}:${last?.status ?? ''}`;
  }, [messages]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (prevSceneIdRef.current !== scene.id) {
      prevSceneIdRef.current = scene.id;
      stickToBottomRef.current = true;
      setHasUnreadBelow(false);
      el.scrollTop = el.scrollHeight;
      return;
    }
    if (stickToBottomRef.current) {
      el.scrollTop = el.scrollHeight;
      setHasUnreadBelow(false);
    } else {
      setHasUnreadBelow(true);
    }
  }, [scene.id, contentFingerprint]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const near = isNearBottom(el.scrollTop, el.clientHeight, el.scrollHeight);
    stickToBottomRef.current = near;
    if (near) setHasUnreadBelow(false);
  };

  const scrollToBottom = () => {
    const el = scrollRef.current;
    if (!el) return;
    stickToBottomRef.current = true;
    setHasUnreadBelow(false);
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  };

  const appendCardAttachments = (items: MessageAttachment[]) => {
    if (!items.length) return;
    setCardAttachments((prev) => {
      const seen = new Set(prev.map((a) => a.path));
      return [...prev, ...items.filter((a) => !seen.has(a.path))];
    });
  };

  const readFileAsDataUrl = (blob: Blob): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(reader.error || new Error('读取文件失败'));
      reader.readAsDataURL(blob);
    });

  const importCardPathsAndBlobs = async (paths: string[], blobs: File[]) => {
    const uniq = Array.from(new Set(paths.map((p) => p.trim()).filter(Boolean)));
    if (uniq.length > 0 && typeof api.importAttachmentPaths === 'function') {
      const imported = await api.importAttachmentPaths(uniq);
      appendCardAttachments(imported);
    }
    for (const file of blobs) {
      const dataUrl = await readFileAsDataUrl(file);
      if (file.type.startsWith('image/')) {
        const att = await api.saveClipboardImage({
          sceneId: scene.id,
          name: file.name && file.name !== 'image.png' ? file.name : `截图-${Date.now()}.png`,
          mimeType: file.type || 'image/png',
          base64: dataUrl,
        });
        appendCardAttachments([att]);
      } else if (typeof api.saveClipboardFile === 'function') {
        const att = await api.saveClipboardFile({
          sceneId: scene.id,
          name: file.name || `文件-${Date.now()}`,
          mimeType: file.type || undefined,
          base64: dataUrl,
        });
        appendCardAttachments([att]);
      }
    }
  };

  const handleCardPaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const nativePaths = api.readClipboardFiles?.() || [];
    if (nativePaths.length > 0) {
      e.preventDefault();
      await importCardPathsAndBlobs(nativePaths, []);
      return;
    }
    const pastedFiles: File[] = [];
    for (const item of Array.from(e.clipboardData?.items || [])) {
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) pastedFiles.push(f);
      }
    }
    if (pastedFiles.length === 0 && e.clipboardData?.files?.length) {
      pastedFiles.push(...Array.from(e.clipboardData.files));
    }
    if (pastedFiles.length === 0) return;
    e.preventDefault();
    const paths: string[] = [];
    const blobs: File[] = [];
    for (const file of pastedFiles) {
      const p = api.getPathForFile?.(file) || (file as File & { path?: string }).path;
      if (p) paths.push(p);
      else blobs.push(file);
    }
    await importCardPathsAndBlobs(paths, blobs);
  };

  const handleCardFileDrop = async (e: React.DragEvent) => {
    setDraggingCardFiles(false);
    const types = Array.from(e.dataTransfer?.types || []);
    if (types.some((t) => t.startsWith('application/x-bochira-'))) return;
    if (!types.includes('Files') && !types.includes('text/uri-list') && !types.includes('public.file-url')) return;
    e.preventDefault();
    e.stopPropagation();
    const uriRaw = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('public.file-url') || '';
    const uriPaths: string[] = [];
    for (const line of uriRaw.split(/\r?\n/)) {
      const t = line.trim();
      if (/^file:\/\//i.test(t)) {
        try {
          uriPaths.push(decodeURIComponent(new URL(t).pathname));
        } catch {
          // ignore
        }
      }
    }
    const paths: string[] = [...uriPaths];
    const blobs: File[] = [];
    for (const file of Array.from(e.dataTransfer.files || [])) {
      const p = api.getPathForFile?.(file) || (file as File & { path?: string }).path;
      if (p) paths.push(p);
      else blobs.push(file);
    }
    await importCardPathsAndBlobs(paths, blobs);
  };

  const handleSubmit = async () => {
    const trimmed = input.trim();
    if ((!trimmed && cardAttachments.length === 0) || sending) return;
    setSending(true);
    const prevAttachments = cardAttachments;
    setInput('');
    setCardAttachments([]);
    stickToBottomRef.current = true;
    setHasUnreadBelow(false);
    try {
      await onSendToRole(role, trimmed, prevAttachments.length > 0 ? prevAttachments : undefined);
    } catch {
      setInput(trimmed);
      setCardAttachments(prevAttachments);
    } finally {
      setSending(false);
    }
  };

  const formatTime = (ts: number) =>
    new Date(ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });

  const heightHandle: React.HTMLAttributes<HTMLDivElement> = {
    role: 'separator',
    'aria-orientation': 'horizontal',
    'aria-label': `调整 @${role.handle} 卡片高度`,
    title: '上下拖动调整卡片高度（双击还原）',
    onPointerDown(event) {
      const height = cardRef.current?.getBoundingClientRect().height;
      if (event.button !== 0 || !height || heightDrag.current) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      heightDrag.current = { pointerId: event.pointerId, startY: event.clientY, height };
    },
    onPointerMove(event) {
      const start = heightDrag.current;
      if (start?.pointerId === event.pointerId) {
        onResizeGridHeight?.(clamp(start.height + event.clientY - start.startY, MIN_GRID_HEIGHT, MAX_GRID_HEIGHT));
      }
    },
    onLostPointerCapture(event) {
      if (heightDrag.current?.pointerId === event.pointerId) heightDrag.current = null;
    },
    onDoubleClick: onResetGridHeight,
  };

  const cardHeightClass = expanded
    ? 'h-full w-full'
    : isColumnMode
      ? 'h-full shrink-0'
      : 'shrink-0';

  const cardStyle: React.CSSProperties | undefined = expanded
    ? undefined
    : isColumnMode
      ? { width: `${columnWidth ?? DEFAULT_COL_WIDTH}px` }
      : { height: gridHeight ?? DEFAULT_GRID_HEIGHT };

  return (
    <section
      ref={cardRef}
      style={cardStyle}
      onDragOver={isColumnMode && !expanded ? onColumnDragOver : undefined}
      onDragLeave={isColumnMode && !expanded ? onColumnDragLeave : undefined}
      onDrop={isColumnMode && !expanded ? onColumnDrop : undefined}
      className={`relative flex flex-col rounded-2xl bg-[#111114]/95 border-[1.5px] ${
        isDragOver
          ? 'border-white ring-2 ring-white/50'
          : isRunning
            ? 'border-emerald-400/70'
            : status === 'error'
              ? 'border-rose-400/60'
              : 'border-[#2A2A30]'
      } overflow-hidden shadow-lg ${cardHeightClass}`}
    >
      {/* Card Header */}
      <div
        draggable={isColumnMode && !expanded}
        onDragStart={isColumnMode && !expanded ? onColumnDragStart : undefined}
        onDragEnd={isColumnMode && !expanded ? onColumnDragEnd : undefined}
        className={`px-3.5 py-2.5 bg-[#16161A] border-b border-[#26262C] shrink-0 ${
          isColumnMode && !expanded ? 'cursor-grab active:cursor-grabbing' : ''
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {isColumnMode && !expanded && (
              <span
                className="text-zinc-500 hover:text-zinc-200 shrink-0 -ml-1"
                title="拖拽标题栏调整栏目顺序"
              >
                <GripVertical className="w-3.5 h-3.5" />
              </span>
            )}
            <Avatar
              src={role.avatarPath}
              alt={role.handle}
              size="sm"
              locked={role.locked}
              running={isRunning}
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-extrabold text-white truncate">@{role.handle}</span>
                <span
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full border text-[10px] font-bold shrink-0 ${meta.badgeClass}`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${meta.dotClass}`} />
                  {meta.label}
                </span>
              </div>
              <div className="text-[10px] font-mono text-zinc-400 truncate">
                {formatEngineModel(role.engine, role.model)}
                {summary.msgCount > 0 ? ` · ${summary.msgCount} 条` : ''}
                {summary.tokens > 0 ? ` · ${summary.tokens.toLocaleString()} tok` : ''}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {isColumnMode && !expanded && onMoveColumn && (
              <>
                <button
                  type="button"
                  disabled={!canMoveLeft}
                  onClick={() => onMoveColumn(-1)}
                  className="p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-[#23232A] disabled:opacity-25 disabled:cursor-not-allowed transition-colors"
                  title="向左移动一栏"
                  aria-label="向左移动一栏"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={!canMoveRight}
                  onClick={() => onMoveColumn(1)}
                  className="p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-[#23232A] disabled:opacity-25 disabled:cursor-not-allowed transition-colors"
                  title="向右移动一栏"
                  aria-label="向右移动一栏"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </>
            )}
            {isRunning && latestMessage && (
              <button
                type="button"
                onClick={() => void onStopRun(latestMessage.id)}
                className="px-2 py-1 rounded-lg bg-white text-[#0A0A0B] text-[10px] font-extrabold inline-flex items-center gap-1 hover:bg-zinc-200"
                title="停止该角色当前任务"
              >
                <Square className="w-2.5 h-2.5 fill-current" />
                停止
              </button>
            )}
            {!isRunning && latestMessage && (status === 'error' || latestMessage.warning) && (
              <button
                type="button"
                onClick={() => void onRegenerateMessage(latestMessage)}
                className="px-2 py-1 rounded-lg bg-amber-300 text-[#0A0A0B] text-[10px] font-extrabold inline-flex items-center gap-1 hover:bg-amber-200"
                title="重试最新回复"
              >
                <RotateCw className="w-2.5 h-2.5" />
                重试
              </button>
            )}
            <button
              type="button"
              onClick={onToggleExpand}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-[#23232A] transition-colors"
              title={expanded ? '还原多卡视图' : '放大单看该角色'}
            >
              {expanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        {/* Task Subtitle + Progress Bar */}
        <div className="mt-2 space-y-1">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="font-semibold text-zinc-200 truncate" title={taskTitle}>
              {taskTitle}
            </span>
            <span className="font-mono text-[10px] text-zinc-400 shrink-0">
              {progressStage}
              {progress > 0 ? ` · ${progress}%` : ''}
            </span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-[#24242A] overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${meta.barClass}`}
              style={{ width: `${Math.max(status === 'idle' ? 0 : 8, progress)}%` }}
            />
          </div>
        </div>
      </div>

      {/* Card Scrollable Message Stream */}
      <div className="relative flex-1 min-h-0">
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          className="h-full overflow-y-auto px-3.5 py-3 space-y-3"
        >
          {messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center px-4 text-zinc-500 text-xs">
              <p>@{role.handle} 还没有在本场次发言</p>
              <p className="mt-1 text-[11px] text-zinc-600">直接在下方输入框打字即可给它派活</p>
            </div>
          ) : (
            messages.map((msg) => {
              const isUser = msg.roleId === 'user';
              if (isUser) {
                return (
                  <div key={msg.id} className="flex justify-end">
                    <div className="max-w-[88%] rounded-xl rounded-tr-sm bg-[#222229] border border-[#35353F] px-3 py-2 text-xs text-zinc-100 whitespace-pre-wrap break-words">
                      {msg.content}
                    </div>
                  </div>
                );
              }
              const msgRunning = msg.status === 'running';
              return (
                <div
                  key={msg.id}
                  className="rounded-xl bg-[#0B0B0D] border border-[#24242A] px-3 py-2.5 text-xs text-zinc-100"
                >
                  <div className="flex items-center justify-between gap-2 mb-1.5 text-[10px] text-zinc-500 font-mono">
                    <span>{formatTime(msg.timestamp)}</span>
                    <span>
                      {msgRunning
                        ? '输出中…'
                        : typeof msg.durationMs === 'number' && msg.durationMs > 0
                          ? `${(msg.durationMs / 1000).toFixed(1)}s`
                          : ''}
                    </span>
                  </div>
                  {msg.content ? (
                    <MarkdownContent
                      content={msg.content}
                      workspacePath={scene.workspacePath}
                      onPreviewImage={onPreviewImage}
                      onOpenLocalFile={(filePath) => void onOpenLocalFile(filePath)}
                      onRevealInFinder={onRevealAttachment}
                      onOpenExternal={(url) => void onOpenExternalUrl(url)}
                    />
                  ) : msgRunning ? (
                    <div className="flex items-center gap-2 text-zinc-400 py-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                      <span>{progressStage}…</span>
                    </div>
                  ) : (
                    <div className="text-zinc-500 italic">（无正文输出）</div>
                  )}

                  {msg.requiresAgyLogin && !msgRunning && (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void onAgyWebLogin()}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white text-[#0A0A0B] text-[11px] font-extrabold hover:bg-zinc-200"
                      >
                        <Globe className="w-3 h-3" />
                        网页登录 AGY
                      </button>
                      <button
                        type="button"
                        onClick={() => void onOpenTerminal()}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-zinc-600 text-[11px] text-zinc-300 hover:text-white"
                      >
                        <Terminal className="w-3 h-3" />
                        终端
                      </button>
                    </div>
                  )}

                  {msg.warning && !msgRunning && (
                    <div className="mt-2 px-2.5 py-1.5 rounded-lg bg-[#1A1610] border border-amber-400/40 flex items-center justify-between gap-2 text-[10px] text-amber-200">
                      <span className="flex items-center gap-1 min-w-0 truncate">
                        <AlertTriangle className="w-3 h-3 shrink-0 text-amber-300" />
                        <span className="truncate">{msg.warning}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => void onRegenerateMessage(msg)}
                        className="px-1.5 py-0.5 rounded bg-amber-300 text-[#0A0A0B] font-bold shrink-0"
                      >
                        重试
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {hasUnreadBelow && (
          <button
            type="button"
            onClick={scrollToBottom}
            className="absolute right-3 bottom-3 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white text-[#0A0A0B] text-[11px] font-extrabold shadow-lg hover:bg-zinc-200"
          >
            <ArrowDown className="w-3 h-3" />
            回到底部
          </button>
        )}
      </div>

      {/* Card Independent Composer (Orca Style) */}
      <div
        className={`p-2.5 bg-[#151519] border-t border-[#26262C] shrink-0 transition-colors ${
          draggingCardFiles ? 'bg-[#1D1D24]' : ''
        }`}
        onDragOver={(e) => {
          const types = Array.from(e.dataTransfer?.types || []);
          if (types.some((t) => t.startsWith('application/x-bochira-'))) return;
          if (types.includes('Files') || types.includes('text/uri-list') || types.includes('public.file-url')) {
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = 'copy';
            setDraggingCardFiles(true);
          }
        }}
        onDragLeave={() => setDraggingCardFiles(false)}
        onDrop={(e) => void handleCardFileDrop(e)}
      >
        {cardAttachments.length > 0 && (
          <div className="mb-1.5 flex flex-wrap gap-1.5">
            {cardAttachments.map((att) => (
              <span
                key={att.id}
                title={att.path}
                className="inline-flex items-center gap-1 max-w-[160px] px-2 py-0.5 rounded-lg bg-[#0B0B0D] border border-[#32323A] text-[10px] text-zinc-200"
              >
                <Paperclip className="w-2.5 h-2.5 shrink-0 text-zinc-400" />
                <span className="truncate">{att.name}</span>
                <button
                  type="button"
                  onClick={() => setCardAttachments((prev) => prev.filter((x) => x.id !== att.id))}
                  className="text-zinc-400 hover:text-white shrink-0"
                  title="移除附件"
                >
                  <X className="w-2.5 h-2.5" />
                </button>
              </span>
            ))}
          </div>
        )}
        <div
          className={`flex items-end gap-1.5 rounded-xl bg-[#0B0B0D] border px-2.5 py-1.5 transition-colors ${
            draggingCardFiles ? 'border-white' : 'border-[#2C2C33] focus-within:border-white'
          }`}
        >
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onPaste={(e) => void handleCardPaste(e)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void handleSubmit();
              }
            }}
            rows={1}
            placeholder={
              draggingCardFiles
                ? '松手添加文件或图片…'
                : `直接发给 @${role.handle}…（支持拖放/粘贴文件）`
            }
            className="min-w-0 flex-1 bg-transparent text-xs text-zinc-100 placeholder:text-zinc-500 resize-none focus:outline-none max-h-24 leading-relaxed py-0.5"
          />
          <button
            type="button"
            disabled={(!input.trim() && cardAttachments.length === 0) || sending}
            onClick={() => void handleSubmit()}
            className="p-1.5 rounded-lg bg-white text-[#0A0A0B] disabled:opacity-35 hover:bg-zinc-200 transition-colors shrink-0"
            title={`发送给 @${role.handle}`}
          >
            <Send className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {!expanded && !isColumnMode && (
        <>
          <div
            {...heightHandle}
            className="absolute inset-x-4 bottom-0 z-20 flex h-3 touch-none select-none cursor-ns-resize items-center justify-center group/height"
          >
            <span className="pointer-events-none h-0.5 w-10 rounded-full bg-zinc-500 transition-colors group-hover/height:bg-white group-active/height:bg-white" />
          </div>
          <div
            {...heightHandle}
            className="absolute bottom-0 right-0 z-30 flex h-5 w-5 touch-none select-none cursor-ns-resize items-end justify-end p-1 text-zinc-400 transition-colors hover:text-white active:text-white"
          >
            <svg viewBox="0 0 10 10" className="pointer-events-none h-3 w-3" aria-hidden="true">
              <path d="M9 1L1 9M9 5L5 9" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
          </div>
        </>
      )}
    </section>
  );
};

export const MonitorViews: React.FC<MonitorViewsProps> = ({
  mode,
  expandedRoleId,
  onExpandRole,
  scene,
  roles,
  stageBackground,
  stageBackgroundStyle,
  onSendToRole,
  onStopRun,
  onRegenerateMessage,
  onAgyWebLogin,
  onOpenTerminal,
  onPreviewImage,
  onOpenLocalFile,
  onRevealAttachment,
  onOpenExternalUrl,
}) => {
  const [gridCols, setGridCols] = useState<2 | 3>(() =>
    loadJsonStorage<number>(STORAGE_GRID_COLUMNS, 2) === 3 ? 3 : 2,
  );
  const [pinnedRoleIds, setPinnedRoleIds] = useState<string[]>([]);
  const [showAddMenu, setShowAddMenu] = useState(false);
  const [roleOrder, setRoleOrder] = useState<string[]>(() =>
    loadJsonStorage<string[]>(`${STORAGE_ROLE_ORDER_PREFIX}${scene.id}`, []),
  );
  const [colWidths, setColWidths] = useState<Record<string, number>>(() =>
    loadJsonStorage<Record<string, number>>(STORAGE_COL_WIDTHS, {}),
  );
  const [gridSizes, setGridSizes] = useState<Record<string, GridCardSize>>(() =>
    loadJsonStorage<Record<string, GridCardSize>>(STORAGE_GRID_SIZES, {}),
  );
  const [gridWeights, setGridWeights] = useState<Record<string, number[]>>(() =>
    loadJsonStorage<Record<string, number[]>>(STORAGE_GRID_WEIGHTS, {}),
  );
  const [draggingRoleId, setDraggingRoleId] = useState<string | null>(null);
  const [dragOverRoleId, setDragOverRoleId] = useState<string | null>(null);

  useEffect(() => {
    setShowAddMenu(false);
    setDraggingRoleId(null);
    setDragOverRoleId(null);
    setRoleOrder(loadJsonStorage<string[]>(`${STORAGE_ROLE_ORDER_PREFIX}${scene.id}`, []));
  }, [scene.id, mode]);

  const rawSummaries = useMemo(
    () => buildSceneMonitorList(scene, roles, pinnedRoleIds),
    [scene, roles, pinnedRoleIds],
  );

  const summaries = useMemo(() => {
    if (roleOrder.length === 0) return rawSummaries;
    const rank = new Map(roleOrder.map((id, idx) => [id, idx]));
    return [...rawSummaries].sort((a, b) => {
      const ra = rank.has(a.role.id) ? rank.get(a.role.id)! : Number.MAX_SAFE_INTEGER;
      const rb = rank.has(b.role.id) ? rank.get(b.role.id)! : Number.MAX_SAFE_INTEGER;
      return ra - rb;
    });
  }, [rawSummaries, roleOrder]);

  const persistRoleOrder = (nextOrder: string[]) => {
    setRoleOrder(nextOrder);
    saveJsonStorage(`${STORAGE_ROLE_ORDER_PREFIX}${scene.id}`, nextOrder);
  };

  const handleMoveRole = (roleId: string, delta: -1 | 1) => {
    const currentIds = summaries.map((s) => s.role.id);
    const idx = currentIds.indexOf(roleId);
    const targetIdx = idx + delta;
    if (idx === -1 || targetIdx < 0 || targetIdx >= currentIds.length) return;
    const next = [...currentIds];
    [next[idx], next[targetIdx]] = [next[targetIdx], next[idx]];
    persistRoleOrder(next);
  };

  const handleReorderRole = (fromRoleId: string, toRoleId: string) => {
    if (!fromRoleId || !toRoleId || fromRoleId === toRoleId) return;
    const currentIds = summaries.map((s) => s.role.id);
    const fromIdx = currentIds.indexOf(fromRoleId);
    const toIdx = currentIds.indexOf(toRoleId);
    if (fromIdx === -1 || toIdx === -1) return;
    const next = [...currentIds];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    persistRoleOrder(next);
  };

  useEffect(() => {
    saveJsonStorage(STORAGE_COL_WIDTHS, colWidths);
  }, [colWidths]);

  useEffect(() => {
    saveJsonStorage(STORAGE_GRID_SIZES, gridSizes);
  }, [gridSizes]);

  useEffect(() => {
    saveJsonStorage(STORAGE_GRID_WEIGHTS, gridWeights);
  }, [gridWeights]);

  useEffect(() => {
    saveJsonStorage(STORAGE_GRID_COLUMNS, gridCols);
  }, [gridCols]);

  const handleResizeGridHeight = (roleId: string, height: number | undefined) => {
    setGridSizes((prev) => ({
      ...prev,
      [roleId]: { ...prev[roleId], height },
    }));
  };

  const gridRows: RoleMonitorSummary[][] = [];
  for (let index = 0; index < summaries.length; index += gridCols) {
    gridRows.push(summaries.slice(index, index + gridCols));
  }

  const hasCustomLayout =
    mode === 'grid'
      ? gridCols !== 2 || Object.keys(gridWeights).length > 0 ||
        summaries.some(({ role }) => gridSizes[role.id]?.height || gridSizes[role.id]?.width)
      : roleOrder.length > 0 || summaries.some(({ role }) => colWidths[role.id] !== undefined);

  const handleResetLayout = () => {
    if (mode === 'grid') {
      setGridSizes({});
      setGridWeights({});
      setGridCols(2);
    } else {
      persistRoleOrder([]);
      setColWidths({});
    }
  };

  const visibleRoleIds = useMemo(() => new Set(summaries.map((s) => s.role.id)), [summaries]);
  const addableRoles = useMemo(
    () => roles.filter((r) => !visibleRoleIds.has(r.id)),
    [roles, visibleRoleIds],
  );

  const runningCount = summaries.filter((s) => s.status === 'running' || s.status === 'queued').length;
  const expandedSummary = expandedRoleId
    ? summaries.find((s) => s.role.id === expandedRoleId) ?? null
    : null;

  return (
    <div
      style={stageBackgroundStyle}
      className={`flex-1 min-w-0 min-h-0 flex flex-col ${stageBackground}`}
    >
      {/* Monitor Sub-Toolbar */}
      <div className="px-5 py-2 bg-[#0E0E10]/90 border-b border-[#24242A] flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 text-xs">
          <span className="font-extrabold text-white">
            {mode === 'grid' ? '全面监控看板' : '横向多栏工作台'}
          </span>
          <span className="px-2 py-0.5 rounded-full bg-[#1A1A20] border border-[#2C2C34] text-[11px] font-mono text-zinc-300">
            {summaries.length} 位员工在屏
            {runningCount > 0 ? ` · ${runningCount} 位运行中` : ''}
          </span>
          {expandedSummary && (
            <button
              type="button"
              onClick={() => onExpandRole(null)}
              className="px-2 py-0.5 rounded-lg bg-white text-[#0A0A0B] text-[11px] font-extrabold hover:bg-zinc-200"
            >
              ← 返回全部卡片
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          {mode === 'grid' && !expandedSummary && (
            <div className="inline-flex rounded-lg border border-[#2C2C34] bg-[#141418] p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setGridCols(2)}
                className={`px-2 py-0.5 rounded-md font-bold transition-colors ${
                  gridCols === 2 ? 'bg-white text-[#0A0A0B]' : 'text-zinc-400 hover:text-white'
                }`}
              >
                2 列
              </button>
              <button
                type="button"
                onClick={() => setGridCols(3)}
                className={`px-2 py-0.5 rounded-md font-bold transition-colors ${
                  gridCols === 3 ? 'bg-white text-[#0A0A0B]' : 'text-zinc-400 hover:text-white'
                }`}
              >
                3 列
              </button>
            </div>
          )}

          {hasCustomLayout && !expandedSummary && (
            <button
              type="button"
              onClick={handleResetLayout}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg comic-btn-outline text-[11px] font-bold text-zinc-300 hover:text-white"
              title={mode === 'grid' ? '恢复默认列数与卡片尺寸' : '恢复栏目默认顺序与宽度'}
            >
              <RotateCcw className="w-3 h-3" />
              重置布局
            </button>
          )}

          {addableRoles.length > 0 && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowAddMenu((v) => !v)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg comic-btn-outline text-[11px] font-bold"
              >
                <Plus className="w-3 h-3" />
                加入员工
              </button>
              {showAddMenu && (
                <div className="absolute right-0 top-full mt-1.5 w-52 rounded-xl bg-[#141418] border border-[#34343D] shadow-2xl p-1.5 z-30 space-y-1">
                  {addableRoles.map((role) => (
                    <button
                      key={role.id}
                      type="button"
                      onClick={() => {
                        setPinnedRoleIds((prev) =>
                          prev.includes(role.id) ? prev : [...prev, role.id],
                        );
                        setShowAddMenu(false);
                      }}
                      className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-[#22222A] text-left text-xs text-zinc-200"
                    >
                      <Avatar src={role.avatarPath} alt={role.handle} size="xs" locked={role.locked} />
                      <span className="truncate font-semibold">@{role.handle}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Cards Container */}
      {expandedSummary ? (
        <div className="flex-1 min-h-0 p-4">
          <RoleMonitorCard
            summary={expandedSummary}
            scene={scene}
            expanded
            isColumnMode={false}
            onToggleExpand={() => onExpandRole(null)}
            onSendToRole={onSendToRole}
            onStopRun={onStopRun}
            onRegenerateMessage={onRegenerateMessage}
            onAgyWebLogin={onAgyWebLogin}
            onOpenTerminal={onOpenTerminal}
            onPreviewImage={onPreviewImage}
            onOpenLocalFile={onOpenLocalFile}
            onRevealAttachment={onRevealAttachment}
            onOpenExternalUrl={onOpenExternalUrl}
          />
        </div>
      ) : mode === 'grid' ? (
        <div className="flex-1 min-h-0 overflow-auto p-4">
          <div className="space-y-4">
            {gridRows.map((row) => {
              const rowKey = JSON.stringify([gridCols, ...row.map(({ role }) => role.id)]);
              // Pixel widths from the previous layout provide starting weights for existing cards.
              const weights = gridWeights[rowKey] ??
                row.map(({ role }) => gridSizes[role.id]?.width ?? DEFAULT_COL_WIDTH);
              return (
                <div
                  key={row[0].role.id}
                  className="grid items-start"
                  style={{
                    width: `calc(${row.length / gridCols * 100}% - ${SPLITTER_WIDTH * (1 - row.length / gridCols)}px)`,
                    minWidth: row.length * MIN_GRID_WIDTH + (row.length - 1) * SPLITTER_WIDTH,
                    gridTemplateColumns: weights
                      .map((weight) => `minmax(${MIN_GRID_WIDTH}px, ${weight}fr)`)
                      .join(` ${SPLITTER_WIDTH}px `),
                  }}
                >
                  {row.map((summary, index) => {
                    const nextRole = row[index + 1]?.role;
                    return (
                      <React.Fragment key={summary.role.id}>
                        <div data-monitor-grid-card className="min-w-0">
                          <RoleMonitorCard
                            summary={summary}
                            scene={scene}
                            expanded={false}
                            isColumnMode={false}
                            gridHeight={gridSizes[summary.role.id]?.height}
                            onResizeGridHeight={(height) => handleResizeGridHeight(summary.role.id, height)}
                            onResetGridHeight={() => handleResizeGridHeight(summary.role.id, undefined)}
                            onToggleExpand={() => onExpandRole(summary.role.id)}
                            onSendToRole={onSendToRole}
                            onStopRun={onStopRun}
                            onRegenerateMessage={onRegenerateMessage}
                            onAgyWebLogin={onAgyWebLogin}
                            onOpenTerminal={onOpenTerminal}
                            onPreviewImage={onPreviewImage}
                            onOpenLocalFile={onOpenLocalFile}
                            onRevealAttachment={onRevealAttachment}
                            onOpenExternalUrl={onOpenExternalUrl}
                          />
                        </div>
                        {nextRole && (
                          <WidthSplitter
                            key={nextRole.id}
                            label={`调整 @${summary.role.handle} 和 @${nextRole.handle} 的卡片宽度`}
                            minWidth={MIN_GRID_WIDTH}
                            onResize={(left, right, splitter) => {
                              const cards = splitter.parentElement?.querySelectorAll(':scope > [data-monitor-grid-card]');
                              if (!cards) return;
                              const widths = Array.from(cards, (card) => card.getBoundingClientRect().width);
                              widths[index] = left;
                              widths[index + 1] = right;
                              setGridWeights((prev) => ({ ...prev, [rowKey]: widths }));
                            }}
                          />
                        )}
                      </React.Fragment>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-x-auto overflow-y-hidden p-4">
          <div className="h-full flex items-stretch min-w-max">
            {summaries.map((summary, idx) => {
              const nextRole = summaries[idx + 1]?.role;
              return (
                <React.Fragment key={summary.role.id}>
                  <RoleMonitorCard
                    summary={summary}
                    scene={scene}
                    expanded={false}
                    isColumnMode
                    columnWidth={clamp(colWidths[summary.role.id] ?? DEFAULT_COL_WIDTH, MIN_COL_WIDTH, MAX_COL_WIDTH)}
                    canMoveLeft={idx > 0}
                    canMoveRight={idx < summaries.length - 1}
                    isDragOver={dragOverRoleId === summary.role.id && draggingRoleId !== summary.role.id}
                    onMoveColumn={(delta) => handleMoveRole(summary.role.id, delta)}
                    onColumnDragStart={(e) => {
                      setDraggingRoleId(summary.role.id);
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData(COLUMN_DRAG_MIME, summary.role.id);
                      e.dataTransfer.setData('text/plain', summary.role.id);
                    }}
                    onColumnDragOver={(e) => {
                      if (!draggingRoleId || draggingRoleId === summary.role.id) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      if (dragOverRoleId !== summary.role.id) setDragOverRoleId(summary.role.id);
                    }}
                    onColumnDragLeave={() => {
                      setDragOverRoleId((prev) => (prev === summary.role.id ? null : prev));
                    }}
                    onColumnDrop={(e) => {
                      e.preventDefault();
                      const fromId =
                        e.dataTransfer.getData(COLUMN_DRAG_MIME) ||
                        draggingRoleId ||
                        e.dataTransfer.getData('text/plain');
                      setDraggingRoleId(null);
                      setDragOverRoleId(null);
                      if (fromId) handleReorderRole(fromId, summary.role.id);
                    }}
                    onColumnDragEnd={() => {
                      setDraggingRoleId(null);
                      setDragOverRoleId(null);
                    }}
                    onToggleExpand={() => onExpandRole(summary.role.id)}
                    onSendToRole={onSendToRole}
                    onStopRun={onStopRun}
                    onRegenerateMessage={onRegenerateMessage}
                    onAgyWebLogin={onAgyWebLogin}
                    onOpenTerminal={onOpenTerminal}
                    onPreviewImage={onPreviewImage}
                    onOpenLocalFile={onOpenLocalFile}
                    onRevealAttachment={onRevealAttachment}
                    onOpenExternalUrl={onOpenExternalUrl}
                  />
                  {nextRole && (
                    <WidthSplitter
                      key={nextRole.id}
                      label={`调整 @${summary.role.handle} 和 @${nextRole.handle} 的栏宽`}
                      minWidth={MIN_COL_WIDTH}
                      maxWidth={MAX_COL_WIDTH}
                      onResize={(left, right) => setColWidths((prev) => ({
                        ...prev,
                        [summary.role.id]: left,
                        [nextRole.id]: right,
                      }))}
                    />
                  )}
                </React.Fragment>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
