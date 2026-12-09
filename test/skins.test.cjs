const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const { StudioStore } = require('../dist-electron/electron/store');
const { DEFAULT_ROLES, applyStudioSkinToRoles } = require('../dist-electron/shared/types');

function createFixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'bochira-skins-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return { directory, file: path.join(directory, 'bochira-studio-data.json'), store: new StudioStore(directory) };
}

test('skins unlock with the exact code and switch roles without changing custom settings', (t) => {
  const { directory, file, store } = createFixture(t);
  assert.equal(store.getPreferences().skin, 'standard');
  assert.equal(store.getPreferences().edgySkinUnlocked, false);
  assert.deepEqual(store.listRoles(), DEFAULT_ROLES);
  assert.ok(store.listRoles().every(({ avatarPath }) => avatarPath.startsWith('/avatars/retro/')));

  const coder = {
    ...store.getRole('coder'),
    engine: 'agy',
    model: 'custom-model',
    skillPath: '/skills/coder/SKILL.md',
    systemPrompt: '你是【主力开发】。保留自定义开发流程。',
  };
  const designer = { ...store.getRole('designer'), avatarPath: '/custom-designer.png' };
  const custom = { ...coder, id: 'custom', handle: '额外角色', avatarPath: '/avatars/retro/coder.png' };
  [coder, designer, custom].forEach((role) => store.saveRole(role));

  const before = fs.readFileSync(file, 'utf8');
  store.updatePreferences({ skin: 'edgy', edgySkinUnlocked: true });
  for (const wrongCode of [undefined, '0000', ' 1111 ', 1111]) {
    assert.equal(store.setSkin('edgy', wrongCode), null);
  }
  assert.throws(() => store.setSkin('__proto__'), /未知皮肤/);
  assert.equal(fs.readFileSync(file, 'utf8'), before);

  const unlocked = store.setSkin('edgy', '1111');
  assert.equal(unlocked.preferences.skin, 'edgy');
  assert.equal(unlocked.preferences.edgySkinUnlocked, true);
  assert.deepEqual(store.getRole('coder'), {
    ...coder,
    handle: '汁男-代码',
    title: '汁男-代码',
    systemPrompt: '你是【汁男-代码】。保留自定义开发流程。',
    avatarPath: '/avatars/coder.png',
  });
  assert.equal(store.getRole('director').handle, 'AV导演-总控');
  assert.equal(store.getRole('director').title, 'AV导演-总控');
  assert.equal(store.getRole('director').avatarPath, '/avatars/director.png');
  assert.match(store.getRole('director').systemPrompt, /需要编程请派给 @汁男-代码/);
  assert.match(store.getRole('debugger').systemPrompt, /日常新功能开发交给 @汁男-代码/);
  assert.equal(store.getRole('reviewer').avatarPath, '/avatars/reviewer.png');
  assert.deepEqual(store.getRole('custom'), custom);
  assert.deepEqual(store.getRole('designer'), designer);

  const reopened = new StudioStore(directory);
  assert.equal(reopened.getPreferences().skin, 'edgy');
  assert.deepEqual(reopened.listRoles(), unlocked.roles);
  const standard = reopened.setSkin('standard');
  assert.equal(standard.preferences.skin, 'standard');
  assert.equal(standard.preferences.edgySkinUnlocked, true);
  assert.deepEqual(reopened.getRole('director'), DEFAULT_ROLES.find(({ id }) => id === 'director'));
  assert.deepEqual(reopened.getRole('coder'), coder);
  assert.equal(reopened.getRole('reviewer').avatarPath, '/avatars/retro/reviewer.png');
  assert.deepEqual(reopened.getRole('custom'), custom);
  assert.deepEqual(reopened.getRole('designer'), designer);

  const stillUnlocked = new StudioStore(directory);
  assert.equal(stillUnlocked.setSkin('edgy').preferences.skin, 'edgy');
  assert.deepEqual(stillUnlocked.resetRoles(), applyStudioSkinToRoles(DEFAULT_ROLES, 'edgy'));
});

test('legacy V8 data opens in standard skin and retains messages and CLI sessions', (t) => {
  const { directory, file } = createFixture(t);
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  raw.version = 8;
  delete raw.preferences.skin;
  delete raw.preferences.edgySkinUnlocked;
  raw.roles = applyStudioSkinToRoles(raw.roles, 'edgy');
  const coder = raw.roles.find(({ id }) => id === 'coder');
  coder.model = 'legacy-custom-model';
  coder.skillPath = '/skills/custom/SKILL.md';
  const [scene] = raw.scenes;
  scene.messages = [{
    id: 'legacy-message',
    roleId: 'user',
    content: '@AV导演-总控 请安排 @汁男-代码 检查项目',
    status: 'done',
    logs: [],
    timestamp: 1,
  }];
  scene.roleSessions = { director: 'agy-session', coder: 'codex-session' };
  fs.writeFileSync(file, JSON.stringify(raw));

  const store = new StudioStore(directory);
  assert.equal(store.getPreferences().skin, 'standard');
  assert.equal(store.getPreferences().edgySkinUnlocked, false);
  assert.equal(store.getRole('director').handle, '总控导演');
  assert.match(store.getRole('director').systemPrompt, /需要编程请派给 @主力开发/);
  assert.equal(store.getRole('coder').avatarPath, '/avatars/retro/coder.png');
  assert.equal(store.getRole('coder').model, coder.model);
  assert.equal(store.getRole('coder').skillPath, coder.skillPath);
  assert.deepEqual(store.getScene(scene.id).messages, scene.messages);
  assert.deepEqual(store.getScene(scene.id).roleSessions, scene.roleSessions);
  store.setSkin('edgy', '1111');
  assert.deepEqual(store.getScene(scene.id).messages, scene.messages);
  assert.deepEqual(store.getScene(scene.id).roleSessions, scene.roleSessions);
});
