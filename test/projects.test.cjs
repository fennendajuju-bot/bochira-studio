const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { StudioStore, migrateRolesToV7 } = require('../dist-electron/electron/store');
const {
  DEFAULT_ROLES,
  DIRECTOR_DISPATCH_ROUTING_LINE,
  LEGACY_DIRECTOR_DISPATCH_ROUTING_LINE,
} = require('../dist-electron/shared/types');

test('project groups CRUD and scene assignment persist across reloads', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bochira-projects-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const store = new StudioStore(dir);
  assert.deepEqual(store.listProjects(), []);

  assert.throws(() => store.createProject({ name: '   ' }), /不能为空/);

  const projA = store.createProject({ name: 'BochiraStudio', workspacePath: '/tmp/bochira' });
  const projB = store.createProject({ name: '毕业论文' });
  assert.equal(store.listProjects().length, 2);
  assert.equal(store.listProjects()[0].id, projB.id);

  const renamed = store.updateProject({ id: projA.id, name: 'BochiraStudio 主线' });
  assert.equal(renamed.name, 'BochiraStudio 主线');

  // Create scene directly inside projA (inherits project workspacePath when omitted)
  const groupedScene = store.createScene({ title: '拖拽功能开发', projectId: projA.id });
  assert.equal(groupedScene.projectId, projA.id);
  assert.equal(groupedScene.workspacePath, '/tmp/bochira');

  // Create unassigned scene, then move into projB, then move out to unassigned
  const unassignedScene = store.createScene({ title: '临时随手记' });
  assert.equal(unassignedScene.projectId, undefined);
  const originalUpdatedAt = unassignedScene.updatedAt;

  const movedToB = store.updateScene({ id: unassignedScene.id, projectId: projB.id });
  assert.equal(movedToB.projectId, projB.id);
  assert.equal(movedToB.updatedAt, originalUpdatedAt);

  assert.throws(
    () => store.updateScene({ id: unassignedScene.id, projectId: 'non-existent-project' }),
    /项目组不存在/,
  );

  const movedOut = store.updateScene({ id: unassignedScene.id, projectId: null });
  assert.equal(movedOut.projectId, undefined);

  // Move back to projA and verify persistence on reload
  store.updateScene({ id: unassignedScene.id, projectId: projA.id });
  const reloaded = new StudioStore(dir);
  assert.equal(reloaded.listProjects().length, 2);
  assert.equal(reloaded.getScene(groupedScene.id)?.projectId, projA.id);
  assert.equal(reloaded.getScene(unassignedScene.id)?.projectId, projA.id);

  // Deleting a project group unassigns its scenes without deleting them
  assert.equal(reloaded.deleteProject(projA.id), true);
  assert.equal(reloaded.deleteProject(projA.id), false);
  assert.equal(reloaded.listProjects().length, 1);
  assert.equal(reloaded.getScene(groupedScene.id)?.projectId, undefined);
  assert.equal(reloaded.getScene(unassignedScene.id)?.projectId, undefined);

  const afterDeleteReload = new StudioStore(dir);
  assert.equal(afterDeleteReload.getScene(groupedScene.id)?.projectId, undefined);
  assert.equal(afterDeleteReload.getScene(unassignedScene.id)?.projectId, undefined);
});

test('legacy data without projects field and orphaned projectId recover safely', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bochira-projects-legacy-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const store = new StudioStore(dir);
  const scene = store.createScene({ title: '历史场次' });
  const file = path.join(dir, 'bochira-studio-data.json');
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  delete raw.projects;
  raw.scenes.find((s) => s.id === scene.id).projectId = 'ghost-project-id';
  fs.writeFileSync(file, JSON.stringify(raw, null, 2));

  const recovered = new StudioStore(dir);
  assert.deepEqual(recovered.listProjects(), []);
  assert.equal(recovered.getScene(scene.id)?.projectId, undefined);
});

test('project color and workspace can be set, updated and cleared across reloads', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bochira-project-colors-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const store = new StudioStore(dir);
  const project = store.createProject({ name: '颜色项目', color: 'amber', workspacePath: '/tmp/amber' });
  assert.equal(project.color, 'amber');
  const reloaded = new StudioStore(dir);
  assert.deepEqual(reloaded.getProject(project.id), project);

  const updated = reloaded.updateProject({ id: project.id, color: 'cyan', workspacePath: '/tmp/cyan' });
  assert.equal(updated.color, 'cyan');
  assert.equal(updated.workspacePath, '/tmp/cyan');
  const afterUpdate = new StudioStore(dir);
  assert.deepEqual(afterUpdate.getProject(project.id), updated);

  const cleared = afterUpdate.updateProject({ id: project.id, color: null, workspacePath: null });
  assert.equal(cleared.color, undefined);
  assert.equal(cleared.workspacePath, undefined);
  assert.deepEqual(new StudioStore(dir).getProject(project.id), cleared);
});

test('listProjects sorts by brightness first and descending updatedAt within each color', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bochira-project-order-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  new StudioStore(dir);
  const file = path.join(dir, 'bochira-studio-data.json');
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  raw.projects = [
    { id: 'uncolored-newer', updatedAt: 99 },
    { id: 'violet', color: 'violet', updatedAt: 85 },
    { id: 'white-older', color: 'white', createdAt: 10, updatedAt: 20 },
    { id: 'slate', color: 'slate', updatedAt: 95 },
    { id: 'coral', color: 'coral', updatedAt: 70 },
    { id: 'white-newer', color: 'white', updatedAt: 25 },
    { id: 'uncolored-older', updatedAt: 98 },
    { id: 'amber', color: 'amber', updatedAt: 50 },
    { id: 'cyan', color: 'cyan', updatedAt: 60 },
  ].map((project) => ({ name: project.id, createdAt: 1, ...project }));
  fs.writeFileSync(file, JSON.stringify(raw));

  const reloaded = new StudioStore(dir);
  assert.deepEqual(reloaded.listProjects().map((project) => project.id), [
    'white-newer',
    'white-older',
    'amber',
    'cyan',
    'coral',
    'violet',
    'slate',
    'uncolored-newer',
    'uncolored-older',
  ]);
});

test('migrateRolesToV7 replaces only recognized director routing text', () => {
  const director = DEFAULT_ROLES.find((role) => role.id === 'director');
  const coder = DEFAULT_ROLES.find((role) => role.id === 'coder');
  const customIntro = '保留我的开场和换行。\n\n';
  const customOutro = '\n回复前先检查用户提供的文件。';
  const expectedPrompt = customIntro + DIRECTOR_DISPATCH_ROUTING_LINE + customOutro;
  assert.match(expectedPrompt, /需要长文\/论文\/文案润色请派给 @大文豪/);
  assert.match(expectedPrompt, /需要本地资料检索与调研对比请派给 @资料调研/);

  const olderRoutingLine =
    '不要在终端调用 codex 代替 @汁男-代码。需要编程请派给 @汁男-代码，需要构思请派给 @点子王，需要视觉提示词请派给 @生图策划。';
  for (const routingLine of [LEGACY_DIRECTOR_DISPATCH_ROUTING_LINE, olderRoutingLine]) {
    const customDirector = {
      ...director,
      title: '我的场次导演',
      systemPrompt: customIntro + routingLine + customOutro,
    };
    const customCoder = { ...coder, systemPrompt: routingLine };
    const migrated = migrateRolesToV7([customDirector, customCoder]);
    assert.deepEqual(migrated, [{ ...customDirector, systemPrompt: expectedPrompt }, customCoder]);
    assert.equal(customDirector.systemPrompt, customIntro + routingLine + customOutro);
    assert.deepEqual(migrateRolesToV7(migrated), migrated);
  }

  const completelyCustom = { ...director, systemPrompt: '根据我的派单清单执行。' };
  assert.deepEqual(migrateRolesToV7([completelyCustom]), [completelyCustom]);
});

test('loading version 6 saves the migrated director prompt and preserves custom content', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bochira-roles-v7-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const file = path.join(dir, 'bochira-studio-data.json');
  new StudioStore(dir);
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const director = raw.roles.find((role) => role.id === 'director');
  raw.version = 6;
  director.systemPrompt = `自定义开头\n${LEGACY_DIRECTOR_DISPATCH_ROUTING_LINE}\n自定义结尾`;
  fs.writeFileSync(file, JSON.stringify(raw));

  const store = new StudioStore(dir);
  const expectedDirector = {
    ...director,
    systemPrompt: `自定义开头\n${DIRECTOR_DISPATCH_ROUTING_LINE}\n自定义结尾`,
  };
  assert.deepEqual(store.getRole('director'), expectedDirector);

  const persisted = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(persisted.version, 9);
  assert.deepEqual(persisted.roles, raw.roles.map((role) => role.id === 'director' ? expectedDirector : role));
  assert.deepEqual(new StudioStore(dir).getRole('director'), expectedDirector);
});

test('maybeAutoTitleScene names new placeholder chats from the first user message', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bochira-autotitle-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const store = new StudioStore(dir);
  const scene = store.createScene({ title: '新对话', workspacePath: dir });
  assert.equal(scene.title, '新对话');

  store.appendMessage(scene.id, {
    id: 'u1',
    roleId: 'user',
    content: '@AV导演-总控 请帮我整理厨房场景包装设计方案并给出三套对比',
    logs: [],
    status: 'done',
    timestamp: Date.now(),
  });
  const titled = store.maybeAutoTitleScene(
    scene.id,
    '@AV导演-总控 请帮我整理厨房场景包装设计方案并给出三套对比',
  );
  assert.ok(titled);
  assert.equal(titled.title, '整理厨房场景包装设计方案并给出三套对比');
  assert.equal(store.getScene(scene.id).title, '整理厨房场景包装设计方案并给出三套对比');
});
