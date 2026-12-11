import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDownToLine, Check, Copy, Send, Square, X } from 'lucide-react';
import type { MessageStatus, RoleConfig, Scene, SideChatStreamEvent } from '../../shared/types';
import { api } from '../lib/api';
import { isNearBottom } from '../lib/stageMonitor';
import { MarkdownContent } from './MarkdownContent';

interface SideChatDrawerProps {
  open: boolean;
  top: number;
  scene: Scene | null;
  roles: RoleConfig[];
  defaultWorkspacePath: string;
  onClose: () => void;
  onRunningChange: (running: boolean) => void;
  onFillDraft?: (content: string) => void;
}

interface Turn {
  id: number;
  question: string;
  roleHandle: string;
  workspacePath: string;
  content: string;
  logs: string[];
  status: MessageStatus;
  warning?: string;
}

interface ActiveTurn {
  id: number;
  scope: string;
  messageId?: string;
  earlyEvents: SideChatStreamEvent[];
  discarded?: boolean;
  stopRequested?: boolean;
}

const actionClass = 'inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-zinc-300 hover:bg-[#27272D] hover:text-white disabled:opacity-40';

export function SideChatDrawer({
  open, top, scene, roles, defaultWorkspacePath, onClose, onRunningChange, onFillDraft,
}: SideChatDrawerProps) {
  const [selection, setSelection] = useState<{ sceneId?: string; roleId: string }>();
  const [includeContext, setIncludeContext] = useState(false);
  const [draft, setDraft] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [running, setRunning] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [notice, setNotice] = useState('');
  const [copiedTurn, setCopiedTurn] = useState<number>();
  const sessions = useRef(new Map<string, string>());
  const active = useRef<ActiveTurn | null>(null);
  const turnCounter = useRef(0);
  const messages = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const stickToBottom = useRef(true);
  const availableRoles = roles.filter((role) => !role.locked);
  const sceneId = scene?.id;
  const role = (selection?.sceneId === sceneId && availableRoles.find((entry) => entry.id === selection?.roleId))
    || availableRoles.find((entry) => entry.id === scene?.defaultRoleId)
    || availableRoles[0];

  useEffect(() => onRunningChange(running), [onRunningChange, running]);

  useEffect(() => {
    if (open) input.current?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    const area = messages.current;
    if (open && area && stickToBottom.current) area.scrollTop = area.scrollHeight;
  }, [open, turns]);

  const applyEvent = useCallback((turn: ActiveTurn, event: SideChatStreamEvent) => {
    if (event.type === 'status' && event.status !== 'running') {
      if (!turn.discarded) {
        if (event.sessionId) sessions.current.set(turn.scope, event.sessionId);
        else if (event.status !== 'stopped') sessions.current.delete(turn.scope);
      }
      active.current = null;
      setRunning(false);
      setStopping(false);
    }
    if (turn.discarded) return;
    setTurns((previous) => previous.map((entry) => {
      if (entry.id !== turn.id) return entry;
      if (event.type === 'log') return { ...entry, logs: [...entry.logs, event.line] };
      if (event.type === 'content') return { ...entry, content: event.content };
      return {
        ...entry,
        status: event.status,
        content: event.status === 'stopped'
          ? entry.content
          : event.content ?? event.error ?? entry.content,
        warning: event.warning,
      };
    }));
  }, []);

  useEffect(() => api.onSideChatEvent((event) => {
    const turn = active.current;
    if (!turn) return;
    // The runner can emit startup events before the send IPC response arrives.
    if (turn.messageId === undefined) turn.earlyEvents.push(event);
    else if (turn.messageId === event.messageId) applyEvent(turn, event);
  }), [applyEvent]);

  const requestStop = async (turn: ActiveTurn) => {
    if (turn.stopRequested) return;
    turn.stopRequested = true;
    setStopping(true);
    if (!turn.messageId) return;
    try {
      await api.stopSideChat(turn.messageId);
    } catch (error) {
      if (active.current !== turn) return;
      turn.stopRequested = false;
      setStopping(false);
      setNotice(error instanceof Error ? error.message : String(error));
    }
  };

  const send = async () => {
    const question = draft.trim();
    if (!question || !role || active.current) return;
    const workspacePath = scene?.workspacePath || defaultWorkspacePath;
    const includeSceneContext = Boolean(sceneId && includeContext);
    const scope = JSON.stringify([sceneId, workspacePath, role.id, role.engine, role.readOnly, includeSceneContext]);
    const turn: ActiveTurn = { id: ++turnCounter.current, scope, earlyEvents: [] };
    active.current = turn;
    stickToBottom.current = true;
    setRunning(true);
    setNotice('');
    setDraft('');
    setTurns((previous) => [...previous, {
      id: turn.id, question, roleHandle: role.handle, workspacePath, content: '', logs: [], status: 'running',
    }]);
    try {
      const result = await api.sendSideChat({
        sceneId, roleId: role.id, content: question, sessionId: sessions.current.get(scope), includeSceneContext,
      });
      turn.messageId = result.messageId;
      for (const event of turn.earlyEvents) {
        if (active.current !== turn) break;
        if (event.messageId === turn.messageId) applyEvent(turn, event);
      }
      turn.earlyEvents.length = 0;
      if (active.current === turn && turn.stopRequested) {
        turn.stopRequested = false;
        void requestStop(turn);
      }
    } catch (error) {
      if (active.current === turn) {
        applyEvent(turn, {
          type: 'status', messageId: turn.messageId ?? '', status: 'error',
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  };

  const clear = () => {
    const turn = active.current;
    if (turn) {
      turn.discarded = true;
      void requestStop(turn);
    }
    sessions.current.clear();
    setTurns([]);
    setDraft('');
    setNotice('');
    setCopiedTurn(undefined);
  };

  const copy = async (turn: Turn) => {
    try {
      await navigator.clipboard.writeText(turn.content);
      setCopiedTurn(turn.id);
    } catch {
      setNotice('复制失败，请选中回复后手动复制。');
    }
  };

  return (
    <aside
      id="side-chat-drawer"
      aria-label="临时侧聊"
      aria-hidden={!open}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.nativeEvent.isComposing) onClose();
      }}
      style={{ top }}
      className={`fixed bottom-0 right-0 z-40 flex w-[400px] max-w-[90vw] flex-col border-l border-[#2E2E36] bg-[#0E0E11] text-zinc-100 shadow-2xl transition-[transform,visibility] duration-200 motion-reduce:transition-none ${
        open ? 'visible translate-x-0' : 'invisible translate-x-full'
      }`}
    >
      <header className="shrink-0 space-y-3 border-b border-[#2E2E36] px-4 py-3">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-bold">临时侧聊</h2>
          <span className="rounded border border-[#33333C] px-1.5 py-0.5 text-[10px] text-zinc-400">不入主记录</span>
          <button type="button" onClick={clear} className={`ml-auto ${actionClass}`} disabled={!turns.length && !draft}>清空</button>
          <button type="button" onClick={onClose} className={actionClass} aria-label="关闭临时侧聊" title="关闭">
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
        <div className="flex items-center gap-2">
          <select
            aria-label="侧聊角色"
            value={role?.id ?? ''}
            disabled={!role}
            onChange={(event) => setSelection({ sceneId, roleId: event.target.value })}
            className="min-w-0 flex-1 rounded-lg border border-[#33333C] bg-[#19191F] px-2 py-1.5 text-xs"
          >
            {!role && <option value="">没有未锁定角色</option>}
            {availableRoles.map((entry) => <option key={entry.id} value={entry.id}>@{entry.handle}</option>)}
          </select>
          <button
            type="button"
            role="switch"
            aria-checked={Boolean(sceneId && includeContext)}
            disabled={!sceneId}
            onClick={() => setIncludeContext((value) => !value)}
            className={`shrink-0 rounded-lg border px-2 py-1.5 text-xs disabled:opacity-40 ${
              sceneId && includeContext ? 'border-zinc-300 bg-zinc-200 text-zinc-950' : 'border-[#33333C] text-zinc-400 hover:text-white'
            }`}
          >
            带主对话背景
          </button>
        </div>
      </header>

      <div
        ref={messages}
        className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-4"
        onScroll={({ currentTarget: area }) => {
          stickToBottom.current = isNearBottom(area.scrollTop, area.clientHeight, area.scrollHeight);
        }}
      >
        {turns.map((turn) => (
          <article key={turn.id} className="space-y-3">
            <div className="ml-auto w-fit max-w-[90%] whitespace-pre-wrap break-words rounded-xl bg-[#25252D] px-3 py-2 text-sm">{turn.question}</div>
            <div className="min-w-0 space-y-2 rounded-xl border border-[#2E2E36] bg-[#15151A] p-3">
              <div className="text-xs font-semibold text-zinc-300">@{turn.roleHandle}</div>
              <MarkdownContent
                content={turn.content}
                workspacePath={turn.workspacePath}
                onOpenLocalFile={api.openFile}
                onOpenExternal={api.openExternal}
              />
              {turn.warning && <p className="break-words text-xs text-amber-300">{turn.warning}</p>}
              {turn.status === 'running' && <p className="text-xs text-zinc-400">回复中…</p>}
              {turn.status === 'stopped' && <p className="text-xs text-zinc-400">已停止</p>}
              {turn.status === 'error' && <p className="text-xs text-rose-300">侧聊失败</p>}
              {turn.logs.length > 0 && (
                <details className="text-xs text-zinc-400">
                  <summary className="cursor-pointer">运行日志</summary>
                  <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-all text-[11px]">{turn.logs.join('\n')}</pre>
                </details>
              )}
              {turn.content && turn.status !== 'running' && turn.status !== 'error' && (
                <div className="flex flex-wrap gap-1">
                  <button type="button" onClick={() => void copy(turn)} className={actionClass}>
                    {copiedTurn === turn.id ? <Check className="size-3" /> : <Copy className="size-3" />}
                    {copiedTurn === turn.id ? '已复制' : '复制'}
                  </button>
                  {onFillDraft && (
                    <button type="button" onClick={() => onFillDraft(turn.content)} className={actionClass}>
                      <ArrowDownToLine className="size-3" />填入主输入框
                    </button>
                  )}
                </div>
              )}
            </div>
          </article>
        ))}
      </div>

      <form
        className="shrink-0 space-y-2 border-t border-[#2E2E36] px-4 py-3"
        onSubmit={(event) => { event.preventDefault(); void send(); }}
      >
        {notice && <p role="alert" className="break-words text-xs text-rose-300">{notice}</p>}
        <textarea
          ref={input}
          rows={3}
          aria-label="临时侧聊问题"
          placeholder="临时问个问题，不打断主对话…（Enter 发送）"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
              event.preventDefault();
              void send();
            }
          }}
          className="max-h-[40vh] w-full resize-y rounded-lg border border-[#33333C] bg-[#17171C] px-3 py-2 text-sm placeholder:text-zinc-500 focus:border-zinc-400 focus:outline-none"
        />
        <div className="flex justify-end">
          {running ? (
            <button type="button" disabled={stopping} onClick={() => { if (active.current) void requestStop(active.current); }} className={actionClass}>
              <Square className="size-3" />{stopping ? '停止中…' : '停止'}
            </button>
          ) : (
            <button type="submit" disabled={!draft.trim() || !role} className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-100 px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-white disabled:opacity-40">
              <Send className="size-3" />发送
            </button>
          )}
        </div>
      </form>
    </aside>
  );
}
