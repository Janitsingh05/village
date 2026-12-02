/**
 * Turns the Local Government Directory into something a phone can fetch.
 *
 * Source: lgdirectory.gov.in, Ministry of Panchayati Raj — the government's own
 * list of every state, district, sub-district, village and town, each with a
 * permanent code. A mirror lives at github.com/planemad/india-local-government-directory;
 * the newest full dump is linked from its README.
 *
 * Why it ships with the app instead of living in Firestore: Firestore holds the
 * villages that have joined, and only a super admin can add one. A villager
 * whose village has not joined still has a complaint, and "your village is not
 * on the list" sends them away. The directory lets anyone in India pick their
 * own village; the complaint lands at villages/lgd-<code>, and the feed is
 * there waiting when that village's Panchayat comes on.
 *
 * Split by district, because that is the unit a person can name and the screen
 * shows: one district is a few hundred to a few thousand villages, a few dozen
 * kilobytes gzipped, fetched only when opened and kept by the service worker.
 *
 * Usage:
 *   npm run lgd -- <dir> [outDir]
 *
 * <dir> must hold, from that repository:
 *   administrative/1-state.csv
 *   administrative/2-district.csv
 *   administrative/3-subdistrict.csv
 *   administrative/4-village.csv          (unzipped from 4-village.csv.zip)
 *   municipal/urban-local-body.csv
 *   municipal-directory.csv
 *
 * Licence: Government Open Data License – India. It requires attribution, which
 * the welcome screen and the README carry.
 */
import fs from 'node:fs';
import path from 'node:path';

const SRC = process.argv[2];
const OUT = process.argv[3] || './public/lgd';

function need(rel) {
  const p = path.join(SRC || '', rel);
  if (!SRC || !fs.existsSync(p)) {
    console.error('Missing ' + rel + '\n\nUsage: node scripts/build-lgd.mjs <lgd-dir> [outDir]');
    process.exit(1);
  }
  return p;
}

/**
 * RFC 4180, enough of it. Several village names carry commas inside quotes
 * ("Model Town ( R ) and Gugapeer, ...") and a split on ',' shifts every
 * column after them — which is how a village ends up with a status of "3".
 */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((f) => f.trim()));
}

function readCsv(rel) {
  const text = fs.readFileSync(need(rel), 'utf8').replace(/^﻿/, '');
  const [head, ...body] = parseCsv(text);
  const cols = head.map((h) => h.trim());
  return { cols, body };
}

/** Column index by header, failing loudly rather than reading the wrong one. */
function col(table, ...names) {
  for (const n of names) {
    const i = table.cols.indexOf(n);
    if (i >= 0) return i;
  }
  throw new Error('No column ' + names.join(' / ') + ' in ' + table.cols.join(', '));
}

/**
 * The directory shouts: "ANDAMAN AND NICOBAR ISLANDS", "SIKAR". Names already
 * in mixed case are left exactly as they are — "McLeod Ganj" is right and a
 * blanket title-case would break it.
 */
const SMALL = new Set(['and', 'of', 'the']);
function tidy(raw) {
  const s = (raw || '').replace(/\s+/g, ' ').trim();
  if (!s || s !== s.toUpperCase() || !/[A-Z]/.test(s)) return s;
  return s
    .toLowerCase()
    .split(' ')
    .map((w, i) => (i > 0 && SMALL.has(w) ? w : w.replace(/(^|[-(./])([a-z])/g, (m, p, ch) => p + ch.toUpperCase())))
    .join(' ');
}

/** A local name equal to the English one is noise, not a translation. */
function local(raw, en) {
  const s = (raw || '').replace(/\s+/g, ' ').trim();
  return s && s.toLowerCase() !== en.toLowerCase() ? s : '';
}

/* --------------------------------- states --------------------------------- */

const stateT = readCsv('administrative/1-state.csv');
const sCode = col(stateT, 'State Code');
const sName = col(stateT, 'State Name');
const states = stateT.body
  .map((r) => [Number(r[sCode]), tidy(r[sName])])
  .filter(([c, n]) => c && n)
  .sort((a, b) => a[1].localeCompare(b[1]));

/* -------------------------------- districts -------------------------------- */

const distT = readCsv('administrative/2-district.csv');
const dState = col(distT, 'State Code');
const dCode = col(distT, 'District Code');
const dName = col(distT, 'District Name');
const districts = distT.body
  .map((r) => [Number(r[dCode]), Number(r[dState]), tidy(r[dName])])
  .filter(([c, s, n]) => c && s && n)
  .sort((a, b) => a[2].localeCompare(b[2]));
const districtCodes = new Set(districts.map((d) => d[0]));

/* ------------------------------ sub-districts ------------------------------ */

const subT = readCsv('administrative/3-subdistrict.csv');
const subCode = col(subT, 'Sub-district Code');
const subName = col(subT, 'Sub-district Name');
const subNames = new Map(subT.body.map((r) => [Number(r[subCode]), tidy(r[subName])]));

/* --------------------------------- villages -------------------------------- */

const byDistrict = new Map(); // districtCode -> { subs: Map<subCode, idx>, s: [], v: [], t: [] }
function shard(code) {
  let s = byDistrict.get(code);
  if (!s) byDistrict.set(code, (s = { subs: new Map(), s: [], v: [], t: [] }));
  return s;
}

const vilT = readCsv('administrative/4-village.csv');
const vDist = col(vilT, 'District Code');
const vSub = col(vilT, 'Subdistrict Code');
const vSubName = col(vilT, 'Subdistrict Name (In English)');
const vCode = col(vilT, 'Village Code');
const vName = col(vilT, 'Village Name (In Englsih)', 'Village Name (In English)');
const vLocal = col(vilT, 'Village Name (In Local)');
const vStatus = col(vilT, 'Village Status');

let skipped = 0;
let villages = 0;
for (const r of vilT.body) {
  // Uninhabited and forest villages have nobody living in them to complain.
  if (r[vStatus] !== 'Inhabitant') {
    skipped++;
    continue;
  }
  const d = Number(r[vDist]);
  const code = Number(r[vCode]);
  const name = tidy(r[vName]);
  if (!districtCodes.has(d) || !code || !name) {
    skipped++;
    continue;
  }

  const s = shard(d);
  const sc = Number(r[vSub]);
  let si = s.subs.get(sc);
  if (si == null) {
    si = s.s.length;
    s.subs.set(sc, si);
    s.s.push(subNames.get(sc) || tidy(r[vSubName]));
  }
  s.v.push([code, name, local(r[vLocal], name), si]);
  villages++;
}

/* ---------------------------------- towns ---------------------------------- */

// The town list carries a state and no district; the municipal directory maps
// each town onto the villages it covers, and those carry the district. A town
// spread over two districts goes under the one most of it sits in.
const ulbT = readCsv('municipal/urban-local-body.csv');
const uCode = col(ulbT, 'Local Body Code');
const uName = col(ulbT, 'Local Body Name');
const uLocal = col(ulbT, 'Local Body Name (In Local)');

const munT = readCsv('municipal-directory.csv');
const mCode = col(munT, 'Localbody Code');
const mDist = col(munT, 'District Code');
const votes = new Map(); // ulb -> Map<district, count>
for (const r of munT.body) {
  const u = Number(r[mCode]);
  const d = Number(r[mDist]);
  if (!u || !d) continue;
  let m = votes.get(u);
  if (!m) votes.set(u, (m = new Map()));
  m.set(d, (m.get(d) || 0) + 1);
}

let towns = 0;
let townsUnplaced = 0;
for (const r of ulbT.body) {
  const code = Number(r[uCode]);
  const name = tidy(r[uName]);
  const m = votes.get(code);
  if (!code || !name || !m) {
    townsUnplaced++;
    continue;
  }
  const d = [...m.entries()].sort((a, b) => b[1] - a[1])[0][0];
  if (!districtCodes.has(d)) {
    townsUnplaced++;
    continue;
  }
  shard(d).t.push([code, name, local(r[uLocal], name)]);
  towns++;
}

/* ---------------------------------- write ---------------------------------- */

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'd'), { recursive: true });

// The index is what the first screen needs: every state and district, nothing
// else. Districts that ended up with no village and no town are left out so a
// list never offers a dead end.
const live = districts.filter(([c]) => byDistrict.has(c));
fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify({ s: states, d: live }));

let bytes = 0;
let largest = { code: 0, bytes: 0 };
for (const [code, s] of byDistrict) {
  s.v.sort((a, b) => a[1].localeCompare(b[1]));
  s.t.sort((a, b) => a[1].localeCompare(b[1]));
  const json = JSON.stringify({ s: s.s, v: s.v, t: s.t });
  fs.writeFileSync(path.join(OUT, 'd', code + '.json'), json);
  bytes += json.length;
  if (json.length > largest.bytes) largest = { code, bytes: json.length };
}

const mb = (n) => (n / 1024 / 1024).toFixed(1) + ' MB';
console.log(
  [
    'states        ' + states.length,
    'districts     ' + live.length + ' (of ' + districts.length + ')',
    'villages      ' + villages + ' (skipped ' + skipped + ' uninhabited or unplaceable)',
    'towns         ' + towns + ' (' + townsUnplaced + ' with no district)',
    'shards        ' + byDistrict.size + ', ' + mb(bytes) + ' total',
    'largest       d/' + largest.code + '.json ' + (largest.bytes / 1024).toFixed(0) + ' KB',
  ].join('\n')
);
