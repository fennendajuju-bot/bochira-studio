const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');
const { PassThrough } = require('node:stream');
const timers = require('node:timers/promises');
const { setImmediate: tick } = require('node:timers/promises');
const { test } = require('node:test');
const { DEFAULT_ROLES } = require('../dist-electron/shared/types');

class FakeChild extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();

  output(record) {
    this.stdout.write(JSON.stringify(record) + '\n');
  }

  complete(text, { code = 0, status = 'DONE', session } = {}) {
    if (this.isCodex) {
      if (session) this.output({ type: 'thread.started', thread_id: session });
      this.output({ type: 'item.completed', item: { type: 'agent_message', text } });
      this.output({ type: 'turn.completed' });
    } else {
      this.output({ event: 'result', conversation_id: session, result: { response: text, status } });
    }
    this.emit('close', code, null);
  }
}

async function startFixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bochira-ipc-test-'));
  const app = Object.assign(new EventEmitter(), {
    whenReady: async () => {},
    getPath: () => dir,
  });
  t.after(() => {
    app.emit('before-quit');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const calls = new Map();
  const protocols = new Map();
  let avatarFile;
  const avatarPng = fs.readFileSync(path.join(__dirname, '../public/avatars/ideator.png'));
  const events = [];
  const sideEvents = [];
  const children = [];
  const retryWaits = [];
  const terminalCalls = [];
  t.mock.method(timers, 'setTimeout', (delay, value, { signal }) => new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    retryWaits.push({
      delay,
      signal,
      resume() {
        signal.removeEventListener('abort', abort);
        resolve(value);
      },
    });
  }));
  const nativeExecFile = childProcess.execFile;
  t.mock.method(childProcess, 'execFile', (command, ...args) => {
    if (command !== 'open') return nativeExecFile(command, ...args);
    terminalCalls.push(args[0]);
    args.at(-1)(null);
  });
  const nativeAccess = fs.accessSync;
  const nativeStat = fs.statSync;
  const isFixtureBinary = (value) => /\/(agy|codex)$/.test(String(value));
  t.mock.method(fs, 'accessSync', (value, ...args) => {
    if (!isFixtureBinary(value)) return nativeAccess(value, ...args);
  });
  t.mock.method(fs, 'statSync', (value, ...args) =>
    isFixtureBinary(value) ? { isFile: () => true } : nativeStat(value, ...args),
  );
  t.mock.method(childProcess, 'spawn', (binary, args) => {
    const child = Object.assign(new FakeChild(), {
      isCodex: binary.endsWith('/codex'),
      args,
      prompt: args.at(-1),
    });
    children.push(child);
    return child;
  });

  let netFetch;
  const fakeElectron = {
    net: { fetch: (...args) => netFetch(...args) },
    app,
    BrowserWindow: class extends EventEmitter {
      webContents = {
        send: (channel, payload) => {
          (channel === 'bochira:sidechat-stream' ? sideEvents : events).push(payload);
        },
        setWindowOpenHandler() {},
        on() {},
      };
      isDestroyed() { return false; }
      loadFile() {}
      loadURL() {}
    },
    clipboard: { readBuffer: () => Buffer.alloc(0) },
    ipcMain: {
      handle: (channel, handler) => calls.set(channel, handler),
      on: (channel, handler) => calls.set(channel, handler),
    },
    protocol: {
      registerSchemesAsPrivileged() {},
      handle: (scheme, handler) => protocols.set(scheme, handler),
    },
    dialog: {
      showOpenDialog: async () => ({ canceled: !avatarFile, filePaths: avatarFile ? [avatarFile] : [] }),
    },
    nativeImage: {
      createFromBuffer(bytes) {
        assert.ok(bytes.equals(avatarPng));
        return {
          isEmpty: () => false,
          getSize: () => ({ width: 512, height: 512 }),
          crop: () => ({ toPNG: () => avatarPng }),
        };
      },
    },
  };
  const originalLoad = Module._load;
  const mockLoad = t.mock.method(Module, '_load', function (name, ...args) {
    return name === 'electron' ? fakeElectron : originalLoad.call(this, name, ...args);
  });
  require('../dist-electron/electron/main');
  mockLoad.mock.restore();
  await tick();

  function invoke(channel, ...args) {
    assert.ok(calls.has(channel), channel);
    return calls.get(channel)(null, ...args);
  }

  return {
    dir,
    mockNetFetch(fetchImpl) { netFetch = fetchImpl; },
    events,
    sideEvents,
    children,
    retryWaits,
    terminalCalls,
    invoke,
    create: (extra) => invoke('scenes:create', { title: 'Test scene', workspacePath: dir, ...extra }),
    get: (id) => invoke('scenes:get', id),
    send: (id, content, extra) => invoke('chat:send', { sceneId: id, content, ...extra }),
    pickAvatar(file) { avatarFile = file; },
    requestAvatar: (url) => protocols.get('bochira-avatar')({ url, method: 'GET' }),
    file: path.join(dir, 'bochira-studio-data.json'),
  };
}

const assignment = '[派单] @主力开发：处理项目';
const reviewRejection = '遗漏空值处理。\n\n[审查结论：需返工]\n[返工] @主力开发：修正空值边界';
const fakeDirector = DEFAULT_ROLES.find((role) => role.id === 'director');

test('desktop IPC dispatch with fake CLI subprocesses', async (t) => {
  const fixture = await startFixture(t);
  const { dir, file, children, events, sideEvents, invoke, create, get, send } = fixture;
  const autoMessages = (sceneId) => get(sceneId).messages.filter((message) => message.origin === 'auto-dispatch');

  await t.test('side chat starts the same role in parallel and leaves the scene, dispatch, and session pool untouched', async () => {
    const scene = create({ autoDispatch: true });
    const start = children.length;
    await send(scene.id, '@总控导演 主对话正在处理的任务');
    await tick();
    const mainChild = children[start];
    assert.ok(mainChild);
    const before = get(scene.id);
    const beforeFile = fs.readFileSync(file, 'utf8');
    const beforeEvents = events.length;
    const side = await invoke('sidechat:send', { sceneId: scene.id, roleId: 'director', content: '临时问题' });
    await tick();
    const sideChild = children[start + 1];
    assert.ok(sideChild, 'side chat must spawn while the main child is still running');
    assert.equal(side.roleId, 'director');
    assert.equal(typeof side.timestamp, 'number');
    assert.match(sideChild.prompt, /临时问题/);
    assert.match(sideChild.prompt, /本轮已关闭/);
    assert.doesNotMatch(sideChild.prompt, /主对话正在处理的任务/);
    assert.ok(sideEvents.some((event) => event.messageId === side.messageId && event.type === 'log'));
    assert.ok(!sideEvents.some((event) => event.messageId === side.messageId && event.type === 'log' && /排队/.test(event.line)));

    sideChild.complete(assignment, { session: 'side-director-session' });
    await tick();
    assert.equal(children.length, start + 2);
    assert.ok(sideEvents.some((event) => event.messageId === side.messageId && event.type === 'content'));
    assert.ok(sideEvents.some((event) => event.messageId === side.messageId && event.type === 'status'
      && event.status === 'done' && event.sessionId === 'side-director-session'));
    assert.deepEqual(get(scene.id), before);
    assert.equal(events.length, beforeEvents);
    assert.equal(fs.readFileSync(file, 'utf8'), beforeFile);

    await invoke('sidechat:send', { sceneId: scene.id, roleId: 'inspector', content: '临时检查' });
    await tick();
    children[start + 2].complete(reviewRejection);
    await tick();
    assert.equal(children.length, start + 3, 'a side chat review cannot start a rework run');
    assert.deepEqual(get(scene.id), before);

    mainChild.complete('主对话完成。', { session: 'main-director-session' });
    await tick();
    assert.equal(get(scene.id).roleSessions.director, 'main-director-session');
  });

  await t.test('side chat uses the latest four completed messages and only resumes its own scoped sessions', async () => {
    const scene = create();
    const start = children.length;
    for (const index of [1, 2, 3]) {
      await send(scene.id, `@总控导演 主场问题-${index}`);
      children[start + index - 1].complete(`主场回复-${index}`, { session: 'main-context-session' });
      await tick();
    }
    const payload = { sceneId: scene.id, roleId: 'director', content: '请概括进度', includeSceneContext: true };
    const side = await invoke('sidechat:send', { ...payload, sessionId: 'main-context-session' });
    await tick();
    const contextual = children[start + 3];
    assert.ok(!contextual.args.includes('--conversation'));
    assert.match(contextual.prompt, /以下为主对话最近进展，仅供参考回答用户临时提问，不要输出派单行/);
    assert.doesNotMatch(contextual.prompt, /主场(?:问题|回复)-1/);
    for (const entry of ['主场问题-2', '主场回复-2', '主场问题-3', '主场回复-3']) {
      assert.ok(contextual.prompt.includes(entry), entry);
    }
    contextual.complete('侧聊概括。', { session: 'contextual-side-session' });
    await tick();
    assert.ok(sideEvents.some((event) => event.messageId === side.messageId && event.sessionId === 'contextual-side-session'));

    await invoke('sidechat:send', { ...payload, sessionId: 'contextual-side-session' });
    await tick();
    assert.ok(children[start + 4].args.includes('contextual-side-session'));
    children[start + 4].complete('侧聊续问。');
    await tick();

    await invoke('sidechat:send', { ...payload, includeSceneContext: false, sessionId: 'contextual-side-session' });
    await tick();
    assert.ok(!children[start + 5].args.includes('contextual-side-session'));
    assert.doesNotMatch(children[start + 5].prompt, /主场(?:问题|回复)-[123]/);
    children[start + 5].complete('独立回复。');
    await tick();
    assert.equal(get(scene.id).roleSessions.director, 'main-context-session');
  });

  await t.test('stopping side chat only stops its virtual scene, with or without a message ID', async () => {
    const scene = create();
    const start = children.length;
    const main = await send(scene.id, '@总控导演 继续执行');
    const [mainMessageId] = main.dispatchedMessageIds;
    const first = await invoke('sidechat:send', { sceneId: scene.id, roleId: 'director', content: '指定停止' });
    const second = await invoke('sidechat:send', { roleId: 'coder', content: '全部停止' });
    await tick();
    assert.equal(children.length, start + 3);
    assert.equal(invoke('sidechat:stop', mainMessageId), false);
    assert.equal(invoke('sidechat:stop', first.messageId), true);
    children[start + 1].complete('侧聊已停止。');
    await tick();
    assert.ok(sideEvents.some((event) => event.messageId === first.messageId && event.status === 'stopped'));
    assert.ok(!sideEvents.some((event) => event.messageId === second.messageId && event.type === 'status'));
    assert.equal(invoke('sidechat:stop'), true);
    children[start + 2].complete('第二条侧聊已停止。');
    await tick();
    assert.ok(sideEvents.some((event) => event.messageId === second.messageId && event.status === 'stopped'));
    assert.equal(get(scene.id).messages.find(({ id }) => id === mainMessageId).status, 'running');
    children[start].complete('主任务正常完成。');
    await tick();
    assert.equal(get(scene.id).messages.find(({ id }) => id === mainMessageId).status, 'done');
    assert.equal(invoke('sidechat:stop'), false);
  });

  await t.test('skin IPC keeps the director session and uses the active coder handle on resumed runs', async () => {
    const scene = create();
    const start = children.length;
    await send(scene.id, '@总控导演 先记录背景');
    children[start].complete('已记录。', { session: 'skin-director-session' });
    await tick();
    const previousMessages = get(scene.id).messages;
    assert.equal(invoke('preferences:set-skin', 'edgy', 'wrong'), null);
    const change = invoke('preferences:set-skin', 'edgy', '1111');
    assert.equal(change.preferences.skin, 'edgy');
    assert.equal(change.roles.find(({ id }) => id === 'coder').handle, '汁男-代码');
    assert.deepEqual(get(scene.id).messages, previousMessages);

    await send(scene.id, '@AV导演-总控 安排执行');
    const edgyDirector = children[start + 1];
    assert.ok(edgyDirector.args.includes('skin-director-session'));
    assert.match(edgyDirector.prompt, /需要编程请派给 @汁男-代码/);
    edgyDirector.complete('[派单] @汁男-代码：处理项目');
    await tick();
    children[start + 2].complete('已完成。');
    await tick();
    assert.equal(autoMessages(scene.id)[0].roleId, 'coder');

    assert.equal(invoke('preferences:set-skin', 'standard').preferences.edgySkinUnlocked, true);
    await send(scene.id, '@总控导演 汇总进展');
    const standardDirector = children[start + 3];
    assert.ok(standardDirector.args.includes('skin-director-session'));
    assert.match(standardDirector.prompt, /需要编程请派给 @主力开发/);
    assert.doesNotMatch(standardDirector.prompt, /需要编程请派给 @汁男-代码/);
    standardDirector.complete('汇总完成。');
    await tick();
  });

  await t.test('mounts role and per-order skills through chat IPC without leaking them into later runs', async () => {
    const skillDir = path.join(dir, 'shared');
    const mount = (slug) => {
      const folder = path.join(skillDir, slug);
      fs.mkdirSync(folder, { recursive: true });
      const file = path.join(folder, 'SKILL.md');
      fs.writeFileSync(file, `# ${slug}`);
      return file;
    };
    const roleSkill = mount('role-skill');
    const manualSkill = mount('manual-skill');
    const orderSkill = mount('order-skill');
    const coder = DEFAULT_ROLES.find(({ id }) => id === 'coder');
    invoke('roles:save', { ...coder, skillPath: roleSkill });
    invoke('preferences:update', { sharedSkillsDir: skillDir });
    try {
      assert.equal(invoke('skills:list').length, 3);
      assert.equal(typeof invoke('tools:egoBrowserStatus').available, 'boolean');
      const scene = create();
      const start = children.length;
      await send(scene.id, '@主力开发 处理项目', { skillSlugs: ['manual-skill'] });
      assert.ok(children[start].prompt.includes(roleSkill));
      assert.ok(children[start].prompt.includes(manualSkill));
      children[start].complete('完成');
      await tick();

      await send(scene.id, '@总控导演 安排任务', { skillSlugs: ['manual-skill'] });
      assert.match(children[start + 1].prompt, /\[技能: slug1, slug2\]/);
      children[start + 1].complete('[派单] @主力开发 [技能: order-skill]：处理项目');
      await tick();
      const order = children[start + 2];
      assert.ok(order.prompt.includes(roleSkill));
      assert.ok(order.prompt.includes(orderSkill));
      assert.ok(!order.prompt.includes(manualSkill));
      order.complete('完成');
      await tick();
      const [worker] = autoMessages(scene.id);
      assert.deepEqual(worker.skillSlugs, ['order-skill']);
      await send(scene.id, '', { retryDispatchMessageId: worker.id });
      assert.ok(children[start + 3].prompt.includes(orderSkill));
      children[start + 3].complete('完成');
      await tick();

      await send(scene.id, '@主力开发 接着处理');
      assert.ok(children[start + 4].prompt.includes(roleSkill));
      assert.ok(!children[start + 4].prompt.includes(orderSkill));
      assert.ok(!children[start + 4].prompt.includes(manualSkill));
      children[start + 4].complete('完成');
      await tick();
    } finally {
      invoke('roles:save', coder);
      invoke('preferences:update', { sharedSkillsDir: '' });
    }
  });

  await t.test('director sends a read-only inspection, which requests a fix and reviews it once', async () => {
    const scene = create();
    const start = children.length;
    await send(scene.id, '@总控导演 复核改动');
    children[start].complete('[派单] @常规审查：检查改动');
    await tick();
    const inspection = children[start + 1];
    assert.ok(inspection.args.includes('read-only'));
    assert.match(inspection.prompt, /防盲猜铁律/);
    inspection.complete(reviewRejection);
    await tick();
    const coder = children[start + 2];
    assert.match(coder.prompt, /第 1 轮/);
    assert.match(coder.prompt, /\[本次返工要求\]\n修正空值边界/);
    assert.ok(coder.prompt.includes(reviewRejection));
    coder.complete('已修复并验证');
    await tick();
    const followup = children[start + 3];
    assert.match(followup.prompt, /\[返工结果\]\n已修复并验证/);
    followup.complete('[审查结论：通过]');
    await tick();
    assert.equal(children.length, start + 4);
    const automatic = autoMessages(scene.id);
    assert.deepEqual(automatic.map(({ roleId, reworkRound, status }) => [roleId, reworkRound, status]), [
      ['inspector', undefined, 'done'],
      ['coder', 1, 'done'],
      ['inspector', 1, 'done'],
    ]);
    assert.equal(automatic[1].parentMessageId, automatic[0].id);
    assert.equal(automatic[2].parentMessageId, automatic[1].id);
  });

  await t.test('two unsuccessful rework rounds end with an intervention notice', async () => {
    const scene = create();
    const start = children.length;
    await send(scene.id, '@常规审查 看看改动');
    for (let i = 0; i < 5; i += 1) {
      children[start + i].complete(i % 2 === 0 ? reviewRejection : '已修改');
      await tick();
    }
    assert.equal(children.length, start + 5);
    assert.deepEqual(autoMessages(scene.id).map(({ roleId, reworkRound }) => [roleId, reworkRound]), [
      ['coder', 1], ['inspector', 1], ['coder', 2], ['inspector', 2],
    ]);
    const notice = get(scene.id).messages.at(-1);
    assert.equal(notice.roleId, 'system');
    assert.match(notice.content, /2 轮自动返工上限.*请手动介入/);
  });

  await t.test('disabling dispatch drops pending rework and prevents an active fix from restarting the chain', async () => {
    const scene = create();
    const start = children.length;
    await send(scene.id, '@常规审查 看看改动');
    children[start].complete(`${reviewRejection}\n[返工] @IT检修：排查另外一处`);
    await tick();
    assert.equal(children.length, start + 2);
    invoke('scenes:update', { id: scene.id, autoDispatch: false });
    invoke('scenes:update', { id: scene.id, autoDispatch: true });
    children[start + 1].complete('已修改');
    await tick();
    assert.equal(children.length, start + 2);
    assert.deepEqual(autoMessages(scene.id).map(({ roleId }) => roleId), ['coder']);
  });

  await t.test('stopping a manual run cancels automatic rework waiting in the role queue', async () => {
    const scene = create();
    const start = children.length;
    const manual = await send(scene.id, '@主力开发 先执行');
    await send(scene.id, '@常规审查 看看改动');
    children[start + 1].complete(`${reviewRejection}\n[返工] @IT检修：排查另外一处`);
    await tick();
    assert.equal(children.length, start + 2);
    assert.equal(autoMessages(scene.id)[0].status, 'running');
    assert.equal(invoke('chat:stop', scene.id, manual.dispatchedMessageIds[0]), true);
    children[start].complete('退出');
    await tick();
    assert.equal(children.length, start + 2);
    assert.deepEqual(autoMessages(scene.id).map(({ roleId, status }) => [roleId, status]), [['coder', 'stopped']]);
  });

  await t.test('only the director receives the protocol and can dispatch, regardless of the default role', async () => {
    const defaultDirectorScene = create();
    assert.equal(defaultDirectorScene.defaultRoleId, 'director');
    const scene = create({ defaultRoleId: 'coder' });
    assert.equal(scene.defaultRoleId, 'coder');
    let start = children.length;
    await send(scene.id, '默认主控请回复');
    const coder = children[start];
    assert.ok(coder.isCodex);
    assert.doesNotMatch(coder.prompt, /导演自动派单协议/);
    coder.complete('[派单] @点子王：执行');
    await tick();
    assert.equal(children.length, start + 1);

    invoke('roles:save', { ...fakeDirector, systemPrompt: '旧版导演提示词' });
    invoke('scenes:update', { id: scene.id, autoDispatch: false });
    assert.equal(events.at(-1).scene.autoDispatch, false);
    start = children.length;
    await send(scene.id, '@总控导演 请安排');
    const disabledDirector = children[start];
    assert.match(disabledDirector.prompt, /本轮已关闭/);
    invoke('scenes:update', { id: scene.id, autoDispatch: true });
    disabledDirector.complete(assignment, { session: 'existing-session' });
    await tick();
    assert.equal(children.length, start + 1);

    start = children.length;
    await send(scene.id, '@总控导演 请安排');
    const resumedDirector = children[start];
    assert.ok(resumedDirector.args.includes('existing-session'));
    assert.match(resumedDirector.prompt, /本轮已开启/);
    assert.match(resumedDirector.prompt, /禁止派单给锁定角色/);
    resumedDirector.complete('这里无需派单。');
  });

  await t.test('runs up to three unique employees sequentially with task, context and durable provenance', async () => {
    const scene = create();
    const start = children.length;
    const attachment = { id: 'f1', kind: 'file', name: '输入.txt', path: path.join(dir, '输入.txt') };
    fs.writeFileSync(attachment.path, 'fixture');
    const request = await send(scene.id, '@总控导演 原始要求', { attachments: [attachment] });
    const [directorId] = request.dispatchedMessageIds;
    children[start].complete([
      '导演已拆解。',
      '',
      '[派单] @严苛审查：做最终审查',
      '[派单] @主力开发：完成第一项',
      '[派单] @点子王：想方案',
      '[派单] @生图策划：提供图稿提示词',
      '[派单] @大文豪：润色',
      '[派单] @主力开发：完成第二项',
    ].join('\n'));
    await tick();

    assert.equal(children.length, start + 2);
    assert.match(children[start + 1].prompt, /总控导演派单\]\n完成第一项\n完成第二项/);
    assert.match(children[start + 1].prompt, /用户原始要求\]\n@总控导演 原始要求/);
    assert.match(children[start + 1].prompt, /导演已拆解/);
    assert.ok(children[start + 1].prompt.includes(attachment.path));
    const stored = JSON.parse(fs.readFileSync(file, 'utf8')).scenes.find((entry) => entry.id === scene.id);
    assert.equal(typeof stored.messages.find((message) => message.id === directorId).dispatchHandledAt, 'number');
    assert.deepEqual(autoMessages(scene.id).map(({ roleId, origin, parentMessageId, dispatchDepth }) => [
      roleId, origin, parentMessageId, dispatchDepth,
    ]), [['coder', 'auto-dispatch', directorId, 1]]);
    assert.ok(get(scene.id).messages.some((message) => message.roleId === 'system' && message.content.includes('手动 @严苛审查')));

    children[start + 1].complete('[派单] @大文豪：这条二级派单不得触发');
    await tick();
    assert.equal(children.length, start + 3);
    assert.match(children[start + 2].prompt, /总控导演派单\]\n想方案/);
    children[start + 2].complete('方案完成');
    await tick();
    assert.equal(children.length, start + 4);
    children[start + 3].complete('图稿提示词完成');
    await tick();
    assert.deepEqual(autoMessages(scene.id).map((message) => message.roleId), ['coder', 'ideator', 'designer']);
    assert.equal(children.length, start + 4);

    const [completedJob] = autoMessages(scene.id);
    await send(scene.id, '', { retryDispatchMessageId: completedJob.id });
    assert.match(children[start + 4].prompt, /总控导演派单\]\n完成第一项\n完成第二项/);
    assert.ok(children[start + 4].prompt.includes(attachment.path));
    children[start + 4].complete('重试完成');
  });

  await t.test('rechecks a queued role lock and leaves manual reviewer mentions available', async () => {
    const scene = create();
    const start = children.length;
    await send(scene.id, '@总控导演 请安排');
    children[start].complete(`${assignment}\n[派单] @点子王：构思`);
    await tick();
    const ideator = DEFAULT_ROLES.find((role) => role.id === 'ideator');
    invoke('roles:save', { ...ideator, locked: true });
    children[start + 1].complete('完成');
    await tick();

    assert.equal(children.length, start + 2);
    assert.ok(get(scene.id).messages.some((message) => message.content.includes('手动 @点子王')));
    invoke('roles:save', ideator);

    await send(scene.id, '@严苛审查 请手动执行只读审查');
    const reviewer = children[start + 2];
    assert.ok(reviewer.args.includes('--sandbox'));
    assert.match(reviewer.prompt, /只用内置只读文件工具/);
    assert.match(reviewer.prompt, /不要调用终端命令/);
    assert.match(reviewer.prompt, /不要推测它的内容或风险/);
    assert.match(reviewer.prompt, /【防盲猜铁律】/);
    assert.doesNotMatch(reviewer.prompt, /默认输出工作区/);
    reviewer.complete('手动审查完成');
  });

  await t.test('rechecks the role lock just before spawning the CLI', async () => {
    const scene = create();
    const start = children.length;
    await send(scene.id, '@总控导演 请安排');
    children[start].complete(assignment);
    await Promise.resolve();
    const coder = DEFAULT_ROLES.find((role) => role.id === 'coder');
    invoke('roles:save', { ...coder, locked: true });
    try {
      await tick();
      assert.equal(children.length, start + 1);
      assert.equal(autoMessages(scene.id)[0].status, 'stopped');
      assert.match(autoMessages(scene.id)[0].content, /已锁定/);
    } finally {
      invoke('roles:save', coder);
    }
  });

  await t.test('a successful terminal event can confirm a streamed AGY answer', async () => {
    const scene = create();
    const start = children.length;
    await send(scene.id, '@总控导演 请安排');
    const director = children[start];
    director.output({ event: 'step_update', step_update: { step_type: 'agent_response', text: assignment } });
    director.output({ event: 'result', result: { status: 'DONE' } });
    director.emit('close', 0, null);
    await tick();
    assert.equal(children.length, start + 2);
    children[start + 1].complete('完成');
    await tick();
  });

  await t.test('stop all cancels queued work and blocks a running or still-starting director', async () => {
    const scene = create();
    let start = children.length;
    await send(scene.id, '@总控导演 开始');
    children[start].complete(`${assignment}\n[派单] @点子王：构思`);
    await tick();
    assert.equal(children.length, start + 2);
    assert.equal(invoke('chat:stop', scene.id), true);
    children[start + 1].complete('已取消状态下退出零');
    await tick();
    assert.equal(children.length, start + 2);
    assert.equal(autoMessages(scene.id)[0].status, 'stopped');

    start = children.length;
    await send(scene.id, '@总控导演 再次尝试');
    assert.equal(invoke('chat:stop', scene.id), true);
    children[start].complete(assignment);
    await tick();
    assert.equal(get(scene.id).messages.at(-1).status, 'stopped');
    assert.equal(children.length, start + 1);

    start = children.length;
    const sending = send(scene.id, '@总控导演 即刻停止');
    assert.equal(invoke('chat:stop', scene.id), true);
    await sending;
    await tick();
    assert.equal(children.length, start);
    assert.equal(get(scene.id).messages.at(-1).status, 'stopped');
  });

  await t.test('disabling the feature discards the pending queue', async () => {
    const scene = create();
    const start = children.length;
    await send(scene.id, '@总控导演 请安排');
    children[start].complete(`${assignment}\n[派单] @点子王：构思`);
    await tick();
    invoke('scenes:update', { id: scene.id, autoDispatch: false });
    invoke('scenes:update', { id: scene.id, autoDispatch: true });
    children[start + 1].complete('完成');
    await tick();
    assert.equal(children.length, start + 2);
  });

  await t.test('disabling automatic dispatch cancels jobs waiting on a role and preserves manual work', async () => {
    const scene = create();
    const start = children.length;
    await send(scene.id, '@主力开发 先执行');
    await send(scene.id, '@总控导演 请派单');
    children[start + 1].complete(assignment);
    await tick();
    await send(scene.id, '@主力开发 下一条手动任务');
    const disabledScene = invoke('scenes:update', { id: scene.id, autoDispatch: false });
    invoke('scenes:update', { id: scene.id, autoDispatch: true });
    assert.equal(disabledScene.messages.find((message) => message.origin === 'auto-dispatch').status, 'stopped');
    assert.equal(autoMessages(scene.id)[0].status, 'stopped');
    children[start].complete('完成');
    await tick();
    assert.equal(children.length, start + 3);
    assert.match(children[start + 2].prompt, /下一条手动任务$/);
    children[start + 2].complete('完成');
    await tick();
  });

  await t.test('manual and automatic work share a FIFO per scene and role, with fresh sessions', async () => {
    const scene = create({ defaultRoleId: 'coder' });
    const otherScene = create({ defaultRoleId: 'coder' });
    const start = children.length;
    const first = await send(scene.id, '第一条');
    const second = await send(scene.id, '第二条');
    const [firstId] = first.dispatchedMessageIds;
    const [secondId] = second.dispatchedMessageIds;
    await assert.rejects(send(scene.id, '旧任务重试', { overrideRoleIds: ['coder'], skipUserMessage: true }), /正在执行/);
    assert.equal(children.length, start + 1);
    assert.match(get(scene.id).messages.find(({ id }) => id === secondId).logs[0], /排队/);

    await send(otherScene.id, '别的场次也发给代码角色');
    children[start + 1].complete('另一场次完成');
    await send(scene.id, '@总控导演 请派单');
    children[start + 2].complete(assignment);
    await tick();
    assert.equal(children.length, start + 3);
    const [auto] = autoMessages(scene.id);
    await assert.rejects(send(scene.id, '', { retryDispatchMessageId: auto.id }), /正在执行/);

    children[start].complete('第一条完成', { session: 'thread-first' });
    await tick();
    assert.equal(children.length, start + 4);
    assert.ok(children[start + 3].args.includes('thread-first'));
    assert.match(children[start + 3].prompt, /第二条$/);
    children[start + 3].complete('第二条完成', { session: 'thread-second' });
    await tick();
    assert.equal(children.length, start + 5);
    assert.ok(children[start + 4].args.includes('thread-second'));
    assert.match(children[start + 4].prompt, /总控导演派单\]\n处理项目/);
    children[start + 4].complete('派单完成');
    await tick();

    const again = await send(scene.id, '第一条', { retryMessageId: firstId, skipUserMessage: true });
    assert.equal(get(scene.id).messages.find(({ id }) => id === again.dispatchedMessageIds[0]).parentMessageId, first.userMessage.id);
    children[start + 5].complete('第一次回复的重试');
    await tick();
  });

  await t.test('stop all clears the same-role queue; stopping one task waits for the child to close', async () => {
    const scene = create({ defaultRoleId: 'coder' });
    const start = children.length;
    const first = await send(scene.id, '执行中');
    await send(scene.id, '下一条');
    assert.equal(invoke('chat:stop', scene.id, first.dispatchedMessageIds[0]), true);
    await tick();
    assert.equal(children.length, start + 1);
    children[start].complete('退出');
    await tick();
    assert.equal(children.length, start + 2);
    await send(scene.id, '仍待执行');
    assert.equal(invoke('chat:stop', scene.id), true);
    children[start + 1].complete('退出');
    await tick();
    assert.equal(children.length, start + 2);
    assert.deepEqual(get(scene.id).messages.filter(({ roleId }) => roleId === 'coder').map(({ status }) => status),
      ['stopped', 'stopped', 'stopped']);
  });

  await t.test('Codex reconnection allows dispatch only after a successful final reply', async () => {
    invoke('roles:save', { ...fakeDirector, engine: 'codex', model: 'gpt-6.2-sol:high' });
    try {
      const scene = create();
      const start = children.length;
      const sendDirector = () => send(scene.id, '@总控导演 请安排');
      const first = await sendDirector();
      children[start].output({ type: 'error', message: 'Reconnecting... 1/5 (stream disconnected)' });
      children[start].complete(assignment);
      await tick();
      const directorReply = get(scene.id).messages.find(({ id }) => id === first.dispatchedMessageIds[0]);
      assert.equal(directorReply.status, 'done');
      assert.equal(directorReply.warning, undefined);
      assert.match(directorReply.logs.join('\n'), /\[重连\]/);
      assert.equal(children.length, start + 2);
      children[start + 1].complete('完成');
      await tick();

      for (const fail of [
        (child) => {
          child.output({ type: 'turn.failed', error: { message: '执行失败' } });
          child.complete(assignment);
        },
        (child) => {
          child.output({ type: 'item.completed', item: { type: 'agent_message', text: assignment, phase: 'commentary' } });
          child.output({ type: 'turn.completed' });
          child.emit('close', 0, null);
        },
        (child) => child.complete(assignment, { code: 1 }),
      ]) {
        const childIndex = children.length;
        await sendDirector();
        fail(children[childIndex]);
        await tick();
        assert.equal(children.length, childIndex + 1);
        assert.equal(get(scene.id).messages.at(-1).status, 'error');
      }
    } finally {
      invoke('roles:save', fakeDirector);
    }
  });

  await t.test('startup retries are bounded, cancelable, and never replay a reply or tool action', async () => {
    const scene = create();
    const waits = fixture.retryWaits;
    const start = children.length;
    const first = await send(scene.id, '@总控导演 开始');
    const [messageId] = first.dispatchedMessageIds;
    const fail = (child, error) => {
      child.output({ event: 'error', error });
      child.emit('close', 1, null);
    };
    fail(children[start], 'Eligibility check failed: EOF');
    await tick();
    const [firstWait] = waits;
    assert.equal(firstWait.delay, 1500);
    assert.equal(children.length, start + 1);
    assert.equal(get(scene.id).messages.at(-1).status, 'running');
    firstWait.resume();
    await tick();
    fail(children[start + 1], 'invalid model selection');
    await tick();
    assert.equal(waits[1].delay, 2000);
    waits[1].resume();
    await tick();
    fail(children[start + 2], 'Eligibility check failed: EOF');
    await tick();
    assert.equal(waits.length, 2);
    assert.equal(children.length, start + 3);
    assert.equal(get(scene.id).messages.find(({ id }) => id === messageId).status, 'error');

    const coder = await send(scene.id, '@主力开发 再试一次');
    const [coderId] = coder.dispatchedMessageIds;
    const coderChild = children[start + 3];
    coderChild.stderr.write('workspace routing discovery failed');
    coderChild.emit('close', 1, null);
    await tick();
    assert.equal(waits.length, 3);
    assert.equal(invoke('chat:stop', scene.id, coderId), true);
    assert.equal(waits[2].signal.aborted, true);
    await tick();
    assert.equal(children.length, start + 4);
    assert.equal(get(scene.id).messages.at(-1).status, 'stopped');

    for (const partial of [
      { step_type: 'agent_response', text: '已经有正文' },
      { step_type: 'tool', tool_name: 'terminal' },
    ]) {
      await send(scene.id, '@总控导演 已开始执行');
      const child = children.at(-1);
      child.output({ event: 'step_update', step_update: partial });
      fail(child, 'Eligibility check failed: EOF');
      await tick();
      assert.equal(waits.length, 3);
      assert.equal(get(scene.id).messages.at(-1).status, 'error');
    }

    invoke('roles:save', { ...fakeDirector, model: 'unknown-custom-model' });
    try {
      await send(scene.id, '@总控导演 未知模型');
      fail(children.at(-1), 'invalid model selection');
      await tick();
      assert.equal(waits.length, 3);
    } finally {
      invoke('roles:save', fakeDirector);
    }

    const recovery = children.length;
    const request = await send(scene.id, '@总控导演 可恢复的启动故障');
    children[recovery].output({ event: 'result', result: { status: 'FAILED', response: 'Eligibility check failed: EOF' } });
    children[recovery].emit('close', 1, null);
    await tick();
    assert.equal(waits.length, 4);
    await send(scene.id, '@总控导演 后续消息');
    assert.equal(children.length, recovery + 1);
    waits[3].resume();
    await tick();
    children[recovery + 1].complete('恢复后的完整回复', { session: 'agy-recovered' });
    await tick();
    const recovered = get(scene.id).messages.find(({ id }) => id === request.dispatchedMessageIds[0]);
    assert.equal(recovered.status, 'done');
    assert.equal(recovered.content, '恢复后的完整回复');
    assert.ok(children[recovery + 2].args.includes('agy-recovered'));
    children[recovery + 2].complete('后续任务完成');
    await tick();
  });

  await t.test('AGY auth failures persist a login action and opening Terminal runs no login command', async () => {
    const scene = create();
    const retryCount = fixture.retryWaits.length;
    for (const reason of ['authentication required', 'authentication timed out']) {
      const start = children.length;
      const request = await send(scene.id, '@总控导演 请安排');
      const child = children[start];
      child.stderr.write(reason);
      child.emit('close', 1, null);
      await tick();
      const [id] = request.dispatchedMessageIds;
      const message = get(scene.id).messages.find((entry) => entry.id === id);
      assert.equal(message.status, 'error');
      assert.equal(message.requiresAgyLogin, true);
      assert.match(message.content, /AGY 需要重新登录/);
      assert.match(message.content, /网页登录 AGY/);
      assert.equal(events.find((event) => event.type === 'status' && event.messageId === id).requiresAgyLogin, true);
      assert.equal(fixture.retryWaits.length, retryCount);
    }
    assert.equal(await invoke('workspace:terminal', dir), true);
    assert.deepEqual(fixture.terminalCalls, [['-a', 'Terminal', dir]]);
  });

  await t.test('failed, partial, non-final, fenced and indented output never launches a worker', async () => {
    const scene = create();
    const replies = [
      (director) => director.complete(assignment, { code: 1 }),
      (director) => director.complete(assignment, { status: 'FAILED' }),
      (director) => {
        director.output({ event: 'step_update', step_update: { step_type: 'tool', state: 'FAILED' } });
        director.complete(assignment);
      },
      (director) => {
        director.output({ event: 'step_update', step_update: { step_type: 'agent_response', text: assignment } });
        director.emit('close', 0, null);
      },
      (director) => director.complete(`~~~text\n${assignment}\n~~~`),
      (director) => director.complete(`    ${assignment}`),
    ];
    for (const reply of replies) {
      const start = children.length;
      await send(scene.id, '@总控导演 请安排');
      reply(children[start]);
      await tick();
      assert.equal(children.length, start + 1);
      assert.equal(get(scene.id).messages.at(-1).dispatchHandledAt, undefined);
    }
  });

  await t.test('avatar IPC imports raster images and switches built-in avatars in one save', async () => {
    const { pickAvatar, requestAvatar } = fixture;
    assert.equal(await invoke('roles:import-avatar'), null);
    const invalid = path.join(dir, 'not-a-png.png');
    fs.writeFileSync(invalid, '<svg></svg>');
    pickAvatar(invalid);
    await assert.rejects(invoke('roles:import-avatar'), /PNG 或 JPEG/);

    pickAvatar(path.join(__dirname, '../public/avatars/ideator.png'));
    const avatarPath = await invoke('roles:import-avatar');
    assert.match(avatarPath, /^bochira-avatar:\/\/local\/[a-f0-9-]+\.png$/);
    const response = await requestAvatar(avatarPath);
    assert.equal(response.headers.get('Content-Type'), 'image/png');
    assert.deepEqual(
      Buffer.from(await response.arrayBuffer()),
      fs.readFileSync(path.join(__dirname, '../public/avatars/ideator.png')),
    );
    const avatarDir = path.join(dir, 'custom-avatars');
    assert.equal(fs.readdirSync(avatarDir).length, 1);
    assert.equal((await requestAvatar(avatarPath + '?path=' + invalid)).status, 404);
    assert.equal((await requestAvatar('bochira-avatar://local/../not-a-png.png')).status, 404);
    const symlink = '00000000-0000-0000-0000-000000000000.png';
    fs.symlinkSync(path.join(__dirname, '../public/avatars/ideator.png'), path.join(avatarDir, symlink));
    assert.equal((await requestAvatar('bochira-avatar://local/' + symlink)).status, 404);

    invoke('roles:save', { ...fakeDirector, avatarPath });
    assert.throws(() => invoke('roles:set-avatar-set', '__proto__'), /未知头像套系/);
    const retro = invoke('roles:set-avatar-set', 'c2');
    assert.equal(retro.find((r) => r.id === 'director').avatarPath, avatarPath);
    assert.equal(retro.find((r) => r.id === 'ideator').avatarPath, '/avatars/retro/ideator.png');
    assert.equal(retro.find((r) => r.id === 'inspector').avatarPath, '/avatars/retro/inspector.png');
    assert.equal(retro.find((r) => r.id === 'debugger').avatarPath, '/avatars/retro/debugger.png');
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).roles, retro);
    assert.equal(invoke('roles:set-avatar-set', 'c3').find((r) => r.id === 'ideator').avatarPath, '/avatars/ideator.png');
  });

  await t.test('codex exec separates -i image flags from positional prompt with --', async () => {
    const imgPath = path.join(dir, 'sample.png');
    fs.writeFileSync(imgPath, fs.readFileSync(path.join(__dirname, '../public/avatars/ideator.png')));
    const scene = create({ title: '新对话' });
    const before = children.length;
    await send(scene.id, '@生图策划 请参考这张图给厨房分镜', {
      attachments: [{ id: 'img-1', kind: 'image', name: 'sample.png', path: imgPath }],
    });
    await tick();
    const child = children[before];
    assert.ok(child && child.isCodex);
    const dashDashIndex = child.args.indexOf('--');
    const imageFlagIndex = child.args.indexOf('-i');
    assert.ok(imageFlagIndex > -1 && dashDashIndex > imageFlagIndex, `expected -- after -i: ${JSON.stringify(child.args)}`);
    assert.equal(child.args[dashDashIndex + 1], child.prompt);
    child.complete('分镜方案已生成', { session: 'codex-thread-1' });
    await tick();
    assert.equal(get(scene.id).title, '参考这张图给厨房分镜');
  });

  await t.test('Telegram IPC sends one report after the director, queued review, fix, and follow-up finish', async () => {
    const scene = create({ defaultRoleId: 'coder' });
    const outgoing = [];
    let deliverUpdate;
    let pollSignal;
    fixture.mockNetFetch(async (url, options) => {
      const method = new URL(url).pathname.split('/').at(-1);
      const response = (result) => Response.json({ ok: true, result });
      if (method === 'getMe') return response({ username: 'studio_test_bot' });
      if (method === 'sendMessage') {
        outgoing.push(JSON.parse(options.body).text);
        return response({});
      }
      assert.equal(method, 'getUpdates');
      return new Promise((resolve, reject) => {
        pollSignal = options.signal;
        const abort = () => reject(options.signal.reason);
        options.signal.addEventListener('abort', abort, { once: true });
        deliverUpdate = (update) => {
          options.signal.removeEventListener('abort', abort);
          resolve(response([update]));
        };
      });
    });
    const status = await invoke('telegram:save-config', {
      enabled: true, botToken: '12345:fake-ipc-token', activeSceneId: scene.id,
    });
    assert.equal(status.connected, true);
    const start = children.length;
    const chat = { id: 42, type: 'private' };
    deliverUpdate({ update_id: 1, message: { chat, text: '未配对时发出的指令' } });
    await tick();
    assert.equal(children.length, start);
    assert.equal(invoke('telegram:get-status').allowedChatId, undefined);
    const { pairingCode } = await invoke('telegram:save-config', { generatePairingCode: true });
    deliverUpdate({ update_id: 2, message: { chat, text: `/pair ${pairingCode}` } });
    await tick();
    assert.equal(children.length, start);
    assert.equal(invoke('telegram:get-status').allowedChatId, '42');
    deliverUpdate({ update_id: 3, message: { chat, text: '从手机发出的指令' } });
    await tick();
    assert.equal(get(scene.id).messages.at(-1).roleId, 'director');
    assert.ok(events.some((event) => event.type === 'message-created' && event.message.content === '从手机发出的指令'));
    assert.equal(outgoing.length, 2);

    children[start].complete('[派单] @常规审查：复核改动');
    await tick();
    assert.equal(outgoing.length, 2);
    children[start + 1].complete(reviewRejection);
    await tick();
    assert.equal(outgoing.length, 2);
    children[start + 2].complete('已修复空值边界。');
    await tick();
    assert.equal(outgoing.length, 2);
    children[start + 3].complete('[审查结论：通过]');
    await tick();
    assert.equal(outgoing.length, 3);
    assert.match(outgoing.at(-1), /^✅「Test scene」已完成/);
    assert.match(outgoing.at(-1), /已修复空值边界/);
    assert.match(outgoing.at(-1), /审查结论：通过/);
    assert.equal(invoke('telegram:get-status').allowedChatId, '42');
    await invoke('telegram:save-config', { enabled: false });
    assert.equal(pollSignal.aborted, true);
  });
});
