// Issue #149: an edge between two external nodes showed "Layout failed". layout() pins every external
// node to ELK's last layer. ELK reverses an edge from a LAST node to an ordinary node, so those draw,
// but an edge between two LAST nodes cannot be fixed by reversing it and ELK throws. Only an external
// node that points at another external node is left unpinned, so maps that draw today get exactly the
// same layout input.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { REPO } from './helpers.mjs';

const ELK = createRequire(import.meta.url)(path.join(REPO, 'skills/floorplan/assets/vendor/elk.bundled.js'));
const LAST = 'elk.layered.layering.layerConstraint';

function layoutSource() {
  const html = fs.readFileSync(path.join(REPO, 'skills/floorplan/assets/viewer.html'), 'utf8');
  const start = html.indexOf('\nasync function layout(view) {');
  assert.ok(start > 0, 'layout() found in viewer.html');
  return html.slice(start, html.indexOf('\n}\n', start) + 3);
}

const NODES = new Map([
  ['app', { kind: 'service', label: 'App' }],
  ['ext-a', { kind: 'external', label: 'Service A' }],
  ['ext-b', { kind: 'external', label: 'Service B' }],
  ['ext-c', { kind: 'external', label: 'Service C' }],
]);

/** Runs the viewer's own layout() on `view`; returns { input, result } (input = what ELK was given). */
async function runLayout(view) {
  const elk = new ELK();
  let input;
  const ctx = {
    // JSON round trip: ELK checks Array.isArray against the host realm, not the vm context's
    elk: { layout: (g) => { input = JSON.parse(JSON.stringify(g)); return elk.layout(input); } },
    nodes: NODES,
    info: (id) => ({ type: id.startsWith('n:') ? 'node' : 'file', name: id }),
    cardExtraH: () => 0, answerNote: () => false, textW: () => 100, NOTE_H: 64,
    clamp: (v, lo, hi) => Math.min(Math.max(v, lo), hi),
    SIZES: { node: [300, 128], file: [284, 110] },
  };
  vm.runInNewContext(layoutSource(), ctx);
  const result = await ctx.layout(view);
  return { input, result };
}

const view = (edges, connectors = []) => ({
  visible: [...new Set(edges.flatMap(([a, b]) => [a, b]).filter((id) => id.startsWith('n:')))],
  connectors,
  edges: edges.map(([a, b], i) => ({ id: `e${i}`, a, b })),
});
const constraint = (input, id) => input.children.find((c) => c.id === id)?.layoutOptions?.[LAST];

test('an edge between two external nodes lays out (issue #149)', async () => {
  const { input } = await runLayout(view([['n:app', 'n:ext-a'], ['n:ext-a', 'n:ext-b']]));
  assert.equal(constraint(input, 'n:ext-a'), undefined, 'the external source is not pinned');
  assert.equal(constraint(input, 'n:ext-b'), 'LAST', 'the external sink stays in the last layer');
});

test('chains and cycles of external nodes lay out', async () => {
  await assert.doesNotReject(runLayout(view([['n:ext-a', 'n:ext-b'], ['n:ext-b', 'n:ext-c']])));
  await assert.doesNotReject(runLayout(view([['n:ext-a', 'n:ext-b'], ['n:ext-b', 'n:ext-a']])));
});

test('the source external node is drawn left of the one it points at', async () => {
  const { result } = await runLayout(view([['n:app', 'n:ext-a'], ['n:ext-a', 'n:ext-b']]));
  const x = Object.fromEntries(result.children.map((c) => [c.id, c.x]));
  assert.ok(x['n:app'] < x['n:ext-a'] && x['n:ext-a'] < x['n:ext-b'], JSON.stringify(x));
});

test('maps without an external-to-external edge keep every external node in the last layer', async () => {
  // external -> ordinary node already draws (ELK reverses the edge), so its layout must not change
  const { input } = await runLayout(view([['n:app', 'n:ext-a'], ['n:ext-b', 'n:app']]));
  assert.equal(constraint(input, 'n:ext-a'), 'LAST');
  assert.equal(constraint(input, 'n:ext-b'), 'LAST');
});
