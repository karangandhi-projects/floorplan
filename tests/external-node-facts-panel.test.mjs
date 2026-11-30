// The details panel renders an external node's facts like the rest of Floorplan: tiles in the stats
// grid, sections with rows, a provenance badge per row, file:line chips that open the editor, and the
// evidence folded away. Everything is escaped. factsHtml() is taken from the viewer source and run here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { REPO } from './helpers.mjs';

function factsHtmlFn() {
  const html = fs.readFileSync(path.join(REPO, 'skills/floorplan/assets/viewer.html'), 'utf8');
  const start = html.indexOf('\nfunction factsHtml(facts) {');
  assert.ok(start > 0, 'factsHtml() found in viewer.html');
  const src = html.slice(start, html.indexOf('\n}\n', start) + 3);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const ctx = { h: esc, hk: esc, editorUrl: (p, line) => `vscode://file/root/${p}:${line}` };
  vm.runInNewContext(src, ctx);
  return ctx.factsHtml;
}
const factsHtml = factsHtmlFn();

const FACTS = {
  tiles: [{ label: 'SDA', value: 'GPIO5', prov: 'source_confirmed', at: [{ path: 'src/board.h', line: 50 }] },
    { label: 'Clock', value: '400 kHz', prov: 'source_confirmed' }],
  sections: [{ title: 'Bus configuration', rows: [
    { label: 'Pull-ups', value: 'internal, SDA + SCL', prov: 'source_confirmed', at: [{ path: 'src/display/panel.c', line: 31 }] },
    { label: 'Advisory', value: 'confirm external pull-ups', prov: 'inferred', note: 'advisory' },
    { label: 'Part', value: 'OLED panel', prov: 'manual' },
    { label: 'Pull-up resistors', value: '4.7 kΩ', prov: 'verified' },
  ] }],
  evidence: [{ text: 'SDA from BUS_SDA_PIN', at: [{ path: 'src/board.h', line: 50 }] }],
};

test('tiles use the stats grid with value over label', () => {
  const out = factsHtml(FACTS);
  assert.match(out, /<div class="stats fstats"><div[^>]*><b>GPIO5<\/b><span>SDA<\/span>/);
  assert.match(out, /<b>400 kHz<\/b><span>Clock<\/span>/);
});

test('sections become titled blocks; each row shows label, value and a provenance badge', () => {
  const out = factsHtml(FACTS);
  assert.match(out, /<h3>Bus configuration <span class="c">4<\/span><\/h3>/);
  assert.match(out, /<span class="fl">Pull-ups<\/span><span class="fv">internal, SDA \+ SCL<\/span>/);
  for (const [prov, word] of [['source_confirmed', 'source'], ['inferred', 'inferred'], ['manual', 'manual'], ['verified', 'verified']]) {
    assert.match(out, new RegExp(`<span class="fb fb-${prov}" title="[^"]+">${word}</span>`), prov);
  }
  assert.match(out, /<div class="frow fn-advisory">/);
});

test('file:line references open the editor and show the file name, full path on hover', () => {
  const out = factsHtml(FACTS);
  assert.match(out, /<a class="fat" href="vscode:\/\/file\/root\/src\/display\/panel\.c:31" title="src\/display\/panel\.c:31">panel\.c:31<\/a>/);
});

test('without an editor link (blueprints) the reference is plain text', () => {
  const html = fs.readFileSync(path.join(REPO, 'skills/floorplan/assets/viewer.html'), 'utf8');
  const start = html.indexOf('\nfunction factsHtml(facts) {');
  const ctx = { h: (s) => String(s), hk: (s) => String(s), editorUrl: () => null };
  vm.runInNewContext(html.slice(start, html.indexOf('\n}\n', start) + 3), ctx);
  assert.match(ctx.factsHtml(FACTS), /<span class="fat" title="src\/display\/panel\.c:31">panel\.c:31<\/span>/);
});

test('evidence is folded away in a details element with its count', () => {
  const out = factsHtml(FACTS);
  assert.match(out, /<details class="sec fev"><summary><h3>Evidence <span class="c">1<\/span><\/h3><\/summary>/);
  assert.match(out, /SDA from BUS_SDA_PIN/);
});

test('all text is escaped', () => {
  const out = factsHtml({ sections: [{ title: '<b>t</b>', rows: [{ label: '<i>', value: '<img src=x onerror=alert(1)>', prov: 'manual' }] }] });
  assert.equal(out.includes('<img'), false);
  assert.equal(out.includes('<i>'), false);
  assert.equal(out.includes('<b>t</b>'), false);
});

test('empty or missing parts render nothing', () => {
  assert.equal(factsHtml({}), '');
  assert.equal(factsHtml({ tiles: [], sections: [], evidence: [] }), '');
});
