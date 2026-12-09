import type { ChatMessage, RoleConfig, Scene } from './types';

export type StageViewMode = 'timeline' | 'grid' | 'columns';

export type RoleMonitorStatus = 'running' | 'queued' | 'error' | 'done' | 'idle';

export interface RoleMonitorSummary {
  role: RoleConfig;
  status: RoleMonitorStatus;
  taskTitle: string;
  progress: number;
  progressStage: string;
  latestReply: string;
  latestMessage: ChatMessage | null;
  messages: ChatMessage[];
  msgCount: number;
  tokens: number;
  hasSession: boolean;
  durationMs?: number;
  runningSince?: number;
}

export const BOTTOM_STICK_THRESHOLD_PX = 60;

/**
 * 判断滚动容器是否处于贴底状态（距底部 <= threshold 像素）。
 */
export function isNearBottom(
  scrollTop: number,
  clientHeight: number,
  scrollHeight: number,
  threshold = BOTTOM_STICK_THRESHOLD_PX,
): boolean {
  if (scrollHeight <= clientHeight) return true;
  return scrollHeight - scrollTop - clientHeight <= threshold;
}

/**
 * 清理 Markdown 语法并截断为单行摘要文本（不展示工作流日志）。
 */
export function toPlainSnippet(markdown: string, maxLen = 140): string {
  const cleaned = (markdown || '')
    .replace(/```[\s\S]*?```/g, ' [代码] ')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, ' [图片] ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen).trimEnd()}…` : cleaned;
}

function stripLeadingMentions(text: string): string {
  return (text || '').replace(/^(?:@[^\s@：:，,。！？!?\n]+\s*)+/, '').trim();
}

/**
 * 估算单条消息的进度百分比与阶段标签。
 */
export function deriveMessageProgress(msg: ChatMessage | null): {
  status: RoleMonitorStatus;
  progress: number;
  stage: string;
} {
  if (!msg) {
    return { status: 'idle', progress: 0, stage: '待命' };
  }
  const logs = msg.logs || [];
  if (msg.status === 'running') {
    if (logs.length <= 1 && logs[0]?.startsWith('[排队]')) {
      return { status: 'queued', progress: 12, stage: '排队等待中' };
    }
    const contentLen = (msg.content || '').trim().length;
    if (contentLen > 0) {
      const p = Math.min(92, 68 + Math.floor(Math.min(contentLen, 600) / 25));
      return { status: 'running', progress: p, stage: '输出正文中' };
    }
    const stepCount = logs.filter(
      (l) => l.startsWith('[步骤]') || l.startsWith('[命令]') || l.startsWith('[思考]'),
    ).length;
    const lastLog = logs[logs.length - 1] || '';
    let stage = '分析与准备中';
    if (lastLog.startsWith('[命令]') || lastLog.includes('run_command')) {
      stage = '执行命令中';
    } else if (lastLog.startsWith('[步骤]')) {
      stage = '调用工具中';
    } else if (lastLog.startsWith('[思考]')) {
      stage = '深度思考中';
    } else if (lastLog.startsWith('[启动]') || lastLog.startsWith('[会话]')) {
      stage = '连接引擎中';
    }
    const p = Math.min(64, 22 + stepCount * 6);
    return { status: 'running', progress: p, stage };
  }
  if (msg.status === 'error') {
    return { status: 'error', progress: 100, stage: '执行异常' };
  }
  if (msg.status === 'stopped') {
    return { status: 'done', progress: 100, stage: '已停止' };
  }
  return { status: 'done', progress: 100, stage: '已完成' };
}

/**
 * 判断一条用户消息是否指向某个角色（显式 @呼号，或者作为该角色某条回复的父消息）。
 */
function userMessageTargetsRole(
  userMsg: ChatMessage,
  role: RoleConfig,
  parentIdsForRole: Set<string>,
): boolean {
  if (parentIdsForRole.has(userMsg.id)) return true;
  const content = userMsg.content || '';
  return content.includes(`@${role.handle}`);
}

/**
 * 为指定角色汇总在当前场次中的监控状态、任务小标题、进度与对话消息流。
 */
export function deriveRoleMonitorSummary(role: RoleConfig, scene: Scene): RoleMonitorSummary {
  const roleMessages = scene.messages.filter((m) => m.roleId === role.id);
  const parentIds = new Set(
    roleMessages.map((m) => m.parentMessageId).filter((id): id is string => Boolean(id)),
  );
  const msgById = new Map(scene.messages.map((m) => [m.id, m]));

  // 收集与该角色相关的消息流（触发它的用户指令 + 它自己的所有回复）
  const relevantMessages: ChatMessage[] = [];
  for (const m of scene.messages) {
    if (m.roleId === role.id) {
      relevantMessages.push(m);
    } else if (m.roleId === 'user' && userMessageTargetsRole(m, role, parentIds)) {
      relevantMessages.push(m);
    }
  }

  const latestMessage = roleMessages.length > 0 ? roleMessages[roleMessages.length - 1] : null;
  const { status, progress, stage } = deriveMessageProgress(latestMessage);

  // 提取当前正在处理 / 最新任务的小标题
  let rawTitle = '';
  if (latestMessage?.dispatchTask?.trim()) {
    rawTitle = latestMessage.dispatchTask.trim();
  } else if (latestMessage?.parentMessageId) {
    const parent = msgById.get(latestMessage.parentMessageId);
    if (parent?.content) {
      rawTitle = stripLeadingMentions(parent.content);
    }
  }
  if (!rawTitle) {
    // 回溯最近一条用户消息
    for (let i = relevantMessages.length - 1; i >= 0; i -= 1) {
      if (relevantMessages[i].roleId === 'user' && relevantMessages[i].content.trim()) {
        rawTitle = stripLeadingMentions(relevantMessages[i].content);
        break;
      }
    }
  }
  if (!rawTitle && latestMessage?.content) {
    rawTitle = latestMessage.content;
  }

  const taskTitle =
    toPlainSnippet(rawTitle, 32) || (status === 'idle' ? '当前待命，可直接派活' : '处理当前场次任务');

  const latestReply = latestMessage?.content
    ? toPlainSnippet(latestMessage.content, 160)
    : status === 'running' || status === 'queued'
      ? `${stage}…`
      : '暂未输出正文';

  const tokens = roleMessages.reduce((sum, m) => sum + (m.tokens || 0), 0);

  return {
    role,
    status,
    taskTitle,
    progress,
    progressStage: stage,
    latestReply,
    latestMessage,
    messages: relevantMessages,
    msgCount: roleMessages.length,
    tokens,
    hasSession: Boolean(scene.roleSessions?.[role.id]),
    durationMs: latestMessage?.durationMs,
    runningSince: latestMessage?.status === 'running' ? latestMessage.timestamp : undefined,
  };
}

/**
 * 获取当前场次所有「已加入」的员工列表（发过言、已有会话，或被手动固定到看板）。
 * 如果当前场次还没任何员工发言，默认展示本场默认主控角色，避免看板空白。
 */
export function buildSceneMonitorList(
  scene: Scene,
  roles: RoleConfig[],
  pinnedRoleIds: string[] = [],
): RoleMonitorSummary[] {
  const activeIds = new Set<string>(pinnedRoleIds);
  for (const [rid, sid] of Object.entries(scene.roleSessions || {})) {
    if (sid) activeIds.add(rid);
  }
  for (const m of scene.messages) {
    if (m.roleId !== 'user' && m.roleId !== 'system') {
      activeIds.add(m.roleId);
    }
  }
  if (activeIds.size === 0 && scene.defaultRoleId) {
    activeIds.add(scene.defaultRoleId);
  }
  return roles
    .filter((r) => activeIds.has(r.id))
    .map((r) => deriveRoleMonitorSummary(r, scene));
}
