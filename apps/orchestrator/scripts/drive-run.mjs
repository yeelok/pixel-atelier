// Drives one greenfield run through all three gates against a running orchestrator (smoke test).
// Usage: node scripts/drive-run.mjs [http://127.0.0.1:4000]
const base = process.argv[2] ?? 'http://127.0.0.1:4000';
const j = async (path, init) => {
  const res = await fetch(base + path, {
    ...init,
    headers: init?.body ? { 'content-type': 'application/json' } : {},
  });
  return res.json();
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const run = await j('/api/runs', {
  method: 'POST',
  body: JSON.stringify({ title: 'Docker smoke', kind: 'greenfield', input: 'A hello page' }),
});
console.log('run', run.id);
const gates = { gate_spec: 'spec', gate_design: 'design', gate_release: 'release' };
const deadline = Date.now() + 8 * 60_000;
let last = '';
while (Date.now() < deadline) {
  const r = await j(`/api/runs/${run.id}`);
  if (r.stage !== last) {
    console.log(new Date().toISOString(), r.stage, r.pausedReason ?? '', r.previewUrl ?? '');
    last = r.stage;
  }
  if (r.stage === 'done' || r.stage === 'failed' || r.stage === 'paused') break;
  if (gates[r.stage]) {
    if (r.stage === 'gate_release' && r.previewUrl) {
      const page = await fetch(r.previewUrl)
        .then((x) => x.text())
        .catch((e) => String(e));
      console.log('preview says:', page.slice(0, 120));
    }
    await j(`/api/runs/${run.id}/gates/${gates[r.stage]}`, {
      method: 'POST',
      body: JSON.stringify({ decision: 'approved' }),
    });
  }
  await sleep(1000);
}
const deps = await j('/api/deployments');
console.log('deployments', JSON.stringify(deps));
if (deps[0]) {
  const page = await fetch(deps[0].url)
    .then((x) => x.text())
    .catch((e) => String(e));
  console.log('app says:', page.slice(0, 120));
}
