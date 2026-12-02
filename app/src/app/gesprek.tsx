import { useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from "expo-speech-recognition";
import { diarize, diarizerAvailable, type SpeakerSegment } from "../../modules/nlpeter-diarizer";
import { useTheme, type Theme } from "../lib/theme";
import { Button, Card, Label, P } from "../components/ui";

/**
 * Proef: een gesprek opnemen en laten zien welke stem wat zei.
 * Alles gebeurt op het toestel: spraak-naar-tekst en sprekerscheiding.
 */

type Phase = "idle" | "recording" | "transcribing" | "diarizing" | "done" | "error";
type Word = { text: string; start: number; end: number };
type Turn = { speaker: string; text: string; start: number };

const LETTERS = ["A", "B", "C", "D", "E", "F"];

/** Koppelt elk woord aan de stem die op dat moment praat, en voegt opeenvolgende woorden samen tot beurten. */
function buildTurns(words: Word[], segs: SpeakerSegment[]): { turns: Turn[]; labels: Map<string, string> } {
  const labels = new Map<string, string>();
  const label = (id: string) => {
    if (!labels.has(id)) labels.set(id, LETTERS[labels.size] ?? `${labels.size + 1}`);
    return labels.get(id)!;
  };
  const sorted = [...segs].sort((a, b) => a.start - b.start);
  const turns: Turn[] = [];
  for (const w of words) {
    const mid = (w.start + w.end) / 2;
    let best: SpeakerSegment | undefined = sorted.find((s) => mid >= s.start && mid <= s.end);
    if (!best && sorted.length) {
      best = sorted.reduce((a, b) =>
        Math.min(Math.abs(a.start - mid), Math.abs(a.end - mid)) <= Math.min(Math.abs(b.start - mid), Math.abs(b.end - mid)) ? a : b,
      );
    }
    const who = best ? label(best.speaker) : "?";
    const last = turns[turns.length - 1];
    if (last && last.speaker === who) last.text += ` ${w.text}`;
    else turns.push({ speaker: who, text: w.text, start: w.start });
  }
  return { turns, labels };
}

function shareBySpeaker(segs: SpeakerSegment[], labels: Map<string, string>) {
  const total = new Map<string, number>();
  for (const s of segs) {
    const l = labels.get(s.speaker);
    if (!l) continue;
    total.set(l, (total.get(l) ?? 0) + Math.max(0, s.end - s.start));
  }
  const sum = [...total.values()].reduce((a, b) => a + b, 0) || 1;
  return [...total.entries()].sort().map(([l, sec]) => ({ label: l, pct: Math.round((sec / sum) * 100), sec }));
}

const speakerColor = (t: Theme, l: string) =>
  ({ A: { bg: t.accentSoft, fg: t.accent }, B: { bg: t.warnSoft, fg: t.warn }, C: { bg: t.goodSoft, fg: t.good } })[l] ?? {
    bg: t.sunk,
    fg: t.muted,
  };

export default function ConversationTest() {
  const t = useTheme();
  const [consent, setConsent] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [live, setLive] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [shares, setShares] = useState<{ label: string; pct: number; sec: number }[]>([]);
  const [me, setMe] = useState<string | null>(null);
  const phaseRef = useRef<Phase>("idle");
  const fileUri = useRef<string | null>(null);
  const words = useRef<Word[]>([]);

  const go = (p: Phase) => {
    phaseRef.current = p;
    setPhase(p);
  };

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
    setMsg(`Spraakherkenning: ${e.error}. ${e.message ?? ""}`);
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
    setShares([]);
    setMe(null);
    setLive("");
    words.current = [];
    fileUri.current = null;
    const perm = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
    if (!perm.granted) {
      setMsg("Zonder toegang tot de microfoon en spraakherkenning werkt de proef niet.");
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
      const { turns, labels } = buildTurns(sortedWords, segs);
      setTurns(turns);
      setShares(shareBySpeaker(segs, labels));
      go("done");
    } catch (e) {
      setMsg(`Sprekerscheiding mislukt: ${e instanceof Error ? e.message : String(e)}`);
      go("error");
    }
  }

  const busy = phase === "transcribing" || phase === "diarizing";

  return (
    <ScrollView contentContainerStyle={st.page}>
      <P muted>
        Proef: neem een gesprek met twee personen op. Peter laat zien welke stem wat zei, zonder te weten wie wie is.
        Alles blijft op je telefoon.
      </P>

      {!diarizerAvailable && (
        <Card style={{ backgroundColor: t.alertSoft, borderColor: t.alert }}>
          <P>Deze versie van de app bevat de sprekerscheiding niet.</P>
        </Card>
      )}

      <Card>
        <Pressable
          onPress={() => setConsent((c) => !c)}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: consent }}
          style={st.consent}
        >
          <View style={[st.box, { borderColor: t.accent, backgroundColor: consent ? t.accent : "transparent" }]}>
            {consent && <Text style={{ color: t.accentInk, fontWeight: "800" }}>✓</Text>}
          </View>
          <Text style={{ color: t.ink, flex: 1, lineHeight: 21 }}>
            Iedereen in het gesprek weet dat het wordt opgenomen en vindt dat goed.
          </Text>
        </Pressable>

        {phase === "recording" ? (
          <>
            <View style={[st.liveBox, { backgroundColor: t.sunk }]}>
              <Label>Peter luistert</Label>
              <Text style={{ color: t.ink, lineHeight: 21 }}>{live || "…"}</Text>
            </View>
            <Button title="Stop en analyseer" onPress={() => ExpoSpeechRecognitionModule.stop()} />
          </>
        ) : (
          <Button
            title={phase === "done" ? "Nieuw gesprek opnemen" : "Start opname"}
            onPress={start}
            disabled={!consent || busy || !diarizerAvailable}
          />
        )}

        {busy && (
          <View style={{ flexDirection: "row", gap: 10, alignItems: "center" }}>
            <ActivityIndicator color={t.accent} />
            <Text style={{ color: t.muted, flex: 1 }}>
              {phase === "transcribing"
                ? "Tekst met tijden maken…"
                : "Stemmen uit elkaar halen… De eerste keer worden de modellen gedownload (± 100 MB), dat kan even duren."}
            </Text>
          </View>
        )}
        {!!msg && (
          <View style={[st.liveBox, { backgroundColor: t.alertSoft }]}>
            <Text style={{ color: t.alert }}>{msg}</Text>
          </View>
        )}
      </Card>

      {phase === "done" && (
        <>
          <Card>
            <Label>Wie praatte hoeveel</Label>
            <View style={[st.split, { backgroundColor: t.sunk }]}>
              {shares.map((s) => (
                <View key={s.label} style={{ width: `${s.pct}%`, backgroundColor: speakerColor(t, s.label).fg }} />
              ))}
            </View>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
              {shares.map((s) => (
                <Text key={s.label} style={{ color: speakerColor(t, s.label).fg, fontWeight: "700" }}>
                  {me === s.label ? "Jij" : `Spreker ${s.label}`} {s.pct}%
                </Text>
              ))}
            </View>
            {shares.length === 1 && (
              <P muted>Peter hoorde maar één stem. Praatten jullie allebei duidelijk hoorbaar, met de telefoon tussen jullie in?</P>
            )}
            <Label>Welke spreker ben jij?</Label>
            <View style={{ flexDirection: "row", gap: 10, flexWrap: "wrap" }}>
              {shares.map((s) => (
                <Pressable
                  key={s.label}
                  onPress={() => setMe(s.label)}
                  accessibilityRole="button"
                  style={[st.pick, { borderColor: speakerColor(t, s.label).fg, backgroundColor: me === s.label ? speakerColor(t, s.label).bg : t.surface }]}
                >
                  <Text style={{ color: t.ink, fontWeight: "600" }}>Spreker {s.label}</Text>
                </Pressable>
              ))}
            </View>
          </Card>

          <Card>
            <Label>Het gesprek</Label>
            {turns.length === 0 && <P muted>Er is geen tekst herkend.</P>}
            {turns.map((tu, i) => {
              const c = speakerColor(t, tu.speaker);
              const mine = me === tu.speaker;
              return (
                <View key={i} style={[st.turn, { backgroundColor: c.bg, alignSelf: mine ? "flex-end" : "flex-start" }]}>
                  <Text style={{ color: c.fg, fontWeight: "800", fontSize: 12 }}>
                    {mine ? "JIJ" : `SPREKER ${tu.speaker}`} · {Math.floor(tu.start / 60)}:{String(Math.floor(tu.start % 60)).padStart(2, "0")}
                  </Text>
                  <Text style={{ color: t.ink, lineHeight: 21 }}>{tu.text}</Text>
                </View>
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
  consent: { flexDirection: "row", gap: 12, alignItems: "center" },
  box: { width: 26, height: 26, borderRadius: 7, borderWidth: 2, alignItems: "center", justifyContent: "center" },
  liveBox: { borderRadius: 10, padding: 12, gap: 4 },
  split: { height: 14, borderRadius: 999, overflow: "hidden", flexDirection: "row" },
  pick: { borderWidth: 2, borderRadius: 12, paddingVertical: 10, paddingHorizontal: 16 },
  turn: { borderRadius: 14, padding: 12, gap: 4, maxWidth: "88%" },
});
