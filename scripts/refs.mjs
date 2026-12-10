// Fetches real photographs to tune against, from Wikimedia Commons, into refs/<subject>/ (not in the repository:
// each photo keeps its own licence; refs/<subject>/SOURCES.txt records where every one came from).
//   node scripts/refs.mjs [--only island,turtle] [--per 4]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const argv = process.argv.slice(2);
const opt = (name, fallback) => { const i = argv.indexOf(`--${name}`); return i < 0 ? fallback : argv[i + 1]; };
const per = Number(opt('per', 4));
const only = opt('only', null)?.split(',');

const SUBJECTS = {
  island: ['Maldives island beach palm trees from sea', 'Maldives uninhabited island vegetation shoreline', 'coconut palms beach scaevola shrubs atoll'],
  villas: ['Maldives water villas jetty'],
  anthias: ['Pseudanthias squamipinnis school reef'],
  chromis: ['Chromis viridis coral'],
  sergeant: ['Abudefduf vaigiensis'],
  snapper: ['Lutjanus kasmira school'],
  fusilier: ['Caesio teres school', 'Pterocaesio tile'],
  bluetang: ['Paracanthurus hepatus reef'],
  powderblue: ['Acanthurus leucosternon'],
  butterfly: ['Chaetodon auriga', 'Chaetodon lunula'],
  parrot: ['Chlorurus sordidus', 'Scarus parrotfish feeding coral'],
  clownfish: ['Amphiprion ocellaris anemone', 'Heteractis magnifica clownfish'],
  turtle: ['Chelonia mydas swimming underwater', 'green sea turtle head close underwater'],
  reef: ['coral reef Maldives underwater wide', 'Acropora table coral reef underwater', 'gorgonian sea fan reef underwater'],
  sand: ['sand ripples underwater caustics lagoon'],
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const UA = 'reef-reference-fetch/1.0 (local tuning script)';
const api = async (params) => {
  const url = `https://commons.wikimedia.org/w/api.php?${new URLSearchParams({ format: 'json', origin: '*', ...params })}`;
  // anonymous clients are rate-limited hard: go slowly and back off when told to
  for (let wait = 4000; ; wait *= 2) {
    await sleep(1500);
    const r = await fetch(url, { headers: { 'user-agent': UA } });
    if (r.ok) return r.json();
    if (r.status !== 429 || wait > 70000) throw new Error(`${r.status} ${url}`);
    await sleep(wait);
  }
};

for (const [subject, queries] of Object.entries(SUBJECTS)) {
  if (only && !only.includes(subject)) continue;
  const dir = path.join(ROOT, 'refs', subject);
  fs.mkdirSync(dir, { recursive: true });
  const sources = [];
  let n = 0;
  for (const q of queries) {
    const want = Math.ceil(per / queries.length);
    const found = await api({ action: 'query', generator: 'search', gsrsearch: `${q} filetype:bitmap`, gsrnamespace: 6, gsrlimit: want * 3,
      prop: 'imageinfo', iiprop: 'url|size|extmetadata', iiurlwidth: 1280 });
    const pages = Object.values(found.query?.pages ?? {}).sort((a, b) => a.index - b.index);
    let got = 0;
    for (const p of pages) {
      const info = p.imageinfo?.[0];
      if (!info?.thumburl || info.width < 900 || !/\.jpe?g$/i.test(p.title)) continue;
      const file = path.join(dir, `${String(++n).padStart(2, '0')}.jpg`);
      await sleep(800);
      const r = await fetch(info.thumburl, { headers: { 'user-agent': UA } });
      if (!r.ok) { n--; console.log(`[refs] ${r.status} for ${p.title}`); if (r.status === 429) await sleep(20000); continue; }
      fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
      const m = info.extmetadata ?? {};
      sources.push(`${path.basename(file)}\t${p.title}\t${m.LicenseShortName?.value ?? '?'}\t${(m.Artist?.value ?? '?').replace(/<[^>]+>/g, '').trim()}\t${info.descriptionurl}`);
      if (++got >= want) break;
    }
  }
  fs.writeFileSync(path.join(dir, 'SOURCES.txt'), `${sources.join('\n')}\n`);
  console.log(`[refs] ${subject}: ${n}`);
}
