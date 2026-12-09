import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { randomBytes } from 'crypto';
import { promisify } from 'util';
import { GitWorktreeResult, WorkspaceFileItem, WorkspaceInfo } from '../shared/types';

const execFileAsync = promisify(execFile);

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'dist-electron',
  'release',
  '.next',
  '.nuxt',
  'build',
  'out',
  '.cache',
  '__pycache__',
  '.venv',
  'venv',
  '.idea',
  '.vscode',
  'Library',
]);

const IMAGE_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.svg',
  '.bmp',
  '.avif',
]);

async function runGit(cwd: string, args: string[]): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync('git', args, {
      cwd,
      timeout: 3000,
      maxBuffer: 1024 * 1024,
    });
    return stdout;
  } catch {
    return null;
  }
}

async function getGitDirs(cwd: string) {
  const output = await runGit(cwd, ['rev-parse', '--path-format=absolute', '--git-dir', '--git-common-dir']);
  if (!output) return null;
  const [gitDir, commonDir] = output.split(/\r?\n/);
  return commonDir ? { commonDir, isWorktree: gitDir !== commonDir } : null;
}

function collectRecentFiles(
  rootDir: string,
  maxDepth = 3,
  maxEntriesVisited = 500,
  maxResult = 20,
): WorkspaceFileItem[] {
  const results: WorkspaceFileItem[] = [];
  let visited = 0;

  const walk = (dir: string, depth: number) => {
    if (depth > maxDepth || visited >= maxEntriesVisited) return;

    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (visited >= maxEntriesVisited) break;
      if (entry.name.startsWith('.') && entry.name !== '.env.example') continue;

      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        walk(fullPath, depth + 1);
      } else if (entry.isFile()) {
        visited += 1;
        try {
          const stat = fs.statSync(fullPath);
          const ext = path.extname(entry.name).toLowerCase();
          results.push({
            name: entry.name,
            relativePath: path.relative(rootDir, fullPath),
            mtime: stat.mtimeMs,
            isImage: IMAGE_EXTENSIONS.has(ext),
          });
        } catch {
          // ignore unreadable file
        }
      }
    }
  };

  walk(rootDir, 0);
  results.sort((a, b) => b.mtime - a.mtime);
  return results.slice(0, maxResult);
}

export async function inspectWorkspace(workspacePath: string): Promise<WorkspaceInfo> {
  const resolved = path.resolve(workspacePath);
  if (!fs.existsSync(resolved)) {
    return {
      path: resolved,
      exists: false,
      isGit: false,
      recentFiles: [],
    };
  }

  let isGit = fs.existsSync(path.join(resolved, '.git'));
  if (!isGit) {
    const inside = await runGit(resolved, ['rev-parse', '--is-inside-work-tree']);
    isGit = inside?.trim() === 'true';
  }

  let branch: string | undefined;
  let gitChanges: string[] | undefined;
  let mainRepoPath: string | undefined;

  if (isGit) {
    const [gitDirs, branchOut, statusOut] = await Promise.all([
      getGitDirs(resolved),
      runGit(resolved, ['branch', '--show-current']),
      runGit(resolved, ['status', '--short']),
    ]);
    if (gitDirs?.isWorktree) mainRepoPath = path.dirname(gitDirs.commonDir);
    branch = branchOut?.trim() || 'HEAD';
    gitChanges = statusOut
      ? statusOut
          .split(/\r?\n/)
          .map((line) => line.trimEnd())
          .filter(Boolean)
          .slice(0, 50)
      : [];
  }

  const recentFiles = collectRecentFiles(resolved);

  return {
    path: resolved,
    exists: true,
    isGit,
    ...(mainRepoPath ? { isWorktree: true, mainRepoPath } : {}),
    branch,
    gitChanges,
    recentFiles,
  };
}

export async function createGitWorktree(workspacePath: string, label?: string): Promise<GitWorktreeResult> {
  const cwd = path.resolve(workspacePath);
  if (!fs.statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error('工作区目录不存在。');
  }
  const [root, gitDirs] = await Promise.all([
    runGit(cwd, ['rev-parse', '--show-toplevel']),
    getGitDirs(cwd),
  ]);
  if (!root || !gitDirs) throw new Error('工作区不在有效的 Git 仓库中。');
  if (!await runGit(cwd, ['rev-parse', '--verify', 'HEAD^{commit}'])) {
    throw new Error('Git 仓库还没有 HEAD 提交，请先提交一次再创建工作树。');
  }

  let sourceRepoPath = root.replace(/\r?\n$/, '');
  if (gitDirs.isWorktree) {
    const worktrees = await runGit(cwd, ['worktree', 'list', '--porcelain', '-z']);
    if (!worktrees?.startsWith('worktree ')) throw new Error('无法定位 Git 主仓库。');
    sourceRepoPath = worktrees.split('\0', 1)[0].slice('worktree '.length);
  }
  const cleaned = (label ?? '').trim().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
  const safeLabel = Array.from(cleaned).slice(0, 24).join('').replace(/-+$/, '') || 'worktree';
  const suffix = `${safeLabel}-${randomBytes(3).toString('hex')}`;
  const branch = `bochira/${suffix}`;
  const repoName = Array.from(path.basename(sourceRepoPath)).slice(0, 36).join('');
  const parent = path.join(path.dirname(sourceRepoPath), '.bochira-worktrees');
  const worktreePath = path.join(parent, `${repoName}-${suffix}`);

  try {
    await fs.promises.mkdir(parent, { recursive: true });
    await fs.promises.mkdir(worktreePath);
  } catch {
    throw new Error('无法创建工作树目录，请检查目录权限后重试。');
  }

  try {
    await execFileAsync('git', ['worktree', 'add', '-b', branch, worktreePath, 'HEAD'], {
      cwd,
      timeout: 120_000,
    });
  } catch (error) {
    await runGit(cwd, ['worktree', 'remove', '--', worktreePath]);
    await fs.promises.rm(worktreePath, { recursive: true, force: true }).catch(() => {});
    throw new Error(`Git 工作树创建失败：${error instanceof Error ? error.message : String(error)}`);
  }
  return { worktreePath, branch, sourceRepoPath };
}

export async function removeGitWorktree(sourceRepoPath: string, worktreePath: string): Promise<boolean> {
  const source = path.resolve(sourceRepoPath);
  const target = path.resolve(worktreePath);
  const [sourceDirs, targetDirs, root] = await Promise.all([
    getGitDirs(source),
    getGitDirs(target),
    runGit(target, ['rev-parse', '--show-toplevel']),
  ]);
  if (!targetDirs?.isWorktree || targetDirs.commonDir !== sourceDirs?.commonDir || !root) {
    throw new Error('找不到属于该仓库的 Git 工作树，无法移除。');
  }

  const status = await runGit(target, ['status', '--porcelain', '--untracked-files=normal', '--ignore-submodules=none']);
  if (status === null) throw new Error('无法检查工作树状态，已取消移除。');
  if (status) throw new Error('工作树存在未提交改动，请先提交或备份改动后再移除。');

  try {
    await execFileAsync('git', ['worktree', 'remove', '--', root.replace(/\r?\n$/, '')], {
      cwd: source,
      timeout: 120_000,
    });
  } catch (error) {
    throw new Error(`Git 工作树移除失败：${error instanceof Error ? error.message : String(error)}`);
  }
  return true;
}

export async function getWorkspaceGitDiff(
  workspacePath: string,
  filePath?: string,
): Promise<string> {
  const resolved = path.resolve(workspacePath);
  if (!fs.existsSync(resolved)) {
    return '工作区目录不存在。';
  }
  const cleanFile = filePath?.trim();
  const args = cleanFile ? ['diff', 'HEAD', '--', cleanFile] : ['diff', 'HEAD'];
  const diffOut = await runGit(resolved, args);
  if (diffOut && diffOut.trim()) {
    return diffOut.slice(0, 60_000);
  }
  // 可能是未跟踪的新文件（untracked），尝试直接读取内容
  if (cleanFile) {
    const targetFull = path.resolve(resolved, cleanFile);
    if (targetFull.startsWith(resolved) && fs.existsSync(targetFull)) {
      try {
        const stat = fs.statSync(targetFull);
        if (stat.isFile() && stat.size <= 200_000) {
          const content = fs.readFileSync(targetFull, 'utf-8');
          return `# 新建文件（未纳入 Git 跟踪）：${cleanFile}\n\n${content.slice(0, 40_000)}`;
        }
      } catch {
        // ignore
      }
    }
  }
  return '当前没有可展示的未提交 Diff 改动。';
}
