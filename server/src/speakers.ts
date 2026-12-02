/**
 * Haalt twee stemmen uit elkaar zonder te weten wie wie is. Per fragment kijken we naar
 * toonhoogte en klankkleur (MFCC's: hoe de energie over de frequenties verdeeld is) en
 * verdelen we de fragmenten in twee groepen. Werkt goed bij duidelijk verschillende
 * stemmen; bij vergelijkbare stemmen kan het misgaan, daarom kan de gebruiker corrigeren.
 */

export const MFCC_COUNT = 12;
const FFT_SIZE = 256;
const MEL_BANDS = 20;

// ---------- Klankkleur per frame ----------

function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ar = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const ai = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k + len / 2] = re[i + k] - ar;
        im[i + k + len / 2] = im[i + k] - ai;
        re[i + k] += ar;
        im[i + k] += ai;
        const nr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = nr;
      }
    }
  }
}

/** Maakt een rekenfunctie die voor een stukje signaal de MFCC's 1 t/m 12 geeft. */
export function mfccExtractor(sr: number) {
  const hz2mel = (f: number) => 2595 * Math.log10(1 + f / 700);
  const mel2hz = (m: number) => 700 * (10 ** (m / 2595) - 1);
  const lo = hz2mel(100), hi = hz2mel(Math.min(3800, sr / 2 - 100));
  const edges = Array.from({ length: MEL_BANDS + 2 }, (_, i) => mel2hz(lo + ((hi - lo) * i) / (MEL_BANDS + 1)));
  const bins = edges.map((f) => (f * FFT_SIZE) / sr);
  const window = Float64Array.from({ length: FFT_SIZE }, (_, i) => 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1)));
  const re = new Float64Array(FFT_SIZE);
  const im = new Float64Array(FFT_SIZE);
  const bands = new Float64Array(MEL_BANDS);

  return (x: Float32Array, start: number, out: Float32Array, offset: number): boolean => {
    if (start < 0 || start + FFT_SIZE > x.length) return false;
    for (let i = 0; i < FFT_SIZE; i++) {
      // Lichte voorversterking van de hoge tonen, zoals gebruikelijk bij MFCC's.
      const prev = i > 0 ? x[start + i - 1] : x[start];
      re[i] = (x[start + i] - 0.97 * prev) * window[i];
      im[i] = 0;
    }
    fft(re, im);
    for (let b = 0; b < MEL_BANDS; b++) {
      let sum = 0;
      const [l, c, r] = [bins[b], bins[b + 1], bins[b + 2]];
      for (let k = Math.floor(l); k <= Math.ceil(r) && k <= FFT_SIZE / 2; k++) {
        const w = k < c ? (k - l) / (c - l) : (r - k) / (r - c);
        if (w > 0) sum += w * (re[k] * re[k] + im[k] * im[k]);
      }
      bands[b] = Math.log(sum + 1e-10);
    }
    for (let n = 1; n <= MFCC_COUNT; n++) {
      let c = 0;
      for (let b = 0; b < MEL_BANDS; b++) c += bands[b] * Math.cos((Math.PI * n * (b + 0.5)) / MEL_BANDS);
      out[offset + n - 1] = c;
    }
    return true;
  };
}

export const MFCC_WINDOW = FFT_SIZE;

// ---------- Groeperen ----------

export type SpeakerInput = {
  /** Mediane toonhoogte van het fragment in Hz, of null. */
  hz: number | null;
  /** Gemiddelde MFCC's van het fragment, of null bij te weinig stem. */
  mfcc: number[] | null;
};

export type SpeakerResult = {
  /** True als er twee duidelijk verschillende stemmen zijn gevonden. */
  gescheiden: boolean;
  /** Per fragment "A" of "B"; A is wie het eerst praat. */
  labels: ("A" | "B")[];
  /** Per fragment: genoeg stem gemeten om er redelijk zeker van te zijn. */
  zeker: boolean[];
};

const dist2 = (a: number[], b: number[]) => a.reduce((s, v, i) => s + (v - b[i]) ** 2, 0);

export function splitSpeakers(items: SpeakerInput[]): SpeakerResult {
  const n = items.length;
  const usable = items
    .map((it, i) => ({ i, it }))
    .filter(({ it }) => it.hz !== null && it.mfcc !== null);
  const fallback: SpeakerResult = { gescheiden: false, labels: items.map(() => "A"), zeker: items.map(() => false) };
  if (usable.length < 4) return fallback;

  // Kenmerken: toonhoogte (log, dubbel gewogen) en klankkleur, elk gestandaardiseerd.
  const raw = usable.map(({ it }) => [Math.log2(it.hz!), ...it.mfcc!]);
  const dims = raw[0].length;
  const mean = Array.from({ length: dims }, (_, d) => raw.reduce((s, v) => s + v[d], 0) / raw.length);
  const sd = Array.from({ length: dims }, (_, d) =>
    Math.sqrt(raw.reduce((s, v) => s + (v[d] - mean[d]) ** 2, 0) / raw.length) || 1,
  );
  const weight = (d: number) => (d === 0 ? 2 : 1);
  const feats = raw.map((v) => v.map((x, d) => ((x - mean[d]) / sd[d]) * weight(d)));

  // k-means met k = 2, gestart vanaf de twee verst uit elkaar liggende fragmenten.
  const center = Array(dims).fill(0);
  let a = 0;
  feats.forEach((f, i) => { if (dist2(f, center) > dist2(feats[a], center)) a = i; });
  let b = 0;
  feats.forEach((f, i) => { if (dist2(f, feats[a]) > dist2(feats[b], feats[a])) b = i; });
  let centroids = [feats[a].slice(), feats[b].slice()];
  let assign = feats.map(() => 0);
  for (let iter = 0; iter < 30; iter++) {
    const next = feats.map((f) => (dist2(f, centroids[0]) <= dist2(f, centroids[1]) ? 0 : 1));
    const changed = next.some((v, i) => v !== assign[i]);
    assign = next;
    centroids = [0, 1].map((k) => {
      const members = feats.filter((_, i) => assign[i] === k);
      if (members.length === 0) return centroids[k];
      return Array.from({ length: dims }, (_, d) => members.reduce((s, m) => s + m[d], 0) / members.length);
    });
    if (!changed && iter > 0) break;
  }

  // Zijn het echt twee stemmen? Silhouet: hoe ver een fragment van de andere groep ligt
  // vergeleken met zijn eigen groep. Plus beide groepen moeten een redelijk deel hebben.
  const silhouette =
    feats.reduce((sum, f, i) => {
      const own = feats.filter((_, j) => j !== i && assign[j] === assign[i]);
      const other = feats.filter((_, j) => assign[j] !== assign[i]);
      if (own.length === 0 || other.length === 0) return sum;
      const ai = own.reduce((s, g) => s + Math.sqrt(dist2(f, g)), 0) / own.length;
      const bi = other.reduce((s, g) => s + Math.sqrt(dist2(f, g)), 0) / other.length;
      return sum + (bi - ai) / Math.max(ai, bi);
    }, 0) / feats.length;
  const share = Math.min(...[0, 1].map((k) => assign.filter((v) => v === k).length)) / assign.length;
  const gescheiden = silhouette >= 0.2 && share >= 0.1;
  if (!gescheiden) return fallback;

  // Labels voor alle fragmenten; zonder kenmerken neemt een fragment de vorige spreker over.
  const byIndex = new Map(usable.map(({ i }, k) => [i, assign[k]]));
  const firstGroup = assign[0];
  const labels: ("A" | "B")[] = [];
  const zeker: boolean[] = [];
  let prev: "A" | "B" = "A";
  for (let i = 0; i < n; i++) {
    const g = byIndex.get(i);
    if (g === undefined) {
      labels.push(prev);
      zeker.push(false);
      continue;
    }
    const label = g === firstGroup ? "A" : "B";
    labels.push(label);
    zeker.push(true);
    prev = label;
  }
  return { gescheiden, labels, zeker };
}
