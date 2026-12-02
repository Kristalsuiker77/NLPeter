import { MFCC_COUNT, MFCC_WINDOW, mfccExtractor, splitSpeakers } from "./speakers.js";

/**
 * Meet hoe iemand spreekt uit een WAV-opname: tempo, pauzes, aarzelingen, toonhoogte en
 * volume. Alles gebeurt in het geheugen; de opname wordt nergens opgeslagen of gelogd.
 *
 * De app stuurt per opname de woorden met tijden mee zoals de spraakherkenning ze gaf.
 * Die tijden kunnen per stuk tekst opnieuw bij nul beginnen, daarom leggen we elk stuk
 * tegen de momenten in de opname waarop echt gesproken wordt.
 */

export type Segment = { s: number; e: number; t: string };
/** Een stuk tekst uit de spraakherkenning. `at` = ms na de start van de opname waarop het binnenkwam. */
export type Chunk = { at: number; segments: Segment[] };
export type Recording = { audio: ArrayBuffer; chunks: Chunk[] };

export type Metingen = {
  spreektijd_s: number;
  woorden_per_minuut: number | null;
  pauzes: number;
  gem_pauze_s: number | null;
  toonhoogte_hz: number | null;
  toonbereik_halve_tonen: number | null;
  volumebereik_db: number | null;
  aarzelingen: number;
};

export type Fragment = { start: number; end: number; tekst: string; spreker: "A" | "B"; zeker: boolean };
export type Sprekers = { gescheiden: boolean; fragmenten: Fragment[] };
export type SpeechMeasurement = {
  metingen: Metingen;
  tabel: string;
  sprekers?: Sprekers;
  /** Bij een gesprek met bekende sprekers: het transcript per beurt, als "Jij: ..." en "Ander: ...". */
  gesprekstekst?: string;
};

/** Door de gebruiker nagekeken sprekers: per fragment A of B, en wie de gebruiker is. */
export type Nagekeken = { labels: ("A" | "B")[]; ik: "A" | "B" };

const FRAME_MS = 10;
const MIN_PITCH = 70;
const MAX_PITCH = 400;
const LONG_PAUSE_MS = 1000;
const PHRASE_GAP_MS = 500;
const MAX_PHRASE_WORDS = 25;
const MAX_TABLE_ROWS = 80;

// ---------- WAV ----------

export function parseWav(buf: ArrayBuffer): { sampleRate: number; samples: Float32Array } {
  const v = new DataView(buf);
  const tag = (o: number) =>
    String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  if (buf.byteLength < 44 || tag(0) !== "RIFF" || tag(8) !== "WAVE") throw new Error("geen WAV-bestand");

  let fmt: { format: number; channels: number; rate: number; bits: number } | null = null;
  let dataOff = -1;
  let dataLen = 0;
  let o = 12;
  while (o + 8 <= buf.byteLength) {
    const id = tag(o);
    const size = v.getUint32(o + 4, true);
    const body = o + 8;
    if (id === "fmt ") {
      let format = v.getUint16(body, true);
      if (format === 0xfffe && size >= 26) format = v.getUint16(body + 24, true);
      fmt = {
        format,
        channels: v.getUint16(body + 2, true),
        rate: v.getUint32(body + 4, true),
        bits: v.getUint16(body + 14, true),
      };
    } else if (id === "data") {
      dataOff = body;
      const rest = buf.byteLength - body;
      dataLen = size === 0 || size > rest ? rest : size;
      break;
    }
    o = body + size + (size & 1);
  }
  if (!fmt || dataOff < 0 || fmt.channels < 1 || fmt.rate < 8000) throw new Error("onvolledig WAV-bestand");

  const { format, channels, rate, bits } = fmt;
  const bytes = bits / 8;
  const read =
    format === 1 && bits === 16 ? (p: number) => v.getInt16(p, true) / 32768
    : format === 1 && bits === 24 ? (p: number) => (v.getUint8(p) | (v.getUint8(p + 1) << 8) | (v.getInt8(p + 2) << 16)) / 8388608
    : format === 1 && bits === 32 ? (p: number) => v.getInt32(p, true) / 2147483648
    : format === 3 && bits === 32 ? (p: number) => v.getFloat32(p, true)
    : format === 3 && bits === 64 ? (p: number) => v.getFloat64(p, true)
    : null;
  if (!read) throw new Error(`WAV-formaat ${format}/${bits} bit wordt niet ondersteund`);

  const frameBytes = bytes * channels;
  const n = Math.floor(dataLen / frameBytes);
  const samples = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const base = dataOff + i * frameBytes;
    let sum = 0;
    for (let c = 0; c < channels; c++) sum += read(base + c * bytes);
    samples[i] = sum / channels;
  }
  return { sampleRate: rate, samples };
}

// ---------- Frames: volume, spraak, toonhoogte ----------

type Track = {
  /** Volume per frame van 10 ms, in dB ten opzichte van volle schaal. */
  db: Float32Array;
  /** Of er in dit frame gesproken wordt, met korte stiltes tussen woorden meegerekend (voor pauzes). */
  speech: Uint8Array;
  /** Of dit frame zelf duidelijk boven de ruis ligt (voor volume en toonhoogte). */
  active: Uint8Array;
  /** Toonhoogte in Hz per frame, 0 als er geen stem is. */
  pitch: Float32Array;
  /** Klankkleur: MFCC_COUNT waarden per frame, NaN als niet berekend. */
  mfcc: Float32Array;
};

function percentile(values: ArrayLike<number>, p: number): number {
  const a = Array.from(values).sort((x, y) => x - y);
  if (a.length === 0) return NaN;
  const i = Math.min(a.length - 1, Math.max(0, Math.round((p / 100) * (a.length - 1))));
  return a[i];
}
const median = (values: ArrayLike<number>) => percentile(values, 50);

/** Verlaagt de samplefrequentie naar ongeveer 8 kHz met een middelend filter. */
function decimate(samples: Float32Array, rate: number): { x: Float32Array; sr: number } {
  const factor = Math.max(1, Math.round(rate / 8000));
  if (factor === 1) return { x: samples, sr: rate };
  const n = Math.floor(samples.length / factor);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let k = 0; k < factor; k++) sum += samples[i * factor + k];
    x[i] = sum / factor;
  }
  return { x, sr: rate / factor };
}

/** Toonhoogte met het YIN-algoritme (de Cheveigné en Kawahara, 2002). */
function yin(x: Float32Array, start: number, win: number, tauMin: number, tauMax: number, d: Float32Array): number {
  if (start + win + tauMax >= x.length) return 0;
  for (let tau = 1; tau <= tauMax; tau++) {
    let sum = 0;
    for (let j = 0; j < win; j++) {
      const diff = x[start + j] - x[start + j + tau];
      sum += diff * diff;
    }
    d[tau] = sum;
  }
  // Cumulatief genormaliseerd verschil.
  let running = 0;
  d[0] = 1;
  for (let tau = 1; tau <= tauMax; tau++) {
    running += d[tau];
    d[tau] = running > 0 ? (d[tau] * tau) / running : 1;
  }
  let tau = -1;
  for (let t = tauMin; t <= tauMax; t++) {
    if (d[t] < 0.15) {
      while (t + 1 <= tauMax && d[t + 1] < d[t]) t++;
      tau = t;
      break;
    }
  }
  if (tau === -1) return 0;
  // Parabolische interpolatie rond het minimum.
  let refined = tau;
  if (tau > 1 && tau < tauMax) {
    const a = d[tau - 1], b = d[tau], c = d[tau + 1];
    const denom = a - 2 * b + c;
    if (denom !== 0) refined = tau + (a - c) / (2 * denom);
  }
  return refined > 0 ? 1 / refined : 0; // in cycli per sample; caller vermenigvuldigt met sr
}

function analyseTrack(samples: Float32Array, rate: number, withTimbre: boolean): Track {
  const { x, sr } = decimate(samples, rate);
  const hop = Math.round((sr * FRAME_MS) / 1000);
  const frames = Math.max(0, Math.floor(x.length / hop));
  const db = new Float32Array(frames);
  const rmsWin = hop * 3;
  for (let f = 0; f < frames; f++) {
    const c = f * hop + hop / 2;
    const a = Math.max(0, Math.floor(c - rmsWin / 2));
    const b = Math.min(x.length, Math.floor(c + rmsWin / 2));
    let sum = 0;
    for (let i = a; i < b; i++) sum += x[i] * x[i];
    db[f] = 10 * Math.log10(sum / Math.max(1, b - a) + 1e-12);
  }

  // Spraakdetectie: duidelijk boven de ruisvloer.
  const floor = percentile(db, 10);
  const loud = percentile(db, 95);
  const threshold = floor + Math.max(8, 0.3 * (loud - floor));
  const active = new Uint8Array(frames);
  for (let f = 0; f < frames; f++) active[f] = db[f] > threshold ? 1 : 0;
  const speech = active.slice();
  smoothMask(speech, 15, 10); // gaatjes < 150 ms dicht, piekjes < 100 ms weg

  // Toonhoogte alleen waar gesproken wordt, om de 20 ms.
  const pitch = new Float32Array(frames);
  const win = Math.round(sr * 0.03);
  const tauMin = Math.floor(sr / MAX_PITCH);
  const tauMax = Math.ceil(sr / MIN_PITCH);
  const d = new Float32Array(tauMax + 1);
  const mfcc = new Float32Array(frames * MFCC_COUNT).fill(NaN);
  const extract = mfccExtractor(sr);
  for (let f = 0; f < frames; f += 2) {
    if (!active[f]) continue;
    // Klankkleur is alleen nodig om sprekers te scheiden.
    if (withTimbre) extract(x, Math.round(f * hop + hop / 2 - MFCC_WINDOW / 2), mfcc, f * MFCC_COUNT);
    const start = Math.max(0, f * hop + hop / 2 - win / 2) | 0;
    const cyclesPerSample = yin(x, start, win, tauMin, tauMax, d);
    const hz = cyclesPerSample * sr;
    if (hz >= MIN_PITCH && hz <= MAX_PITCH) {
      pitch[f] = hz;
      if (f + 1 < frames && active[f + 1]) pitch[f + 1] = hz;
    }
  }
  // Octaaffouten weghalen: alles ver van de eigen mediaan telt niet mee.
  const voiced = Array.from(pitch).filter((p) => p > 0);
  if (voiced.length > 20) {
    const m = median(voiced);
    for (let f = 0; f < frames; f++) {
      if (pitch[f] > 0 && (pitch[f] < m / 1.8 || pitch[f] > m * 1.8)) pitch[f] = 0;
    }
  }
  return { db, speech, active, pitch, mfcc };
}

function smoothMask(mask: Uint8Array, maxGap: number, minRun: number): void {
  const fill = (value: 0 | 1, maxLen: number) => {
    let i = 0;
    while (i < mask.length) {
      if (mask[i] === value) {
        i++;
        continue;
      }
      let j = i;
      while (j < mask.length && mask[j] !== value) j++;
      // run van "niet value" van i tot j; alleen binnenin (begrensd door value) wegpoetsen
      if (i > 0 && j < mask.length && j - i < maxLen) mask.fill(value, i, j);
      i = j;
    }
  };
  fill(1, maxGap); // stiltes korter dan maxGap binnen spraak worden spraak
  fill(0, minRun); // spraak korter dan minRun binnen stilte wordt stilte
}

// ---------- Woorden in de opname leggen ----------

type Word = { start: number; end: number; text: string; chunk: number; rec: number };

/** Zoekt waar een stuk tekst in de opname valt door de woorden op de spraakmomenten te leggen. */
function placeChunk(chunk: Chunk, prevEnd: number, speech: Uint8Array): number {
  const segs = chunk.segments;
  const first = segs[0].s;
  const last = segs[segs.length - 1].e;
  const total = speech.length * FRAME_MS;
  const candidates = [first, chunk.at - (last - first) - 900];

  const score = (pos: number) => {
    let inSpeech = 0;
    let inSilence = 0;
    for (const s of segs) {
      const a = Math.floor((pos + (s.s - first)) / FRAME_MS);
      const b = Math.ceil((pos + (s.e - first)) / FRAME_MS);
      for (let f = a; f < b; f++) {
        if (f < 0 || f >= speech.length) inSilence++;
        else if (speech[f]) inSpeech++;
        else inSilence++;
      }
    }
    return inSpeech - 0.5 * inSilence;
  };

  let best = Math.max(0, candidates[0]);
  let bestScore = -Infinity;
  for (const cand of candidates) {
    for (let delta = -2500; delta <= 2500; delta += 20) {
      const pos = cand + delta;
      if (pos < Math.max(0, prevEnd - 300) || pos > total) continue;
      const sc = score(pos) - Math.abs(delta) * 0.002;
      if (sc > bestScore) {
        bestScore = sc;
        best = pos;
      }
    }
  }
  return best;
}

function placeWords(recordings: { chunks: Chunk[]; track: Track }[]): Word[] {
  const words: Word[] = [];
  recordings.forEach(({ chunks, track }, rec) => {
    let prevEnd = 0;
    chunks.forEach((chunk, ci) => {
      const segs = chunk.segments.filter((s) => s.t.trim() && s.e >= s.s);
      if (segs.length === 0) return;
      const pos = placeChunk({ ...chunk, segments: segs }, prevEnd, track.speech);
      const first = segs[0].s;
      for (const s of segs) {
        for (const text of s.t.trim().split(/\s+/)) {
          words.push({ start: pos + (s.s - first), end: pos + (s.e - first), text, chunk: ci, rec });
        }
      }
      prevEnd = pos + (segs[segs.length - 1].e - first);
    });
  });
  return words;
}

// ---------- Fragmenten en tabel ----------

const FILLER = /^(e+h+m*|e+u+h+|u+h+m*|h+m+|e+m+)$/i;
const clean = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

function countHesitations(words: string[]): number {
  let n = 0;
  let prev = "";
  for (const raw of words) {
    const w = clean(raw);
    if (!w) continue;
    if (FILLER.test(w)) n++;
    else if (w === prev && w.length > 1) n++;
    prev = w;
  }
  return n;
}

type Phrase = { words: Word[]; start: number; end: number; pauseBefore: number | null };

function splitPhrases(words: Word[]): Phrase[] {
  const groups: Word[][] = [];
  let cur: Word[] = [];
  for (const w of words) {
    const prev = cur[cur.length - 1];
    if (prev && (w.rec !== prev.rec || w.chunk !== prev.chunk || w.start - prev.end >= PHRASE_GAP_MS)) {
      groups.push(cur);
      cur = [];
    }
    cur.push(w);
  }
  if (cur.length) groups.push(cur);

  // Te lange fragmenten splitsen bij de grootste pauze.
  const split = (g: Word[]): Word[][] => {
    if (g.length <= MAX_PHRASE_WORDS) return [g];
    let at = Math.floor(g.length / 2);
    let gap = -1;
    for (let i = 3; i < g.length - 3; i++) {
      const d = g[i].start - g[i - 1].end;
      if (d > gap) {
        gap = d;
        at = i;
      }
    }
    return [...split(g.slice(0, at)), ...split(g.slice(at))];
  };

  const phrases: Phrase[] = [];
  for (const g of groups.flatMap(split)) {
    const prev = phrases[phrases.length - 1];
    const sameRec = prev && prev.words[0].rec === g[0].rec;
    phrases.push({
      words: g,
      start: g[0].start,
      end: g[g.length - 1].end,
      pauseBefore: sameRec ? Math.max(0, g[0].start - prev.end) : null,
    });
  }
  return phrases;
}

function framesIn(track: Track, start: number, end: number) {
  const a = Math.max(0, Math.floor(start / FRAME_MS));
  const b = Math.min(track.db.length, Math.ceil(end / FRAME_MS));
  const db: number[] = [];
  const pitch: number[] = [];
  const timbre = new Array(MFCC_COUNT).fill(0);
  let timbreFrames = 0;
  for (let f = a; f < b; f++) {
    if (!track.active[f]) continue;
    db.push(track.db[f]);
    if (track.pitch[f] > 0) pitch.push(track.pitch[f]);
    // Klankkleur alleen van stemhebbende frames, daar zit de stem van de spreker in.
    if (track.pitch[f] > 0 && !Number.isNaN(track.mfcc[f * MFCC_COUNT])) {
      for (let k = 0; k < MFCC_COUNT; k++) timbre[k] += track.mfcc[f * MFCC_COUNT + k];
      timbreFrames++;
    }
  }
  const mfcc = timbreFrames >= 8 ? timbre.map((v) => v / timbreFrames) : null;
  return { db, pitch, mfcc };
}

const semitones = (hz: number, ref: number) => 12 * Math.log2(hz / ref);
const round1 = (n: number) => Math.round(n * 10) / 10;
const signed = (n: number) => {
  const r = round1(n);
  return `${r > 0 ? "+" : r < 0 ? "−" : "±"}${Math.abs(r).toString().replace(".", ",")}`;
};
const mmss = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

// ---------- Hoofdfunctie ----------

/**
 * Meet de stem in één of meer opnames. Geeft null als er te weinig bruikbare spraak in zit.
 * `transcript` wordt alleen gebruikt als de spraakherkenning geen woorden met tijden gaf.
 */
export function measureSpeech(
  recordings: Recording[],
  transcript: string,
  opts: { gesprek?: boolean; nagekeken?: Nagekeken } = {},
): SpeechMeasurement | null {
  const tracks: { chunks: Chunk[]; track: Track }[] = [];
  for (const r of recordings) {
    try {
      const { sampleRate, samples } = parseWav(r.audio);
      tracks.push({ chunks: r.chunks ?? [], track: analyseTrack(samples, sampleRate, opts.gesprek === true) });
    } catch (e) {
      console.error("Opname overgeslagen:", e instanceof Error ? e.message : "onbekend");
    }
  }
  if (tracks.length === 0) return null;

  // Algemene metingen over alle opnames.
  const allDb: number[] = [];
  const allPitch: number[] = [];
  let speechFrames = 0;
  let spanMs = 0;
  const pauses: number[] = [];
  for (const { track } of tracks) {
    let first = -1;
    let last = -1;
    let silence = 0;
    for (let f = 0; f < track.speech.length; f++) {
      if (track.speech[f]) {
        if (first === -1) first = f;
        else if (silence * FRAME_MS >= LONG_PAUSE_MS) pauses.push(silence * FRAME_MS);
        last = f;
        silence = 0;
        speechFrames++;
        if (track.active[f]) allDb.push(track.db[f]);
        if (track.pitch[f] > 0) allPitch.push(track.pitch[f]);
      } else if (first !== -1) {
        silence++;
      }
    }
    if (first !== -1) spanMs += (last - first + 1) * FRAME_MS;
  }
  if (speechFrames * FRAME_MS < 5000) return null;

  const words = placeWords(tracks);
  const wordTexts = words.length ? words.map((w) => w.text) : transcript.split(/\s+/).filter(Boolean);
  const pitchRef = allPitch.length > 50 ? median(allPitch) : NaN;
  const dbRef = median(allDb);

  const metingen: Metingen = {
    spreektijd_s: Math.round((speechFrames * FRAME_MS) / 1000),
    woorden_per_minuut: spanMs > 0 ? Math.round(wordTexts.length / (spanMs / 60000)) : null,
    pauzes: pauses.length,
    gem_pauze_s: pauses.length ? round1(pauses.reduce((a, b) => a + b, 0) / pauses.length / 1000) : null,
    toonhoogte_hz: Number.isFinite(pitchRef) ? Math.round(pitchRef) : null,
    toonbereik_halve_tonen: Number.isFinite(pitchRef)
      ? round1(semitones(percentile(allPitch, 90), pitchRef) - semitones(percentile(allPitch, 10), pitchRef))
      : null,
    volumebereik_db: Math.round(percentile(allDb, 90) - percentile(allDb, 10)),
    aarzelingen: countHesitations(wordTexts),
  };

  const header = [
    "Stemmetingen (objectief gemeten uit de opname; vergelijkingen zijn ten opzichte van het eigen gemiddelde van deze spreker):",
    `Algemeen: ${metingen.woorden_per_minuut ?? "?"} woorden per minuut, ${metingen.pauzes} ${metingen.pauzes === 1 ? "pauze" : "pauzes"} langer dan 1 seconde` +
      (metingen.gem_pauze_s ? ` (gemiddeld ${String(metingen.gem_pauze_s).replace(".", ",")} s)` : "") +
      `, toonhoogte gemiddeld ${metingen.toonhoogte_hz ?? "?"} Hz met een bereik van ${String(metingen.toonbereik_halve_tonen ?? "?").replace(".", ",")} halve tonen` +
      `, volumebereik ${metingen.volumebereik_db} dB, ${metingen.aarzelingen} aarzelingen (aarzelwoorden of herhaalde woorden).`,
  ];

  if (words.length === 0) {
    header.push("Er zijn geen woordtijden beschikbaar, dus de metingen zijn niet aan zinnen gekoppeld.");
    return { metingen, tabel: header.join("\n") };
  }

  // Per fragment.
  const phrases = splitPhrases(words);
  const rows = phrases.map((p) => {
    const { track } = tracks[p.words[0].rec];
    const { db, pitch, mfcc } = framesIn(track, p.start, p.end);
    const durMin = (p.end - p.start) / 60000;
    const wpm = p.words.length >= 3 && p.end - p.start >= 800 ? p.words.length / durMin : null;
    const level = db.length >= 5 ? median(db) : null;
    const hz = pitch.length >= 10 ? median(pitch) : null;
    const spread =
      pitch.length >= 10 && Number.isFinite(pitchRef)
        ? semitones(percentile(pitch, 90), pitchRef) - semitones(percentile(pitch, 10), pitchRef)
        : null;
    return { p, wpm, level, hz, spread, mfcc, hes: countHesitations(p.words.map((w) => w.text)) };
  });

  // Bij een gesprek: wie praat er? Daarna vergelijken we elk fragment met de eigen spreker.
  // Heeft de gebruiker de sprekers al nagekeken, dan gebruiken we die indeling (als het aantal fragmenten klopt).
  const checked = opts.gesprek && opts.nagekeken?.labels.length === rows.length ? opts.nagekeken : undefined;
  const split = checked
    ? { gescheiden: true, labels: checked.labels, zeker: checked.labels.map(() => true) }
    : opts.gesprek
      ? splitSpeakers(rows.map((r) => ({ hz: r.hz, mfcc: r.mfcc })))
      : null;
  const twoVoices = split?.gescheiden ?? false;
  const nameOf = (label: "A" | "B") => (checked ? (label === checked.ik ? "jij" : "ander") : `spreker ${label}`);
  const groupOf = (i: number) => (twoVoices ? split!.labels[i] : "A");

  // Vergelijk elk fragment met een gewoon fragment van deze spreker (mediaan over fragmenten),
  // zodat één lang stuk de maatstaf niet bepaalt.
  const known = <T,>(xs: (T | null)[]) => xs.filter((n): n is T => n !== null);
  const refs = new Map<string, { level: number; hz: number; wpm: number; spread: number }>();
  for (const g of new Set(rows.map((_, i) => groupOf(i)))) {
    const mine = rows.filter((_, i) => groupOf(i) === g);
    const levels = known(mine.map((r) => r.level));
    const hzs = known(mine.map((r) => r.hz));
    refs.set(g, {
      level: levels.length >= 2 ? median(levels) : dbRef,
      hz: hzs.length >= 2 ? median(hzs) : pitchRef,
      wpm: median(known(mine.map((r) => r.wpm))),
      spread: median(known(mine.map((r) => r.spread))),
    });
  }
  const measured = rows.map((r, i) => {
    const ref = refs.get(groupOf(i))!;
    return {
      ...r,
      vol: r.level !== null ? r.level - ref.level : null,
      tone: r.hz !== null && Number.isFinite(ref.hz) ? semitones(r.hz, ref.hz) : null,
      wpmRef: ref.wpm,
      spreadRef: ref.spread,
    };
  });

  const lines = measured.map((r, i) => {
    const { wpmRef, spreadRef } = r;
    const marks: string[] = [];
    const parts: string[] = [];
    if (r.wpm !== null) {
      const rel = Number.isFinite(wpmRef) ? r.wpm / wpmRef - 1 : 0;
      const label = rel >= 0.2 ? " (sneller)" : rel <= -0.2 ? " (langzamer)" : "";
      if (label) marks.push(label);
      parts.push(`tempo ${Math.round(r.wpm)} wpm${label}`);
    }
    if (r.vol !== null) {
      const label = r.vol >= 3 ? " (luider)" : r.vol <= -3 ? " (zachter)" : "";
      if (label) marks.push(label);
      parts.push(`volume ${signed(r.vol)} dB${label}`);
    }
    if (r.tone !== null) {
      const label = r.tone >= 2 ? " (hoger)" : r.tone <= -2 ? " (lager)" : "";
      if (label) marks.push(label);
      parts.push(`toon ${signed(r.tone)} halve tonen${label}`);
    }
    if (r.spread !== null && Number.isFinite(spreadRef) && spreadRef > 0) {
      const label = r.spread <= 0.6 * spreadRef ? "vlakker" : r.spread >= 1.5 * spreadRef ? "levendiger" : "";
      if (label) {
        marks.push(label);
        parts.push(`intonatie ${label}`);
      }
    }
    if (r.p.pauseBefore !== null) {
      const label = r.p.pauseBefore >= 1500 ? " (lange pauze)" : "";
      if (label) marks.push(label);
      parts.push(`pauze ervoor ${String(round1(r.p.pauseBefore / 1000)).replace(".", ",")} s${label}`);
    }
    if (r.hes) {
      marks.push("aarzeling");
      parts.push(`${r.hes} aarzeling${r.hes > 1 ? "en" : ""}`);
    }
    const text = r.p.words.map((w) => w.text).join(" ");
    const who = twoVoices ? ` ${nameOf(split!.labels[i])}${split!.zeker[i] ? "" : "?"}` : "";
    return { line: `[${i + 1}] ${mmss(r.p.start)}${who} "${text}" | ${parts.join(" | ")}`, marked: marks.length > 0 };
  });

  let kept = lines;
  if (lines.length > MAX_TABLE_ROWS) {
    const marked = lines.filter((l) => l.marked);
    kept = marked.length >= MAX_TABLE_ROWS ? marked.slice(0, MAX_TABLE_ROWS) : lines.filter((l, i) => l.marked || i % 3 === 0).slice(0, MAX_TABLE_ROWS);
  }

  if (opts.gesprek) {
    header.push(
      checked
        ? "Dit is een gesprek tussen twee personen. De gebruiker heeft per fragment aangegeven wie er praat: jij is de gebruiker, ander de gesprekspartner. Elk fragment is vergeleken met hoe die spreker zelf gewoonlijk praat; de algemene cijfers gelden voor beide samen."
        : twoVoices
        ? "Dit is een gesprek tussen twee personen. De sprekers zijn automatisch gescheiden op stem: A praat het eerst, B is de ander; een vraagteken betekent onzeker. Elk fragment is vergeleken met hoe die spreker zelf gewoonlijk praat; de algemene cijfers gelden voor beide samen."
        : "Dit zou een gesprek tussen twee personen zijn, maar er zijn geen twee duidelijk verschillende stemmen gevonden. Behandel het als één spreker en zeg dat erbij.",
    );
  }
  // Transcript per beurt: opeenvolgende fragmenten van dezelfde persoon worden één beurt.
  let gesprekstekst: string | undefined;
  if (checked) {
    const turns: { who: string; text: string[] }[] = [];
    rows.forEach((r, i) => {
      const who = checked.labels[i] === checked.ik ? "Jij" : "Ander";
      const text = r.p.words.map((w) => w.text).join(" ");
      if (turns.length && turns[turns.length - 1].who === who) turns[turns.length - 1].text.push(text);
      else turns.push({ who, text: [text] });
    });
    gesprekstekst = turns.map((t) => `${t.who}: ${t.text.join(" ")}`).join("\n");
  }
  return {
    metingen,
    tabel: [...header, "Per fragment:", ...kept.map((l) => l.line)].join("\n"),
    ...(gesprekstekst ? { gesprekstekst } : {}),
    ...(split
      ? {
          sprekers: {
            gescheiden: twoVoices,
            fragmenten: rows.map((r, i) => ({
              start: Math.round(r.p.start),
              end: Math.round(r.p.end),
              tekst: r.p.words.map((w) => w.text).join(" "),
              spreker: groupOf(i) as "A" | "B",
              zeker: twoVoices ? split.zeker[i] : false,
            })),
          },
        }
      : {}),
  };
}
