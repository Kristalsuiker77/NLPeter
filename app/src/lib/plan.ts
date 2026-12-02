import AsyncStorage from "@react-native-async-storage/async-storage";
import type { PlanItem } from "./types";

// Bewaarde adviezen blijven alleen op het toestel.
const KEY = "nlpeter.plan.v1";

export async function listPlan(): Promise<PlanItem[]> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as PlanItem[]) : [];
  } catch {
    return [];
  }
}

async function write(items: PlanItem[]): Promise<void> {
  await AsyncStorage.setItem(KEY, JSON.stringify(items));
}

/** Voegt adviezen toe; een advies dat al bewaard is (zelfde id) wordt niet dubbel opgeslagen. */
export async function addToPlan(items: PlanItem[]): Promise<void> {
  const all = await listPlan();
  const known = new Set(all.map((i) => i.id));
  await write([...items.filter((i) => !known.has(i.id)), ...all]);
}

export async function setDone(id: string, done: boolean): Promise<PlanItem[]> {
  const all = (await listPlan()).map((i) => (i.id === id ? { ...i, done } : i));
  await write(all);
  return all;
}

export async function removeFromPlan(id: string): Promise<PlanItem[]> {
  const all = (await listPlan()).filter((i) => i.id !== id);
  await write(all);
  return all;
}

/** Id van een advies: sessie plus volgnummer, zodat hetzelfde advies maar één keer bewaard wordt. */
export const planId = (sessionId: string, index: number) => `${sessionId}:${index}`;
