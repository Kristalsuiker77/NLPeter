import { timingSafeEqual } from "node:crypto";
import { serve } from "@hono/node-server";
import { Hono, type Context } from "hono";
import { stream } from "hono/streaming";
import Anthropic from "@anthropic-ai/sdk";
import { analyseTranscript, AnalyseError } from "./analyse.js";
import { measureSpeech, type Nagekeken, type Chunk, type Recording, type SpeechMeasurement } from "./prosody.js";

// Alleen de app kent deze sleutel. Zonder sleutel kan iedereen die het adres vindt
// analyses laten draaien op jouw Claude-rekening. Lokaal mag hij leeg blijven.
const APP_TOKEN = process.env.APP_TOKEN?.trim() ?? "";
if (!APP_TOKEN && process.env.RENDER) {
  console.error("APP_TOKEN ontbreekt. Zet hem in de omgevingsvariabelen van de service.");
  process.exit(1);
}
function authorized(header: string | undefined): boolean {
  if (!APP_TOKEN) return true;
  const given = Buffer.from(header?.replace(/^Bearer\s+/i, "") ?? "");
  const expected = Buffer.from(APP_TOKEN);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

const MIN_WORDS = 30;
const MAX_CHARS = 40_000;
// Ongeveer 18 minuten opname als 16 kHz, 16 bit mono WAV.
const MAX_BODY_BYTES = 36 * 1024 * 1024;
const MAX_RECORDINGS = 20;
const MAX_SEGMENTS = 10_000;

/** Leest de woordtijden die de app meestuurt, en laat alles weg wat er niet als verwacht uitziet. */
function readChunks(raw: unknown, budget: { left: number }): Chunk[] {
  if (!Array.isArray(raw)) return [];
  const chunks: Chunk[] = [];
  for (const c of raw.slice(0, 2000)) {
    if (typeof c !== "object" || c === null) continue;
    const { at, segments } = c as { at?: unknown; segments?: unknown };
    if (typeof at !== "number" || !Number.isFinite(at) || !Array.isArray(segments)) continue;
    const segs = [];
    for (const s of segments) {
      if (budget.left <= 0) break;
      const { s: start, e: end, t } = (s ?? {}) as { s?: unknown; e?: unknown; t?: unknown };
      if (typeof start !== "number" || typeof end !== "number" || typeof t !== "string") continue;
      if (!Number.isFinite(start) || !Number.isFinite(end) || end < start || start < 0) continue;
      segs.push({ s: start, e: end, t: t.slice(0, 100) });
      budget.left--;
    }
    if (segs.length) chunks.push({ at, segments: segs });
  }
  return chunks;
}

type Parsed = { transcript: string; recordings: Recording[]; gesprek: boolean; nagekeken: Nagekeken | undefined };

/** Leest het verzoek: JSON met alleen tekst, of multipart met tekst, woordtijden en opnames. */
async function readRequest(c: Context): Promise<Parsed | null> {
  const type = c.req.header("content-type") ?? "";
  if (!type.startsWith("multipart/form-data")) {
    const body = (await c.req.json().catch(() => null)) as { transcript?: unknown } | null;
    if (!body) return null;
    return { transcript: String(body.transcript ?? "").trim(), recordings: [], gesprek: false, nagekeken: undefined };
  }
  const form = await c.req.parseBody({ all: false }).catch(() => null);
  if (!form || typeof form.data !== "string") return null;
  let data: { transcript?: unknown; recordings?: unknown; gesprek?: unknown; nagekeken?: unknown };
  try {
    data = JSON.parse(form.data);
  } catch {
    return null;
  }
  const meta = Array.isArray(data.recordings) ? data.recordings.slice(0, MAX_RECORDINGS) : [];
  const budget = { left: MAX_SEGMENTS };
  const recordings: Recording[] = [];
  for (let i = 0; i < meta.length; i++) {
    const file = form[`audio${i}`];
    if (!(file instanceof File) || file.size === 0) continue;
    recordings.push({
      audio: await file.arrayBuffer(),
      chunks: readChunks((meta[i] as { chunks?: unknown } | null)?.chunks, budget),
    });
  }
  return {
    transcript: String(data.transcript ?? "").trim(),
    recordings,
    gesprek: data.gesprek === true,
    nagekeken: readNagekeken(data.nagekeken),
  };
}

function readNagekeken(raw: unknown): Nagekeken | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const { labels, ik } = raw as { labels?: unknown; ik?: unknown };
  if (ik !== "A" && ik !== "B" || !Array.isArray(labels) || labels.length > MAX_SEGMENTS) return undefined;
  if (!labels.every((l) => l === "A" || l === "B")) return undefined;
  return { labels: labels as ("A" | "B")[], ik };
}

// Eenvoudige limiet per IP, in het geheugen. Vervang door iets duurzaams voor productie.
const WINDOW_MS = 60 * 60 * 1000;
const MAX_PER_WINDOW = 20;
const hits = new Map<string, number[]>();
function allow(ip: string): boolean {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_PER_WINDOW) return false;
  recent.push(now);
  hits.set(ip, recent);
  return true;
}

function errorCode(e: unknown): string {
  if (e instanceof AnalyseError) return e.code;
  if (e instanceof Anthropic.RateLimitError) return "busy";
  if (e instanceof Anthropic.APIError) {
    console.error("Claude API-fout", e.status);
    return "upstream";
  }
  console.error("Onverwachte fout", e instanceof Error ? e.name : "onbekend");
  return "server";
}

const app = new Hono();

app.get("/health", (c) => c.json({ ok: true }));

app.post("/analyse", async (c) => {
  if (!authorized(c.req.header("authorization"))) return c.json({ error: "unauthorized" }, 401);
  const ip = c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? "onbekend";
  if (!allow(ip)) return c.json({ error: "rate_limited" }, 429);

  if (Number(c.req.header("content-length") ?? 0) > MAX_BODY_BYTES) return c.json({ error: "too_long" }, 413);
  const parsed = await readRequest(c);
  if (!parsed) return c.json({ error: "invalid_request" }, 400);
  const { transcript, recordings, gesprek, nagekeken } = parsed;
  const words = transcript.match(/\S+/g)?.length ?? 0;
  if (words < MIN_WORDS) return c.json({ error: "too_short" }, 400);
  if (transcript.length > MAX_CHARS) return c.json({ error: "too_long" }, 400);

  // Een analyse duurt vaak langer dan een minuut. iOS breekt een verzoek af als er
  // 60 seconden geen data binnenkomt. Daarom sturen we meteen een 200 en daarna elke
  // 15 seconden een spatie; JSON.parse negeert witruimte vooraan. Fouten komen als
  // {"error": ...} in de body.
  c.header("content-type", "application/json; charset=utf-8");
  c.header("cache-control", "no-store");
  return stream(c, async (s) => {
    const keepalive = setInterval(() => {
      s.write(" ").catch(() => {});
    }, 15_000);
    try {
      await s.write(" ");
      // De opname wordt alleen hier in het geheugen gemeten en daarna weggegooid.
      let speech: SpeechMeasurement | null = null;
      if (recordings.length) {
        try {
          speech = measureSpeech(recordings, transcript, { gesprek, nagekeken });
        } catch (e) {
          console.error("Stemmeting mislukt:", e instanceof Error ? e.message : "onbekend");
        }
        recordings.length = 0;
      }
      // Bij een nagekeken gesprek krijgt Peter het transcript per beurt (Jij / Ander).
      const conversation = gesprek && speech?.gesprekstekst ? speech.gesprekstekst : null;
      const analysis = await analyseTranscript(conversation ?? transcript, speech, { gesprek: conversation !== null });
      // Bij een gesprek krijgt de app ook de verdeling over sprekers, zodat je die kunt nakijken.
      await s.write(JSON.stringify({ analysis, ...(speech?.sprekers ? { sprekers: speech.sprekers } : {}) }));
    } catch (e) {
      // Log nooit het transcript zelf: het is gevoelige persoonlijke informatie.
      await s.write(JSON.stringify({ error: errorCode(e) }));
    } finally {
      clearInterval(keepalive);
    }
  });
});

// Gesprek: eerst de opname in sprekers verdelen, zodat de gebruiker kan nakijken wie wat zei.
// Geen Claude, alleen meten; de opname wordt in het geheugen verwerkt en daarna weggegooid.
const splitHits = new Map<string, number[]>();
app.post("/sprekers", async (c) => {
  if (!authorized(c.req.header("authorization"))) return c.json({ error: "unauthorized" }, 401);
  const ip = c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? "onbekend";
  const now = Date.now();
  const recent = (splitHits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_PER_WINDOW * 3) return c.json({ error: "rate_limited" }, 429);
  recent.push(now);
  splitHits.set(ip, recent);

  if (Number(c.req.header("content-length") ?? 0) > MAX_BODY_BYTES) return c.json({ error: "too_long" }, 413);
  const parsed = await readRequest(c);
  if (!parsed || !parsed.recordings.length) return c.json({ error: "invalid_request" }, 400);
  try {
    const speech = measureSpeech(parsed.recordings, parsed.transcript, { gesprek: true });
    parsed.recordings.length = 0;
    if (!speech?.sprekers) return c.json({ error: "too_short" }, 400);
    return c.json({ sprekers: speech.sprekers });
  } catch (e) {
    console.error("Sprekers scheiden mislukt:", e instanceof Error ? e.message : "onbekend");
    return c.json({ error: "server" }, 500);
  }
});

const port = Number(process.env.PORT ?? 8787);
serve({ fetch: app.fetch, port });
console.log(`NLPeter API luistert op poort ${port}`);
