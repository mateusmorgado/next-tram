import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('the package version has a CHANGELOG entry at the top', () => {
  const { version } = JSON.parse(read('package.json'));
  assert.match(version, /^\d+\.\d+\.\d+$/);
  const first = read('CHANGELOG.md').match(/^## \[([^\]]+)\] - \d{4}-\d{2}-\d{2}$/m);
  assert.equal(first?.[1], version, 'add a "## [version] - date" section to CHANGELOG.md when bumping the version');
  assert.equal(JSON.parse(read('package-lock.json')).version, version, 'package-lock.json has the same version');
});
