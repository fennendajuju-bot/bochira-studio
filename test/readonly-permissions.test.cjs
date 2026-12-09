const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { extractReferencedDirs, isEffectiveReadOnly } = require('../dist-electron/electron/engines');

test('isEffectiveReadOnly enforces read-only for Claude on AGY and all review roles, full access for other AGY roles', () => {
  assert.equal(isEffectiveReadOnly({ id: 'director', handle: 'AV导演-总控', engine: 'agy', model: 'gemini-4-neon-high', readOnly: false }), false);
  assert.equal(isEffectiveReadOnly({ id: 'researcher', handle: '资料调研', engine: 'agy', model: 'gemini-4-neon-medium', readOnly: false }), false);
  assert.equal(isEffectiveReadOnly({ id: 'writer', handle: '大文豪', engine: 'agy', model: 'claude-opus-5-5-high', readOnly: false }), true);
  assert.equal(isEffectiveReadOnly({ id: 'inspector', handle: '常规审查', engine: 'codex', model: 'gpt-6.2-sol:high', readOnly: false }), true);
  assert.equal(isEffectiveReadOnly({ id: 'reviewer', handle: '严苛审查', engine: 'agy', model: 'claude-opus-5-5-high', readOnly: true }), true);
  assert.equal(isEffectiveReadOnly({ id: 'custom-rev', handle: '安全审查', engine: 'agy', model: 'gemini-4-neon-high', readOnly: false }), true);
});

test('extractReferencedDirs collects existing directories and file parent dirs while skipping cwd', (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'bochira-refdirs-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const subDir = path.join(base, 'repo');
  fs.mkdirSync(subDir, { recursive: true });
  const filePath = path.join(subDir, 'index.ts');
  fs.writeFileSync(filePath, 'export {};\n');

  const found = extractReferencedDirs(
    [`请审查 \`${subDir}\` 和 ${filePath}，不要重复 ${base}`],
    base,
    true,
  );
  assert.deepEqual(found, [fs.realpathSync(subDir)]);
});
