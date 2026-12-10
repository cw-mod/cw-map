// Run: node tests/navigator.test.cjs
const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');
// The userscript is a plain script; load it with a `module` so it hands back its pure core.
const sandbox = { module: { exports: {} } };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/cw-navigator.user.js'), 'utf8'), sandbox);
const nav = sandbox.module.exports;
const map = require(path.join(__dirname, '../public/maps/gory.json'));

const index = nav.buildIndex(map);
const byId = index.locById;

/** What the game would show in `locId`, if the map is right. */
function screen(locId) {
  const loc = byId.get(locId);
  const moves = index.out.get(locId).map((e) => ({
    x: e.fromCell.x,
    y: e.fromCell.y,
    name: e.toLocationId ? byId.get(e.toLocationId).name : 'Что-то',
  }));
  return { name: loc.name.replace(/\s+—.*$/, ''), moves };
}

let rnd = 42;
const rand = (n) => {
  rnd = (rnd * 1103515245 + 12345) % 2147483648;
  return rnd % n;
};

// 1. Every location is found among the candidates from a cold start.
let cold = 0;
for (const l of map.locations) {
  const r = nav.identify(index, screen(l.id), null, null);
  assert.notStrictEqual(r.status, 'offmap', l.id);
  assert.ok(r.cands.includes(l.id), `${l.id} not among candidates`);
  if (r.status === 'known') cold++;
}
console.log(`cold start: ${cold}/${map.locations.length} known at once`);

// 2. Walking random routes with a known start keeps the exact location.
const ids = map.locations.map((l) => l.id);
let walks = 0;
let steps = 0;
for (let t = 0; t < 300; t++) {
  const from = ids[rand(ids.length)];
  const to = ids[rand(ids.length)];
  const r = nav.route(index, from, to);
  if (!r) continue;
  walks++;
  let state = { cands: [from] };
  let here = from;
  for (const hop of r.hops) {
    assert.ok(state.cands.includes(here));
    const prev = { cands: state.cands, moved: true, cell: hop.fromCell };
    here = hop.toLocationId;
    state = nav.identify(index, screen(here), prev, null);
    assert.deepStrictEqual([...state.cands], [here], `lost track going to ${here}`);
    steps++;
  }
}
console.log(`tracked ${walks} walks, ${steps} steps without losing place`);

// 3. Reload on the same screen keeps the place.
const some = ids[5];
assert.deepStrictEqual([...nav.identify(index, screen(some), { cands: [some], moved: false }, null).cands], [some]);

// 4. Off-map screens.
assert.strictEqual(nav.identify(index, { name: 'Палатка воителей', moves: [] }, null, null).status, 'offmap');

// 5. Route matches hop counts from the site's BFS idea: first hop starts in the start location.
const r = nav.route(index, ids[0], ids[100]);
if (r) assert.strictEqual(r.hops[0].fromLocationId, ids[0]);

// 6. Hint from the site resolves a cold ambiguous start.
for (const l of map.locations) {
  const res = nav.identify(index, screen(l.id), null, l.id);
  assert.deepStrictEqual([...res.cands], [l.id]);
}
console.log('ok');
