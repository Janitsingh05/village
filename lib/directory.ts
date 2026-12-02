'use client';

/**
 * Every village and town in India, from the government's Local Government
 * Directory, shipped with the app.
 *
 * Firestore's `villages` collection holds the places that have joined — the
 * ones with a Sarpanch on the other end. This is everything else. A villager
 * whose village has not joined can still pick it and file a complaint: it is
 * stored at villages/<directory id>/complaints like any other, it is public
 * like any other, and when that Panchayat comes on under the same id the feed
 * is already there for them.
 *
 * Built by `npm run lgd` into public/lgd: one index of states and districts,
 * and one file per district, so a phone only ever downloads the district it is
 * looking at. See scripts/build-lgd.mjs for the source and its licence.
 */

import { fold } from './pincode';

export type PlaceKind = 'village' | 'town';

export interface DirectoryPlace {
  /** Tenant id, e.g. lgd-79-v82265. Stable: built from the directory's own codes. */
  id: string;
  kind: PlaceKind;
  /** English name, as the directory spells it. */
  name: string;
  /** The name in the state's own script, where the directory has one. */
  nameLocal: string;
  subdistrict: string;
  district: string;
  districtCode: number;
  state: string;
}

export interface DirState {
  code: number;
  name: string;
}

export interface DirDistrict {
  code: number;
  name: string;
  stateCode: number;
  state: string;
}

export interface DirectoryIndex {
  states: DirState[];
  districts: DirDistrict[];
}

/* --------------------------------- loading --------------------------------- */

let indexPromise: Promise<DirectoryIndex | null> | null = null;

export function loadIndex(): Promise<DirectoryIndex | null> {
  if (!indexPromise) {
    indexPromise = fetch('/lgd/index.json', { cache: 'force-cache' })
      .then((res) => (res.ok ? res.json() : null))
      .then((raw: { s: [number, string][]; d: [number, number, string][] } | null) => {
        if (!raw) return null;
        const states = raw.s.map(([code, name]) => ({ code, name }));
        const stateName = new Map(states.map((s) => [s.code, s.name]));
        const districts = raw.d.map(([code, stateCode, name]) => ({
          code,
          name,
          stateCode,
          state: stateName.get(stateCode) || '',
        }));
        return { states, districts };
      })
      .catch(() => null);
    // A failed fetch must not be remembered: the next attempt may have signal.
    indexPromise.then((v) => {
      if (!v) indexPromise = null;
    });
  }
  return indexPromise;
}

const districts = new Map<number, Promise<DirectoryPlace[] | null>>();

/** Every town and village in one district, towns first, each list A–Z. */
export function loadDistrict(district: DirDistrict): Promise<DirectoryPlace[] | null> {
  const cached = districts.get(district.code);
  if (cached) return cached;

  const request = fetch('/lgd/d/' + district.code + '.json', { cache: 'force-cache' })
    .then((res) => (res.ok ? res.json() : null))
    .then(
      (raw: { s: string[]; v: [number, string, string, number][]; t: [number, string, string][] } | null) => {
        if (!raw) return null;
        const base = { district: district.name, districtCode: district.code, state: district.state };
        const towns: DirectoryPlace[] = raw.t.map(([code, name, nameLocal]) => ({
          ...base,
          id: directoryId('town', district.code, code),
          kind: 'town',
          name,
          nameLocal,
          subdistrict: '',
        }));
        const villages: DirectoryPlace[] = raw.v.map(([code, name, nameLocal, sub]) => ({
          ...base,
          id: directoryId('village', district.code, code),
          kind: 'village',
          name,
          nameLocal,
          subdistrict: raw.s[sub] || '',
        }));
        return [...towns, ...villages];
      }
    )
    .catch(() => null);

  districts.set(district.code, request);
  request.then((v) => {
    if (!v) districts.delete(district.code);
  });
  return request;
}

/* ----------------------------------- ids ----------------------------------- */

/**
 * The district rides in the id so a bare `?v=` link can be resolved to a name
 * on a phone that has never seen it — one district file, no national lookup.
 * `v` and `t` keep the two code spaces apart: a village and a town may share a
 * number.
 */
export function directoryId(kind: PlaceKind, districtCode: number, code: number): string {
  return 'lgd-' + districtCode + '-' + (kind === 'town' ? 't' : 'v') + code;
}

const ID_RE = /^lgd-(\d+)-([vt])(\d+)$/;

export function isDirectoryId(id: string): boolean {
  return ID_RE.test(id || '');
}

/** The directory's own code for the place: 277601 for lgd-114-t277601. */
export function directoryCode(id: string): string {
  const m = ID_RE.exec(id || '');
  return m ? m[3] : '';
}

export async function resolveDirectoryPlace(id: string): Promise<DirectoryPlace | null> {
  const m = ID_RE.exec(id || '');
  if (!m) return null;
  const index = await loadIndex();
  const district = index?.districts.find((d) => d.code === Number(m[1]));
  if (!district) return null;
  const list = await loadDistrict(district);
  return list?.find((p) => p.id === id) ?? null;
}

/* --------------------------------- matching -------------------------------- */

/** What the directory and the geocoders disagree on, removed before comparing. */
function bare(s: string): string {
  return fold((s || '').toLowerCase().replace(/\b(district|distt?|zila|jila)\b\.?/g, ''));
}

/**
 * Districts the pincode directory and the map still call by an older name.
 *
 * Keyed by the folded old name, or state:name where the old name is still a
 * different district elsewhere — Bijapur is Vijayapura in Karnataka and still
 * Bijapur in Chhattisgarh. Sikkim renamed all four of its districts after
 * places, which no amount of fuzzy matching would find.
 */
const ALIASES: Record<string, string> = {
  [bare('Firozepur')]: 'Ferozepur',
  [bare('Hoshangabad')]: 'Narmadapuram',
  [bare('Gurgaon')]: 'Gurugram',
  [bare('Allahabad')]: 'Prayagraj',
  [bare('Faizabad')]: 'Ayodhya',
  [bare('Mewat')]: 'Nuh',
  [bare('Bangalore')]: 'Bengaluru Urban',
  [bare('Bangalore Urban')]: 'Bengaluru Urban',
  [bare('Bangalore Rural')]: 'Bengaluru Rural',
  [bare('Mysore')]: 'Mysuru',
  [bare('Gulbarga')]: 'Kalaburagi',
  [bare('Belgaum')]: 'Belagavi',
  [bare('Karnataka') + ':' + bare('Bijapur')]: 'Vijayapura',
  [bare('Sikkim') + ':' + bare('East')]: 'Gangtok',
  [bare('Sikkim') + ':' + bare('North')]: 'Mangan',
  [bare('Sikkim') + ':' + bare('South')]: 'Namchi',
  [bare('Sikkim') + ':' + bare('West')]: 'Gyalshing',
  [bare('Sikkim') + ':' + bare('East Sikkim')]: 'Gangtok',
  [bare('Sikkim') + ':' + bare('North Sikkim')]: 'Mangan',
  [bare('Sikkim') + ':' + bare('South Sikkim')]: 'Namchi',
  [bare('Sikkim') + ':' + bare('West Sikkim')]: 'Gyalshing',
};

/**
 * The directory's district for a name from GPS or a pincode.
 *
 * Neither source spells it the way the directory does ("Sikar District",
 * "Gurgaon" for Gurugram's older name stays unmatched and the reader picks it
 * from the list instead), so names are compared folded, inside the given state
 * when there is one.
 */
export function findDistrict(
  index: DirectoryIndex,
  districtName: string,
  stateName?: string
): DirDistrict | null {
  let want = bare(districtName);
  if (!want) return null;

  const state = stateName ? findState(index, stateName) : null;
  const alias = (state && ALIASES[bare(state.name) + ':' + want]) || ALIASES[want];
  if (alias) want = bare(alias);
  const pool = state ? index.districts.filter((d) => d.stateCode === state.code) : index.districts;

  return (
    pool.find((d) => bare(d.name) === want) ||
    pool.find((d) => {
      const have = bare(d.name);
      return have.length > 3 && want.length > 3 && (have.startsWith(want) || want.startsWith(have));
    }) ||
    null
  );
}

export function findState(index: DirectoryIndex, name: string): DirState | null {
  const want = bare(name);
  if (!want) return null;
  return index.states.find((s) => bare(s.name) === want) || null;
}

/** The name to show, in the reader's language where the directory has it. */
export function placeName(place: Pick<DirectoryPlace, 'name' | 'nameLocal'>, lang: string): string {
  return lang === 'en' ? place.name : place.nameLocal || place.name;
}

/**
 * Places matching what was typed, best first.
 *
 * Typed in Latin letters, the match is on the folded form, so Rampura finds
 * Rampur and Ramapura. Typed in the local script, it is matched as written —
 * there is nothing to fold, and most villages have no local name at all, which
 * is why the English one is always searched too.
 */
export function searchDirectory(list: DirectoryPlace[], term: string, limit = 50): DirectoryPlace[] {
  const raw = term.trim().toLowerCase();
  if (!raw) return [];
  const q = fold(raw);

  const scored: { p: DirectoryPlace; score: number }[] = [];
  for (const p of list) {
    const en = fold(p.name);
    const loc = p.nameLocal.toLowerCase();
    let score = 0;
    if (q && en === q) score = 5;
    else if (q && en.startsWith(q)) score = 4;
    else if (loc && loc.startsWith(raw)) score = 4;
    else if (q && en.includes(q)) score = 2;
    else if (loc && loc.includes(raw)) score = 2;
    else if (q && fold(p.subdistrict).startsWith(q)) score = 1;
    if (score) {
      // A town outranks a village of the same score: more people live there.
      scored.push({ p, score: score + (p.kind === 'town' ? 0.5 : 0) });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score || a.p.name.localeCompare(b.p.name))
    .slice(0, limit)
    .map((s) => s.p);
}

export function searchDistricts(index: DirectoryIndex, term: string, limit = 8): DirDistrict[] {
  const q = bare(term);
  if (q.length < 2) return [];
  return index.districts
    .filter((d) => bare(d.name).startsWith(q))
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, limit);
}
