import fs from 'fs';
import os from 'os';
import path from 'path';
import { MAX_SELECTED_SKILLS, type EgoBrowserStatus, type SharedSkillEntry } from '../shared/types';

function expandHome(filePath: string): string {
  return filePath.startsWith('~/') ? path.join(os.homedir(), filePath.slice(2)) : filePath;
}

function isFile(filePath: string, mode = fs.constants.F_OK): boolean {
  try {
    fs.accessSync(filePath, mode);
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function readMetadata(content: string, slug: string): Pick<SharedSkillEntry, 'name' | 'summary'> {
  const frontmatter = /^\uFEFF?---[ \t]*\r?\n((?:[^\n]*\n)*?)---[ \t]*(?:\r?\n|$)/.exec(content);
  const body = content.slice(frontmatter?.[0].length ?? 0).trim();
  const [firstLine = '', ...rest] = body.split(/\r?\n/);
  const title = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(firstLine)?.[1];

  const field = (key: string): string | undefined => {
    const match = new RegExp(`^${key}:[ \\t]*(.*)(?:\\r?\\n((?:[ \\t]+[^\\r\\n]*(?:\\r?\\n|$))+))?`, 'm')
      .exec(frontmatter?.[1] ?? '');
    if (!match) return;
    const value = match[1].trim();
    if (/^[>|][-+]?\d?$/.test(value)) return match[2]?.trim();
    return value.replace(/^(['"])(.*)\1$/, '$2').trim() || undefined;
  };

  const summary = field('description') || (title ? rest.join('\n').trim() : body).split(/\r?\n\s*\r?\n/)[0];
  return {
    name: field('name') || title || slug,
    summary: Array.from(summary.replace(/\s+/g, ' ').trim()).slice(0, 100).join(''),
  };
}

export function listSharedSkills(customDir?: string): SharedSkillEntry[] {
  const dirs = customDir?.trim()
    ? [expandHome(customDir.trim())]
    : ['~/.gemini/config/skills', '~/.agents/skills'].map(expandHome);
  const skills = new Map<string, SharedSkillEntry>();
  for (const dir of dirs) {
    let slugs: string[];
    try {
      slugs = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const slug of slugs) {
      if (skills.has(slug)) continue;
      const skillPath = path.resolve(dir, slug, 'SKILL.md');
      try {
        if (!isFile(skillPath)) continue;
        const content = fs.readFileSync(skillPath, 'utf8');
        skills.set(slug, { slug, path: skillPath, ...readMetadata(content, slug) });
      } catch {
        // A skill may be unreadable or removed during the scan.
      }
    }
  }
  return [...skills.values()].sort((a, b) => a.slug.localeCompare(b.slug));
}

export function resolveSelectedSkills(
  slugs: string[] | undefined,
  available: SharedSkillEntry[],
  maxCount = MAX_SELECTED_SKILLS,
): SharedSkillEntry[] {
  if (!slugs?.length || maxCount <= 0) return [];
  const bySlug = new Map(available.map((skill) => [skill.slug, skill]));
  return [...new Set(slugs)]
    .map((slug) => bySlug.get(slug))
    .filter((skill): skill is SharedSkillEntry => skill !== undefined)
    .slice(0, maxCount);
}

export function buildSkillPromptSection(roleSkillPath?: string, selectedSkills: SharedSkillEntry[] = []): string {
  const rolePath = roleSkillPath?.trim() && path.resolve(expandHome(roleSkillPath.trim()));
  const mounted = new Map<string, string>();
  if (rolePath && isFile(rolePath)) mounted.set(rolePath, '角色常驻');
  for (const { name, path: skillPath } of resolveSelectedSkills(
    selectedSkills.map(({ slug }) => slug), selectedSkills,
  )) {
    if (!mounted.has(skillPath)) mounted.set(skillPath, name);
  }
  if (!mounted.size) return '';
  const lines = [...mounted].map(([filePath, label]) => `- ${label}：${filePath}`);
  return `[挂载技能]\n执行任务前先阅读以下 SKILL.md，并按适用的指引执行。\n${lines.join('\n')}`;
}

export function isEgoBrowserSkill(skillPath: string): boolean {
  const filePath = expandHome(skillPath.trim());
  const isEgoPath = (value: string) => path.basename(path.dirname(value)) === 'ego-browser';
  if (isEgoPath(filePath)) return true;
  try {
    return isEgoPath(fs.realpathSync(filePath));
  } catch {
    return false;
  }
}

export function detectEgoBrowser(): EgoBrowserStatus {
  const executable = [
    expandHome('~/.local/bin/ego-browser'),
    ...(process.env.PATH ?? '').split(path.delimiter).filter(Boolean).map((dir) => path.resolve(dir, 'ego-browser')),
    '/Applications/ego lite.app/Contents/Frameworks/ego Framework.framework/Versions/Current/Helpers/ego-browser',
  ].find((candidate) => isFile(candidate, fs.constants.X_OK)) ?? null;
  const candidateSkill = expandHome('~/.gemini/config/skills/ego-browser/SKILL.md');
  const skillPath = isFile(candidateSkill, fs.constants.R_OK) ? candidateSkill : null;
  return { available: Boolean(executable && skillPath), path: executable, skillPath };
}

export function buildEgoBrowserPromptSection(status: EgoBrowserStatus): string {
  if (!status.available || !status.path || !status.skillPath) return '';
  return `[Ego Lite 浏览器工具]\n需要操作浏览器时，先阅读 SKILL.md：${status.skillPath}\n使用此可执行文件：${status.path}`;
}
