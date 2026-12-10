import test from 'node:test';
import { configTree } from '../apps/web/src/config-tree.ts';
import assert from 'node:assert/strict';
import { delimitedRows, looksLikeHeader, prettyJson, structuredFormat } from '../apps/web/src/structured-data.ts';

test('CSV and TSV handle quoted separators, literal quotes, empty fields, BOM and multiline CRLF', () => {
  for (const sep of [',', '\t']) {
    const text = '\uFEFF' + ['name', 'note', 'empty'].join(sep) + '\r\n' + [`"a${sep}b"`, '"say ""hi""\r\nthen bye"', ''].join(sep) + '\r\n' + sep + sep;
    assert.deepEqual(delimitedRows(text, sep), { rows: [['name', 'note', 'empty'], [`a${sep}b`, 'say "hi"\r\nthen bye', ''], ['', '', '']], truncated: false });
    assert.equal(delimitedRows('a\nb\n', sep, false, 2).truncated, false);
    assert.deepEqual(delimitedRows('a\nb\nc', sep, false, 2), { rows: [['a'], ['b']], truncated: true });
    assert.deepEqual(delimitedRows('a\n"unfinished', sep, true), { rows: [['a']], truncated: true });
    assert.match(delimitedRows('a\n"unfinished', sep).error ?? '', /record 2/);
  }
  assert.equal(looksLikeHeader(['City', 'Temp']), true); assert.equal(looksLikeHeader(['Paris', '12']), false);
  assert.equal(structuredFormat('report.NDJSON'), 'ndjson'); assert.equal(structuredFormat('report.csv.md'), undefined);
});
test('raw TSV quotes in logs remain literal alongside spreadsheet-style quoted cells', () => {
  const row = 'node\t{"status":"ready"}\t"ok": true\t"two\tcolumns"\r\n';
  assert.deepEqual(delimitedRows(row + 'partial', '\t', true), { rows: [['node', '{"status":"ready"}', '"ok": true', 'two\tcolumns']], truncated: true });
  assert.ok(delimitedRows('node,{"status":"ready"}', ',').error);
});
test('JSON errors identify one-based line and column in documents and newline-delimited records', () => {
  assert.match(prettyJson('{\r\n  "x": ]\r\n}').error ?? '', /line 2, column 8/);
  assert.match(prettyJson('[1,\n').error ?? '', /line 2, column 1/);
  assert.match(prettyJson('\n{}\r\n{"x": nope}', true).error ?? '', /line 3, column 7/);
  assert.match(prettyJson('{"x":1,}').error ?? '', /line 1, column 8/);
  const parsed = prettyJson('{"id":9007199254740993,"id":"<script>"}\n[true,null]\n{"cut"', true, true);
  assert.equal(parsed.error, undefined);
  assert.deepEqual(parsed.nodes[0].children?.map(child => [child.label, child.text]), [['"id"', '9007199254740993'], ['"id"', '"<script>"']]);
  assert.deepEqual(parsed.nodes[1].children?.map(child => child.text), ['true', 'null']);
});
test('YAML documents keep aliases literal and TOML array tables retain large integers', () => {
  const yaml = configTree('yaml', 'root: &loop [*loop]\n---\nnext: [2, 3]', false);
  assert.equal(yaml.nodes.length, 2); assert.equal(yaml.nodes[0].children?.[0].children?.[0].text, '*loop');
  const toml = configTree('toml', '[[servers]]\nid = 9007199254740993', false);
  assert.equal(toml.nodes[0].children?.[0].children?.[0].children?.[0].text, '9007199254740993');
  assert.match(configTree('yml', 'oops: [', false).error!, /Invalid YAML/);
  assert.match(configTree('toml', '[oops', false).error!, /Invalid TOML/);
});
