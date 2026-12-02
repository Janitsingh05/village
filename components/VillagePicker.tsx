'use client';

import { useEffect, useMemo, useState } from 'react';
import Icon from './Icon';
import { listVillages } from '@/lib/villages';
import { fold } from '@/lib/pincode';
import {
  loadDistrict,
  loadIndex,
  searchDirectory,
  searchDistricts,
  type DirDistrict,
  type DirectoryIndex,
  type DirectoryPlace,
} from '@/lib/directory';
import { useI18n } from '@/lib/i18n';
import type { Village } from '@/lib/types';

export interface PickedVillage {
  id: string;
  /** In the place's own script where the directory has it. */
  name: string;
  nameEn: string;
  district: string;
  state: string;
  /** Already on GaonConnect, with a record and maybe a Sarpanch. */
  joined: boolean;
}

/** A district can hold three thousand villages; past this, typing is faster than scrolling. */
const LISTED = 40;
const JOINED_SHOWN = 6;

/**
 * Which village an applicant runs: any in India, not only the ones that joined.
 *
 * The Sarpanch side of the welcome screen's picker. A dropdown of joined
 * villages was the only choice before, which meant a Sarpanch could apply only
 * for a village somebody had already onboarded — and the villagers of every
 * other one were filing complaints into a queue nobody could ever be approved
 * to read.
 *
 * Every button is type="button": this sits inside the registration form, and
 * a bare button there submits it.
 */
export default function VillagePicker({
  value,
  onChange,
}: {
  value: PickedVillage | null;
  onChange: (v: PickedVillage | null) => void;
}) {
  const { t } = useI18n();
  const [villages, setVillages] = useState<Village[] | null>(null);
  const [index, setIndex] = useState<DirectoryIndex | null | undefined>(undefined);
  const [stateCode, setStateCode] = useState<number | null>(null);
  const [district, setDistrict] = useState<DirDistrict | null>(null);
  const [places, setPlaces] = useState<DirectoryPlace[] | null | undefined>(undefined);
  const [search, setSearch] = useState('');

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

  const q = search.trim();

  const joined = useMemo(() => {
    let list = villages || [];
    if (district) list = list.filter((v) => fold(v.district) === fold(district.name));
    if (q) {
      const lower = q.toLowerCase();
      list = list.filter((v) =>
        [v.name, v.nameEn, district ? '' : v.district].some((n) => n && n.toLowerCase().includes(lower))
      );
    }
    return list.slice(0, JOINED_SHOWN);
  }, [villages, district, q]);

  /** The district's places minus the ones listed above as joined. */
  const open = useMemo(() => {
    if (!places) return places;
    const twins = new Set(
      (villages || [])
        .filter((v) => district && fold(v.district) === fold(district.name))
        .flatMap((v) => [v.id, fold(v.name), fold(v.nameEn)])
        .filter(Boolean)
    );
    return twins.size ? places.filter((p) => !twins.has(p.id) && !twins.has(fold(p.name))) : places;
  }, [places, villages, district]);

  const listed = useMemo(
    () => (open ? (q ? searchDirectory(open, q, LISTED) : open.slice(0, LISTED)) : open),
    [open, q]
  );

  const districtMatches = useMemo(
    () => (index && !district && q ? searchDistricts(index, q) : []),
    [index, district, q]
  );

  const stateDistricts = index && stateCode ? index.districts.filter((d) => d.stateCode === stateCode) : [];

  function chooseDistrict(d: DirDistrict | null) {
    setDistrict(d);
    if (d) setStateCode(d.stateCode);
    setSearch('');
  }

  function pickJoined(v: Village) {
    onChange({
      id: v.id,
      name: v.name,
      nameEn: v.nameEn,
      district: v.district,
      state: v.state,
      joined: true,
    });
  }

  function pickPlace(p: DirectoryPlace) {
    onChange({
      id: p.id,
      name: p.nameLocal || p.name,
      nameEn: p.name,
      district: p.district,
      state: p.state,
      joined: false,
    });
  }

  if (value) {
    return (
      <div className="rounded-2xl bg-white p-3.5 shadow-card ring-2 ring-brand-100">
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-brand-600 text-white">
            <Icon name={value.joined ? 'shield' : 'home'} className="h-5 w-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[15px] font-bold text-slate-900" data-testid="picked-village">
              {value.name}
              {value.nameEn && value.nameEn !== value.name && (
                <span className="font-semibold text-slate-500"> · {value.nameEn}</span>
              )}
            </span>
            <span className="block truncate text-xs text-slate-500">
              {[value.district, value.state].filter(Boolean).join(', ')}
            </span>
          </span>
          <button
            type="button"
            onClick={() => onChange(null)}
            className="shrink-0 rounded-lg px-2.5 py-1.5 text-sm font-semibold text-brand-700 hover:bg-brand-50"
          >
            {t('picker.change')}
          </button>
        </div>
        {!value.joined && (
          <p className="mt-2.5 rounded-xl bg-amber-50 px-3 py-2 text-xs leading-snug text-amber-900">
            {t('picker.notJoined')}
          </p>
        )}
      </div>
    );
  }

  const nothing =
    q !== '' &&
    joined.length === 0 &&
    districtMatches.length === 0 &&
    (district ? listed !== undefined && (listed?.length ?? 0) === 0 : index !== undefined);

  return (
    <div>
      {index && (
        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className="block text-xs font-bold text-slate-600">{t('picker.state')}</span>
            <select
              value={stateCode ?? ''}
              onChange={(e) => {
                setStateCode(e.target.value ? Number(e.target.value) : null);
                setDistrict(null);
              }}
              className="field mt-1 py-2.5 text-sm"
            >
              <option value="">{t('picker.choose')}</option>
              {index.states.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="block text-xs font-bold text-slate-600">{t('picker.district')}</span>
            <select
              value={district?.code ?? ''}
              disabled={!stateCode}
              onChange={(e) =>
                chooseDistrict(stateDistricts.find((d) => d.code === Number(e.target.value)) ?? null)
              }
              className="field mt-1 py-2.5 text-sm disabled:opacity-50"
            >
              <option value="">{t('picker.choose')}</option>
              {stateDistricts.map((d) => (
                <option key={d.code} value={d.code}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      <div className="relative mt-2">
        <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-slate-500">
          <Icon name="pin" className="h-5 w-5" />
        </span>
        <input
          id="village"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          // Enter here means "search", not "send the application".
          onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
          autoComplete="off"
          enterKeyHint="search"
          aria-label={district ? t('picker.searchPlace') : t('picker.searchAny')}
          placeholder={district ? t('picker.searchPlace') : t('picker.searchAny')}
          className="field pl-12 pr-11"
        />
        {search && (
          <button
            type="button"
            onClick={() => setSearch('')}
            aria-label={t('picker.clear')}
            className="absolute right-3 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-full bg-slate-100 text-slate-500"
          >
            <Icon name="plus" className="h-4 w-4 rotate-45" strokeWidth={2.6} />
          </button>
        )}
      </div>

      {joined.length > 0 && (
        <>
          <Label>{t('picker.joined')}</Label>
          <ul className="space-y-1.5">
            {joined.map((v) => (
              <li key={v.id}>
                <button
                  type="button"
                  onClick={() => pickJoined(v)}
                  className="flex w-full items-center gap-3 rounded-2xl bg-white px-3.5 py-3 text-left shadow-card ring-2 ring-brand-100 transition active:scale-[0.99]"
                >
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-brand-600 text-white">
                    <Icon name="shield" className="h-[18px] w-[18px]" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-bold text-slate-900">{v.name}</span>
                    <span className="block truncate text-xs text-slate-500">
                      {[v.district, v.state].filter(Boolean).join(', ')}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      {districtMatches.length > 0 && (
        <>
          <Label>{t('picker.district')}</Label>
          <ul className="space-y-1.5">
            {districtMatches.map((d) => (
              <li key={d.code}>
                <button
                  type="button"
                  onClick={() => chooseDistrict(d)}
                  className="flex w-full items-center gap-3 rounded-2xl bg-white px-3.5 py-3 text-left shadow-card transition active:scale-[0.99]"
                >
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-slate-100 text-slate-600">
                    <Icon name="grid" className="h-[18px] w-[18px]" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-bold text-slate-900">{d.name}</span>
                    <span className="block truncate text-xs text-slate-500">{d.state}</span>
                  </span>
                  <Icon name="back" className="h-4 w-4 shrink-0 rotate-180 text-slate-400" />
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      {!district && index && !q && (
        <p className="mt-3 rounded-2xl bg-slate-50 px-4 py-3 text-center text-[13px] leading-snug text-slate-600">
          {t('picker.pickDistrict')}
        </p>
      )}

      {district && (
        <>
          <Label>{t(q ? 'picker.results' : 'picker.allIn', { district: district.name })}</Label>
          {listed === undefined ? (
            <div className="space-y-1.5">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-14 animate-pulse rounded-2xl bg-slate-100" />
              ))}
            </div>
          ) : listed === null ? (
            <p className="rounded-2xl bg-amber-50 px-4 py-3 text-center text-sm text-amber-900">
              {t('picker.loadFailed')}
            </p>
          ) : (
            <ul className="max-h-[26rem] space-y-1.5 overflow-y-auto pb-1" data-testid="directory-list">
              {listed.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => pickPlace(p)}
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
                            {p.nameLocal} <span className="font-semibold text-slate-500">· {p.name}</span>
                          </>
                        ) : (
                          p.name
                        )}
                      </span>
                      <span className="block truncate text-xs text-slate-500">
                        {p.kind === 'town' ? t('picker.town') : t('picker.tehsil', { name: p.subdistrict })}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {open && !q && open.length > LISTED && (
            <p className="mt-2 text-center text-xs text-slate-500">
              {t('picker.showing', { shown: LISTED, total: open.length })}
            </p>
          )}

          <button
            type="button"
            onClick={() => chooseDistrict(null)}
            className="mt-3 w-full text-center text-sm font-semibold text-brand-700"
          >
            {t('picker.changeDistrict')}
          </button>
        </>
      )}

      {nothing && (
        <p className="mt-3 rounded-2xl bg-white p-4 text-center text-sm text-slate-500 shadow-card">
          {t('picker.notFound', { q })}
        </p>
      )}

      {index === null && (
        <p className="mt-3 rounded-2xl bg-amber-50 px-4 py-3 text-center text-sm text-amber-900">
          {t('picker.loadFailed')}
        </p>
      )}

      {/* Required by the Government Open Data License the directory is published under. */}
      <p className="mt-3 text-center text-[10px] leading-snug text-slate-400">{t('picker.source')}</p>
    </div>
  );
}

function Label({ children }: { children: React.ReactNode }) {
  return (
    <p className="mb-1.5 mt-4 px-1 text-xs font-semibold uppercase tracking-wider text-slate-500">{children}</p>
  );
}
