const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setImmediate: tick } = require('node:timers/promises');
const { test } = require('node:test');
const { StudioStore } = require('../dist-electron/electron/store');
const { TelegramBridge } = require('../dist-electron/electron/telegram');

const token = '12345:fake-test-token';

function fixture(t, registerCommands = () => Response.json({ ok: true, result: true })) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bochira-telegram-test-'));
  const store = new StudioStore(dir);
  store.setTelegramConfig({ enabled: true, botToken: token });
  const sent = [];
  const registrations = [];
  const edited = [];
  const answers = [];
  const polls = [];
  const dispatched = [];
  const stopped = [];
  const created = [];
  const requestedPhotos = [];
  const busy = new Set();
  const photoBytes = Buffer.from('fake JPEG bytes');
  const ok = (result) => Response.json({ ok: true, result });
  let updateId = 0;
  const bridge = new TelegramBridge({
    store,
    fetchImpl: async (url, options) => {
      const method = new URL(url).pathname.split('/').at(-1);
      const body = options.body ? JSON.parse(options.body) : {};
      if (method === 'getMe') return ok({ username: 'studio_test_bot' });
      if (method === 'setMyCommands') {
        registrations.push(body.commands);
        return registerCommands();
      }
      if (method === 'getUpdates') {
        assert.equal(body.timeout, 25);
        assert.deepEqual(body.allowed_updates, ['message', 'callback_query']);
        return new Promise((resolve, reject) => {
          const { signal } = options;
          const abort = () => reject(signal.reason);
          signal.addEventListener('abort', abort, { once: true });
          polls.push({
            body, signal,
            respond(updates) {
              signal.removeEventListener('abort', abort);
              resolve(ok(updates));
            },
          });
        });
      }
      if (method === 'sendMessage') {
        sent.push(body);
        return ok({});
      }
      if (method === 'editMessageText') {
        edited.push(body);
        return ok({});
      }
      if (method === 'answerCallbackQuery') {
        answers.push(body);
        return ok(true);
      }
      if (method === 'getFile') {
        requestedPhotos.push(body.file_id);
        return ok({ file_path: 'photos/test.jpg' });
      }
      assert.equal(method, 'test.jpg');
      return new Response(photoBytes);
    },
    sendChatMessage: (payload) => {
      dispatched.push(payload);
      assert.match(sent.at(-1).text, /已收到/);
      const userMessage = {
        id: `user-${dispatched.length}`,
        roleId: 'user',
        content: payload.content,
        logs: [], status: 'done', timestamp: Date.now(),
      };
      store.appendMessage(payload.sceneId, userMessage);
      busy.add(payload.sceneId);
      return { userMessage, dispatchedMessageIds: [] };
    },
    isSceneIdle: (sceneId) => !busy.has(sceneId),
    onSceneCreated: (scene) => created.push(scene),
    stopScene: (sceneId) => {
      stopped.push(sceneId);
      return busy.delete(sceneId);
    },
  });
  t.after(() => {
    bridge.stop();
    store.flush();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  async function receiveUpdate(update) {
    const poll = polls.at(-1);
    assert.ok(poll);
    poll.respond([{ update_id: ++updateId, ...update }]);
    for (let i = 0; i < 100 && polls.at(-1) === poll; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.notEqual(polls.at(-1), poll, 'the next poll begins after handling the update');
    assert.equal(polls.at(-1).body.offset, updateId + 1);
  }

  function receive(message, chat = { id: 101, type: 'private' }) {
    return receiveUpdate({ message: { chat, ...message } });
  }

  async function click(button, message = { chat: { id: 101, type: 'private' }, message_id: 42 }) {
    assert.ok(button);
    const id = `callback-${updateId + 1}`;
    await receiveUpdate({ callback_query: { id, data: button.callback_data, message } });
    return id;
  }

  async function pair() {
    const { pairingCode } = await bridge.saveConfig({ generatePairingCode: true });
    await receive({ text: `/pair ${pairingCode}` });
    assert.equal(bridge.getStatus().allowedChatId, '101');
  }

  return {
    bridge, store, dir, sent, registrations, edited, answers, polls, receive, click,
    pair, busy, dispatched, stopped, created, requestedPhotos, photoBytes,
  };
}

test('Telegram registers native commands without waiting for registration to finish', async (t) => {
  const { promise, reject } = Promise.withResolvers();
  const { bridge, registrations, polls, pair } = fixture(t, () => promise);
  await bridge.start();
  assert.equal(bridge.getStatus().connected, true);
  assert.equal(polls.length, 1);
  assert.deepEqual(registrations, [[
    { command: 'new', description: '新建对话' },
    { command: 'scenes', description: '切换场次（分页列表）' },
    { command: 'projects', description: '查看项目组' },
    { command: 'status', description: '查看当前进度' },
    { command: 'stop', description: '全部喊卡' },
    { command: 'menu', description: '打开快捷导航按钮' },
    { command: 'help', description: '使用帮助' },
  ]]);
  reject(new Error(`Registration failed for ${token}`));
  await pair();
  assert.equal(bridge.getStatus().lastError, undefined);
});

test('Telegram navigation buttons run commands only in the paired private chat', async (t) => {
  const { bridge, store, sent, edited, answers, receive, click, pair, busy, created, stopped } = fixture(t);
  store.createProject({ name: '导航测试项目' });
  await bridge.start();
  await receive({ text: '/menu' });
  assert.match(sent.at(-1).text, /配对码/);
  const panel = sent.at(-1).reply_markup;
  const [newScene, scenes, projects, status, stop] = panel.inline_keyboard.flat();
  await click(newScene);
  assert.equal(created.length, 0);
  assert.equal(answers.length, 0);

  await pair();
  assert.deepEqual(sent.at(-1).reply_markup, panel);
  for (const command of ['/start', '/help', '/menu']) {
    await receive({ text: command });
    assert.deepEqual(sent.at(-1).reply_markup, panel);
  }
  const beforeRejected = sent.length;
  const stranger = { chat: { id: 202, type: 'private' }, message_id: 42 };
  for (const button of [newScene, scenes, status, stop]) await click(button, stranger);
  await click(newScene, null);
  assert.equal(sent.length, beforeRejected);
  assert.equal(answers.length + edited.length + created.length + stopped.length, 0);

  const newCallbackId = await click(newScene);
  assert.deepEqual(answers.at(-1), { callback_query_id: newCallbackId });
  assert.equal(created.length, 1);
  const [scene] = created;
  assert.equal(bridge.getStatus().activeSceneId, scene.id);
  assert.match(sent.at(-1).text, /已新建/);
  await click(scenes);
  assert.match(sent.at(-1).text, /第 1\/1 页/);
  await click(projects);
  assert.match(sent.at(-1).text, /导航测试项目/);
  await click(status);
  assert.match(sent.at(-1).text, /当前场次「新对话」/);
  assert.match(sent.at(-1).text, /@总控导演/);
  busy.add(scene.id);
  await click(stop);
  assert.deepEqual(stopped, [scene.id]);
  assert.match(sent.at(-1).text, /已停止/);
  assert.equal(answers.length, 5);
});

test('Telegram pages 25 scenes by activity and edits the same message on page changes and selection', async (t) => {
  const { bridge, store, sent, edited, answers, receive, click, pair } = fixture(t);
  const project = store.createProject({ name: '分页项目' });
  const baseTime = Date.now();
  let index = 1;
  const clock = t.mock.method(Date, 'now', () => baseTime + index * 1000);
  const scenes = [];
  try {
    const [initialScene] = store.listScenes();
    scenes.push(store.updateScene({ id: initialScene.id, title: '场次 01', projectId: project.id, pinned: true }));
    for (index = 2; index <= 25; index += 1) {
      scenes.push(store.createScene({ title: `场次 ${String(index).padStart(2, '0')}`, projectId: project.id }));
    }
  } finally {
    clock.mock.restore();
  }
  await bridge.start();
  await pair();
  await receive({ text: '/scenes' });
  const sentCount = sent.length;
  const first = sent.at(-1);
  const pageRows = (page) => page.text.split('\n').filter((line) => /^\d+\. /.test(line));
  const keyboard = (page) => page.reply_markup.inline_keyboard;
  const navigation = (page) => keyboard(page).at(-1);
  const titles = (start, end) => scenes.slice(start, end).reverse().map(({ title }, i) => `${i + 1}. ${title} · 分页项目`);
  assert.match(first.text, /^当前场次：「场次 25」\n第 1\/3 页/);
  assert.deepEqual(pageRows(first), titles(15, 25).map((line, i) => i === 0 ? `${line} ⭐ 当前` : line));
  assert.deepEqual(navigation(first).map(({ text }) => text), ['第 1/3 页', '下一页 ➡️']);

  const next = navigation(first).at(-1);
  await click(next, { chat: { id: 202, type: 'private' }, message_id: 42 });
  assert.equal(edited.length + answers.length, 0);
  const nextCallbackId = await click(next);
  const second = edited.at(-1);
  assert.deepEqual(answers.at(-1), { callback_query_id: nextCallbackId });
  assert.equal(second.message_id, 42);
  assert.equal(second.chat_id, '101');
  assert.match(second.text, /第 2\/3 页/);
  assert.deepEqual(pageRows(second), titles(5, 15));
  assert.deepEqual(navigation(second).map(({ text }) => text), ['⬅️ 上一页', '第 2/3 页', '下一页 ➡️']);

  await click(navigation(second).at(-1));
  const third = edited.at(-1);
  assert.match(third.text, /第 3\/3 页/);
  assert.deepEqual(pageRows(third), titles(0, 5));
  assert.deepEqual(navigation(third).map(({ text }) => text), ['⬅️ 上一页', '第 3/3 页']);
  await click(navigation(third)[0]);
  assert.deepEqual(edited.at(-1), second);
  await click(navigation(second)[1]);
  assert.equal(edited.length, 3);
  assert.equal(answers.length, 4);

  for (const page of [first, second, third]) {
    const selections = keyboard(page).slice(0, -1).flat();
    assert.equal(selections.length, pageRows(page).length);
    assert.ok(keyboard(page).flat().every(({ callback_data }) => Buffer.byteLength(callback_data) <= 64));
  }
  const selected = scenes[14];
  const select = keyboard(second)[0][0];
  await click(select, { chat: { id: 202, type: 'private' }, message_id: 42 });
  assert.equal(store.getTelegramConfig().activeSceneId, undefined);
  assert.equal(edited.length, 3);
  assert.equal(answers.length, 4);
  // Updating another scene changes the numbering on page two while the old keyboard is visible.
  const later = t.mock.method(Date, 'now', () => baseTime + 26_000);
  try {
    store.updateScene({ id: scenes[13].id, title: '场次 14' });
  } finally {
    later.mock.restore();
  }
  const selectCallbackId = await click(select);
  assert.equal(store.getTelegramConfig().activeSceneId, selected.id);
  assert.deepEqual(answers.at(-1), { callback_query_id: selectCallbackId, text: '已切换到：场次 15' });
  assert.equal(edited.at(-1).message_id, 42);
  assert.match(edited.at(-1).text, /^当前场次：「场次 15」\n第 2\/3 页/);
  assert.match(edited.at(-1).text, /2\. 场次 15 · 分页项目 ⭐ 当前/);
  assert.equal(sent.length, sentCount);
});

test('Telegram requires a live one-time code before authorizing commands or dispatch', async (t) => {
  const { bridge, store, dir, sent, polls, receive, dispatched, created, stopped, requestedPhotos } = fixture(t);
  await assert.rejects(bridge.saveConfig({ generatePairingCode: true }), /尚未配对/);
  await bridge.start();
  assert.equal(bridge.getStatus().botUsername, 'studio_test_bot');
  assert.equal(bridge.getStatus().connected, true);

  const stranger = { id: 202, type: 'private' };
  await receive({ text: '/start' }, stranger);
  assert.match(sent.at(-1).text, /桌面设置里生成配对码/);
  await receive({ text: '/new' }, stranger);
  await receive({ text: '/status' }, stranger);
  await receive({ text: '/stop' }, stranger);
  await receive({ text: '陌生人尝试派活' }, stranger);
  await receive({ photo: [{ file_id: 'photo', width: 1, height: 1 }] }, stranger);
  assert.equal(sent.length, 1);
  assert.equal(bridge.getStatus().allowedChatId, undefined);
  assert.equal(dispatched.length + created.length + stopped.length + requestedPhotos.length, 0);

  const { pairingCode: superseded } = await bridge.saveConfig({ generatePairingCode: true });
  const { pairingCode: expired } = await bridge.saveConfig({ generatePairingCode: true });
  await receive({ text: `/pair ${superseded}` }, stranger);
  assert.match(sent.at(-1).text, /配对码无效或已过期/);
  const afterExpiry = Date.now() + 301_000;
  const clock = t.mock.method(Date, 'now', () => afterExpiry);
  try {
    await receive({ text: `/pair ${expired}` }, stranger);
    assert.match(sent.at(-1).text, /配对码无效或已过期/);
    assert.equal(bridge.getStatus().pairingCode, undefined);
  } finally {
    clock.mock.restore();
  }

  const { pairingCode } = await bridge.saveConfig({ generatePairingCode: true });
  assert.match(pairingCode, /^[0-9a-f]{16}$/);
  assert.ok(!fs.readFileSync(path.join(dir, 'bochira-studio-data.json'), 'utf8').includes(pairingCode));
  const beforeInvalidTarget = sent.length;
  await receive({ text: `/pair ${pairingCode}` }, { id: -100, type: 'group' });
  await receive({ text: `/pair@another_bot ${pairingCode}` }, stranger);
  assert.equal(sent.length, beforeInvalidTarget);
  assert.equal(bridge.getStatus().allowedChatId, undefined);

  await receive({ text: `/pair ${pairingCode}`, from: { username: 'owner', first_name: 'Owner' } });
  assert.equal(bridge.getStatus().boundUserLabel, '@owner');
  assert.equal(bridge.getStatus().pairingCode, undefined);
  assert.match(sent.at(-1).text, /已绑定为你的专属/);
  assert.ok(sent.every(({ text }) => !text.includes(pairingCode)));
  assert.equal(new StudioStore(dir).getTelegramConfig().pairedChatId, '101');
  assert.equal(store.getPreferences().telegram.botToken, undefined);
  store.updatePreferences({ defaultWorkspacePath: dir });
  store.setSkin('standard');
  assert.equal(new StudioStore(dir).getTelegramConfig().botToken, token);
  assert.equal(Object.hasOwn(bridge.getStatus(), 'botToken'), false);

  const afterBinding = sent.length;
  await receive({ text: '陌生人尝试派活' }, stranger);
  assert.equal(sent.length, afterBinding);
  assert.equal(dispatched.length, 0);
  await assert.rejects(bridge.saveConfig({ generatePairingCode: true }), /尚未配对/);
  const oldPoll = polls.at(-1);
  assert.equal((await bridge.saveConfig({ clearBinding: true })).allowedChatId, undefined);
  assert.equal(oldPoll.signal.aborted, true);
  assert.equal(polls.at(-1).body.offset, oldPoll.body.offset);
  await receive({ text: `/pair ${pairingCode}` }, stranger);
  assert.equal(bridge.getStatus().allowedChatId, undefined);
  assert.match(sent.at(-1).text, /配对码无效或已过期/);
  bridge.stop();
  assert.equal(polls.at(-1).signal.aborted, true);
});

test('Telegram discards legacy automatic bindings while retaining the Bot token and scene', async (t) => {
  const { store, dir } = fixture(t);
  const file = path.join(dir, 'bochira-studio-data.json');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const activeSceneId = store.listScenes()[0].id;
  Object.assign(data.preferences.telegram, { allowedChatId: '101', boundUserLabel: '@old', activeSceneId });
  fs.writeFileSync(file, JSON.stringify(data));

  const reopened = new StudioStore(dir);
  assert.deepEqual(reopened.getTelegramConfig(), { enabled: true, botToken: token, activeSceneId });
});

test('Telegram invalidates pairing codes on restart and requires pairing after changing the Bot token', async (t) => {
  const { bridge, receive, sent, pair, dispatched } = fixture(t);
  await bridge.start();
  const { pairingCode } = await bridge.saveConfig({ generatePairingCode: true });
  bridge.stop();
  await bridge.start();
  await receive({ text: `/pair ${pairingCode}` });
  assert.match(sent.at(-1).text, /配对码无效或已过期/);
  await pair();
  const next = await bridge.saveConfig({ botToken: '12345:another-fake-token' });
  assert.equal(next.allowedChatId, undefined);
  await receive({ text: '旧账号发来的任务' });
  assert.equal(dispatched.length, 0);
});

test('Telegram saves the largest photo, dispatches, and reports only the anchored conversation after idle', async (t) => {
  const { bridge, store, dir, sent, receive, pair, busy, dispatched, requestedPhotos, photoBytes } = fixture(t);
  await bridge.start();
  await pair();
  await receive({ caption: '核对图片', photo: [
    { file_id: 'small', width: 10, height: 10 },
    { file_id: 'large', width: 80, height: 40 },
  ] });

  const [payload] = dispatched;
  const { sceneId, content, attachments: [attachment] } = payload;
  assert.equal(content, '核对图片');
  assert.deepEqual(requestedPhotos, ['large']);
  assert.equal(path.dirname(attachment.path), path.join(dir, 'attachments', sceneId));
  assert.equal(attachment.kind, 'image');
  assert.deepEqual(fs.readFileSync(attachment.path), photoBytes);

  const addMessage = (id, roleId, content, parentMessageId) => store.appendMessage(sceneId, {
    id, roleId, content, parentMessageId, logs: [], status: 'done', timestamp: Date.now(),
  });
  const longReply = '📌'.repeat(1900) + '长回复结束';
  addMessage('director-reply', 'director', '请核对图片。', 'user-1');
  addMessage('empty', 'coder', '   ', 'director-reply');
  addMessage('desktop-user', 'user', '桌面指令');
  addMessage('desktop-reply', 'director', '桌面指令的回复', 'desktop-user');
  addMessage('review', 'inspector', '复核结果', 'director-reply');
  addMessage('rework', 'coder', longReply, 'review');

  const receiptCount = sent.length;
  await bridge.notifySceneIdle(sceneId);
  assert.equal(sent.length, receiptCount);
  busy.delete(sceneId);
  await Promise.all([bridge.notifySceneIdle(sceneId), bridge.notifySceneIdle(sceneId)]);
  const chunks = sent.slice(receiptCount);
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every(({ chat_id, text }) => chat_id === '101' && text.length <= 3800 && text.isWellFormed()));
  const report = chunks.map(({ text }) => text).join('');
  assert.match(report, /^✅「.+」已完成/);
  assert.match(report, /请核对图片/);
  assert.match(report, /复核结果/);
  assert.ok(report.includes(longReply));
  assert.equal(report.split('@主力开发').length, 2);
  assert.doesNotMatch(report, /桌面指令/);
  await bridge.notifySceneIdle(sceneId);
  assert.equal(sent.length, receiptCount + chunks.length);
});

test('Telegram project commands create, switch, monitor, and stop scenes', async (t) => {
  const { bridge, store, dir, sent, receive, pair, created, stopped, dispatched } = fixture(t);
  const project = store.createProject({ name: '项目 甲', workspacePath: dir });
  const other = store.createProject({ name: '项目 乙' });
  await bridge.start();
  await pair();
  await receive({ text: '/new 项目 甲' });
  const [scene] = created;
  assert.equal(scene.title, '新对话');
  assert.equal(scene.projectId, project.id);
  assert.equal(scene.workspacePath, dir);
  assert.equal(scene.autoDispatch, true);
  assert.equal(scene.defaultRoleId, 'director');
  assert.equal(bridge.getStatus().activeSceneId, scene.id);
  await receive({ text: '/projects' });
  assert.match(sent.at(-1).text, /项目 甲/);
  assert.match(sent.at(-1).text, /项目 乙/);
  assert.match(sent.at(-1).text, /当前场次：.*新对话/);

  const number = store.listProjects().findIndex(({ id }) => id === other.id) + 1;
  await receive({ text: `/use ${number}` });
  assert.equal(created[1].projectId, other.id);
  await receive({ text: '/use 项目 甲' });
  assert.equal(bridge.getStatus().activeSceneId, scene.id);
  assert.equal(created.length, 2);

  await receive({ text: '执行任务' });
  assert.equal(dispatched[0].sceneId, scene.id);
  store.appendMessage(scene.id, {
    id: 'running', roleId: 'director', content: '', logs: ['[排队] 等待'], status: 'running',
    parentMessageId: 'user-1', timestamp: Date.now(),
  });
  await receive({ text: '/status' });
  assert.match(sent.at(-1).text, /@总控导演 · 排队等待中 12%/);
  await receive({ text: '/stop' });
  assert.deepEqual(stopped, [scene.id]);
  assert.match(sent.at(-1).text, /已停止/);
  await bridge.notifySceneIdle(scene.id);
  assert.doesNotMatch(sent.at(-1).text, /已完成/);

  await receive({ text: '/new 不存在的项目' });
  assert.equal(created[2].projectId, undefined);
  assert.match(sent.at(-1).text, /未分类场次/);
});

test('Telegram does not expose fetch errors that contain the Bot token', async (t) => {
  const { store } = fixture(t);
  const bridge = new TelegramBridge({
    store,
    fetchImpl: async (url) => { throw new Error(`request failed: ${url}`); },
    isSceneIdle: () => true,
    onSceneCreated: () => assert.fail('unexpected scene'),
    sendChatMessage: () => assert.fail('unexpected dispatch'),
    stopScene: () => assert.fail('unexpected stop'),
  });
  t.after(() => bridge.stop());
  await bridge.start();
  assert.equal(bridge.getStatus().connected, false);
  assert.match(bridge.getStatus().lastError, /无法连接/);
  assert.ok(!JSON.stringify(bridge.getStatus()).includes(token));
  bridge.stop();
  await tick();
});
