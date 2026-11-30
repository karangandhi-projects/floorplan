// Structured facts on external nodes: an outside system (a service, a hardware peripheral) can carry
// labelled facts with a provenance, grouped in sections, each optionally pointing at file:line.
// build.mjs validates them, masks secrets in them like every other text, and passes them to graph.json.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { makeProject, run, readGraph, cleanup } from './helpers.mjs';

const roots = [];
after(() => roots.forEach(cleanup));

const FACTS = {
  tiles: [{ label: 'SDA', value: 'GPIO5', prov: 'source_confirmed', at: [{ path: 'src/bus.c', line: 3 }] }],
  sections: [{ title: 'Bus configuration', rows: [
    { label: 'Clock', value: '400 kHz', prov: 'source_confirmed', at: [{ path: 'src/bus.c', line: 4 }] },
    { label: 'Pull-ups', value: 'check external pull-ups', prov: 'inferred', note: 'advisory' },
  ] }],
  evidence: [{ text: 'clock from BUS_HZ (src/bus.c:1)', at: [{ path: 'src/bus.c', line: 1 }] }],
};

function project(node) {
  const root = makeProject({ 'src/bus.c': '#define BUS_HZ 400000\nint x;\nint sda = 5;\nint hz = BUS_HZ;\n' }, {
    arch: {
      $schema: 'floorplan/architecture@1',
      project: { name: 'facts', summary: 'Structured facts on an external node.' },
      nodes: [
        { id: 'app', label: 'App', kind: 'service', summary: 'Firmware.', paths: ['src'] },
        { id: 'bus', label: 'Bus controller', kind: 'external', summary: 'Hardware.', ...node },
      ],
      edges: [{ from: 'src/bus.c', to: 'bus', kind: 'config', label: 'configures' }],
    },
  });
  roots.push(root);
  return root;
}
const build = (root) => JSON.parse(run('scan.mjs', root) && run('build.mjs', root, '--no-claude-md', '--json'));
/** Builds a project expected to fail and returns its error messages as one string. */
const buildErrors = (root) => {
  try { build(root); } catch (e) { return JSON.parse(String(e.stdout).slice(String(e.stdout).indexOf('{'))).errors.join('\n'); }
  return assert.fail('expected the build to fail');
};
const bus = (root) => readGraph(root).nodes.find((n) => n.id === 'bus');

test('facts on an external node reach graph.json unchanged', () => {
  const root = project({ facts: FACTS });
  assert.equal(build(root).ok, true);
  assert.deepEqual(bus(root).facts, FACTS);
});

test('nodes without facts get no facts key, so existing maps build exactly as before', () => {
  const root = project({});
  build(root);
  assert.equal('facts' in bus(root), false);
  assert.equal(readGraph(root).nodes.some((n) => 'facts' in n), false);
});

test('facts are only for external nodes: elsewhere they are dropped with a warning', () => {
  const root = makeProject({ 'src/a.c': 'int a;\n' }, { arch: {
    $schema: 'floorplan/architecture@1', project: { name: 'p', summary: 's' },
    nodes: [{ id: 'app', label: 'App', kind: 'service', paths: ['src'], facts: FACTS }] } });
  roots.push(root);
  const out = build(root);
  assert.equal(out.ok, true);
  assert.ok(out.warnings.some((w) => w.includes('nodes[0] ("app").facts is only used on external nodes')), JSON.stringify(out.warnings));
  assert.equal('facts' in readGraph(root).nodes.find((n) => n.id === 'app'), false);
});

test('malformed facts fail the build with the exact field named', () => {
  const cases = [
    [{ tiles: 'x' }, /facts\.tiles must be an array/],
    [{ tiles: [{ label: 'SDA', value: 'GPIO5', prov: 'certain' }] }, /facts\.tiles\[0\]\.prov "certain" must be one of source_confirmed, inferred, unresolved, manual, verified/],
    [{ sections: [{ title: 'T', rows: [{ label: 'L' }] }] }, /facts\.sections\[0\]\.rows\[0\]\.value is required/],
    [{ sections: [{ title: 'T', rows: [{ label: 'L', value: 'v', prov: 'manual', at: [{ path: 'src/bus.c', line: 0 }] }] }] }, /facts\.sections\[0\]\.rows\[0\]\.at\[0\]\.line must be a whole number from 1/],
    [{ sections: [{ title: 'T', rows: [{ label: 'L', value: 'v', prov: 'manual', note: 'loud' }] }] }, /\.note "loud" must be one of advisory, gap, conflict/],
    [{ tiles: Array.from({ length: 9 }, () => ({ label: 'a', value: 'b', prov: 'manual' })) }, /facts\.tiles has 9 entries; at most 8/],
    [{ evidence: [{ text: 'x'.repeat(301) }] }, /facts\.evidence\[0\]\.text is longer than 300 characters/],
    [{ extra: 1 }, /facts\.extra is not a facts field/],
  ];
  for (const [facts, message] of cases) {
    assert.match(buildErrors(project({ facts })), message);
  }
});

test('a reference to a file outside the map is dropped with a warning; the fact stays', () => {
  const root = project({ facts: { evidence: [{ text: 'kept', at: [{ path: 'src/missing.c', line: 2 }, { path: 'src/bus.c', line: 1 }] }] } });
  const out = build(root);
  assert.equal(out.ok, true);
  assert.ok(out.warnings.some((w) => w.includes('facts.evidence[0].at[0].path "src/missing.c" is not a file in the map; link dropped')), JSON.stringify(out.warnings));
  assert.deepEqual(bus(root).facts.evidence, [{ text: 'kept', at: [{ path: 'src/bus.c', line: 1 }] }]);
});

test('secrets in facts are masked like in every other text field', () => {
  const token = 'ghp_aBcdEfGhIjKlMnOpQrStUvWxYz0123456789';
  const root = project({ facts: { sections: [{ title: 'Access', rows: [{ label: 'Token', value: `uses ${token}`, prov: 'manual' }] }] } });
  build(root);
  const text = JSON.stringify(bus(root).facts);
  assert.equal(text.includes(token), false);
  assert.match(text, /«hidden»/);
});
