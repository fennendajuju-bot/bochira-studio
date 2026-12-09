const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { StudioStore, migrateRolesToV6, migrateRolesToV8 } = require('../dist-electron/electron/store');
const {
  DEFAULT_ROLES, DIRECTOR_DISPATCH_ROUTING_LINE, REVIEWER_EVIDENCE_MARKER, V7_DIRECTOR_DISPATCH_ROUTING_LINE,
} = require('../dist-electron/shared/types');

const withoutDebugger = () => DEFAULT_ROLES
  .filter((role) => role.id !== 'debugger' && role.id !== 'inspector')
  .map((role) => role.id === 'reviewer'
    ? { ...role, systemPrompt: '旧版审查提示词' }
    : structuredClone(role));

test('v6 adds IT检修 after the coder and appends reviewer evidence rules once', () => {
  const migrated = migrateRolesToV6(withoutDebugger());
  const ids = migrated.map((role) => role.id);
  assert.equal(ids.indexOf('debugger'), ids.indexOf('coder') + 1);
  const reviewer = migrated.find((role) => role.id === 'reviewer');
  assert.match(reviewer.systemPrompt, /^旧版审查提示词/);
  assert.equal(reviewer.systemPrompt.split(REVIEWER_EVIDENCE_MARKER).length, 2);

  const again = migrateRolesToV6(migrated);
  assert.equal(again.filter((role) => role.id === 'debugger').length, 1);
  assert.equal(again.find((role) => role.id === 'reviewer').systemPrompt, reviewer.systemPrompt);
});

test('v6 keeps the retro avatar set and does not duplicate a renamed IT检修', () => {
  const retro = withoutDebugger();
  const debuggerRole = migrateRolesToV6(retro).find((role) => role.id === 'debugger');
  assert.equal(debuggerRole.avatarPath, '/avatars/retro/debugger.png');

  const custom = [...withoutDebugger(), { ...DEFAULT_ROLES.find((r) => r.id === 'coder'), id: 'my-fixer', handle: 'IT检修' }];
  assert.equal(migrateRolesToV6(custom).filter((role) => role.handle === 'IT检修').length, 1);
});

test('loading version 5 data migrates roles and keeps scenes intact', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bochira-v6-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'bochira-studio-data.json');
  fs.writeFileSync(file, JSON.stringify({
    version: 5,
    roles: withoutDebugger(),
    projects: [],
    scenes: [{ id: 's1', title: '老场次', workspacePath: dir, defaultRoleId: 'director', messages: [], roleSessions: { coder: 'keep' }, totalTokens: 7, updatedAt: 1 }],
    preferences: { defaultWorkspacePath: dir, defaultRoleId: 'director' },
  }));
  const store = new StudioStore(dir);
  assert.ok(store.listRoles().some((role) => role.id === 'debugger'));
  assert.ok(store.getRole('inspector'));
  const scene = store.getScene('s1');
  assert.equal(scene.title, '老场次');
  assert.equal(scene.roleSessions.coder, 'keep');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).version, 9);
});

test('loading v7 inserts the retro inspector and replaces only the exact director routing line', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bochira-v8-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'bochira-studio-data.json');
  new StudioStore(dir);
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  data.version = 7;
  data.roles = data.roles.filter(({ id }) => id !== 'inspector');
  const director = data.roles.find(({ id }) => id === 'director');
  const reviewer = data.roles.find(({ id }) => id === 'reviewer');
  reviewer.avatarPath = '/avatars/retro/reviewer.png';
  director.avatarPath = '/my-avatar.png';
  const customOutro = '需要本地资料检索与调研对比请派给 @资料调研。优先检查客户提供的文件。';
  director.systemPrompt = `我的路由\r\n${V7_DIRECTOR_DISPATCH_ROUTING_LINE}\r\n${customOutro}`;
  fs.writeFileSync(file, JSON.stringify(data));

  const roles = new StudioStore(dir).listRoles();
  const index = roles.findIndex(({ id }) => id === 'reviewer');
  assert.deepEqual(roles[index - 1], {
    ...DEFAULT_ROLES.find(({ id }) => id === 'inspector'),
    avatarPath: '/avatars/retro/inspector.png',
  });
  assert.deepEqual(roles.filter(({ id }) => id !== 'inspector'), data.roles.map((role) =>
    role.id === 'director' ? {
      ...role,
      systemPrompt: `我的路由\r\n${DIRECTOR_DISPATCH_ROUTING_LINE}\r\n${customOutro}`,
    } : role,
  ));
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).version, 9);
  assert.deepEqual(new StudioStore(dir).listRoles(), roles);
  assert.deepEqual(migrateRolesToV8(roles), roles);
});

test('v8 preserves an inspector customized by id or handle and appends a new C3 inspector when needed', () => {
  const inspector = DEFAULT_ROLES.find(({ id }) => id === 'inspector');
  const director = { ...DEFAULT_ROLES[0], avatarPath: '/avatars/director.png', systemPrompt: '保留全部自定义提示词' };
  for (const custom of [
    { ...inspector, handle: '自定义初审', model: 'custom' },
    { ...inspector, id: 'custom-inspector', avatarPath: '/custom.png' },
  ]) {
    assert.deepEqual(migrateRolesToV8([director, custom]), [director, custom]);
  }
  assert.deepEqual(migrateRolesToV8([director]), [director, { ...inspector, avatarPath: '/avatars/inspector.png' }]);
});
