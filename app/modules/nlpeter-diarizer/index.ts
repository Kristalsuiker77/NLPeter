import { requireOptionalNativeModule } from "expo-modules-core";

/** Een stuk van de opname waarin één stem praat. Tijden in seconden vanaf het begin van het bestand. */
export type SpeakerSegment = { speaker: string; start: number; end: number };

type Native = {
  diarize(uri: string): Promise<SpeakerSegment[]>;
};

// Ontbreekt in builds zonder deze native module (bijv. Expo Go of Android).
const native = requireOptionalNativeModule<Native>("NlpeterDiarizer");

export const diarizerAvailable = native != null;

/**
 * Splitst een opname op in stukken per stem, helemaal op het toestel.
 * De eerste keer worden de modellen (ongeveer 100 MB) gedownload.
 */
export async function diarize(uri: string): Promise<SpeakerSegment[]> {
  if (!native) throw new Error("Sprekerscheiding is niet beschikbaar in deze versie van de app.");
  return native.diarize(uri);
}
