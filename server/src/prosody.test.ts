import { test } from "node:test";
import assert from "node:assert/strict";
import { measureSpeech, parseWav, type Chunk, type Segment } from "./prosody.js";

const RATE = 16000;

type WordSpec = { text: string; dur: number; gap: number; f0: number; amp: number };

/** Maakt nep-spraak: elk "woord" is een toon met boventonen en een zachte aan- en uitloop. */
function synth(phrases: { pauseBefore: number; words: WordSpec[] }[]) {
  const parts: number[] = [];
  const segments: Segment[][] = [];
  let t = 0;
  let seed = 1;
  const noise = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed / 2147483647 - 0.5) * 0.002;
  };
  const push = (ms: number, fn: (i: number) => number) => {
    const n = Math.round((ms / 1000) * RATE);
    for (let i = 0; i < n; i++) parts.push(fn(i) + noise());
    t += ms;
  };
  for (const ph of phrases) {
    push(ph.pauseBefore, () => 0);
    const segs: Segment[] = [];
    for (const w of ph.words) {
      const n = Math.round((w.dur / 1000) * RATE);
      const start = t;
      push(w.dur, (i) => {
        const env = Math.min(1, i / 160, (n - i) / 160);
        const ph0 = (2 * Math.PI * w.f0 * i) / RATE;
        return w.amp * env * (Math.sin(ph0) + 0.5 * Math.sin(2 * ph0) + 0.3 * Math.sin(3 * ph0));
      });
      segs.push({ s: start, e: t, t: w.text });
      push(w.gap, () => 0);
    }
    segments.push(segs);
  }
  const pcm = new Int16Array(parts.length);
  parts.forEach((v, i) => (pcm[i] = Math.max(-32768, Math.min(32767, Math.round(v * 32767)))));
  return { wav: wav(pcm), segments, totalMs: t };
}

function wav(pcm: Int16Array): ArrayBuffer {
  const buf = new ArrayBuffer(44 + pcm.byteLength);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF");
  v.setUint32(4, 36 + pcm.byteLength, true);
  str(8, "WAVE");
  str(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, RATE, true);
  v.setUint32(28, RATE * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, "data");
  v.setUint32(40, pcm.byteLength, true);
  new Int16Array(buf, 44).set(pcm);
  return buf;
}

const words = (texts: string, dur: number, gap: number, f0: number, amp: number): WordSpec[] =>
  texts.split(" ").map((text) => ({ text, dur, gap, f0, amp }));

const SPEECH = [
  { pauseBefore: 300, words: words("ik loop al een tijd vast op mijn werk en dat zit me dwars", 260, 70, 120, 0.3) },
  { pauseBefore: 700, words: words("maar ik wil eigenlijk gewoon iets anders gaan doen", 260, 70, 120, 0.3) },
  { pauseBefore: 2000, words: words("en dan denk ik eh ik ik durf het niet zo goed", 450, 150, 102, 0.15) },
  { pauseBefore: 800, words: words("terwijl ik weet dat ik het echt kan als ik wil", 220, 60, 150, 0.45) },
];

test("leest een 16-bit WAV", () => {
  const { wav: buf, totalMs } = synth(SPEECH);
  const { sampleRate, samples } = parseWav(buf);
  assert.equal(sampleRate, RATE);
  assert.ok(Math.abs(samples.length / RATE - totalMs / 1000) < 0.01);
});

function check(chunks: Chunk[]) {
  const { wav: buf } = synth(SPEECH);
  const m = measureSpeech([{ audio: buf, chunks }], "");
  assert.ok(m, "metingen verwacht");
  const { metingen, tabel } = m;
  // Gemiddelde toonhoogte ligt tussen de laagste en hoogste stem in.
  assert.ok(metingen.toonhoogte_hz! >= 100 && metingen.toonhoogte_hz! <= 152, `toonhoogte ${metingen.toonhoogte_hz}`);
  assert.equal(metingen.pauzes, 1, "één pauze langer dan 1 s");
  assert.equal(metingen.aarzelingen, 2, "eh en de herhaling ik ik");
  const lines = tabel.split("\n").filter((l) => l.startsWith("["));
  assert.equal(lines.length, 4, tabel);
  assert.match(lines[2], /durf/);
  assert.match(lines[2], /langzamer/);
  assert.match(lines[2], /zachter/);
  assert.match(lines[2], /lager/);
  assert.match(lines[2], /lange pauze/);
  assert.match(lines[3], /luider/);
  assert.match(lines[3], /hoger/);
  return tabel;
}

test("koppelt metingen aan zinnen met tijden vanaf het begin van de opname", () => {
  const { segments } = synth(SPEECH);
  const chunks = segments.map((segs) => ({ at: segs[segs.length - 1].e + 900, segments: segs }));
  check(chunks);
});

test("vindt de plek terug als de tijden per stuk tekst opnieuw bij nul beginnen", () => {
  const { segments } = synth(SPEECH);
  const chunks = segments.map((segs) => {
    const base = segs[0].s;
    return {
      at: segs[segs.length - 1].e + 1100, // binnenkomst iets later dan het laatste woord
      segments: segs.map((s) => ({ ...s, s: s.s - base, e: s.e - base })),
    };
  });
  check(chunks);
});

test("geeft null bij te weinig spraak", () => {
  const { wav: buf } = synth([{ pauseBefore: 200, words: words("kort", 300, 100, 120, 0.3) }]);
  assert.equal(measureSpeech([{ audio: buf, chunks: [] }], "kort"), null);
});
