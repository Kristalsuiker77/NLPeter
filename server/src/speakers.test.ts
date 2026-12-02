import { test } from "node:test";
import assert from "node:assert/strict";
import { measureSpeech, type Chunk } from "./prosody.js";

const RATE = 16000;

// Klinkers als formanten (Hz) van een gemiddelde mannenstem.
const VOWELS = [
  [730, 1090, 2440],
  [270, 2290, 3010],
  [300, 870, 2240],
  [530, 1840, 2480],
  [570, 840, 2410],
  [440, 1020, 2240],
];

type Voice = { f0: number; scale: number; amp: number };

/** Nep-gesprek: elk woord is een klinker met de formanten van de spreker, zoals een korter of langer spraakkanaal. */
function conversation(turns: { voice: Voice; words: number }[], seed = 7) {
  let s = seed;
  const rand = () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
  const parts: number[] = [];
  const chunks: Chunk[] = [];
  let t = 0;
  const silence = (ms: number) => {
    for (let i = 0; i < Math.round((ms / 1000) * RATE); i++) parts.push((rand() - 0.5) * 0.002);
    t += ms;
  };
  for (const turn of turns) {
    silence(600 + rand() * 500);
    const segments = [];
    for (let w = 0; w < turn.words; w++) {
      const vowel = VOWELS[Math.floor(rand() * VOWELS.length)].map((f) => f * turn.voice.scale);
      const f0 = turn.voice.f0 * (0.93 + rand() * 0.14);
      const dur = 220 + rand() * 120;
      const n = Math.round((dur / 1000) * RATE);
      const harmonics: { k: number; a: number }[] = [];
      for (let k = 1; k * f0 < 3800; k++) {
        const f = k * f0;
        const a = vowel.reduce((sum, F, j) => sum + Math.exp(-((f - F) ** 2) / (2 * (60 + 30 * j) ** 2)) / (j + 1), 0) + 0.02;
        harmonics.push({ k, a });
      }
      const start = t;
      for (let i = 0; i < n; i++) {
        const env = Math.min(1, i / 160, (n - i) / 160);
        let v = 0;
        for (const h of harmonics) v += h.a * Math.sin((2 * Math.PI * h.k * f0 * i) / RATE);
        parts.push(turn.voice.amp * env * v * 0.25 + (rand() - 0.5) * 0.002);
      }
      t += dur;
      segments.push({ s: start, e: t, t: `w${w}` });
      silence(50 + rand() * 40);
    }
    chunks.push({ at: t + 900, segments });
  }
  const pcm = new Int16Array(parts.map((v) => Math.max(-32768, Math.min(32767, Math.round(v * 32767)))));
  const buf = new ArrayBuffer(44 + pcm.byteLength);
  const v = new DataView(buf);
  const str = (o: number, x: string) => [...x].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF"); v.setUint32(4, 36 + pcm.byteLength, true); str(8, "WAVE"); str(12, "fmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, RATE, true);
  v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, "data");
  v.setUint32(40, pcm.byteLength, true); new Int16Array(buf, 44).set(pcm);
  return { audio: buf, chunks };
}

function turnsOf(a: Voice, b: Voice, count = 12) {
  return Array.from({ length: count }, (_, i) => ({ voice: i % 3 === 2 ? a : i % 2 === 0 ? a : b, words: 6 + (i % 4) * 2 }));
}

function accuracy(turns: { voice: Voice }[], labels: string[], a: Voice) {
  const truth = turns.map((t) => (t.voice === a ? "A" : "B"));
  return labels.filter((l, i) => l === truth[i]).length / labels.length;
}

test("scheidt een mannen- en een vrouwenstem", () => {
  const man = { f0: 115, scale: 1, amp: 1 };
  const woman = { f0: 205, scale: 1.17, amp: 0.9 };
  const turns = turnsOf(man, woman);
  const m = measureSpeech([conversation(turns)], "", { gesprek: true });
  assert.ok(m?.sprekers?.gescheiden, "twee stemmen verwacht");
  const labels = m!.sprekers!.fragmenten.map((f) => f.spreker);
  assert.equal(labels.length, turns.length);
  assert.ok(accuracy(turns, labels, man) >= 0.9, labels.join(""));
  assert.match(m!.tabel, /spreker B/);
});

test("scheidt twee mannenstemmen met bijna dezelfde toonhoogte op klankkleur", () => {
  const a = { f0: 112, scale: 1, amp: 1 };
  const b = { f0: 120, scale: 1.15, amp: 1 };
  const turns = turnsOf(a, b);
  const m = measureSpeech([conversation(turns, 11)], "", { gesprek: true });
  assert.ok(m?.sprekers?.gescheiden, "twee stemmen verwacht");
  const labels = m!.sprekers!.fragmenten.map((f) => f.spreker);
  assert.ok(accuracy(turns, labels, a) >= 0.8, labels.join(""));
});

test("ziet één stem als één spreker", () => {
  const solo = { f0: 118, scale: 1, amp: 1 };
  const turns = Array.from({ length: 10 }, (_, i) => ({ voice: solo, words: 6 + (i % 3) * 2 }));
  const m = measureSpeech([conversation(turns, 5)], "", { gesprek: true });
  assert.ok(m?.sprekers, "sprekerinfo verwacht");
  assert.equal(m!.sprekers!.gescheiden, false);
  assert.match(m!.tabel, /geen twee duidelijk verschillende stemmen/);
});

test("zonder gespreksmodus geen sprekers", () => {
  const solo = { f0: 118, scale: 1, amp: 1 };
  const m = measureSpeech([conversation(turnsOf(solo, solo, 6), 3)], "");
  assert.equal(m?.sprekers, undefined);
});

test("nagekeken sprekers geven een transcript per beurt", () => {
  const man = { f0: 115, scale: 1, amp: 1 };
  const woman = { f0: 205, scale: 1.17, amp: 0.9 };
  const turns = turnsOf(man, woman, 6);
  const rec = conversation(turns, 13);
  const first = measureSpeech([rec], "", { gesprek: true });
  const labels = first!.sprekers!.fragmenten.map((f) => f.spreker);
  const m = measureSpeech([rec], "", { gesprek: true, nagekeken: { labels, ik: "B" } });
  assert.ok(m?.gesprekstekst, "gesprekstekst verwacht");
  assert.match(m!.gesprekstekst!, /^Ander: /);
  assert.match(m!.gesprekstekst!, /\nJij: /);
  assert.match(m!.tabel, / jij "/);
  assert.match(m!.tabel, /gebruiker heeft per fragment aangegeven/);
});
