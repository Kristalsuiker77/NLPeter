/**
 * Kleuren op basis van de huidskleur en oogkleur die iemand kiest. De huidskleur kleurt de
 * achtergronden en de "kop"-vlakken, de oogkleur is de accentkleur van knoppen en balken.
 * Elke kleur wordt zo nodig lichter of donkerder gemaakt tot het contrast voldoet aan WCAG AA.
 */

export type Swatch = { id: string; naam: string; hex: string };

export const HUIDSKLEUREN: Swatch[] = [
  { id: "porselein", naam: "Porselein", hex: "#F6DCCB" },
  { id: "licht", naam: "Licht", hex: "#EEC6A8" },
  { id: "zand", naam: "Zand", hex: "#DDAA82" },
  { id: "honing", naam: "Honing", hex: "#C99064" },
  { id: "karamel", naam: "Karamel", hex: "#AE7348" },
  { id: "kaneel", naam: "Kaneel", hex: "#8D5A37" },
  { id: "cacao", naam: "Cacao", hex: "#6B4229" },
  { id: "ebben", naam: "Ebben", hex: "#47291A" },
];

export const OOGKLEUREN: Swatch[] = [
  { id: "blauw", naam: "Blauw", hex: "#3A6EA5" },
  { id: "grijs", naam: "Grijs", hex: "#66788A" },
  { id: "groen", naam: "Groen", hex: "#3F7A5A" },
  { id: "hazelaar", naam: "Hazelaar", hex: "#8A6A35" },
  { id: "amber", naam: "Amber", hex: "#B5792A" },
  { id: "bruin", naam: "Bruin", hex: "#6E4527" },
  { id: "donkerbruin", naam: "Donkerbruin", hex: "#3F2A1D" },
];

export const STANDAARD = { huid: "zand", oog: "groen" };

type RGB = [number, number, number];

const toRgb = (hex: string): RGB => {
  const h = hex.replace("#", "");
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB;
};
const toHex = (c: RGB) => "#" + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("").toUpperCase();

/** Mengt kleur b door a; t = aandeel van b. */
export const mix = (a: string, b: string, t: number) => {
  const x = toRgb(a), y = toRgb(b);
  return toHex([0, 1, 2].map((i) => x[i] + (y[i] - x[i]) * t) as RGB);
};

const luminance = (hex: string) => {
  const [r, g, b] = toRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

export const contrast = (a: string, b: string) => {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
};

/** Onder deze helderheid is wit de best leesbare tekst, erboven zwart. */
const MIDPOINT = Math.sqrt(1.05 * 0.05) - 0.05;

/** Maakt een kleur stap voor stap donkerder of lichter tot het contrast met de achtergrond genoeg is. */
function ensure(color: string, against: string, target: number): string {
  if (contrast(color, against) >= target) return color;
  const towards = luminance(against) > MIDPOINT ? "#000000" : "#FFFFFF";
  for (let t = 0.05; t <= 1; t += 0.05) {
    const c = mix(color, towards, t);
    if (contrast(c, against) >= target) return c;
  }
  return towards;
}

/** Maakt een vlak stap voor stap donkerder (bij lichte tekst) of lichter (bij donkere tekst) tot de tekst goed leesbaar is. */
function fitSurface(surface: string, ink: string, target = 4.5): string {
  if (contrast(surface, ink) >= target) return surface;
  const towards = luminance(ink) > MIDPOINT ? "#000000" : "#FFFFFF";
  for (let t = 0.05; t <= 1; t += 0.05) {
    const c = mix(surface, towards, t);
    if (contrast(c, ink) >= target) return c;
  }
  return towards;
}

/** Kiest de best leesbare tekstkleur op een vlak en past het vlak zo nodig aan. */
function onColor(surface: string, inks: string[], target = 4.5): { surface: string; ink: string } {
  const ink = inks.reduce((best, c) => (contrast(surface, c) > contrast(surface, best) ? c : best));
  return { surface: fitSurface(surface, ink, target), ink };
}

const swatch = (list: Swatch[], id: string) => (list.find((s) => s.id === id) ?? list[0]).hex;

export function makeTheme(huidId: string, oogId: string, scheme: "light" | "dark") {
  const skin = swatch(HUIDSKLEUREN, huidId);
  const eye = swatch(OOGKLEUREN, oogId);
  const fixed =
    scheme === "light"
      ? { warn: "#8F5410", warnSoft: "#F6E9D6", good: "#2A6436", goodSoft: "#DDEEDC", alert: "#952828", alertSoft: "#F7DEDE",
          v: "#3B6FB6", a: "#8A4FB0", k: "#B4561F", ad: "#5A6B66" }
      : { warn: "#E5B26B", warnSoft: "#3A2D1A", good: "#8FD19B", goodSoft: "#1C3322", alert: "#F0A0A0", alertSoft: "#3D1F1F",
          v: "#7FA8E6", a: "#C49BE0", k: "#EE9A66", ad: "#9AADA7" };

  if (scheme === "light") {
    const bg = mix("#FFFFFF", skin, 0.14);
    const surface = mix("#FFFFFF", skin, 0.05);
    const sunk = mix("#FFFFFF", skin, 0.26);
    const ink = ensure(mix("#1C1714", skin, 0.12), bg, 10);
    const accent = ensure(eye, bg, 4.6);
    const head = onColor(skin, [ink, "#FFFFFF"]);
    return {
      bg, surface, sunk, ink,
      muted: ensure(mix("#6A5F58", skin, 0.15), sunk, 4.6),
      line: mix("#FFFFFF", mix(skin, "#7A7A7A", 0.5), 0.4),
      accent,
      accentInk: contrast(accent, "#FFFFFF") >= 4.5 ? "#FFFFFF" : ink,
      accentSoft: mix("#FFFFFF", eye, 0.16),
      skin: head.surface,
      skinInk: head.ink,
      ...fixed,
    };
  }
  const base = "#0E0C0B";
  const bg = mix(base, skin, 0.1);
  const surface = mix(base, skin, 0.17);
  const sunk = mix(base, skin, 0.24);
  const ink = ensure("#F4EFEB", bg, 10);
  const accent = ensure(eye, sunk, 4.6);
  // In donkere modus altijd lichte tekst, zodat de kop niet fel oplicht.
  const head = { surface: fitSurface(mix(base, skin, 0.55), ink), ink };
  return {
    bg, surface, sunk, ink,
    muted: ensure(mix("#B3A9A2", skin, 0.15), sunk, 4.6),
    line: mix(base, skin, 0.34),
    accent,
    accentInk: contrast(accent, bg) >= 4.5 ? bg : "#FFFFFF",
    accentSoft: mix(surface, eye, 0.28),
    skin: head.surface,
    skinInk: head.ink,
    ...fixed,
  };
}

export type Theme = ReturnType<typeof makeTheme>;
