import test from 'node:test';
import assert from 'node:assert/strict';
import { folderCrumbs, parentFolder, resolveFolder } from '../apps/web/src/FolderBrowser.tsx';

test('folder navigation climbs to the filesystem root and resolves typed paths', () => {
  assert.equal(parentFolder('/home/alex/src/'), '/home/alex'); assert.equal(parentFolder('/home'), '/'); assert.equal(parentFolder('/'), undefined);
  assert.equal(parentFolder('C:/Users/Teal'), 'C:/Users'); assert.equal(parentFolder('C:/Users'), 'C:/'); assert.equal(parentFolder('C:/'), undefined);
  assert.deepEqual(folderCrumbs('/home/alex').map(crumb => [crumb.label, crumb.path]), [['/', '/'], ['home', '/home'], ['alex', '/home/alex']]);
  assert.deepEqual(folderCrumbs('C:/Users').map(crumb => crumb.path), ['C:/', 'C:/Users']);
  assert.equal(resolveFolder('../other/./x/', '/home/alex'), '/home/other/x');
  assert.equal(resolveFolder('/etc', '/home/alex'), '/etc'); assert.equal(resolveFolder('C:\\Temp\\a', '/home'), 'C:/Temp/a');
  assert.equal(resolveFolder('../../../..', '/home/alex'), '/'); assert.equal(resolveFolder('  ', '/home'), undefined);
});
