import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from "expo-speech-recognition";
import { File } from "expo-file-system";
import { diarize, diarizerAvailable, type SpeakerSegment } from "../../modules/nlpeter-diarizer";
import { analyse, ApiError, wakeServer } from "../lib/api";
import { saveSession } from "../lib/storage";
import { useTheme, type Theme } from "../lib/theme";
import { Button, Card, Label, P } from "../components/ui";

/**
 * Gesprek met twee personen: opnemen, de stemmen uit elkaar halen, kiezen wie jij bent,
 * en Peter het gesprek laten analyseren met de focus op jou.
 */

type Phase = "idle" | "recording" | "transcribing" | "diarizing" | "done" | "analysing" | "error";
type Word = { text: string; start: number; end: number };
type Turn = { speaker: string; text: string; start: number };

const LETTERS = ["A", "B", "C", "D", "E", "F"];
const countWords = (s: string) => s.trim().match(/\S+/g)?.length ?? 0;

/** Koppelt elk woord aan de stem die op dat moment praat, en voegt opeenvolgende woorden samen tot beurten. */
function buildTurns(words: Word[], segs: SpeakerSegment[]): { turns: Turn[]; labels: string[] } {
  const ids = new Map<string, string>();
  const label = (id: string) => {
    if (!ids.has(id)) ids.set(id, LETTERS[ids.size] ?? `${ids.size + 1}`);
    return ids.get(id)!;
  };
  const sorted = [...segs].sort((a, b) => a.start - b.start);
  const dist = (s: SpeakerSegment, t: number) => Math.min(Math.abs(s.start - t), Math.abs(s.end - t));
  const turns: Turn[] = [];
  for (const w of words) {
    const mid = (w.start + w.end) / 2;
    let best = sorted.find((s) => mid >= s.start && mid <= s.end);
    if (!best && sorted.length) best = sorted.reduce((a, b) => (dist(a, mid) <= dist(b, mid) ? a : b));
    const who = best ? label(best.speaker) : "A";
    const last = turns[turns.length - 1];
    if (last && last.speaker === who) last.text += ` ${w.text}`;
    else turns.push({ speaker: who, text: w.text, start: w.start });
  }
  return { turns, labels: [...new Set(turns.map((t) => t.speaker))].sort() };
}

/** Voegt opeenvolgende beurten van dezelfde persoon samen (na een correctie). */
function mergeTurns(turns: Turn[]): Turn[] {
  const out: Turn[] = [];
  for (const t of turns) {
    const last = out[out.length - 1];
    if (last && last.speaker === t.speaker) last.text += ` ${t.text}`;
    else out.push({ ...t });
  }
  return out;
}

/** Aandeel per spreker, geteld in woorden. */
function shares(turns: Turn[], labels: string[]) {
  const n = new Map<string, number>(labels.map((l) => [l, 0]));
  for (const t of turns) n.set(t.speaker, (n.get(t.speaker) ?? 0) + countWords(t.text));
  const sum = [...n.values()].reduce((a, b) => a + b, 0) || 1;
  return labels.map((l) => ({ label: l, pct: Math.round(((n.get(l) ?? 0) / sum) * 100) }));
}

const speakerColor = (t: Theme, l: string) =>
  ({ A: { bg: t.accentSoft, fg: t.accent }, B: { bg: t.warnSoft, fg: t.warn }, C: { bg: t.goodSoft, fg: t.good } })[l] ?? {
    bg: t.sunk,
    fg: t.muted,
  };

const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;

function deleteFile(uri: string | null) {
  if (!uri) return;
  try {
    const f = new File(uri);
    if (f.exists) f.delete();
  } catch {
    // Het besturingssysteem ruimt de cachemap ook zelf op.
  }
}

export default function ConversationScreen() {
  const t = useTheme();
  const [phase, setPhase] = useState<Phase>("idle");
  const [live, setLive] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [labels, setLabels] = useState<string[]>([]);
  const [me, setMe] = useState<string | null>(null);
  const [seconds, setSeconds] = useState(0);
  const phaseRef = useRef<Phase>("idle");
  const fileUri = useRef<string | null>(null);
  const words = useRef<Word[]>([]);
  const ctl = useRef<AbortController | null>(null);

  const go = (p: Phase) => {
    phaseRef.current = p;
    setPhase(p);
  };

  useEffect(() => {
    wakeServer();
    return () => deleteFile(fileUri.current);
  }, []);

  useEffect(() => {
    if (phase !== "recording") return;
    const started = Date.now();
    setSeconds(0);
    const id = setInterval(() => setSeconds((Date.now() - started) / 1000), 1000);
    return () => clearInterval(id);
  }, [phase]);

  useSpeechRecognitionEvent("audioend", (e) => {
    if (phaseRef.current === "recording" && e.uri) fileUri.current = e.uri;
  });

  useSpeechRecognitionEvent("result", (e) => {
    const r = e.results[0];
    if (!r) return;
    if (phaseRef.current === "recording") {
      setLive(r.transcript);
      return;
    }
    if (phaseRef.current === "transcribing" && e.isFinal) {
      // Woorden met hun tijd in het bestand; dubbele meldingen overslaan.
      const seen = new Set(words.current.map((w) => `${w.start}`));
      for (const s of r.segments ?? []) {
        const start = s.startTimeMillis / 1000;
        if (!s.segment.trim() || seen.has(`${start}`)) continue;
        words.current.push({ text: s.segment.trim(), start, end: s.endTimeMillis / 1000 });
      }
    }
  });

  useSpeechRecognitionEvent("error", (e) => {
    if (e.error === "aborted" || e.error === "no-speech") return;
    if (phaseRef.current !== "recording" && phaseRef.current !== "transcribing") return;
    setMsg(
      e.error === "not-allowed"
        ? "Geen toegang tot microfoon of spraakherkenning. Zet dit aan in de instellingen."
        : "De spraakherkenning stopte onverwacht. Probeer het opnieuw.",
    );
    go("error");
  });

  useSpeechRecognitionEvent("end", () => {
    if (phaseRef.current === "recording") {
      // Wacht even op het audioend-event met het bestand.
      setTimeout(transcribeFile, 300);
    } else if (phaseRef.current === "transcribing") {
      runDiarization();
    }
  });

  async function start() {
    setMsg(null);
    setTurns([]);
    setLabels([]);
    setMe(null);
    setLive("");
    words.current = [];
    deleteFile(fileUri.current);
    fileUri.current = null;
    const perm = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
    if (!perm.granted) {
      setMsg("Zonder toegang tot de microfoon kan Peter niet luisteren. Zet dit aan in de instellingen.");
      return;
    }
    go("recording");
    ExpoSpeechRecognitionModule.start({
      lang: "nl-NL",
      interimResults: true,
      continuous: true,
      addsPunctuation: true,
      requiresOnDeviceRecognition: ExpoSpeechRecognitionModule.supportsOnDeviceRecognition(),
      recordingOptions: { persist: true, outputSampleRate: 16000 },
    });
  }

  function transcribeFile() {
    if (!fileUri.current) {
      setMsg("De opname is niet bewaard. Probeer het opnieuw.");
      go("error");
      return;
    }
    go("transcribing");
    // Het bestand opnieuw omzetten geeft woorden met tijden die precies bij de opname passen.
    ExpoSpeechRecognitionModule.start({
      lang: "nl-NL",
      interimResults: false,
      continuous: true,
      addsPunctuation: true,
      requiresOnDeviceRecognition: ExpoSpeechRecognitionModule.supportsOnDeviceRecognition(),
      audioSource: { uri: fileUri.current },
    });
  }

  async function runDiarization() {
    go("diarizing");
    try {
      const segs = await diarize(fileUri.current!);
      const sortedWords = [...words.current].sort((a, b) => a.start - b.start);
      const built = buildTurns(sortedWords, segs);
      setTurns(built.turns);
      setLabels(built.labels);
      go("done");
    } catch {
      setMsg("Het lukte niet om de stemmen uit elkaar te halen. Probeer het opnieuw, met de telefoon tussen jullie in.");
      go("error");
    }
  }

  /** Zet een beurt bij de andere persoon, als de stemmen verkeerd zijn ingedeeld. */
  function swap(i: number) {
    if (!me) return;
    const other = labels.find((l) => l !== me) ?? (me === "A" ? "B" : "A");
    if (!labels.includes(other)) setLabels([...labels, other].sort());
    setTurns((prev) => mergeTurns(prev.map((tu, j) => (j === i ? { ...tu, speaker: tu.speaker === me ? other : me } : tu))));
  }

  async function runAnalysis() {
    if (!me) return;
    const mine = turns.filter((tu) => tu.speaker === me).map((tu) => tu.text).join(" ");
    if (countWords(mine) < 30) {
      setMsg("Jij zei nog te weinig voor een analyse (minimaal 30 woorden). Neem een wat langer gesprek op.");
      return;
    }
    setMsg(null);
    const transcript = turns.map((tu) => `${tu.speaker === me ? "Jij" : "Ander"}: ${tu.text}`).join("\n");
    const jijPct = shares(turns, labels).find((s) => s.label === me)?.pct;
    ctl.current = new AbortController();
    go("analysing");
    try {
      const analysis = await analyse(transcript, [], ctl.current.signal, "gesprek");
      const id = Date.now().toString(36);
      await saveSession({ id, at: Date.now(), transcript, analysis, modus: "gesprek", jijPct });
      deleteFile(fileUri.current);
      fileUri.current = null;
      router.replace({ pathname: "/analyse/[id]", params: { id } });
    } catch (e) {
      setMsg(
        ctl.current?.signal.aborted
          ? "Analyse gestopt."
          : e instanceof ApiError
            ? e.message
            : "Er ging iets mis. Probeer het opnieuw.",
      );
      go("done");
    }
  }

  const working = phase === "transcribing" || phase === "diarizing";
  const showResult = phase === "done" || phase === "analysing";
  const share = shares(turns, labels);
  const name = (l: string) => (me === l ? "Jij" : me ? "De ander" : `Stem ${l}`);

  return (
    <ScrollView contentContainerStyle={st.page}>
      <P muted>
        Neem een gesprek met iemand op. Peter hoort wie wat zegt, en kijkt daarna naar hoe jij praat en hoe het gesprek
        tussen jullie loopt.
      </P>

      {!diarizerAvailable && (
        <Card style={{ backgroundColor: t.alertSoft, borderColor: t.alert }}>
          <P>Deze versie van de app kan geen stemmen uit elkaar halen.</P>
        </Card>
      )}

      {!showResult && (
        <Card>
          {phase === "recording" ? (
            <>
              <View style={[st.liveBox, { backgroundColor: t.sunk }]}>
                <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                  <Label>Peter luistert</Label>
                  <Text style={{ color: t.muted, fontVariant: ["tabular-nums"] }}>{clock(seconds)}</Text>
                </View>
                <Text style={{ color: t.ink, lineHeight: 21 }} numberOfLines={8}>{live || "…"}</Text>
              </View>
              <Button title="Stop het gesprek" onPress={() => ExpoSpeechRecognitionModule.stop()} />
            </>
          ) : (
            <>
              <View style={[st.liveBox, { backgroundColor: t.sunk }]}>
                <Text style={{ color: t.muted, lineHeight: 21 }}>
                  Leg de telefoon tussen jullie in en praat zoals je normaal doet.{" "}
                  <Text style={{ color: t.ink, fontWeight: "600" }}>5 tot 15 minuten</Text> werkt het best.
                </Text>
              </View>
              <Button title="Start het gesprek" onPress={start} disabled={working || !diarizerAvailable} />
            </>
          )}

          {working && (
            <View style={{ flexDirection: "row", gap: 10, alignItems: "center" }}>
              <ActivityIndicator color={t.accent} />
              <Text style={{ color: t.muted, flex: 1 }}>
                {phase === "transcribing"
                  ? "Het gesprek uitschrijven…"
                  : "Stemmen uit elkaar halen… De eerste keer duurt dit langer."}
              </Text>
            </View>
          )}
        </Card>
      )}

      {!!msg && (
        <View style={[st.liveBox, { backgroundColor: t.alertSoft }]}>
          <Text style={{ color: t.alert }}>{msg}</Text>
        </View>
      )}

      {showResult && (
        <>
          <Card>
            <Label>Wie ben jij?</Label>
            <View style={{ flexDirection: "row", gap: 10, flexWrap: "wrap" }}>
              {labels.map((l) => {
                const c = speakerColor(t, l);
                const first = turns.find((tu) => tu.speaker === l)?.text ?? "";
                return (
                  <Pressable
                    key={l}
                    onPress={() => setMe(l)}
                    disabled={phase === "analysing"}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: me === l }}
                    style={[st.pick, { borderColor: c.fg, backgroundColor: me === l ? c.bg : t.surface }]}
                  >
                    <Text style={{ color: c.fg, fontWeight: "800", fontSize: 12 }}>STEM {l}</Text>
                    <Text style={{ color: t.ink, lineHeight: 19 }} numberOfLines={2}>“{first.split(" ").slice(0, 8).join(" ")}…”</Text>
                  </Pressable>
                );
              })}
            </View>
            {labels.length === 1 && (
              <P muted>Peter hoorde maar één stem. Lag de telefoon tussen jullie in? Je kunt hieronder stukjes zelf bij de ander zetten.</P>
            )}
            {labels.length > 2 && <P muted>Peter hoorde meer dan twee stemmen. Iedereen behalve jij telt als de ander.</P>}

            {share.length > 0 && (
              <>
                <Label>Wie praatte hoeveel</Label>
                <View style={[st.split, { backgroundColor: t.sunk }]}>
                  {share.map((s) => (
                    <View key={s.label} style={{ width: `${s.pct}%`, backgroundColor: speakerColor(t, s.label).fg }} />
                  ))}
                </View>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
                  {share.map((s) => (
                    <Text key={s.label} style={{ color: speakerColor(t, s.label).fg, fontWeight: "700" }}>
                      {name(s.label)} {s.pct}%
                    </Text>
                  ))}
                </View>
              </>
            )}

            {phase === "analysing" ? (
              <View style={{ gap: 10 }}>
                <View style={{ flexDirection: "row", gap: 10, alignItems: "center" }}>
                  <ActivityIndicator color={t.accent} />
                  <Text style={{ color: t.muted, flex: 1 }}>Peter analyseert het gesprek. Dit duurt 1 tot 2 minuten. Laat de app zolang open.</Text>
                </View>
                <Button title="Stop analyse" variant="secondary" onPress={() => ctl.current?.abort()} />
              </View>
            ) : (
              <>
                <Button title={me ? "Analyseer met Peter" : "Kies eerst wie jij bent"} onPress={runAnalysis} disabled={!me} />
                <Button title="Opnieuw opnemen" variant="secondary" onPress={start} />
              </>
            )}
          </Card>

          <Card>
            <Label>Het gesprek</Label>
            {me && <P muted>Staat een stukje bij de verkeerde persoon? Tik erop om het te wisselen.</P>}
            {turns.length === 0 && <P muted>Er is geen tekst herkend.</P>}
            {turns.map((tu, i) => {
              const c = speakerColor(t, tu.speaker);
              const mine = me === tu.speaker;
              return (
                <Pressable
                  key={`${i}-${tu.start}`}
                  onPress={() => swap(i)}
                  disabled={!me || phase === "analysing"}
                  accessibilityHint={me ? "Wisselt wie dit zei" : undefined}
                  style={[st.turn, { backgroundColor: c.bg, alignSelf: mine ? "flex-end" : "flex-start" }]}
                >
                  <Text style={{ color: c.fg, fontWeight: "800", fontSize: 12 }}>
                    {name(tu.speaker).toUpperCase()} · {clock(tu.start)}
                  </Text>
                  <Text style={{ color: t.ink, lineHeight: 21 }}>{tu.text}</Text>
                </Pressable>
              );
            })}
          </Card>
        </>
      )}
    </ScrollView>
  );
}

const st = StyleSheet.create({
  page: { padding: 16, gap: 16, paddingBottom: 40 },
  liveBox: { borderRadius: 10, padding: 12, gap: 4 },
  split: { height: 14, borderRadius: 999, overflow: "hidden", flexDirection: "row" },
  pick: { flex: 1, minWidth: 140, borderWidth: 2, borderRadius: 12, padding: 12, gap: 4 },
  turn: { borderRadius: 14, padding: 12, gap: 4, maxWidth: "88%" },
});
