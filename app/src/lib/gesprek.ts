import { File } from "expo-file-system";
import type { RecordingUpload } from "./api";
import type { Fragment } from "./types";

/**
 * Een gesprek dat klaarstaat om na te kijken: de opname blijft op het toestel tot de analyse
 * klaar is. Alleen in het geheugen, zodat het beginscherm en het nakijkscherm het kunnen delen.
 */
export type Wachtend = {
  transcript: string;
  uploads: RecordingUpload[];
  gescheiden: boolean;
  fragmenten: Fragment[];
  /** Wordt aangeroepen na een geslaagde analyse, om de opname te wissen. */
  klaar: () => void;
};

let wachtend: Wachtend | null = null;
export const zetGesprek = (g: Wachtend | null) => {
  wachtend = g;
};
export const pakGesprek = () => wachtend;

export function wisOpnames(uris: (string | null)[]) {
  for (const uri of uris) {
    if (!uri) continue;
    try {
      const f = new File(uri);
      if (f.exists) f.delete();
    } catch {
      // Het besturingssysteem ruimt de cachemap ook zelf op.
    }
  }
}

/** Hoeveel procent van de spreektijd van spreker `wie` was. */
export function aandeel(fragmenten: Fragment[], labels: ("A" | "B")[], wie: "A" | "B"): number {
  let mine = 0;
  let all = 0;
  fragmenten.forEach((f, i) => {
    const d = Math.max(0, f.end - f.start);
    all += d;
    if (labels[i] === wie) mine += d;
  });
  return all > 0 ? Math.round((mine / all) * 100) : 0;
}

/** Het gesprek als tekst per beurt, zoals het in je sessies komt te staan. */
export function alsTekst(fragmenten: Fragment[], labels: ("A" | "B")[], ik: "A" | "B"): string {
  const turns: { who: string; text: string[] }[] = [];
  fragmenten.forEach((f, i) => {
    const who = labels[i] === ik ? "Jij" : "Ander";
    if (turns.length && turns[turns.length - 1].who === who) turns[turns.length - 1].text.push(f.tekst);
    else turns.push({ who, text: [f.tekst] });
  });
  return turns.map((t) => `${t.who}: ${t.text.join(" ")}`).join("\n\n");
}
