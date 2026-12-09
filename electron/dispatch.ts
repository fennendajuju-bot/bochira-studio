import { lexer } from 'marked';
import { MAX_SELECTED_SKILLS, type RoleConfig } from '../shared/types';

export const MAX_AUTO_REWORK_ROUNDS = 2;

export function isLockedDispatchTarget(role: RoleConfig): boolean {
  return role.locked || role.id === 'reviewer';
}

function trailingParagraphLines(reply: string): string[] {
  const text = reply.replace(/\r\n?/g, '\n').trimEnd();
  const lastBlock = lexer(text).filter((token) => token.type !== 'space').at(-1);
  // Only top-level plain text can trigger automatic work.
  if (lastBlock?.type !== 'paragraph' || !text.endsWith(lastBlock.raw.trimEnd())) return [];
  return lastBlock.raw.trimEnd().split('\n');
}

type DispatchOrder = { handle: string; task: string; skills?: string[] };

function takeTrailingOrders(lines: string[], pattern: RegExp) {
  const orders: DispatchOrder[] = [];
  while (lines.length) {
    const match = pattern.exec(lines[lines.length - 1]);
    const handle = match?.groups?.handle.trim();
    const task = match?.groups?.task.trim();
    if (!handle || !task) break;
    lines.pop();
    const skills = match?.groups?.skills?.split(/[,，]/).map((slug) => slug.trim()).filter(Boolean);
    orders.push({ handle, task, ...(skills?.length ? { skills } : {}) });
  }
  return orders.reverse();
}

export function parseDispatchLines(reply: string) {
  return takeTrailingOrders(trailingParagraphLines(reply), /^ {0,3}\[派单\][ \t]+@(?<handle>[^@：:]+?)(?:[ \t]+\[技能[:：](?<skills>[^\]]*)\][ \t]*)?[:：](?<task>.+)$/);
}

function planAssignments(
  orders: ReturnType<typeof takeTrailingOrders>,
  roles: RoleConfig[],
  kind: '自动派单' | '自动返工',
) {
  const limit = kind === '自动返工' ? 2 : 3;
  const assignments = new Map<string, { role: RoleConfig; tasks: Set<string>; skills: Set<string> }>();
  const warnings = new Set<string>();
  for (const { handle, task, skills } of orders) {
    const matches = roles.filter((role) => role.handle === handle);
    if (matches.length !== 1) {
      warnings.add(`${kind}：无法唯一匹配 @${handle}，请核对员工呼号。`);
      continue;
    }
    const [role] = matches;
    if (isLockedDispatchTarget(role)) {
      warnings.add(`${kind}：@${role.handle} 已锁定，需要时请手动 @${role.handle}。`);
      continue;
    }
    if (
      role.id === 'director' ||
      (kind === '自动返工' &&
        (role.id === 'inspector' || role.handle === '常规审查' || role.handle === '严苛审查'))
    ) continue;
    const existing = assignments.get(role.id);
    if (existing) {
      existing.tasks.add(task);
      for (const slug of skills ?? []) existing.skills.add(slug);
    } else if (assignments.size < limit) {
      assignments.set(role.id, { role, tasks: new Set([task]), skills: new Set(skills) });
    } else {
      warnings.add(`${kind}：本轮最多接力 ${limit} 位员工，其余任务请手动点名。`);
    }
  }

  return {
    assignments: [...assignments.values()].map(({ role, tasks, skills }) => ({
      role,
      task: [...tasks].join('\n'),
      ...(skills.size ? { skills: [...skills].slice(0, MAX_SELECTED_SKILLS) } : {}),
    })),
    warnings: [...warnings],
  };
}

export function planDispatch(reply: string, roles: RoleConfig[]) {
  return planAssignments(parseDispatchLines(reply), roles, '自动派单');
}

export function parseReviewVerdict(reply: string, roles: RoleConfig[]): {
  verdict: 'pass' | 'needs_fix' | 'neutral';
  assignments: { role: RoleConfig; task: string }[];
  warnings: string[];
} {
  const lines = trailingParagraphLines(reply);
  const orders = takeTrailingOrders(lines, /^ {0,3}\[返工\][ \t]+@(?<handle>[^@：:]+)[:：](?<task>.+)$/);
  const verdictLine = lines.at(-1)?.trimEnd();
  if (/^ {0,3}\[审查结论：需返工\]$/.test(verdictLine ?? '')) {
    return { verdict: 'needs_fix', ...planAssignments(orders, roles, '自动返工') };
  }
  const passed = orders.length === 0 && /^ {0,3}\[审查结论：通过\]$/.test(verdictLine ?? '');
  return { verdict: passed ? 'pass' : 'neutral', assignments: [], warnings: [] };
}
