import AsyncStorage from "@react-native-async-storage/async-storage";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { HUIDSKLEUREN, OOGKLEUREN, STANDAARD, makeTheme, type Swatch, type Theme } from "./palette";

const KEY = "nlpeter.kleuren.v1";

export type Keuze = { huid: string; oog: string };

type Kleuren = Keuze & {
  /** False zolang iemand nog niets gekozen heeft; de app vraagt dan bij het openen om een keuze. */
  gekozen: boolean;
  themes: { light: Theme; dark: Theme };
  /** Kiest een huid- en/of oogkleur en bewaart de keuze op het toestel. Zonder argumenten: huidige keuze bevestigen. */
  kies: (k?: Partial<Keuze>) => void;
};

const themesFor = (k: Keuze) => ({ light: makeTheme(k.huid, k.oog, "light"), dark: makeTheme(k.huid, k.oog, "dark") });

const fallback: Kleuren = { ...STANDAARD, gekozen: true, themes: themesFor(STANDAARD), kies: () => {} };
const Ctx = createContext<Kleuren>(fallback);

const known = (list: Swatch[], id: unknown) => typeof id === "string" && list.some((s) => s.id === id);

type State = Keuze & { klaar: boolean; gekozen: boolean; opslaan: boolean };

export function KleurenProvider({ children, loading }: { children: ReactNode; loading?: ReactNode }) {
  const [state, setState] = useState<State>({ ...STANDAARD, klaar: false, gekozen: false, opslaan: false });

  useEffect(() => {
    AsyncStorage.getItem(KEY)
      .then((raw) => {
        const k = raw ? JSON.parse(raw) : null;
        if (k && known(HUIDSKLEUREN, k.huid) && known(OOGKLEUREN, k.oog)) {
          setState({ huid: k.huid, oog: k.oog, klaar: true, gekozen: true, opslaan: false });
        } else {
          setState((s) => ({ ...s, klaar: true }));
        }
      })
      .catch(() => setState((s) => ({ ...s, klaar: true })));
  }, []);

  useEffect(() => {
    if (!state.opslaan) return;
    AsyncStorage.setItem(KEY, JSON.stringify({ huid: state.huid, oog: state.oog })).catch(() => {});
  }, [state]);

  const kies = useCallback((k: Partial<Keuze> = {}) => {
    setState((s) => ({ ...s, ...k, gekozen: true, opslaan: true }));
  }, []);

  const themes = useMemo(() => themesFor(state), [state.huid, state.oog]);
  const value = useMemo(
    () => ({ huid: state.huid, oog: state.oog, gekozen: state.gekozen, themes, kies }),
    [state.huid, state.oog, state.gekozen, themes, kies],
  );

  // Even niets tonen tot de keuze is ingelezen (enkele milliseconden), anders flitst eerst de standaardkleur.
  if (!state.klaar) return <>{loading ?? null}</>;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useKleuren = () => useContext(Ctx);
