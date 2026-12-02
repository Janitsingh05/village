'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { VILLAGE } from './config';
import { activeVillageId, adoptVillageFromUrl, storedPlace, type StoredPlace } from './tenant';
import { getVillage } from './villages';
import { isDirectoryId, resolveDirectoryPlace } from './directory';
import type { Lang } from './i18n';
import type { Village } from './types';

/**
 * The village this session is looking at. Falls back to the NEXT_PUBLIC_*
 * values so a single-village pilot works with no Firestore village document
 * at all, and upgrades to the real record as soon as one exists.
 */
interface VillageValue {
  id: string;
  village: Village | null;
  /**
   * A village picked from the government directory that has not joined yet:
   * a name to show and nobody on the other end. Null for a joined village.
   */
  place: StoredPlace | null;
  name: (lang: Lang) => string;
  district: (lang: Lang) => string;
  reload: () => void;
}

const VillageContext = createContext<VillageValue | null>(null);

export function VillageProvider({ children }: { children: React.ReactNode }) {
  const [id, setId] = useState(VILLAGE.id);
  const [village, setVillage] = useState<Village | null>(null);
  const [place, setPlace] = useState<StoredPlace | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    // A ?v=<id> link picks the village before anything is fetched.
    adoptVillageFromUrl();
    setId(activeVillageId());
  }, []);

  useEffect(() => {
    let alive = true;
    const directory = isDirectoryId(id);

    // Shown at once, before any network: the welcome screen stored the name
    // when this village was picked.
    setPlace(directory ? storedPlace(id) : null);

    getVillage(id)
      .then((v) => {
        if (!alive) return;
        setVillage(v);
        // Joined since it was picked — the record wins from here on.
        if (v) setPlace(null);
        // Arrived on a bare ?v= link, so nothing was stored: read the district.
        else if (directory && !storedPlace(id)) {
          resolveDirectoryPlace(id).then((p) => {
            if (alive && p) {
              setPlace({ id, name: p.name, nameLocal: p.nameLocal, district: p.district, state: p.state });
            }
          });
        }
      })
      .catch(() => alive && setVillage(null));
    return () => {
      alive = false;
    };
  }, [id, nonce]);

  // Stable across renders: consumers put this in effect dependency lists, and
  // an identity that changed with every load would loop them.
  const reload = useCallback(() => {
    setId(activeVillageId());
    setNonce((n) => n + 1);
  }, []);

  const value = useMemo<VillageValue>(
    () => ({
      id,
      village,
      place,
      name: (lang) => {
        // A record has one primary name plus an optional English one. Falling
        // straight through to `name` here is what left the header in Hindi
        // after switching to English.
        if (village) {
          return lang === 'en' ? village.nameEn || VILLAGE.nameEn || village.name : village.name;
        }
        if (place) return lang === 'en' ? place.name : place.nameLocal || place.name;
        // A directory village whose name has not resolved yet must not borrow
        // the pilot village's: that is the one name certain to be wrong.
        if (isDirectoryId(id)) return '';
        return lang === 'en' ? VILLAGE.nameEn : VILLAGE.nameHi;
      },
      district: (lang) => {
        if (village) return [village.district, village.state].filter(Boolean).join(', ');
        if (place) return [place.district, place.state].filter(Boolean).join(', ');
        if (isDirectoryId(id)) return '';
        return (lang === 'en' ? VILLAGE.districtEn : VILLAGE.districtHi) || VILLAGE.districtHi;
      },
      reload,
    }),
    [id, village, place, reload]
  );

  return <VillageContext.Provider value={value}>{children}</VillageContext.Provider>;
}

export function useVillage(): VillageValue {
  const ctx = useContext(VillageContext);
  if (!ctx) throw new Error('useVillage must be used inside <VillageProvider>');
  return ctx;
}
