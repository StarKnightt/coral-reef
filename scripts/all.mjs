// Every test suite, five at a time. Each drives its own browser and its own server, so nothing is shared but
// the machine; run side by side they take far less than the sum of them all.
//   node scripts/all.mjs [suite ...] [--serial] [--jobs 5] [--built]
// With names (walk touch ...) only those run. A suite that fails is run once more on its own before it counts:
// a check that depends on timing can lose a race when six browsers share the GPU.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const here = path.dirname(fileURLToPath(import.meta.url));
const ALL = ['react', 'walk', 'touch', 'weather', 'outer', 'audio', 'deep', 'abyss', 'land', 'governor'].filter((s) => fs.existsSync(path.join(here, `${s}.mjs`)));
const argv = process.argv.slice(2);
const jobsAt = argv.indexOf('--jobs');
const pass = argv.filter((a, i) => a.startsWith('--') && a !== '--serial' && a !== '--jobs' && i !== jobsAt + 1);
const named = argv.filter((a, i) => !a.startsWith('--') && (jobsAt < 0 || i !== jobsAt + 1));
const suites = named.length ? named : ALL;

function run(suite) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const child = spawn(process.execPath, [path.join(here, `${suite}.mjs`), ...pass], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('close', (code) => resolve({ suite, code, out, seconds: (Date.now() - t0) / 1000 }));
  });
}

const summary = (r) => {
  const lines = r.out.split('\n');
  const total = lines.filter((l) => /\d+ of \d+ /.test(l)).pop() ?? (r.code === 0 ? 'passed' : 'no result line');
  const fails = lines.filter((l) => /^\s*FAIL/.test(l));
  return { total: total.trim(), fails };
};

const t0 = Date.now();
let results;
if (argv.includes('--serial')) {
  results = [];
  for (const s of suites) results.push(await run(s));
} else {
  // no more than `--jobs` (5) at once: with every suite in the crowd the timing checks (audio start-up, frame
  // costs, build budgets) lost to the CPU more often than not, and were only passed on their second run
  const jobs = Math.max(1, Number(argv[argv.indexOf('--jobs') + 1]) || 5);
  results = new Array(suites.length);
  let next = 0;
  const worker = async () => { while (next < suites.length) { const i = next++; results[i] = await run(suites[i]); } };
  await Promise.all(Array.from({ length: Math.min(jobs, suites.length) }, worker));
}
// one more go, alone, for anything that failed in the crowd
for (let i = 0; i < results.length; i++) {
  if (results[i].code === 0) continue;
  const again = await run(results[i].suite);
  again.retried = summary(results[i]).fails;
  results[i] = again;
}

let bad = 0;
for (const r of results) {
  const { total, fails } = summary(r);
  console.log(`${r.code === 0 ? ' ok  ' : ' FAIL'} ${r.suite.padEnd(8)} ${total}  (${r.seconds.toFixed(0)} s)${r.retried ? `  [second run; first failed: ${r.retried.length || 'no result'}]` : ''}`);
  for (const f of r.retried ?? []) console.log(`        (first run) ${f.trim()}`);
  for (const f of fails) console.log(`        ${f.trim()}`);
  if (r.code !== 0) {
    bad++;
    if (!fails.length) console.log(r.out.split('\n').slice(-12).map((l) => `        ${l}`).join('\n'));
  }
}
console.log(`${results.length - bad} of ${results.length} suites pass in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
process.exit(bad ? 1 : 0);
