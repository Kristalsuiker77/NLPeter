import type { Analysis, Chunk, Sprekers } from "./types";

const API_URL = process.env.EXPO_PUBLIC_API_URL ?? "http://localhost:8787";
// Sleutel die de server verwacht. Staat in de app zelf, dus het is een slot tegen
// toevallige bezoekers, geen echt geheim.
const APP_TOKEN = process.env.EXPO_PUBLIC_APP_TOKEN ?? "";

const MESSAGES: Record<string, string> = {
  too_short: "Vertel iets meer (minimaal 30 woorden), dan heeft Peter genoeg om patronen te herkennen.",
  too_long: "Je verhaal is te lang voor één analyse. Kort het in tot een paar duizend woorden.",
  rate_limited: "Je hebt het afgelopen uur veel analyses gedaan. Probeer het later opnieuw.",
  busy: "Peter is even druk. Probeer het over een minuut opnieuw.",
  refusal: "Peter kon dit verhaal niet analyseren. Probeer het anders te verwoorden.",
  invalid_output: "Peter gaf een onvolledig antwoord. Probeer het nog eens.",
  unauthorized: "Deze versie van de app heeft geen toegang tot de server. Installeer de app opnieuw.",
};

export class ApiError extends Error {}

/** Een opname op het toestel met de woordtijden die de spraakherkenning gaf. */
export type RecordingUpload = { uri: string; chunks: Chunk[] };

/**
 * Wekt de server alvast. Een gratis server slaapt na een kwartier zonder verkeer en
 * heeft dan ongeveer een minuut nodig om op te starten. Terwijl jij praat, wordt hij wakker.
 */
export function wakeServer(): void {
  fetch(`${API_URL}/health`).catch(() => {});
}

/** Wie wat zei in een gesprek, nagekeken door de gebruiker: per fragment A of B, en wie jij bent. */
export type Nagekeken = { labels: ("A" | "B")[]; ik: "A" | "B" };

const authHeaders = (): Record<string, string> => (APP_TOKEN ? { authorization: `Bearer ${APP_TOKEN}` } : {});

function formWith(data: object, recordings: RecordingUpload[]): FormData {
  const form = new FormData();
  form.append("data", JSON.stringify({ ...data, recordings: recordings.map((r) => ({ chunks: r.chunks })) }));
  recordings.forEach((r, i) => {
    form.append(`audio${i}`, { uri: r.uri, name: `opname${i}.wav`, type: "audio/wav" } as unknown as Blob);
  });
  return form;
}

/** Gesprek: laat de server de opname verdelen over twee stemmen. Duurt een paar seconden. */
export async function splitSpeakers(transcript: string, recordings: RecordingUpload[], signal?: AbortSignal): Promise<Sprekers> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}/sprekers`, {
      method: "POST",
      headers: authHeaders(),
      body: formWith({ transcript, gesprek: true }, recordings),
      signal,
    });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new ApiError("Geen verbinding met Peter. Controleer je internet en probeer het opnieuw.");
  }
  const data = (await res.json().catch(() => ({}))) as { sprekers?: Sprekers; error?: string };
  if (!res.ok || !data.sprekers) {
    if (data.error === "too_short") throw new ApiError("Er is te weinig gesprek opgenomen. Praat samen minstens een halve minuut.");
    throw new ApiError(MESSAGES[data.error ?? ""] ?? "Het lukte niet om de stemmen uit elkaar te halen. Probeer het opnieuw.");
  }
  return data.sprekers;
}

export async function analyse(
  transcript: string,
  recordings: RecordingUpload[] = [],
  signal?: AbortSignal,
  gesprek?: Nagekeken,
): Promise<Analysis> {
  const headers = authHeaders();
  let body: string | FormData;
  if (recordings.length) {
    // Met opnames: tekst, woordtijden en geluid samen. De server meet de stem en bewaart niets.
    body = formWith(gesprek ? { transcript, gesprek: true, nagekeken: gesprek } : { transcript }, recordings);
  } else {
    headers["content-type"] = "application/json";
    body = JSON.stringify({ transcript });
  }
  let res: Response;
  try {
    res = await fetch(`${API_URL}/analyse`, { method: "POST", headers, body, signal });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new ApiError("Geen verbinding met Peter. Controleer je internet en probeer het opnieuw.");
  }
  const data = (await res.json().catch(() => ({}))) as { analysis?: Analysis; error?: string };
  if (!res.ok || !data.analysis) {
    throw new ApiError(MESSAGES[data.error ?? ""] ?? "Er ging iets mis bij de analyse. Probeer het opnieuw.");
  }
  return data.analysis;
}
