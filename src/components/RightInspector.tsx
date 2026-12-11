import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  FolderGit2,
  FolderOpen,
  FolderPlus,
  RefreshCw,
  FileText,
  Image as ImageIcon,
  Cpu,
  Users,
  Copy,
  Check,
  RotateCcw,
  ExternalLink,
  AtSign,
  ShieldAlert,
  X,
  PanelRightClose,
  ChevronDown,
  ChevronRight,
  Plus,
  SlidersHorizontal,
} from 'lucide-react';
import type {
  CodexModelEntry,
  EngineId,
  EngineStatus,
  RoleConfig,
  Scene,
  WorkspaceInfo,
} from '../../shared/types';
import { Avatar } from './Avatar';
import {
  buildQuickSwitchGroups,
  formatEngineModel,
  getModelContextWindow,
  getPresetKey,
} from '../lib/presets';
import { deriveRoleMonitorSummary } from '../lib/stageMonitor';

const STORAGE_ENGINE_QUOTAS = 'bochira.engineQuotas.v1';

interface EngineQuotaPrefs {
  limits: Record<EngineId, number>;
  baselines: Record<EngineId, number>;
}

const DEFAULT_ENGINE_QUOTAS: EngineQuotaPrefs = {
  limits: { agy: 100_000_000, codex: 200_000_000 },
  baselines: { agy: 0, codex: 0 },
};

function loadEngineQuotas(): EngineQuotaPrefs {
  try {
    const raw = window.localStorage.getItem(STORAGE_ENGINE_QUOTAS);
    if (!raw) return DEFAULT_ENGINE_QUOTAS;
    const parsed = JSON.parse(raw) as Partial<EngineQuotaPrefs>;
    return {
      limits: {
        agy: typeof parsed.limits?.agy === 'number' && parsed.limits.agy > 0 ? parsed.limits.agy : DEFAULT_ENGINE_QUOTAS.limits.agy,
        codex: typeof parsed.limits?.codex === 'number' && parsed.limits.codex > 0 ? parsed.limits.codex : DEFAULT_ENGINE_QUOTAS.limits.codex,
      },
      baselines: {
        agy: typeof parsed.baselines?.agy === 'number' && parsed.baselines.agy >= 0 ? parsed.baselines.agy : 0,
        codex: typeof parsed.baselines?.codex === 'number' && parsed.baselines.codex >= 0 ? parsed.baselines.codex : 0,
      },
    };
  } catch {
    return DEFAULT_ENGINE_QUOTAS;
  }
}

function saveEngineQuotas(prefs: EngineQuotaPrefs): void {
  try {
    window.localStorage.setItem(STORAGE_ENGINE_QUOTAS, JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
}

interface RightInspectorProps {
  blackboard: boolean;
  scene: Scene | null;
  allScenes: Scene[];
  roles: RoleConfig[];
  engines: EngineStatus[];
  codexModels: CodexModelEntry[];
  workspaceInfo: WorkspaceInfo | null;
  worktreePending: boolean;
  worktreeError?: string;
  onWorktreeAction: (action: 'create' | 'switch' | 'remove') => Promise<void>;
  onQuickSwitchRoleModel: (role: RoleConfig, engine: EngineId, model: string) => Promise<void>;
  onChangeWorkspaceDir: () => Promise<void>;
  onCreateWorkspaceSubfolder: (folderName: string) => Promise<void>;
  onRefreshWorkspace: () => Promise<void>;
  onRefreshEngines: () => Promise<void>;
  onResetRoleSession: (roleId: string) => Promise<void>;
  onInviteRole: (handle: string) => void;
  onReferenceFile: (relativePath: string) => void;
  onAttachWorkspaceImage: (fullPath: string) => Promise<void>;
  onOpenWorkspaceFile: (fullPath: string) => Promise<void>;
  onRevealWorkspaceFile?: (fullPath: string) => Promise<void>;
  onGetGitDiff: (filePath?: string) => Promise<string>;
  onAuditGitChanges: (filePath?: string) => Promise<void>;
  onCollapse: () => void;
}

function parseGitStatusFilePath(statusLine: string): string {
  const raw = statusLine.length >= 3 ? statusLine.slice(3).trim() : statusLine.trim();
  const arrowIdx = raw.indexOf(' -> ');
  const cleaned = arrowIdx >= 0 ? raw.slice(arrowIdx + 4).trim() : raw;
  return cleaned.replace(/^"|"$/g, '');
}

function formatCompactTokens(tokens: number): string {
  if (!tokens || tokens <= 0) return '0';
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(2)}M`;
  if (tokens >= 10_000) return `${(tokens / 1_000).toFixed(1)}k`;
  return tokens.toLocaleString();
}

export const RightInspector: React.FC<RightInspectorProps> = ({
  blackboard,
  scene,
  allScenes,
  roles,
  engines,
  codexModels,
  workspaceInfo,
  worktreePending,
  worktreeError,
  onWorktreeAction,
  onQuickSwitchRoleModel,
  onChangeWorkspaceDir,
  onCreateWorkspaceSubfolder,
  onRefreshWorkspace,
  onRefreshEngines,
  onResetRoleSession,
  onInviteRole,
  onReferenceFile,
  onAttachWorkspaceImage,
  onOpenWorkspaceFile,
  onRevealWorkspaceFile,
  onGetGitDiff,
  onAuditGitChanges,
  onCollapse,
}) => {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [showStandbyRoles, setShowStandbyRoles] = useState(false);
  const [creatingSubfolder, setCreatingSubfolder] = useState(false);
  const [subfolderName, setSubfolderName] = useState('');
  const [subfolderError, setSubfolderError] = useState('');
  const [submittingSubfolder, setSubmittingSubfolder] = useState(false);
  const isWorktree = Boolean(workspaceInfo?.isWorktree || scene?.worktreeSourcePath);
  const worktreeDisabled = worktreePending || submittingSubfolder;
  const worktreeButtonClass = 'rounded-lg border border-[#3F3F46] bg-[#1C1C22] px-2 py-0.5 text-[10px] font-bold hover:border-white disabled:opacity-40';
  const [diffModal, setDiffModal] = useState<{
    filePath?: string;
    content: string;
    loading: boolean;
  } | null>(null);
  const [hoveredAvatar, setHoveredAvatar] = useState<{
    role: RoleConfig;
    top: number;
    right: number;
  } | null>(null);
  const [quotaPrefs, setQuotaPrefs] = useState<EngineQuotaPrefs>(loadEngineQuotas);
  const [editingQuotas, setEditingQuotas] = useState(false);

  const hoveredSummary = useMemo(() => {
    if (!hoveredAvatar || !scene) return null;
    return deriveRoleMonitorSummary(hoveredAvatar.role, scene);
  }, [hoveredAvatar, scene]);

  const hoveredContext = useMemo(() => {
    if (!hoveredSummary) return null;
    const { role, latestMessage, messages, tokens } = hoveredSummary;
    const windowTokens = getModelContextWindow(role.engine, role.model, codexModels);
    const latestTokens = typeof latestMessage?.tokens === 'number' && latestMessage.tokens > 0
      ? latestMessage.tokens
      : 0;
    let usedTokens = latestTokens || tokens;
    let estimated = false;
    if (usedTokens === 0 && messages.length > 0) {
      const charCount = messages.reduce((sum, m) => sum + (m.content?.length || 0), 0);
      usedTokens = Math.max(1, Math.round(charCount * 0.6));
      estimated = true;
    }
    const percent = windowTokens > 0 ? Math.min(100, Math.round((usedTokens / windowTokens) * 100)) : 0;
    return { usedTokens, windowTokens, percent, estimated };
  }, [hoveredSummary, codexModels]);

  const updateQuotaLimitM = (engineId: EngineId, millions: number) => {
    if (!Number.isFinite(millions) || millions <= 0) return;
    setQuotaPrefs((prev) => {
      const next: EngineQuotaPrefs = {
        ...prev,
        limits: { ...prev.limits, [engineId]: Math.round(millions * 1_000_000) },
      };
      saveEngineQuotas(next);
      return next;
    });
  };

  const resetQuotaCycle = (engineId: EngineId, currentGlobalTok: number) => {
    setQuotaPrefs((prev) => {
      const next: EngineQuotaPrefs = {
        ...prev,
        baselines: { ...prev.baselines, [engineId]: currentGlobalTok },
      };
      saveEngineQuotas(next);
      return next;
    });
  };

  const roleMap = useMemo(() => new Map(roles.map((r) => [r.id, r])), [roles]);
  const presetGroups = useMemo(() => buildQuickSwitchGroups(codexModels), [codexModels]);
  const allPresetKeys = useMemo(
    () => new Set(presetGroups.flatMap((g) => g.items.map((p) => p.key))),
    [presetGroups],
  );

  // 统计当前对话的在组员工 vs 待命员工
  const crewStats = useMemo(() => {
    const map = new Map<
      string,
      { msgCount: number; tokens: number; isRunning: boolean; sessionId?: string }
    >();
    if (scene) {
      for (const [rid, sid] of Object.entries(scene.roleSessions || {})) {
        if (sid) {
          map.set(rid, { msgCount: 0, tokens: 0, isRunning: false, sessionId: sid });
        }
      }
      for (const m of scene.messages) {
        if (m.roleId === 'user' || m.roleId === 'system') continue;
        const curr = map.get(m.roleId) || {
          msgCount: 0,
          tokens: 0,
          isRunning: false,
          sessionId: scene.roleSessions?.[m.roleId],
        };
        curr.msgCount += 1;
        curr.tokens += m.tokens || 0;
        if (m.status === 'running') curr.isRunning = true;
        map.set(m.roleId, curr);
      }
    }

    const active = roles
      .filter((r) => map.has(r.id))
      .map((r) => ({ role: r, ...map.get(r.id)! }));
    const standby = roles.filter((r) => !map.has(r.id));
    return { active, standby };
  }, [scene, roles]);

  // 按引擎分家统计用量（本场 vs 全部场次累计）
  const usageByEngine = useMemo(() => {
    const inferEngine = (roleId: string, explicit?: EngineId): EngineId => {
      if (explicit) return explicit;
      return roleMap.get(roleId)?.engine || 'agy';
    };

    const currentScene: Record<EngineId, number> = { agy: 0, codex: 0 };
    const globalAll: Record<EngineId, number> = { agy: 0, codex: 0 };

    if (scene) {
      for (const m of scene.messages) {
        if (m.roleId === 'user' || m.roleId === 'system' || !m.tokens) continue;
        const eng = inferEngine(m.roleId, m.engine);
        currentScene[eng] += m.tokens;
      }
    }

    for (const s of allScenes) {
      for (const m of s.messages) {
        if (m.roleId === 'user' || m.roleId === 'system' || !m.tokens) continue;
        const eng = inferEngine(m.roleId, m.engine);
        globalAll[eng] += m.tokens;
      }
    }

    return {
      currentScene,
      globalAll,
      sceneTotal: currentScene.agy + currentScene.codex,
      globalTotal: globalAll.agy + globalAll.codex,
    };
  }, [scene, allScenes, roleMap]);

  const formatRelTime = (mtime: number) => {
    const diffMin = Math.max(0, Math.floor((Date.now() - mtime) / 60000));
    if (diffMin < 1) return '刚刚';
    if (diffMin < 60) return `${diffMin} 分钟前`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr} 小时前`;
    return `${Math.floor(diffHr / 24)} 天前`;
  };

  const copyValue = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => {
        setCopiedKey((curr) => (curr === key ? null : curr));
      }, 1500);
    } catch {
      // ignore
    }
  };

  const handleOpenDiff = async (filePath?: string) => {
    setDiffModal({ filePath, content: '', loading: true });
    try {
      const diff = await onGetGitDiff(filePath);
      setDiffModal({ filePath, content: diff, loading: false });
    } catch (err) {
      setDiffModal({
        filePath,
        content: `获取 Diff 失败：${String(err)}`,
        loading: false,
      });
    }
  };

  const joinPath = (base: string, rel: string) => {
    if (!base) return rel;
    return base.endsWith('/') ? `${base}${rel}` : `${base}/${rel}`;
  };

  const renderModelSelect = (role: RoleConfig) => {
    const currentKey = getPresetKey(role.engine, role.model);
    const hasPreset = allPresetKeys.has(currentKey);
    return (
      <select
        value={currentKey}
        onChange={(e) => {
          const [eng, ...rest] = e.target.value.split('::');
          onQuickSwitchRoleModel(role, eng as EngineId, rest.join('::'));
        }}
        title={formatEngineModel(role.engine, role.model)}
        className="w-[108px] shrink-0 px-1.5 py-1 rounded-lg bg-[#16161A] border border-[#323238] focus:border-white focus:outline-none text-[10px] font-mono text-zinc-100"
      >
        {!hasPreset && (
          <option value={currentKey}>{formatEngineModel(role.engine, role.model)}</option>
        )}
        {presetGroups.map((group) => (
          <optgroup key={group.label} label={group.label}>
            {group.items.map((preset) => (
              <option key={preset.key} value={preset.key}>
                {preset.shortLabel}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    );
  };

  // 本场没人进组时默认展开待命员工，避免空白
  const standbyExpanded = showStandbyRoles || crewStats.active.length === 0;

  return (
    <>
      <aside
        className={`w-[328px] shrink-0 h-full border-l-[1.5px] border-[#26262A] overflow-y-auto p-3.5 space-y-3.5 ${blackboard ? 'sidebar-blackboard-bg' : 'comic-dot-bg'}`}
        style={blackboard ? { backgroundImage: `url("${import.meta.env.BASE_URL}backgrounds/bg-a-right.png")` } : undefined}
      >
        {/* Top collapse bar */}
        <div className="flex items-center justify-between px-0.5">
          <span className="text-[11px] font-extrabold uppercase tracking-wider text-zinc-400">
            场次检视面板
          </span>
          <button
            type="button"
            onClick={onCollapse}
            title="收起右侧检视面板"
            className="p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-[#1E1E24]"
          >
            <PanelRightClose className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Section 1: 本场剧组成员 & 模型速切（合并原角色速切 + 原会话池） */}
        <section className="rounded-2xl bg-[#121214]/85 border-[1.5px] border-[#2A2A2F] p-3">
          <div className="flex items-center justify-between mb-2.5">
            <div className="flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-white" />
              <h3 className="text-xs font-extrabold text-white">本场员工 & 模型</h3>
            </div>
            <span className="px-1.5 py-0.5 rounded bg-[#1C1C22] border border-[#2E2E36] font-mono text-[10px] text-zinc-200">
              {crewStats.active.length}/{roles.length} 在组
            </span>
          </div>

          {/* 1A: 本场已进组员工 */}
          {crewStats.active.length > 0 ? (
            <div className="space-y-2">
              {crewStats.active.map(({ role, msgCount, tokens, isRunning, sessionId }) => (
                <div
                  key={role.id}
                  className="flex items-center gap-2 p-2 rounded-xl bg-[#0A0A0B]/90 border border-[#2A2A30]"
                >
                  <div
                    className="shrink-0 cursor-pointer"
                    onMouseEnter={(e) => {
                      const rect = e.currentTarget.getBoundingClientRect();
                      const clampedTop = Math.min(
                        Math.max(16, rect.top - 12),
                        Math.max(16, window.innerHeight - 230),
                      );
                      setHoveredAvatar({
                        role,
                        top: clampedTop,
                        right: window.innerWidth - rect.left + 12,
                      });
                    }}
                    onMouseLeave={() =>
                      setHoveredAvatar((prev) => (prev?.role.id === role.id ? null : prev))
                    }
                  >
                    <Avatar
                      src={role.avatarPath}
                      alt={role.handle}
                      size="md"
                      locked={role.locked}
                      running={isRunning}
                    />
                  </div>
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onInviteRole(role.handle)}
                        title={`点击在输入框插入 @${role.handle}`}
                        className="min-w-0 flex-1 text-left text-[11px] font-extrabold text-white hover:underline [overflow-wrap:anywhere]"
                      >
                        @{role.handle}
                      </button>
                      {renderModelSelect(role)}
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-zinc-400">
                      <span className="truncate">
                        {msgCount} 条 · {formatCompactTokens(tokens)} tok
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        {sessionId && (
                          <>
                            <button
                              type="button"
                              onClick={() => copyValue(`sid:${role.id}`, sessionId)}
                              title={`复制会话 ID：${sessionId}`}
                              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[#16161A] hover:bg-[#24242A] text-zinc-300 hover:text-white"
                            >
                              {copiedKey === `sid:${role.id}` ? (
                                <Check className="w-2.5 h-2.5 text-white" />
                              ) : (
                                <Copy className="w-2.5 h-2.5" />
                              )}
                              <span>{sessionId.slice(0, 6)}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if (
                                  window.confirm(
                                    `确定重置 @${role.handle} 在本场的底层会话记忆吗？（聊天记录保留，下次派单开新会话）`
                                  )
                                ) {
                                  onResetRoleSession(role.id);
                                }
                              }}
                              title="重置该员工记忆"
                              className="p-0.5 rounded text-zinc-400 hover:text-white hover:bg-[#1E1E24]"
                            >
                              <RotateCcw className="w-3 h-3" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="px-3 py-2.5 rounded-xl bg-[#0A0A0B] border border-dashed border-[#26262A] text-[11px] text-zinc-500">
              当前对话尚无已进组员工，派单或点下方待命员工即可加入
            </div>
          )}

          {/* 1B: 其他待命员工（可折叠，告别一长串占满侧栏） */}
          {crewStats.standby.length > 0 && (
            <div className="mt-2.5 pt-2 border-t border-[#222226]">
              <button
                type="button"
                onClick={() => setShowStandbyRoles((v) => !v)}
                className="w-full flex items-center justify-between text-[11px] font-bold text-zinc-400 hover:text-white py-0.5"
              >
                <span className="flex items-center gap-1">
                  {standbyExpanded ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5" />
                  )}
                  其他待命员工（{crewStats.standby.length}）
                </span>
                <span className="text-[10px] font-normal text-zinc-500">
                  {standbyExpanded ? '收起' : '展开速切'}
                </span>
              </button>

              {standbyExpanded && (
                <div className="mt-2 space-y-1.5">
                  {crewStats.standby.map((role) => (
                    <div
                      key={role.id}
                      title={`${role.title}${role.readOnly ? ' · 只读安全' : ''}${role.locked ? ' · 仅手动 @ 唤醒' : ''}`}
                      className="flex items-center gap-2 p-2 rounded-xl bg-[#0B0B0D]/85 border border-[#232328]"
                    >
                      <Avatar src={role.avatarPath} alt={role.handle} size="md" locked={role.locked} />
                      <button
                        type="button"
                        onClick={() => onInviteRole(role.handle)}
                        title={`点击邀请 @${role.handle} 进组`}
                        className="min-w-0 flex-1 text-left text-[11px] font-bold text-zinc-200 hover:text-white [overflow-wrap:anywhere]"
                      >
                        @{role.handle}
                      </button>
                      {renderModelSelect(role)}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Section 2: 当前工作目录（单行紧凑路径 + 文件/Git 联动） */}
        <section className="rounded-2xl bg-[#121214]/85 border-[1.5px] border-[#2A2A2F] p-3">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-1.5">
              {workspaceInfo?.isGit ? (
                <FolderGit2 className="w-3.5 h-3.5 text-white" />
              ) : (
                <FolderOpen className="w-3.5 h-3.5 text-white" />
              )}
              <h3 className="text-xs font-extrabold text-white">当前工作目录</h3>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={onRefreshWorkspace}
                title="刷新目录状态"
                className="p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-[#1E1E24]"
              >
                <RefreshCw className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreatingSubfolder((v) => !v);
                  setSubfolderError('');
                }}
                disabled={!scene || worktreePending}
                title="在当前工作区下新建子文件夹并切换过去"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#1C1C22] border border-[#3F3F46] hover:border-white text-zinc-100 text-[10px] font-bold disabled:opacity-40"
              >
                <FolderPlus className="w-3 h-3" />
                建子目录
              </button>
              <button
                type="button"
                onClick={onChangeWorkspaceDir}
                disabled={!scene || worktreePending}
                className="px-2 py-0.5 rounded-lg bg-white text-[#0A0A0B] text-[10px] font-extrabold hover:bg-zinc-200 disabled:opacity-40"
              >
                更换
              </button>
            </div>
          </div>

          {creatingSubfolder && scene && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const trimmed = subfolderName.trim();
                if (!trimmed || submittingSubfolder || worktreePending) return;
                setSubmittingSubfolder(true);
                setSubfolderError('');
                try {
                  await onCreateWorkspaceSubfolder(trimmed);
                  setSubfolderName('');
                  setCreatingSubfolder(false);
                } catch (err) {
                  setSubfolderError(err instanceof Error ? err.message : '新建子目录失败');
                } finally {
                  setSubmittingSubfolder(false);
                }
              }}
              className="mb-2 p-2 rounded-xl bg-[#0A0A0B] border border-[#3F3F46] space-y-1.5"
            >
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={subfolderName}
                  onChange={(e) => setSubfolderName(e.target.value)}
                  placeholder="输入子文件夹名，如 ui / 功能"
                  autoFocus
                  className="min-w-0 flex-1 px-2 py-1 rounded-lg bg-[#16161A] border border-[#323238] focus:border-white focus:outline-none text-[11px] text-white placeholder:text-zinc-500"
                />
                <button
                  type="submit"
                  disabled={!subfolderName.trim() || submittingSubfolder || worktreePending}
                  className="px-2.5 py-1 rounded-lg bg-white text-[#0A0A0B] text-[10px] font-extrabold hover:bg-zinc-200 disabled:opacity-40 shrink-0"
                >
                  {submittingSubfolder ? '创建中' : '创建并切换'}
                </button>
              </div>
              {subfolderError && <p className="text-[10px] text-red-400">{subfolderError}</p>}
            </form>
          )}

          {/* 单行省略路径 + 复制按钮 */}
          <div
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-[#0A0A0B] border border-[#232328]"
            title={scene?.workspacePath || '未绑定目录'}
          >
            <span className="font-mono text-[10px] text-zinc-300 truncate flex-1">
              {scene?.workspacePath || '未绑定目录'}
            </span>
            {scene?.workspacePath && (
              <button
                type="button"
                onClick={() => copyValue('wsPath', scene.workspacePath)}
                title="复制工作目录路径"
                className="p-0.5 rounded text-zinc-400 hover:text-white shrink-0"
              >
                {copiedKey === 'wsPath' ? (
                  <Check className="w-3 h-3 text-white" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
              </button>
            )}
          </div>

          {scene && (isWorktree || workspaceInfo?.isGit) && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {isWorktree ? (
                <>
                  <span className="rounded-md bg-cyan-950 px-1.5 py-0.5 text-[10px] font-bold text-cyan-200">
                    Worktree 隔离
                  </span>
                  <button
                    type="button"
                    disabled={worktreeDisabled}
                    className={`${worktreeButtonClass} text-zinc-100`}
                    onClick={() => onWorktreeAction('switch')}
                  >
                    切回主仓库
                  </button>
                  <button
                    type="button"
                    disabled={worktreeDisabled}
                    className={`${worktreeButtonClass} text-red-300`}
                    onClick={() => onWorktreeAction('remove')}
                  >
                    移除工作树
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={worktreeDisabled}
                  className={`${worktreeButtonClass} text-zinc-100`}
                  onClick={() => onWorktreeAction('create')}
                >
                  独立 Worktree
                </button>
              )}
            </div>
          )}
          {worktreePending && <p role="status" className="mt-1 text-[10px] text-zinc-400">正在处理工作树…</p>}
          {worktreeError && <p role="alert" className="mt-1 break-words text-[10px] text-red-400">{worktreeError}</p>}

          {workspaceInfo && (
            <div className="mt-2.5 space-y-2.5">
              {!workspaceInfo.exists && (
                <p className="text-[11px] text-zinc-400">目录不存在或无权限访问</p>
              )}
              {workspaceInfo.exists && workspaceInfo.isGit && (
                <div>
                  <div className="flex items-center justify-between text-[11px] mb-1.5">
                    <span className="text-zinc-400">Git 分支</span>
                    <div className="flex items-center gap-1.5">
                      <span className="px-2 py-0.5 rounded-md bg-white text-[#0A0A0B] font-mono text-[10px] font-extrabold">
                        {workspaceInfo.branch || 'HEAD'}
                      </span>
                      {workspaceInfo.gitChanges && workspaceInfo.gitChanges.length > 0 && (
                        <button
                          type="button"
                          onClick={() => onAuditGitChanges()}
                          title="一键派给 @严苛审查 只读审计全部未提交改动"
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-[#1C1C22] border border-[#3F3F46] hover:border-white text-[10px] font-bold text-zinc-200 hover:text-white"
                        >
                          <ShieldAlert className="w-2.5 h-2.5" />
                          审查改动
                        </button>
                      )}
                    </div>
                  </div>
                  {workspaceInfo.gitChanges && workspaceInfo.gitChanges.length > 0 ? (
                    <div className="space-y-1 max-h-36 overflow-y-auto pr-0.5">
                      {workspaceInfo.gitChanges.slice(0, 15).map((line, idx) => {
                        const filePath = parseGitStatusFilePath(line);
                        return (
                          <div
                            key={idx}
                            className="group flex items-center gap-1 px-2 py-1 rounded bg-[#0A0A0B] border border-[#222226] hover:border-zinc-500 transition-colors"
                          >
                            <button
                              type="button"
                              onClick={() => handleOpenDiff(filePath)}
                              className="flex-1 min-w-0 text-left font-mono text-[10px] text-zinc-300 hover:text-white truncate"
                              title={`点击查看 Diff：${filePath}`}
                            >
                              {line}
                            </button>
                            <button
                              type="button"
                              onClick={() => onReferenceFile(filePath)}
                              title="引用该文件路径到输入框"
                              className="opacity-0 group-hover:opacity-100 p-0.5 rounded text-zinc-400 hover:text-white shrink-0"
                            >
                              <AtSign className="w-3 h-3" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-[11px] text-zinc-500">工作树干净，无未提交改动</p>
                  )}
                </div>
              )}
              {workspaceInfo.exists && (
                <div>
                  <div className="mb-1.5 text-[11px] text-zinc-400">最近文件 / 图片</div>
                  {workspaceInfo.recentFiles.length > 0 ? (
                    <div className="space-y-1 max-h-44 overflow-y-auto pr-0.5">
                      {workspaceInfo.recentFiles.slice(0, 12).map((file) => {
                        const fullPath = joinPath(workspaceInfo.path, file.relativePath);
                        return (
                          <div
                            key={file.relativePath}
                            className="group flex items-center gap-1.5 px-2 py-1.5 rounded-lg bg-[#0A0A0B] border border-[#222226] hover:border-zinc-500 transition-colors"
                            title={file.relativePath}
                          >
                            {file.isImage ? (
                              <ImageIcon className="w-3.5 h-3.5 text-white shrink-0" />
                            ) : (
                              <FileText className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                file.isImage
                                  ? onAttachWorkspaceImage(fullPath)
                                  : onReferenceFile(file.relativePath)
                              }
                              className="min-w-0 flex-1 text-left text-[11px] text-zinc-200 hover:text-white"
                              title={
                                file.isImage
                                  ? `点击把图片「${file.relativePath}」加入待发区`
                                  : `点击把「${file.relativePath}」引用到输入框`
                              }
                            >
                              <span className="block truncate">{file.name.trim() || file.name}</span>
                              {file.relativePath !== file.name && (
                                <span className="block truncate text-[10px] text-zinc-400">
                                  {file.relativePath}
                                </span>
                              )}
                            </button>
                            <span className="text-[10px] text-zinc-500 shrink-0 group-hover:hidden group-focus-within:hidden">
                              {formatRelTime(file.mtime)}
                            </span>
                            <div className="hidden group-hover:flex group-focus-within:flex items-center gap-0.5 shrink-0">
                              {file.isImage && (
                                <button
                                  type="button"
                                  onClick={() => onAttachWorkspaceImage(fullPath)}
                                  title="作为图片附件加入输入框"
                                  className="p-0.5 rounded text-zinc-200 hover:text-white hover:bg-[#1E1E24]"
                                >
                                  <Plus className="w-3 h-3" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => onReferenceFile(file.relativePath)}
                                title="引用路径到输入框"
                                className="p-0.5 rounded text-zinc-300 hover:text-white hover:bg-[#1E1E24]"
                              >
                                <AtSign className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onOpenWorkspaceFile(fullPath)}
                                title="用系统默认应用打开文件"
                                className="p-0.5 rounded text-zinc-300 hover:text-white hover:bg-[#1E1E24]"
                              >
                                <ExternalLink className="w-3 h-3" />
                              </button>
                            </div>
                            {onRevealWorkspaceFile && (
                              <button
                                type="button"
                                onClick={() => void onRevealWorkspaceFile(fullPath)}
                                title={`在访达中显示：${fullPath}`}
                                className="inline-flex shrink-0 items-center gap-0.5 rounded p-0.5 text-[10px] text-zinc-300 hover:bg-[#1E1E24] hover:text-white"
                              >
                                <FolderOpen className="w-3 h-3" aria-hidden="true" />
                                访达
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-[11px] text-zinc-500">目录下暂无近期文件</p>
                  )}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Section 3: 双引擎状态 & 额度 / 分家用量监控 */}
        <section className="rounded-2xl bg-[#121214]/85 border-[1.5px] border-[#2A2A2F] p-3">
          <div className="flex items-center justify-between mb-2.5">
            <div className="flex items-center gap-1.5">
              <Cpu className="w-3.5 h-3.5 text-white" />
              <h3 className="text-xs font-extrabold text-white">双引擎 & 额度监控</h3>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setEditingQuotas((v) => !v)}
                title="调整周期额度上限或重置本周期统计"
                className={`px-1.5 py-0.5 rounded-lg text-[10px] font-bold inline-flex items-center gap-1 transition-colors ${
                  editingQuotas
                    ? 'bg-white text-[#0A0A0B]'
                    : 'text-zinc-400 hover:text-white hover:bg-[#1E1E24]'
                }`}
              >
                <SlidersHorizontal className="w-3 h-3" />
                额度
              </button>
              <button
                type="button"
                onClick={onRefreshEngines}
                title="重新探测引擎"
                className="p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-[#1E1E24]"
              >
                <RefreshCw className="w-3 h-3" />
              </button>
            </div>
          </div>

          {/* 分家用量直观百分比总览条 */}
          {(() => {
            const agyTotal = usageByEngine.globalAll.agy || 0;
            const codexTotal = usageByEngine.globalAll.codex || 0;
            const total = agyTotal + codexTotal;
            const agyShare = total > 0 ? Math.round((agyTotal / total) * 100) : 0;
            const codexShare = total > 0 ? 100 - agyShare : 0;
            return (
              <div className="mb-2.5 p-2 rounded-xl bg-[#0A0A0B] border border-[#232328]">
                <div className="flex items-center justify-between text-[10px] font-mono mb-1.5">
                  <span className="text-sky-300 font-bold">AGY {agyShare}%</span>
                  <span className="text-zinc-500">分家总占比</span>
                  <span className="text-emerald-300 font-bold">Codex {codexShare}%</span>
                </div>
                <div className="h-2 w-full rounded-full bg-[#1C1C22] overflow-hidden flex">
                  <div
                    className="h-full bg-sky-400 transition-all duration-300"
                    style={{ width: `${agyShare}%` }}
                  />
                  <div
                    className="h-full bg-emerald-400 transition-all duration-300"
                    style={{ width: `${codexShare}%` }}
                  />
                </div>
              </div>
            );
          })()}

          <div className="space-y-2">
            {engines.map((eng) => {
              const sceneTok = usageByEngine.currentScene[eng.id] || 0;
              const globalTok = usageByEngine.globalAll[eng.id] || 0;
              const sharePercent =
                usageByEngine.globalTotal > 0
                  ? Math.round((globalTok / usageByEngine.globalTotal) * 100)
                  : 0;
              const limit = quotaPrefs.limits[eng.id] || DEFAULT_ENGINE_QUOTAS.limits[eng.id];
              const baseline = Math.min(globalTok, quotaPrefs.baselines[eng.id] || 0);
              const cycleUsed = Math.max(0, globalTok - baseline);
              const quotaPercent = limit > 0 ? Math.min(100, Math.round((cycleUsed / limit) * 100)) : 0;
              const quotaBarClass =
                quotaPercent >= 90
                  ? 'bg-rose-400'
                  : quotaPercent >= 70
                    ? 'bg-amber-300'
                    : eng.id === 'agy'
                      ? 'bg-sky-400'
                      : 'bg-emerald-400';
              const quotaTextClass =
                quotaPercent >= 90
                  ? 'text-rose-300'
                  : quotaPercent >= 70
                    ? 'text-amber-200'
                    : 'text-white';

              return (
                <div
                  key={eng.id}
                  className="p-2.5 rounded-xl bg-[#0A0A0B] border border-[#232328] space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          eng.available ? 'bg-white' : 'bg-zinc-600'
                        }`}
                      />
                      <span className="text-[11px] font-extrabold text-white uppercase truncate">
                        {eng.id === 'agy' ? 'Antigravity (AGY)' : 'Codex (OpenAI)'}
                      </span>
                    </div>
                    <span className={`text-sm font-black font-mono shrink-0 ${quotaTextClass}`}>
                      {quotaPercent}%
                    </span>
                  </div>

                  {/* 周期额度进度条 */}
                  <div className="space-y-1">
                    <div className="h-1.5 w-full rounded-full bg-[#1C1C22] overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${quotaBarClass}`}
                        style={{ width: `${Math.max(cycleUsed > 0 ? 3 : 0, quotaPercent)}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[10px] font-mono text-zinc-400">
                      <span>周期已用 {formatCompactTokens(cycleUsed)} / {formatCompactTokens(limit)}</span>
                      <span>占比 {sharePercent}%</span>
                    </div>
                  </div>

                  {editingQuotas && (
                    <div className="flex items-center justify-between gap-1.5 pt-1 border-t border-[#1D1D22] text-[10px]">
                      <label className="flex items-center gap-1 text-zinc-400">
                        <span>上限(M)</span>
                        <input
                          type="number"
                          min={1}
                          step={10}
                          value={Math.round(limit / 1_000_000)}
                          onChange={(e) => updateQuotaLimitM(eng.id, Number(e.target.value))}
                          className="w-16 px-1.5 py-0.5 rounded bg-[#141418] border border-[#32323A] text-white font-mono text-[10px] focus:border-white focus:outline-none"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => resetQuotaCycle(eng.id, globalTok)}
                        className="px-2 py-0.5 rounded bg-[#1C1C22] hover:bg-white hover:text-[#0A0A0B] text-zinc-300 font-bold transition-colors"
                        title="以当前累计值为起点清零本周期已用"
                      >
                        清零本周期
                      </button>
                    </div>
                  )}

                  {/* 本场用量 vs 全部场次累计 */}
                  <div className="grid grid-cols-2 gap-1.5 text-[10px] font-mono">
                    <div className="px-2 py-1 rounded-lg bg-[#121216] border border-[#222228]">
                      <div className="text-zinc-500">本场用量</div>
                      <div
                        className="text-zinc-100 font-bold mt-0.5"
                        title={`${sceneTok.toLocaleString()} tokens`}
                      >
                        {formatCompactTokens(sceneTok)} tok
                      </div>
                    </div>
                    <div className="px-2 py-1 rounded-lg bg-[#121216] border border-[#222228]">
                      <div className="text-zinc-500">全库累计</div>
                      <div
                        className="text-zinc-100 font-bold mt-0.5"
                        title={`${globalTok.toLocaleString()} tokens`}
                      >
                        {formatCompactTokens(globalTok)} tok
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <p className="mt-2 text-[10px] text-zinc-500 leading-relaxed">
            注：百分比取自各 CLI 返回的 <code className="text-zinc-400">usage</code> 与所设周期上限，点击右上角「额度」可按套餐自由调整上限或清零周期。
          </p>
        </section>
      </aside>

      {/* Git Diff Preview Modal */}
      {diffModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-6"
          onClick={() => setDiffModal(null)}
        >
          <div
            className="w-full max-w-4xl max-h-[82vh] flex flex-col rounded-2xl bg-[#121214] border-2 border-[#F4F4F5] comic-shadow overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-[#2A2A2F] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm font-extrabold text-white truncate">
                  Git Diff 预览{diffModal.filePath ? ` · ${diffModal.filePath}` : ''}
                </h3>
                <p className="text-[11px] font-mono text-zinc-400 truncate">
                  {scene?.workspacePath}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {diffModal.filePath && (
                  <button
                    type="button"
                    onClick={() => {
                      onReferenceFile(diffModal.filePath!);
                      setDiffModal(null);
                    }}
                    className="px-3 py-1.5 rounded-xl comic-btn-outline text-xs font-bold"
                  >
                    引用到输入框
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const target = diffModal.filePath;
                    setDiffModal(null);
                    onAuditGitChanges(target);
                  }}
                  className="px-3 py-1.5 rounded-xl comic-btn-primary text-xs font-extrabold inline-flex items-center gap-1"
                >
                  <ShieldAlert className="w-3.5 h-3.5" />
                  派给 @严苛审查
                </button>
                <button
                  type="button"
                  onClick={() => setDiffModal(null)}
                  className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-[#27272A]"
                  aria-label="关闭"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto p-4 bg-[#09090B]">
              {diffModal.loading ? (
                <div className="text-xs text-zinc-400 py-8 text-center">正在读取 Git Diff...</div>
              ) : (
                <pre className="font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all">
                  {diffModal.content.split('\n').map((line, i) => {
                    let cls = 'text-zinc-300';
                    if (line.startsWith('+') && !line.startsWith('+++')) cls = 'text-emerald-300';
                    else if (line.startsWith('-') && !line.startsWith('---')) cls = 'text-rose-300';
                    else if (line.startsWith('@@')) cls = 'text-sky-300';
                    return (
                      <div key={i} className={cls}>
                        {line}
                      </div>
                    );
                  })}
                </pre>
              )}
            </div>
          </div>
        </div>
      )}
      {/* 右侧在组员工头像悬浮预览卡片（进度卡片或最新正文，不显示工作流日志） */}
      {hoveredAvatar && hoveredSummary && createPortal(
        <div
          style={{ top: hoveredAvatar.top, right: hoveredAvatar.right }}
          className="fixed z-[90] w-72 pointer-events-none rounded-2xl bg-[#121214] border-[1.5px] border-[#3F3F46] shadow-2xl p-3.5 text-left"
        >
          <div className="flex items-center justify-between gap-2 mb-2">
            <div className="flex items-center gap-2 min-w-0">
              <Avatar
                src={hoveredSummary.role.avatarPath}
                alt={hoveredSummary.role.handle}
                size="xs"
                locked={hoveredSummary.role.locked}
                running={hoveredSummary.status === 'running' || hoveredSummary.status === 'queued'}
              />
              <span className="text-xs font-extrabold text-white truncate">
                @{hoveredSummary.role.handle}
              </span>
            </div>
            <span
              className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                hoveredSummary.status === 'running'
                  ? 'bg-[#153228] text-emerald-300'
                  : hoveredSummary.status === 'queued'
                    ? 'bg-[#352910] text-amber-200'
                    : hoveredSummary.status === 'error'
                      ? 'bg-[#391B24] text-rose-200'
                      : 'bg-zinc-800 text-zinc-300'
              }`}
            >
              {hoveredSummary.progressStage}
            </span>
          </div>

          <div className="text-[11px] font-bold text-zinc-100 leading-snug mb-2">
            {hoveredSummary.taskTitle}
          </div>

          <div className="rounded-lg bg-[#0B0B0D] p-2">
            {hoveredSummary.status === 'running' || hoveredSummary.status === 'queued' ? (
              <div className="space-y-1.5">
                <div className="h-2 w-full rounded-full bg-[#24242A] overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      hoveredSummary.status === 'queued' ? 'bg-amber-300' : 'bg-emerald-400'
                    }`}
                    style={{ width: `${Math.max(10, hoveredSummary.progress)}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[10px] font-mono text-zinc-400">
                  <span>正在处理中</span>
                  <span>{hoveredSummary.progress}%</span>
                </div>
              </div>
            ) : (
              <p className="text-xs text-zinc-300 leading-relaxed line-clamp-5 break-words">
                {hoveredSummary.latestReply}
              </p>
            )}
          </div>

          {/* 上下文容度监控 */}
          {hoveredContext && (
            <div className="mt-2.5 pt-2 border-t border-[#26262C] space-y-1">
              <div className="flex items-center justify-between text-[10px] font-mono">
                <span className="text-zinc-400">
                  上下文容度{hoveredContext.estimated ? '（估算）' : ''}
                </span>
                <span
                  className={`font-bold ${
                    hoveredContext.percent >= 85
                      ? 'text-rose-300'
                      : hoveredContext.percent >= 60
                        ? 'text-amber-200'
                        : 'text-emerald-300'
                  }`}
                >
                  {hoveredContext.percent}% · {formatCompactTokens(hoveredContext.usedTokens)} / {formatCompactTokens(hoveredContext.windowTokens)}
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-[#24242A] overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    hoveredContext.percent >= 85
                      ? 'bg-rose-400'
                      : hoveredContext.percent >= 60
                        ? 'bg-amber-300'
                        : 'bg-emerald-400'
                  }`}
                  style={{ width: `${Math.max(hoveredContext.usedTokens > 0 ? 4 : 0, hoveredContext.percent)}%` }}
                />
              </div>
            </div>
          )}
        </div>,
        document.body,
      )}
    </>
  );
};
