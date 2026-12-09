const test = require('node:test');
const assert = require('node:assert/strict');

const { DEFAULT_ROLES } = require('../dist-electron/shared/types');
const {
  isNearBottom,
  deriveRoleMonitorSummary,
  buildSceneMonitorList,
} = require('../dist-electron/shared/stageMonitor');

const makeScene = (messages = [], roleSessions = {}) => ({
  id: 'scene-1',
  title: '测试场次',
  workspacePath: '/tmp',
  defaultRoleId: 'director',
  messages,
  roleSessions,
  totalTokens: 0,
  updatedAt: Date.now(),
});

test('isNearBottom sticks near bottom and releases when user scrolls up', () => {
  assert.equal(isNearBottom(0, 600, 500), true);
  assert.equal(isNearBottom(945, 600, 1600), true);
  assert.equal(isNearBottom(800, 600, 1600), false);
});

test('deriveRoleMonitorSummary extracts task title, progress, and clean reply without workflow logs', () => {
  const coder = DEFAULT_ROLES.find((r) => r.id === 'coder');
  const queuedScene = makeScene([
    {
      id: 'u1',
      roleId: 'user',
      content: '@汁男-代码 修复监控卡片滚动问题',
      logs: [],
      status: 'done',
      timestamp: 1,
    },
    {
      id: 'a1',
      roleId: 'coder',
      parentMessageId: 'u1',
      content: '',
      logs: ['[排队] 等待上一条完成'],
      status: 'running',
      timestamp: 2,
    },
  ]);
  const queued = deriveRoleMonitorSummary(coder, queuedScene);
  assert.equal(queued.status, 'queued');
  assert.equal(queued.progressStage, '排队等待中');
  assert.match(queued.taskTitle, /修复监控卡片滚动问题/);

  const runningScene = makeScene([
    queuedScene.messages[0],
    {
      id: 'a2',
      roleId: 'coder',
      parentMessageId: 'u1',
      content: '正在重构滚动锁，已经修完主舞台。',
      logs: ['[启动] codex', '[命令] npm test', '[步骤] tool: edit_file'],
      status: 'running',
      timestamp: 3,
    },
  ]);
  const running = deriveRoleMonitorSummary(coder, runningScene);
  assert.equal(running.status, 'running');
  assert.ok(running.progress >= 68 && running.progress < 100);
  assert.equal(running.progressStage, '输出正文中');
  assert.equal(running.latestReply, '正在重构滚动锁，已经修完主舞台。');
  assert.doesNotMatch(running.latestReply, /\[命令\]/);
});

test('buildSceneMonitorList shows active roles, falls back to defaultRoleId, and honors pinned roles', () => {
  const emptyList = buildSceneMonitorList(makeScene(), DEFAULT_ROLES);
  assert.deepEqual(
    emptyList.map((item) => item.role.id),
    ['director'],
  );

  const activeList = buildSceneMonitorList(
    makeScene(
      [
        {
          id: 'm1',
          roleId: 'debugger',
          content: '已定位报错根因。',
          logs: [],
          status: 'done',
          timestamp: 10,
        },
      ],
      { coder: 'thr-1' },
    ),
    DEFAULT_ROLES,
    ['reviewer'],
  );
  const ids = activeList.map((item) => item.role.id);
  assert.ok(ids.includes('coder'));
  assert.ok(ids.includes('debugger'));
  assert.ok(ids.includes('reviewer'));
});
