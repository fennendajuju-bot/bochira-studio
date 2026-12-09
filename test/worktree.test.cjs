const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { createGitWorktree, inspectWorkspace, removeGitWorktree } = require('../dist-electron/electron/workspace');
const { StudioStore } = require('../dist-electron/electron/store');

function tempDir(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bochira-worktree-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function createRepo(t, commit = true) {
  const repo = path.join(tempDir(t), 'source repo');
  fs.mkdirSync(repo);
  git(repo, 'init', '--quiet', '--initial-branch=main');
  if (commit) {
    fs.mkdirSync(path.join(repo, 'src'));
    fs.writeFileSync(path.join(repo, 'src', 'example.txt'), 'original\n');
    git(repo, 'add', '.');
    git(repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', 'commit', '-m', 'Initial');
  }
  return repo;
}

test('creates a linked worktree from the current HEAD and identifies its main repo', async (t) => {
  const repo = createRepo(t);
  const sourceFile = path.join(repo, 'src', 'example.txt');
  fs.writeFileSync(sourceFile, 'uncommitted source edit\n');
  const result = await createGitWorktree(path.join(repo, 'src'), '修复 / Feature?');

  assert.equal(result.sourceRepoPath, repo);
  assert.match(result.branch, /^bochira\/修复-Feature-[a-f0-9]{6}$/);
  assert.equal(result.worktreePath, path.join(path.dirname(repo), '.bochira-worktrees', `source repo-${result.branch.split('/')[1]}`));
  assert.equal(git(result.worktreePath, 'rev-parse', 'HEAD'), git(repo, 'rev-parse', 'HEAD'));
  assert.equal(git(repo, 'branch', '--show-current'), 'main');
  assert.equal(fs.readFileSync(path.join(result.worktreePath, 'src', 'example.txt'), 'utf8'), 'original\n');
  assert.equal(fs.readFileSync(sourceFile, 'utf8'), 'uncommitted source edit\n');

  const info = await inspectWorkspace(path.join(result.worktreePath, 'src'));
  assert.equal(info.isGit, true);
  assert.equal(info.isWorktree, true);
  assert.equal(info.mainRepoPath, repo);
  assert.equal(info.branch, result.branch);
  assert.equal((await inspectWorkspace(repo)).isWorktree, undefined);

  const linked = await createGitWorktree(result.worktreePath);
  assert.equal(linked.sourceRepoPath, repo);
  assert.equal(path.dirname(linked.worktreePath), path.dirname(result.worktreePath));
});

test('rejects missing directories, non-repositories and repositories without HEAD', async (t) => {
  const repo = createRepo(t, false);
  await assert.rejects(createGitWorktree(path.join(repo, 'missing')), /目录不存在/);
  await assert.rejects(createGitWorktree(path.dirname(repo)), /有效的 Git 仓库/);
  await assert.rejects(createGitWorktree(repo), /没有 HEAD 提交/);
});

test('cleans up the reserved directory when Git rejects the new branch', async (t) => {
  const repo = createRepo(t);
  git(repo, 'branch', 'bochira');
  await assert.rejects(createGitWorktree(repo), /Git 工作树创建失败/);
  assert.deepEqual(fs.readdirSync(path.join(path.dirname(repo), '.bochira-worktrees')), []);
  assert.equal(git(repo, 'worktree', 'list', '--porcelain').match(/^worktree /gm).length, 1);
});

test('refuses removal with tracked or untracked changes and removes a clean worktree safely', async (t) => {
  const repo = createRepo(t);
  const { worktreePath, branch } = await createGitWorktree(repo);
  const tracked = path.join(worktreePath, 'src', 'example.txt');
  const untracked = path.join(worktreePath, 'local.txt');

  fs.writeFileSync(tracked, 'keep this edit\n');
  await assert.rejects(removeGitWorktree(repo, worktreePath), /未提交改动/);
  assert.equal(fs.readFileSync(tracked, 'utf8'), 'keep this edit\n');
  git(worktreePath, 'restore', 'src/example.txt');

  fs.writeFileSync(untracked, 'keep this file\n');
  await assert.rejects(removeGitWorktree(repo, worktreePath), /未提交改动/);
  assert.equal(fs.readFileSync(untracked, 'utf8'), 'keep this file\n');
  fs.unlinkSync(untracked);

  await assert.rejects(removeGitWorktree(repo, repo), /找不到属于该仓库的 Git 工作树/);
  assert.equal(await removeGitWorktree(repo, path.join(worktreePath, 'src')), true);
  assert.equal(fs.existsSync(worktreePath), false);
  assert.equal(git(repo, 'worktree', 'list', '--porcelain').match(/^worktree /gm).length, 1);
  assert.equal(git(repo, 'branch', '--list', branch), branch);
});

test('StudioStore persists and clears worktreeSourcePath across reloads', (t) => {
  const dir = tempDir(t);
  const store = new StudioStore(dir);
  const scene = store.createScene({ title: '隔离开发', workspacePath: '/tmp/source' });
  assert.equal(scene.worktreeSourcePath, undefined);
  store.updateScene({ id: scene.id, workspacePath: '/tmp/worktree', worktreeSourcePath: '/tmp/source' });

  const reloaded = new StudioStore(dir);
  assert.equal(reloaded.getScene(scene.id).workspacePath, '/tmp/worktree');
  assert.equal(reloaded.getScene(scene.id).worktreeSourcePath, '/tmp/source');
  assert.equal(reloaded.updateScene({ id: scene.id, title: '新标题' }).worktreeSourcePath, '/tmp/source');
  reloaded.updateScene({ id: scene.id, workspacePath: '/tmp/source', worktreeSourcePath: null });

  const cleared = new StudioStore(dir).getScene(scene.id);
  assert.equal(cleared.workspacePath, '/tmp/source');
  assert.equal(Object.hasOwn(cleared, 'worktreeSourcePath'), false);
});
