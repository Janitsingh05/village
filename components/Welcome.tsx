'use client';

import { useEffect, useMemo, useState } from 'react';
import Icon from './Icon';
import Logo from './Logo';
import { listVillages, rankByProximity, type NearbyVillage } from '@/lib/villages';
import { reverseGeocode, type Place } from '@/lib/geocode';
import PincodePicker from './PincodePicker';
import type { PincodePlace } from '@/lib/pincode';
import { fold } from '@/lib/pincode';
import {
  findDistrict,
  findState,
  loadDistrict,
  loadIndex,
  searchDirectory,
  searchDistricts,
  type DirDistrict,
  type DirectoryIndex,
  type DirectoryPlace,
} from '@/lib/directory';
import { languageChoicesFor, LANGUAGES, type Lang } from '@/lib/languages';
import { preloadLanguage, useI18n } from '@/lib/i18n';
import { setActiveVillage, type StoredPlace } from '@/lib/tenant';
import type { Village } from '@/lib/types';

type Step = 'place' | 'pincode' | 'village' | 'language';

/** Beyond this a "nearby" village is not nearby, it is just the least far. */
const NEARBY_KM = 40;
const SHOWN = 6;
/** A district can hold three thousand villages; past this, typing is faster than scrolling. */
const LISTED = 60;

/** What the language step and finish() need, whichever list it came from. */
interface Chosen {
  id: string;
  name: string;
  state: string;
  /** Set for a directory village, so the app can name it with no Firestore record. */
  place: StoredPlace | null;
}

/**
 * First run: where are you, which village, which language — in that order.
 *
 * The order is the point. Asking for a language first means asking a question
 * in a language the reader may not have; asking for the place first lets the
 * app work out which language to offer, so the only question left is one they
 * can answer by recognising their own script.
 *
 * Step one is deliberately bilingual and icon-led, because it is the one screen
 * that has to be readable before anything is known about the reader.
 *
 * Step two offers every village and town in India, not only the ones that have
 * joined. Joined villages come first and are marked; the rest come from the
 * government's directory (lib/directory.ts), so nobody is turned away because
 * their Panchayat has not signed up yet.
 */
export default function Welcome({ onDone }: { onDone: () => void }) {
  const { t, setLang } = useI18n();

  const [step, setStep] = useState<Step>('place');
  const [villages, setVillages] = useState<Village[] | null>(null);
  const [at, setAt] = useState<{ lat: number; lng: number } | null>(null);
  const [place, setPlace] = useState<Place | null>(null);
  const [locating, setLocating] = useState(false);
  const [gpsFailed, setGpsFailed] = useState(false);
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [search, setSearch] = useState('');

  const [index, setIndex] = useState<DirectoryIndex | null | undefined>(undefined);
  const [stateCode, setStateCode] = useState<number | null>(null);
  const [district, setDistrict] = useState<DirDistrict | null>(null);
  const [places, setPlaces] = useState<DirectoryPlace[] | null | undefined>(undefined);

  // Fetched up front: the list is needed the moment GPS returns, and starting
  // it now means the two waits overlap instead of stacking.
  useEffect(() => {
    let alive = true;
    listVillages()
      .then((list) => alive && setVillages(list))
      .catch(() => alive && setVillages([]));
    loadIndex().then((i) => alive && setIndex(i));
    return () => {
      alive = false;
    };
  }, []);

  // GPS or a pincode named a district: open it, so the reader's own village is
  // one search away instead of two dropdowns away. Only while nothing has been
  // picked by hand — a choice the reader made beats a guess.
  useEffect(() => {
    if (!index || !place || district) return;
    const found = findDistrict(index, place.district, place.state);
    if (found) {
      setStateCode(found.stateCode);
      setDistrict(found);
    } else {
      const state = findState(index, place.state);
      if (state) setStateCode(state.code);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, place]);

  useEffect(() => {
    if (!district) {
      setPlaces(undefined);
      return;
    }
    let alive = true;
    setPlaces(undefined);
    loadDistrict(district).then((list) => alive && setPlaces(list));
    return () => {
      alive = false;
    };
  }, [district]);

  /**
   * A pincode standing in for GPS.
   *
   * The directory carries coordinates, so six digits a villager already knows
   * produce the same thing a satellite fix would — and the ranking below cannot
   * tell the difference. This is the answer for the two people GPS fails: the
   * one who refuses the permission, and the one indoors on a phone that never
   * gets a lock.
   */
  function acceptPincode(pincode: PincodePlace) {
    if (pincode.lat != null && pincode.lng != null) {
      setAt({ lat: pincode.lat, lng: pincode.lng });
    }
    setDistrict(null);
    setPlace({
      place: pincode.name,
      district: pincode.district,
      state: pincode.state,
      display: [pincode.name, pincode.district, pincode.state].filter(Boolean).join(', '),
    });
    // The village under that post office is the likeliest answer; start the
    // search on it rather than on an empty box.
    setSearch(pincode.name);
    setStep('village');
  }

  function locate() {
    if (!('geolocation' in navigator)) {
      setGpsFailed(true);
      setStep('village');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const here = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setAt(here);
        try {
          // English on purpose, even though the reader may not want it: the
          // state name coming back is matched against STATE_LANGUAGE, whose
          // keys are English. A Devanagari "राजस्थान" would fall through to the
          // fuzzy match and a Tamil state name would not match at all — which
          // is exactly the language this step exists to work out.
          const found = await reverseGeocode(here.lat, here.lng, 'en');
          if (found) {
            setDistrict(null);
            setPlace(found);
          }
        } catch {
          /* the coordinates alone are still enough to sort by */
        }
        setLocating(false);
        setStep('village');
      },
      () => {
        // Denied, or no fix indoors. Not an error worth a red box — the list
        // and the search box work without it.
        setLocating(false);
        setGpsFailed(true);
        setStep('village');
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 300000 }
    );
  }

  const ranked = useMemo(
    () => rankByProximity(villages || [], at, { district: place?.district, state: place?.state }),
    [villages, at, place]
  );

  /**
   * Joined villages worth showing above the directory.
   *
   * With a district open, the ones in it. Otherwise the nearest, falling back
   * to every joined village: "Pick from a list" gives no place to rank by, and
   * a village typed in by hand has no coordinates to measure.
   */
  const nearby = useMemo<NearbyVillage[]>(() => {
    if (district) {
      const want = fold(district.name);
      return (villages || [])
        .filter((v) => fold(v.district) === want)
        .map((village) => ({ village, km: null }));
    }
    const close = ranked.filter((r) => r.km == null || r.km <= NEARBY_KM);
    if (close.length) return close.slice(0, SHOWN);
    if (ranked.length) return ranked.slice(0, SHOWN);
    return (villages || []).slice(0, SHOWN).map((village) => ({ village, km: null }));
  }, [ranked, villages, district]);

  /**
   * Joined villages matching what has been typed, best first.
   *
   * Ranked rather than filtered: typing "ram" should put Rampura at the top,
   * not somewhere below every village in Ramgarh district. A name that starts
   * with the query beats one that merely contains it, which beats a district
   * match — the order a person expects from every search box they have used.
   */
  const results = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return null;

    const scored: { village: Village; score: number }[] = [];
    for (const v of villages || []) {
      const names = [v.name, v.nameEn].filter(Boolean).map((n) => n.toLowerCase());
      const where = [v.district, v.state].filter(Boolean).map((n) => n.toLowerCase());

      let score = 0;
      if (names.some((n) => n.startsWith(q))) score = 3;
      else if (names.some((n) => n.includes(q))) score = 2;
      else if (where.some((n) => n.includes(q))) score = 1;

      if (score) scored.push({ village: v, score });
    }

    return scored
      .sort((a, b) => b.score - a.score || a.village.name.localeCompare(b.village.name))
      .slice(0, 12)
      .map((r) => r.village);
  }, [search, villages]);

  /**
   * The directory's places for the open district, minus any that have joined.
   *
   * A joined village is listed above with its Sarpanch; offering its directory
   * twin as well would let a villager file into an id nobody reads.
   */
  const directory = useMemo(() => {
    if (!places) return places;
    const joined = new Set(
      (villages || [])
        .filter((v) => district && fold(v.district) === fold(district.name))
        .flatMap((v) => [fold(v.name), fold(v.nameEn)])
        .filter(Boolean)
    );
    const open = joined.size ? places.filter((p) => !joined.has(fold(p.name))) : places;
    const q = search.trim();
    return q ? searchDirectory(open, q, LISTED) : open.slice(0, LISTED);
  }, [places, villages, district, search]);

  const districtMatches = useMemo(
    () => (index && !district && search.trim() ? searchDistricts(index, search) : []),
    [index, district, search]
  );

  function chooseState(code: number | null) {
    setStateCode(code);
    setDistrict(null);
  }

  function chooseDistrict(d: DirDistrict | null) {
    setDistrict(d);
    if (d) setStateCode(d.stateCode);
    setSearch('');
  }

  function warm(state: string) {
    // Warm both dictionaries now so the choice on the next screen is instant.
    languageChoicesFor(state).options.forEach(preloadLanguage);
  }

  function pick(village: Village) {
    setChosen({ id: village.id, name: village.name, state: village.state, place: null });
    warm(village.state);
    setStep('language');
  }

  function pickPlace(p: DirectoryPlace) {
    setChosen({
      id: p.id,
      name: p.nameLocal || p.name,
      state: p.state,
      place: { id: p.id, name: p.name, nameLocal: p.nameLocal, district: p.district, state: p.state },
    });
    warm(p.state);
    setStep('language');
  }

  function finish(code: Lang) {
    if (chosen) setActiveVillage(chosen.id, chosen.place);
    setLang(code);
    onDone();
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col px-5 py-8">
      <Logo variant="full" className="mx-auto h-24 w-24" />

      {step === 'place' && (
        <PlaceStep
          locating={locating}
          onLocate={locate}
          onPincode={() => setStep('pincode')}
          onSkip={() => setStep('village')}
        />
      )}

      {step === 'pincode' && (
        <div className="mt-8">
          <h1 className="text-center text-2xl font-extrabold leading-tight text-slate-900">
            आपका पिनकोड क्या है?
          </h1>
          <p className="mt-1 text-center text-lg font-semibold text-slate-500">
            What is your pincode?
          </p>
          <div className="mt-6">
            <PincodePicker onPick={acceptPincode} autoFocus />
          </div>
          <button
            onClick={() => setStep('place')}
            className="mt-6 w-full text-center text-sm font-semibold text-slate-500"
          >
            ← वापस · Back
          </button>
        </div>
      )}

      {step === 'village' && (
        <VillageStep
          place={place}
          gpsFailed={gpsFailed}
          loading={villages === null}
          nearby={nearby}
          results={results}
          search={search}
          onSearch={setSearch}
          onPick={pick}
          onRetryGps={locate}
          index={index}
          stateCode={stateCode}
          district={district}
          directory={directory}
          districtMatches={districtMatches}
          totalInDistrict={places ? places.length : null}
          onState={chooseState}
          onDistrict={chooseDistrict}
          onPickPlace={pickPlace}
        />
      )}

      {step === 'language' && chosen && (
        <LanguageStep village={chosen} onPick={finish} onBack={() => setStep('village')} />
      )}

      <p className="mt-auto pt-8 text-center text-[11px] text-slate-500">{t('more.aboutSub')}</p>
    </main>
  );
}

/* --------------------------------- step 1 --------------------------------- */

/**
 * The only screen written in two languages at once.
 *
 * Nothing is known about the reader yet, so the safe move is to say it twice
 * and lean on the icon — a map pin means the same thing in every state.
 */
function PlaceStep({
  locating,
  onLocate,
  onPincode,
  onSkip,
}: {
  locating: boolean;
  onLocate: () => void;
  onPincode: () => void;
  onSkip: () => void;
}) {
  return (
    <div className="mt-8">
      <h1 className="text-center text-2xl font-extrabold leading-tight text-slate-900">
        आपका गाँव कौन सा है?
      </h1>
      <p className="mt-1 text-center text-lg font-semibold text-slate-500">
        Which village are you in?
      </p>

      <button
        onClick={onLocate}
        disabled={locating}
        className="mt-8 flex w-full items-center gap-4 rounded-3xl bg-brand-700 p-5 text-white shadow-cta transition active:scale-[0.99] disabled:opacity-70"
      >
        <span className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-white/15">
          <Icon name="pin" className="h-7 w-7" strokeWidth={2} />
        </span>
        <span className="min-w-0 flex-1 text-left">
          <span className="block text-lg font-bold leading-tight">
            {locating ? 'ढूँढ रहे हैं…' : 'मेरी जगह पता करें'}
          </span>
          <span className="mt-0.5 block text-sm leading-snug text-brand-100">
            {locating ? 'Finding you…' : 'Use my location'}
          </span>
        </span>
      </button>

      <button
        onClick={onPincode}
        className="mt-3 flex w-full items-center gap-4 rounded-3xl border-2 border-slate-200 bg-white p-5 transition active:scale-[0.99]"
      >
        <span className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-brand-50 text-brand-700">
          <Icon name="doc" className="h-7 w-7" />
        </span>
        <span className="min-w-0 flex-1 text-left">
          <span className="block text-lg font-bold leading-tight text-slate-800">
            पिनकोड से ढूँढें
          </span>
          <span className="mt-0.5 block text-sm leading-snug text-slate-500">
            Find by pincode
          </span>
        </span>
      </button>

      <button
        onClick={onSkip}
        className="mt-3 flex w-full items-center gap-4 rounded-3xl border-2 border-slate-200 bg-white p-5 transition active:scale-[0.99]"
      >
        <span className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-slate-100 text-slate-500">
          <Icon name="list" className="h-7 w-7" />
        </span>
        <span className="min-w-0 flex-1 text-left">
          <span className="block text-lg font-bold leading-tight text-slate-800">
            सूची में से चुनें
          </span>
          <span className="mt-0.5 block text-sm leading-snug text-slate-500">
            Pick from a list
          </span>
        </span>
      </button>

      <p className="mt-6 text-center text-xs leading-relaxed text-slate-500">
        जगह सिर्फ़ आपका गाँव ढूँढने के लिए — कहीं सहेजी नहीं जाती।
        <br />
        Location is used only to find your village.
      </p>
    </div>
  );
}

/* --------------------------------- step 2 --------------------------------- */

/**
 * Choosing a village, the way a search box is expected to behave.
 *
 * Two lists under one box. Villages that have joined GaonConnect come first,
 * marked, because a complaint there reaches a named Sarpanch. Under them, every
 * village and town in the chosen district from the government's directory —
 * a complaint there is public at once and waiting for that Panchayat when it
 * joins, which beats telling someone their village does not exist.
 *
 * GPS or a pincode opens the district on its own; without either, two
 * dropdowns get there, or typing a district's name into the box.
 */
function VillageStep({
  place,
  gpsFailed,
  loading,
  nearby,
  results,
  search,
  onSearch,
  onPick,
  onRetryGps,
  index,
  stateCode,
  district,
  directory,
  districtMatches,
  totalInDistrict,
  onState,
  onDistrict,
  onPickPlace,
}: {
  place: Place | null;
  gpsFailed: boolean;
  loading: boolean;
  nearby: NearbyVillage[];
  results: Village[] | null;
  search: string;
  onSearch: (q: string) => void;
  onPick: (v: Village) => void;
  onRetryGps: () => void;
  /** undefined while loading, null if the directory could not be fetched. */
  index: DirectoryIndex | null | undefined;
  stateCode: number | null;
  district: DirDistrict | null;
  /** undefined while the district loads, null if it failed. */
  directory: DirectoryPlace[] | null | undefined;
  districtMatches: DirDistrict[];
  totalInDistrict: number | null;
  onState: (code: number | null) => void;
  onDistrict: (d: DirDistrict | null) => void;
  onPickPlace: (p: DirectoryPlace) => void;
}) {
  const searching = results !== null;
  const joined: NearbyVillage[] = searching
    ? results.map((village) => ({ village, km: null }))
    : nearby;
  const stateDistricts = index && stateCode ? index.districts.filter((d) => d.stateCode === stateCode) : [];
  const nothingAtAll =
    !loading &&
    joined.length === 0 &&
    districtMatches.length === 0 &&
    (district ? directory !== undefined && (directory?.length ?? 0) === 0 : searching);

  return (
    <div className="mt-6">
      {place && !searching && (
        <p className="flex items-center justify-center gap-1.5 rounded-full bg-brand-50 px-4 py-2 text-sm font-semibold text-brand-800">
          <Icon name="pin" className="h-4 w-4 shrink-0" />
          <span className="truncate">{place.display}</span>
        </p>
      )}

      <h1 className="mt-5 text-center text-xl font-extrabold text-slate-900">अपना गाँव / शहर चुनें</h1>
      <p className="mt-0.5 text-center text-base font-semibold text-slate-500">
        Choose your village or town
      </p>

      {/* Where — the directory is split by district, so this is what opens it. */}
      {index && (
        <div className="mt-5 grid grid-cols-2 gap-2">
          <label className="block">
            <span className="block text-xs font-bold text-slate-700">
              राज्य <span className="font-normal text-slate-500">/ State</span>
            </span>
            <select
              value={stateCode ?? ''}
              onChange={(e) => onState(e.target.value ? Number(e.target.value) : null)}
              className="field mt-1 py-2.5 text-sm"
            >
              <option value="">— चुनें —</option>
              {index.states.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="block text-xs font-bold text-slate-700">
              ज़िला <span className="font-normal text-slate-500">/ District</span>
            </span>
            <select
              value={district?.code ?? ''}
              disabled={!stateCode}
              onChange={(e) =>
                onDistrict(stateDistricts.find((d) => d.code === Number(e.target.value)) ?? null)
              }
              className="field mt-1 py-2.5 text-sm disabled:opacity-50"
            >
              <option value="">— चुनें —</option>
              {stateDistricts.map((d) => (
                <option key={d.code} value={d.code}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      <label htmlFor="village-search" className="mt-4 block text-sm font-bold text-slate-800">
        {district ? 'गाँव या शहर का नाम' : 'गाँव या ज़िले का नाम'}{' '}
        <span className="font-normal text-slate-500">
          / {district ? 'Village or town name' : 'Village or district name'}
        </span>
      </label>
      <div className="relative mt-1.5">
        <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-slate-500">
          <Icon name="pin" className="h-5 w-5" />
        </span>
        <input
          id="village-search"
          value={search}
          onChange={(e) => onSearch(e.target.value)}
          autoComplete="off"
          enterKeyHint="search"
          placeholder={district ? 'नाम लिखें / Type a name' : 'जैसे: सीकर / e.g. Sikar'}
          className="field pl-12 pr-11"
        />
        {search && (
          <button
            type="button"
            onClick={() => onSearch('')}
            aria-label="साफ़ करें / Clear"
            className="absolute right-3 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-full bg-slate-100 text-slate-500"
          >
            <Icon name="plus" className="h-4 w-4 rotate-45" strokeWidth={2.6} />
          </button>
        )}
      </div>

      {/* Joined villages: these have a Sarpanch on the other end. */}
      {loading ? (
        <div className="mt-4 space-y-2">
          {[0, 1].map((i) => (
            <div key={i} className="h-16 animate-pulse rounded-2xl bg-slate-100" />
          ))}
        </div>
      ) : (
        joined.length > 0 && (
          <>
            <SectionLabel>GaonConnect पर · Already joined</SectionLabel>
            <ul className="space-y-2">
              {joined.map(({ village, km }) => (
                <li key={village.id}>
                  <button
                    onClick={() => onPick(village)}
                    className="flex w-full items-center gap-3 rounded-2xl bg-white p-4 text-left shadow-card ring-2 ring-brand-100 transition active:scale-[0.99]"
                  >
                    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-brand-600 text-white">
                      <Icon name="shield" className="h-5 w-5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-base font-bold text-slate-900">
                        <Highlight text={village.name} query={search} />
                      </span>
                      <span className="block truncate text-xs text-slate-500">
                        {[village.district, village.state].filter(Boolean).join(', ')}
                      </span>
                    </span>
                    {km != null ? (
                      <span className="shrink-0 rounded-lg bg-slate-100 px-2 py-1 text-[11px] font-bold text-slate-500">
                        {km < 1 ? '<1' : Math.round(km)} km
                      </span>
                    ) : (
                      <span className="shrink-0 rounded-lg bg-brand-50 px-2 py-1 text-[11px] font-bold text-brand-700">
                        ✓
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )
      )}

      {/* No district yet: typing a district's name is the quickest way in. */}
      {!district && districtMatches.length > 0 && (
        <>
          <SectionLabel>ज़िला · District</SectionLabel>
          <ul className="space-y-2">
            {districtMatches.map((d) => (
              <li key={d.code}>
                <button
                  onClick={() => onDistrict(d)}
                  className="flex w-full items-center gap-3 rounded-2xl bg-white p-3.5 text-left shadow-card transition active:scale-[0.99]"
                >
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-slate-100 text-slate-600">
                    <Icon name="grid" className="h-5 w-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-base font-bold text-slate-900">
                      <Highlight text={d.name} query={search} />
                    </span>
                    <span className="block truncate text-xs text-slate-500">{d.state}</span>
                  </span>
                  <Icon name="back" className="h-4 w-4 shrink-0 rotate-180 text-slate-400" />
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      {!district && index && !searching && (
        <p className="mt-5 rounded-2xl bg-slate-50 px-4 py-3 text-center text-sm leading-relaxed text-slate-600">
          ऊपर अपना राज्य और ज़िला चुनें — उसके सारे गाँव और शहर दिखेंगे।
          <br />
          <span className="text-slate-500">Pick your state and district to see every village and town in it.</span>
        </p>
      )}

      {/* Every village and town in the district, from the government's directory. */}
      {district && (
        <>
          <SectionLabel>
            {district.name} · {searching ? 'खोज के नतीजे · Results' : 'सभी गाँव और शहर · All places'}
          </SectionLabel>
          {directory === undefined ? (
            <div className="space-y-2">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-14 animate-pulse rounded-2xl bg-slate-100" />
              ))}
            </div>
          ) : directory === null ? (
            <p className="rounded-2xl bg-amber-50 px-4 py-3 text-center text-sm text-amber-900">
              सूची नहीं खुली — नेटवर्क देखकर फिर कोशिश करें।
              <br />
              Could not load the list — check your connection and try again.
            </p>
          ) : (
            <ul className="space-y-1.5">
              {directory.map((p) => (
                <li key={p.id}>
                  <button
                    onClick={() => onPickPlace(p)}
                    className="flex w-full items-center gap-3 rounded-2xl bg-white px-3.5 py-3 text-left shadow-card transition active:scale-[0.99]"
                  >
                    <span
                      className={
                        'grid h-9 w-9 shrink-0 place-items-center rounded-full ' +
                        (p.kind === 'town' ? 'bg-amber-50 text-amber-700' : 'bg-brand-50 text-brand-600')
                      }
                    >
                      <Icon name={p.kind === 'town' ? 'grid' : 'home'} className="h-[18px] w-[18px]" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-bold text-slate-900">
                        {p.nameLocal ? (
                          <>
                            {p.nameLocal}{' '}
                            <span className="font-semibold text-slate-500">
                              · <Highlight text={p.name} query={search} />
                            </span>
                          </>
                        ) : (
                          <Highlight text={p.name} query={search} />
                        )}
                      </span>
                      <span className="block truncate text-xs text-slate-500">
                        {p.kind === 'town' ? 'शहर / कस्बा · Town' : 'तहसील · Tehsil: ' + p.subdistrict}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {directory && totalInDistrict != null && !searching && totalInDistrict > directory.length && (
            <p className="mt-3 text-center text-xs text-slate-500">
              {totalInDistrict} में से {directory.length} दिखाए — नाम लिखकर खोजें।
              <br />
              Showing {directory.length} of {totalInDistrict}. Type a name to find yours.
            </p>
          )}

          <button
            onClick={() => onDistrict(null)}
            className="mt-4 w-full text-center text-sm font-semibold text-brand-700"
          >
            ज़िला बदलें · Change district
          </button>
        </>
      )}

      {nothingAtAll && (
        <p className="mt-4 rounded-3xl bg-white p-6 text-center text-sm leading-relaxed text-slate-500 shadow-card">
          <span className="font-bold text-slate-700">“{search}” नहीं मिला।</span>
          <br />
          {district
            ? 'नाम की वर्तनी बदलकर देखें, या ज़िला बदलें।'
            : 'ऊपर से राज्य और ज़िला चुनें।'}
          <br />
          <span className="text-slate-500">
            {district ? 'Try another spelling, or another district.' : 'Pick your state and district above.'}
          </span>
        </p>
      )}

      {index === null && (
        <p className="mt-4 rounded-2xl bg-amber-50 px-4 py-3 text-center text-sm text-amber-900">
          पूरे भारत की सूची नहीं खुली — नेटवर्क देखकर फिर खोलें।
          <br />
          The all-India list could not load. Check your connection.
        </p>
      )}

      {gpsFailed && !searching && (
        <button
          onClick={onRetryGps}
          className="mt-4 w-full text-center text-sm font-semibold text-brand-700"
        >
          फिर से जगह पता करें · Try location again
        </button>
      )}

      {/* Required by the Government Open Data License the directory is published under. */}
      <p className="mt-6 text-center text-[10px] leading-snug text-slate-400">
        गाँवों की सूची: स्थानीय शासन निर्देशिका (LGD), पंचायती राज मंत्रालय, भारत सरकार
        <br />
        Village list: Local Government Directory, Ministry of Panchayati Raj, Govt. of India (GODL-India)
      </p>
    </div>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="mb-2 mt-5 px-1 text-xs font-semibold uppercase tracking-wider text-slate-500">{children}</p>
  );
}

/** The matched part of a name, marked — so it is obvious why a row is listed. */
function Highlight({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  if (!q) return <>{text}</>;

  const at = text.toLowerCase().indexOf(q.toLowerCase());
  if (at < 0) return <>{text}</>;

  return (
    <>
      {text.slice(0, at)}
      <mark className="bg-brand-100 text-brand-900">{text.slice(at, at + q.length)}</mark>
      {text.slice(at + q.length)}
    </>
  );
}

/* --------------------------------- step 3 --------------------------------- */

/**
 * Two buttons, each written in its own script.
 *
 * No English gloss under the endonym, no flags. Someone who reads only Tamil
 * recognises தமிழ் the way they recognise a shop sign; adding "Tamil" beneath
 * it in Latin letters helps only the people who never needed the screen.
 */
function LanguageStep({
  village,
  onPick,
  onBack,
}: {
  village: { name: string; state: string };
  onPick: (code: Lang) => void;
  onBack: () => void;
}) {
  const { options, pending } = languageChoicesFor(village.state);

  return (
    <div className="mt-6">
      <p className="text-center text-sm font-semibold text-slate-500">{village.name}</p>
      <h1 className="mt-2 text-center text-xl font-extrabold text-slate-900">
        भाषा चुनें
      </h1>
      <p className="mt-0.5 text-center text-base font-semibold text-slate-500">
        Choose a language
      </p>

      <div className="mt-8 space-y-3">
        {options.map((code) => (
          <button
            key={code}
            onClick={() => onPick(code)}
            lang={code}
            dir={LANGUAGES[code].rtl ? 'rtl' : 'ltr'}
            className="w-full rounded-3xl border-2 border-slate-200 bg-white px-5 py-6 text-center text-2xl font-extrabold text-slate-900 shadow-card transition active:scale-[0.99]"
          >
            {LANGUAGES[code].endonym}
          </button>
        ))}
      </div>

      {pending && (
        // Said out loud rather than hidden: this state's language exists in the
        // app's plans and not yet in its files, and a villager in Tamil Nadu
        // being handed Hindi deserves to know that is a gap, not a decision
        // about what they speak.
        <p className="mt-5 rounded-2xl bg-amber-50 px-4 py-3 text-center text-[13px] leading-snug text-amber-900">
          <span lang={pending} className="font-bold">
            {LANGUAGES[pending].endonym}
          </span>{' '}
          अभी तैयार नहीं है · not ready yet
        </p>
      )}

      <button onClick={onBack} className="mt-6 w-full text-center text-sm font-semibold text-slate-500">
        ← गाँव बदलें · Change village
      </button>
    </div>
  );
}
