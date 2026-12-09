const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { parseDispatchLines, parseReviewVerdict, planDispatch } = require('../dist-electron/electron/dispatch');
const { StudioStore } = require('../dist-electron/electron/store');
const { DEFAULT_ROLES } = require('../dist-electron/shared/types');

test('only parses contiguous top-level dispatch lines at the end', () => {
  const tail = '[派单] @主力开发：实现功能\r\n[派单] @点子王: 提供方案';
  const expected = [
    { handle: '主力开发', task: '实现功能' },
    { handle: '点子王', task: '提供方案' },
  ];
  assert.deepEqual(parseDispatchLines(`正文 @严苛审查\n\n${tail}\n\n`), expected);
  assert.deepEqual(parseDispatchLines(`示例\n\n~~~~text\n${tail}\n~~~~\n\n${tail}`), expected);
  assert.deepEqual(parseDispatchLines(`正文\n\n[派单] @主力开发：早期示例\n\n${tail}`), expected);

  for (const reply of [
    '请 @主力开发 实现功能',
    '[派单] @主力开发：示例\n\n还有后续正文',
    '[派单] @主力开发：示例\n\n[链接]: https://example.com',
    '````text\n```\n[派单] @主力开发：围栏仍未关闭',
    '~~~text\n[派单] @主力开发：围栏内\n~~~',
    '    [派单] @主力开发：缩进代码',
    '\t[派单] @主力开发：制表符缩进代码',
    '> 这是一段引用\n[派单] @主力开发：延续引用内容',
    '- 列表示例\n  [派单] @主力开发：列表内',
    '<!--\n[派单] @主力开发：注释内',
    '[派单] @主力开发：   ',
  ]) {
    assert.deepEqual(parseDispatchLines(reply), [], reply);
  }
});

test('plans at most three unique employees and treats mentions in tasks as text', () => {
  const roles = DEFAULT_ROLES.map((role) => role.id === 'reviewer' ? { ...role, locked: false } : role);
  const reply = [
    '[派单] @严苛审查：审核',
    '[派单] @不存在：执行',
    '[派单] @主力开发：分析 @严苛审查 的意见',
    '[派单] @总控导演：再派一轮',
    '[派单] @点子王：构思',
    '[派单] @生图策划：做图',
    '[派单] @大文豪：润色',
    '[派单] @主力开发：提交修改',
    '[派单] @主力开发：提交修改',
  ].join('\n');
  const { assignments, warnings } = planDispatch(reply, roles);

  assert.deepEqual(assignments.map(({ role }) => role.id), ['coder', 'ideator', 'designer']);
  assert.equal(assignments[0].task, '分析 @严苛审查 的意见\n提交修改');
  assert.ok(warnings.some((warning) => warning.includes('手动 @严苛审查')));
  assert.ok(warnings.some((warning) => warning.includes('无法唯一匹配 @不存在')));
  assert.ok(warnings.some((warning) => warning.includes('最多接力 3 位')));
});

test('ambiguous handles and newly locked custom roles do not fall back to another role', () => {
  const roles = [
    ...DEFAULT_ROLES,
    { ...DEFAULT_ROLES.find((role) => role.id === 'coder'), id: 'second-coder' },
    { ...DEFAULT_ROLES.find((role) => role.id === 'coder'), id: 'locked', handle: '锁定员工', locked: true },
  ];
  const { assignments, warnings } = planDispatch(
    '[派单] @主力开发：编码\n[派单] @锁定员工：执行',
    roles,
  );
  assert.equal(assignments.length, 0);
  assert.equal(warnings.length, 2);
});

test('review verdicts accept a final plain-text block and reject malformed, quoted or fenced examples', () => {
  const verdict = '[审查结论：需返工]';
  const order = '[返工] @主力开发：补上边界处理';
  assert.deepEqual(parseReviewVerdict('已核对相关文件。\r\n\r\n[审查结论：通过]\r\n', DEFAULT_ROLES), {
    verdict: 'pass', assignments: [], warnings: [],
  });
  assert.deepEqual(parseReviewVerdict(`发现遗漏。\n\n${verdict}\n${order}`, DEFAULT_ROLES), {
    verdict: 'needs_fix',
    assignments: [{ role: DEFAULT_ROLES.find(({ id }) => id === 'coder'), task: '补上边界处理' }],
    warnings: [],
  });
  for (const reply of [
    order,
    `${verdict}\n[返工] @主力开发 缺少分隔符`,
    `${verdict}\n${order}\n还有后续正文`,
    `> 引用示例\n${verdict}\n${order}`,
    `~~~text\n${verdict}\n${order}\n~~~`,
    `    ${verdict}\n    ${order}`,
    `[审查结论：通过]\n${order}`,
  ]) {
    assert.deepEqual(parseReviewVerdict(reply, DEFAULT_ROLES), {
      verdict: 'neutral', assignments: [], warnings: [],
    }, reply);
  }
});

test('review verdicts skip protected roles and merge assignments for at most two employees', () => {
  const roles = DEFAULT_ROLES.map((role) => role.id === 'writer' ? { ...role, locked: true } : role);
  const result = parseReviewVerdict([
    '[审查结论：需返工]',
    '[返工] @大文豪：锁定员工',
    '[返工] @严苛审查：锁定审查',
    '[返工] @常规审查：当前审查',
    '[返工] @总控导演：主控角色',
    '[返工] @主力开发：修正边界',
    '[返工] @IT检修：排查失败',
    '[返工] @点子王：超过人数',
    '[返工] @主力开发：补回归验证',
  ].join('\n'), roles);
  assert.equal(result.verdict, 'needs_fix');
  assert.deepEqual(result.assignments.map(({ role, task }) => [role.id, task]), [
    ['coder', '修正边界\n补回归验证'],
    ['debugger', '排查失败'],
  ]);
  assert.ok(result.warnings.some((warning) => /@大文豪 已锁定/.test(warning)));
  assert.ok(result.warnings.some((warning) => /@严苛审查 已锁定/.test(warning)));
  assert.ok(result.warnings.some((warning) => /最多接力 2 位/.test(warning)));
});

test('saved scenes default off, new scenes default on, and explicit values survive reload', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bochira-store-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const first = new StudioStore(dir);
  const [initial] = first.listScenes();
  assert.equal(initial.autoDispatch, true);

  const dataPath = path.join(dir, 'bochira-studio-data.json');
  const data = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
  delete data.scenes[0].autoDispatch;
  fs.writeFileSync(dataPath, JSON.stringify(data));
  const store = new StudioStore(dir);
  assert.equal(store.getScene(initial.id).autoDispatch, false);

  const created = store.createScene({ title: 'New scene' });
  assert.equal(created.autoDispatch, true);
  store.updateScene({ id: initial.id, autoDispatch: true });
  store.updateScene({ id: created.id, autoDispatch: false });
  const restored = new StudioStore(dir);
  assert.equal(restored.getScene(initial.id).autoDispatch, true);
  assert.equal(restored.getScene(created.id).autoDispatch, false);
});

test('a dispatch claim is persisted before returning and cannot be replayed', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bochira-claim-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new StudioStore(dir);
  const [scene] = store.listScenes();
  const reply = {
    id: 'director-reply',
    content: '[派单] @主力开发：实现功能',
    roleId: 'director',
    origin: 'user',
    dispatchDepth: 0,
    logs: [],
    status: 'done',
    timestamp: Date.now(),
  };

  for (const [id, patch] of [
    ['coder', { roleId: 'coder' }],
    ['stopped', { status: 'stopped' }],
    ['error', { status: 'error' }],
    ['warning', { warning: 'incomplete' }],
    ['relay', { origin: 'auto-dispatch' }],
    ['depth', { dispatchDepth: 1 }],
  ]) {
    store.appendMessage(scene.id, { ...reply, id, ...patch });
    assert.equal(store.claimDispatch(scene.id, id), false, id);
  }
  store.appendMessage(scene.id, reply);
  assert.equal(store.claimDispatch(scene.id, reply.id), true);
  assert.equal(store.claimDispatch(scene.id, reply.id), false);
  const restored = new StudioStore(dir);
  assert.equal(restored.claimDispatch(scene.id, reply.id), false);
  assert.equal(typeof restored.getScene(scene.id).messages.at(-1).dispatchHandledAt, 'number');
});

test('failed persistence releases the claim without reporting success', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bochira-claim-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new StudioStore(dir);
  const [scene] = store.listScenes();
  store.appendMessage(scene.id, {
    id: 'director-reply',
    roleId: 'director',
    content: '[派单] @主力开发：实现功能',
    logs: [],
    status: 'done',
    timestamp: Date.now(),
  });

  const write = t.mock.method(fs, 'writeFileSync', () => { throw new Error('disk failure'); });
  assert.throws(() => store.claimDispatch(scene.id, 'director-reply'), /disk failure/);
  assert.equal(store.getScene(scene.id).messages.at(-1).dispatchHandledAt, undefined);
  write.mock.restore();
  assert.equal(store.claimDispatch(scene.id, 'director-reply'), true);
});
