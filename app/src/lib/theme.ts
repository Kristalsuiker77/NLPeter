import { useColorScheme } from "react-native";
import { useKleuren } from "./kleuren";
import type { Theme } from "./palette";

export type { Theme };

/** Kleuren van de app, op basis van de gekozen huid- en oogkleur; licht of donker volgens het toestel. */
export function useTheme(): Theme {
  const { themes } = useKleuren();
  return useColorScheme() === "dark" ? themes.dark : themes.light;
}
