const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { StudioStore } = require('../dist-electron/electron/store');

test('version 3 migrates the temporary ideator badge and preserves custom selections', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'bochira-avatars-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'bochira-studio-data.json');
  new StudioStore(directory);

  const original = JSON.parse(fs.readFileSync(file, 'utf8'));
  const ideator = original.roles.find((role) => role.id === 'ideator');
  const designer = original.roles.find((role) => role.id === 'designer');
  designer.avatarPath = '/custom-designer.png';
  original.version = 3;
  for (const [before, after] of [
    ['/avatars/logo.png', '/avatars/retro/ideator.png'],
    ['/custom-ideator.png', '/custom-ideator.png'],
  ]) {
    ideator.avatarPath = before;
    fs.writeFileSync(file, JSON.stringify(original));
    const migrated = new StudioStore(directory);
    assert.equal(migrated.getRole('ideator').avatarPath, after);
    assert.equal(migrated.getRole('designer').avatarPath, designer.avatarPath);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).version, 9);
    assert.deepEqual(new StudioStore(directory).listRoles(), migrated.listRoles());
  }
});
