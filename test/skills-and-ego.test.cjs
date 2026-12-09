const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PassThrough } = require('node:stream');
const { test } = require('node:test');
const { DEFAULT_ROLES } = require('../dist-electron/shared/types');
const {
  listSharedSkills,
  resolveSelectedSkills,
  buildSkillPromptSection,
  detectEgoBrowser,
  buildEgoBrowserPromptSection,
} = require('../dist-electron/electron/skills');
const { parseDispatchLines, planDispatch } = require('../dist-electron/electron/dispatch');
const { StudioStore } = require('../dist-electron/electron/store');

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bochira-skills-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeSkill(dir, slug, content = '# Skill\n\n摘要') {
  const skillDir = path.join(dir, slug);
  fs.mkdirSync(skillDir, { recursive: true });
  const file = path.join(skillDir, 'SKILL.md');
  fs.writeFileSync(file, content);
  return file;
}

test('scans shared skill metadata, deduplicates default roots and honors a custom directory', (t) => {
  const home = tempDir(t);
  t.mock.method(os, 'homedir', () => home);
  const gemini = path.join(home, '.gemini/config/skills');
  const agents = path.join(home, '.agents/skills');
  const custom = path.join(home, 'custom');
  const alpha = writeSkill(gemini, 'alpha', '---\nname: "标题"\ndescription: >-\n  第一行\n  第二行\n---\n# 正文');
  writeSkill(agents, 'alpha', '# 同名技能');
  const beta = writeSkill(agents, 'beta', '# 回退标题\n\n第一段摘要\n\n第二段');
  const gamma = writeSkill(custom, 'gamma', `---\r\nname: Gamma\r\ndescription: '${'长'.repeat(120)}'\r\n---\r\n`);
  fs.mkdirSync(path.join(agents, 'missing', 'SKILL.md'), { recursive: true });
  writeSkill(agents, 'missing/nested');
  assert.deepEqual(listSharedSkills(), [
    { slug: 'alpha', name: '标题', summary: '第一行 第二行', path: alpha },
    { slug: 'beta', name: '回退标题', summary: '第一段摘要', path: beta },
  ]);
  assert.deepEqual(listSharedSkills('~/custom'), [
    { slug: 'gamma', name: 'Gamma', summary: '长'.repeat(100), path: gamma },
  ]);
  assert.deepEqual(listSharedSkills(path.join(home, 'absent')), []);
});

test('mounts an existing role skill and at most three distinct selected skills', (t) => {
  const dir = tempDir(t);
  const roleSkill = writeSkill(dir, 'role');
  const otherDir = path.join(dir, 'shared');
  const paths = ['a', 'b', 'c', 'd'].map((slug) => writeSkill(otherDir, slug, `# 技能 ${slug}`));
  const skills = listSharedSkills(otherDir);
  const selected = resolveSelectedSkills(['unknown', 'b', 'b', 'a', 'c', 'd'], skills);
  assert.deepEqual(selected.map(({ slug }) => slug), ['b', 'a', 'c']);
  assert.deepEqual(resolveSelectedSkills(undefined, skills), []);
  assert.deepEqual(resolveSelectedSkills(['b', 'a'], skills, 1).map(({ slug }) => slug), ['b']);

  const prompt = buildSkillPromptSection(roleSkill, [skills[0], ...skills]);
  assert.match(prompt, /^\[挂载技能\]/);
  assert.match(prompt, /先阅读以下 SKILL\.md/);
  for (const file of [roleSkill, ...paths.slice(0, 3)]) assert.ok(prompt.includes(file));
  assert.ok(!prompt.includes(paths[3]));
  assert.equal(buildSkillPromptSection(path.join(dir, 'missing.md')), '');
});

test('dispatch preserves existing lines and carries up to three unique skill slugs per role', () => {
  const plain = '[派单] @主力开发：实现功能：保留任务中的冒号';
  const tagged = '[派单] @主力开发 [技能: ego-browser, alpha, alpha]：检查功能';
  assert.deepEqual(parseDispatchLines(plain), [{ handle: '主力开发', task: '实现功能：保留任务中的冒号' }]);
  assert.deepEqual(parseDispatchLines(tagged), [
    { handle: '主力开发', task: '检查功能', skills: ['ego-browser', 'alpha', 'alpha'] },
  ]);
  assert.equal(planDispatch(plain, DEFAULT_ROLES).assignments[0].skills, undefined);
  const plan = planDispatch(`说明\n\n${plain}\n${tagged}\n[派单] @主力开发 [技能：alpha，beta，gamma]: 验证`, DEFAULT_ROLES);
  assert.deepEqual(plan.warnings, []);
  assert.equal(plan.assignments.length, 1);
  assert.deepEqual(plan.assignments[0].skills, ['ego-browser', 'alpha', 'beta']);
  assert.equal(plan.assignments[0].task, '实现功能：保留任务中的冒号\n检查功能\n验证');
  assert.deepEqual(parseDispatchLines(`\`\`\`\n${tagged}\n\`\`\``), []);
});

test('Ego guidance reaches only enabled writable role runs', async (t) => {
  const home = tempDir(t);
  t.mock.method(os, 'homedir', () => home);
  const binDir = path.join(home, '.local/bin');
  fs.mkdirSync(binDir, { recursive: true });
  for (const binary of ['codex', 'ego-browser']) {
    fs.writeFileSync(path.join(binDir, binary), '', { mode: 0o755 });
  }
  const egoPath = path.join(binDir, 'ego-browser');
  const access = fs.accessSync;
  t.mock.method(fs, 'accessSync', (file, ...args) => {
    if (path.basename(file) === 'ego-browser' && file !== egoPath) throw new Error('Outside fixture');
    return access(file, ...args);
  });
  assert.equal(detectEgoBrowser().available, false);
  const skillsDir = path.join(home, '.gemini/config/skills');
  const skillPath = writeSkill(skillsDir, 'ego-browser');
  const sharedPath = writeSkill(skillsDir, 'review');
  const selectedSkills = listSharedSkills(skillsDir);
  const status = detectEgoBrowser();
  assert.deepEqual(status, { available: true, path: egoPath, skillPath });
  assert.match(buildEgoBrowserPromptSection(status), /^\[Ego Lite 浏览器工具\]/);
  assert.equal(buildEgoBrowserPromptSection({ ...status, available: false }), '');

  const prompts = [];
  t.mock.method(childProcess, 'spawn', (_binary, args) => {
    prompts.push(args.at(-1));
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() });
    setImmediate(() => {
      child.stdout.write('{"type":"item.completed","item":{"type":"agent_message","text":"完成"}}\n');
      child.emit('close', 0, null);
    });
    return child;
  });
  const { EngineRunner } = require('../dist-electron/electron/engines');
  const runner = new EngineRunner();
  const role = DEFAULT_ROLES.find(({ id }) => id === 'coder');
  const run = (readOnly, enableEgoBrowser, skills = []) => new Promise((resolve) => {
    runner.startRun({
      sceneId: 'scene',
      messageId: `run-${prompts.length}`,
      role: { ...role, readOnly, skillPath: readOnly ? skillPath : undefined },
      workspacePath: home,
      userPrompt: '执行任务',
      resolveContext: () => ({ enableEgoBrowser, selectedSkills: skills }),
      callbacks: { onLog() {}, onContent() {}, onComplete: resolve },
    });
  });
  await run(false, true);
  await run(false, false);
  await run(true, true, selectedSkills);
  fs.chmodSync(egoPath, 0o644);
  await run(false, true);
  assert.ok(prompts[0].includes(egoPath));
  assert.ok(prompts[0].includes(skillPath));
  for (const prompt of prompts.slice(1)) assert.doesNotMatch(prompt, /\[Ego Lite 浏览器工具\]|ego-browser/);
  assert.ok(prompts[2].includes(sharedPath));
});

test('StudioStore persists optional skill settings and the scene toggle, including clearing', (t) => {
  const dir = tempDir(t);
  const role = DEFAULT_ROLES.find(({ id }) => id === 'coder');
  const skillPath = writeSkill(dir, 'role');
  const skillsDir = path.join(dir, 'shared');
  let store = new StudioStore(dir);
  const scene = store.listScenes()[0];
  assert.equal(scene.enableEgoBrowser, undefined);
  store.saveRole({ ...role, skillPath: ` ${skillPath} ` });
  store.updatePreferences({ sharedSkillsDir: ` ${skillsDir} ` });
  store.updateScene({ id: scene.id, enableEgoBrowser: true });
  store = new StudioStore(dir);
  assert.equal(store.getRole(role.id).skillPath, skillPath);
  assert.equal(store.getPreferences().sharedSkillsDir, skillsDir);
  assert.equal(store.getScene(scene.id).enableEgoBrowser, true);

  store.saveRole({ ...role, skillPath: '' });
  store.updatePreferences({ sharedSkillsDir: '' });
  store.updateScene({ id: scene.id, enableEgoBrowser: false });
  store = new StudioStore(dir);
  assert.equal(store.getRole(role.id).skillPath, undefined);
  assert.equal(store.getPreferences().sharedSkillsDir, undefined);
  assert.equal(store.getScene(scene.id).enableEgoBrowser, false);
});
