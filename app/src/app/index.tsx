import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator, AppState, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from "react-native";
import { router, Stack, useFocusEffect } from "expo-router";
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from "expo-speech-recognition";
import { File } from "expo-file-system";
import { analyse, ApiError, splitSpeakers, wakeServer, type RecordingUpload } from "../lib/api";
import { zetGesprek } from "../lib/gesprek";
import type { Chunk } from "../lib/types";
import { saveSession } from "../lib/storage";
import { listPlan } from "../lib/plan";
import { useTheme } from "../lib/theme";
import { Button, Card, Label, P } from "../components/ui";
import { KleurenKnopIcoon } from "../components/KleurenKiezer";

const countWords = (s: string) => s.trim().match(/\S+/g)?.length ?? 0;

// Boven deze grootte gaat alleen de tekst mee (ongeveer 17 minuten opname).
const MAX_AUDIO_BYTES = 32 * 1024 * 1024;

type Recording = { uri: string | null; startedAt: number; chunks: Chunk[] };

function deleteRecordings(list: Recording[]) {
  for (const r of list) {
    if (!r.uri) continue;
    try {
      const f = new File(r.uri);
      if (f.exists) f.delete();
    } catch {
      // Het besturingssysteem ruimt de cachemap ook zelf op.
    }
  }
}

export default function RecordScreen() {
  const t = useTheme();
  const [text, setText] = useState("");
  const [partial, setPartial] = useState("");
  const [listening, setListening] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ msg: string; err?: boolean } | null>(null);
  const ctl = useRef<AbortController | null>(null);
  const [openPlan, setOpenPlan] = useState(0);
  const [modus, setModus] = useState<"alleen" | "gesprek">("alleen");

  useFocusEffect(useCallback(() => { listPlan().then((p) => setOpenPlan(p.filter((i) => !i.done).length)); }, []));
  // Opnames voor de stemanalyse. Ze blijven op het toestel tot de analyse klaar is en worden dan gewist.
  const recordings = useRef<Recording[]>([]);
  const current = useRef<Recording | null>(null);
  const onEnded = useRef<(() => void) | null>(null);
  // Altijd de nieuwste tekst, ook binnen een lopende functie.
  const latestText = useRef("");
  const updateText = (value: string) => {
    latestText.current = value;
    setText(value);
  };

  useEffect(() => {
    wakeServer();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") wakeServer();
    });
    return () => sub.remove();
  }, []);

  useSpeechRecognitionEvent("audiostart", (e) => {
    current.current = { uri: e.uri, startedAt: e.timestamp ?? Date.now(), chunks: [] };
  });
  useSpeechRecognitionEvent("audioend", (e) => {
    const rec = current.current;
    current.current = null;
    if (!rec) return;
    rec.uri = e.uri ?? rec.uri;
    if (rec.uri) recordings.current.push(rec);
  });
  useSpeechRecognitionEvent("start", () => setListening(true));
  useSpeechRecognitionEvent("end", () => {
    setListening(false);
    setPartial("");
    onEnded.current?.();
    onEnded.current = null;
  });
  useSpeechRecognitionEvent("result", (e) => {
    const said = e.results[0]?.transcript ?? "";
    if (e.isFinal) {
      // Woordtijden bewaren; een eindresultaat kan ook net na het einde van de opname binnenkomen.
      const segments = e.results[0]?.segments ?? [];
      const rec = current.current ?? recordings.current[recordings.current.length - 1];
      if (rec && segments.length) {
        rec.chunks.push({
          at: Date.now() - rec.startedAt,
          segments: segments.map((s) => ({ s: s.startTimeMillis, e: s.endTimeMillis, t: s.segment })),
        });
      }
      if (said.trim()) {
        const prev = latestText.current;
        updateText((prev && !/\s$/.test(prev) ? prev + " " : prev) + said.trim());
      }
      setPartial("");
    } else {
      setPartial(said);
    }
  });
  useSpeechRecognitionEvent("error", (e) => {
    if (e.error === "no-speech" || e.error === "aborted") return;
    setStatus({
      msg: e.error === "not-allowed"
        ? "Geen toegang tot microfoon of spraakherkenning. Zet dit aan in de instellingen, of typ je verhaal."
        : "Spraakherkenning stopte onverwacht. Tik opnieuw op de microfoon of typ verder.",
      err: true,
    });
  });

  async function toggleMic() {
    if (listening) {
      ExpoSpeechRecognitionModule.stop();
      return;
    }
    setStatus(null);
    const perm = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
    if (!perm.granted) {
      setStatus({ msg: "Zonder toegang tot de microfoon kan Peter niet luisteren. Je kunt je verhaal ook typen.", err: true });
      return;
    }
    ExpoSpeechRecognitionModule.start({
      lang: "nl-NL",
      interimResults: true,
      continuous: true,
      addsPunctuation: true,
      // Liever op het toestel zelf, zodat je stem het toestel niet verlaat.
      requiresOnDeviceRecognition: ExpoSpeechRecognitionModule.supportsOnDeviceRecognition(),
      // Opname bewaren voor de stemanalyse: 16 kHz, 16 bit, zodat het bestand klein blijft.
      recordingOptions: { persist: true, outputSampleRate: 16000, outputEncoding: "pcmFormatInt16" },
    });
  }

  /** De opnames die meegaan; te groot of onleesbaar betekent: alleen tekst. */
  function uploadable(): RecordingUpload[] {
    let total = 0;
    const list: RecordingUpload[] = [];
    for (const r of recordings.current) {
      if (!r.uri) continue;
      try {
        const f = new File(r.uri);
        if (!f.exists) continue;
        total += f.size ?? 0;
      } catch {
        continue;
      }
      list.push({ uri: r.uri, chunks: r.chunks });
    }
    return total > 0 && total <= MAX_AUDIO_BYTES ? list : [];
  }

  function changeText(value: string) {
    updateText(value);
    if (!value.trim()) {
      // Opnieuw beginnen: oude opnames horen niet meer bij dit verhaal.
      deleteRecordings(recordings.current);
      recordings.current = [];
    }
  }

  async function stopListening() {
    if (!listening) return;
    // Wacht tot de opname is afgesloten en het laatste stuk tekst binnen is.
    await new Promise<void>((resolve) => {
      onEnded.current = resolve;
      setTimeout(resolve, 4000);
      ExpoSpeechRecognitionModule.stop();
    });
  }

  /** Gesprek: eerst de stemmen laten scheiden, dan kijk je na wie wat zei. */
  async function runConversation() {
    await stopListening();
    const transcript = latestText.current.trim();
    const uploads = uploadable();
    if (!uploads.length) {
      setStatus({ msg: "Voor een gesprek is een opname nodig. Tik op Praat en voer het gesprek met de telefoon tussen jullie in.", err: true });
      return;
    }
    ctl.current = new AbortController();
    setBusy(true);
    setStatus({ msg: "Peter haalt de stemmen uit elkaar..." });
    try {
      const sprekers = await splitSpeakers(transcript, uploads, ctl.current.signal);
      const opgenomen = recordings.current;
      zetGesprek({
        transcript,
        uploads,
        gescheiden: sprekers.gescheiden,
        fragmenten: sprekers.fragmenten,
        klaar: () => {
          deleteRecordings(opgenomen);
          if (recordings.current === opgenomen) recordings.current = [];
        },
      });
      setStatus(null);
      router.push("/gesprek");
    } catch (e) {
      if (ctl.current?.signal.aborted) setStatus({ msg: "Gestopt." });
      else setStatus({ msg: e instanceof ApiError ? e.message : "Er ging iets mis. Probeer het opnieuw.", err: true });
    } finally {
      setBusy(false);
    }
  }

  async function runAnalysis() {
    if (modus === "gesprek") return runConversation();
    if (countWords(text) < 30) {
      setStatus({ msg: "Vertel iets meer (minimaal 30 woorden), dan heeft Peter genoeg om patronen te herkennen.", err: true });
      return;
    }
    await stopListening();
    const transcript = latestText.current.trim();
    ctl.current = new AbortController();
    setBusy(true);
    setStatus({ msg: "Peter luistert naar je woorden en zoekt patronen. Dit duurt 1 tot 2 minuten. Laat de app zolang open." });
    try {
      const analysis = await analyse(transcript, uploadable(), ctl.current.signal);
      const id = Date.now().toString(36);
      await saveSession({ id, at: Date.now(), transcript, analysis });
      deleteRecordings(recordings.current);
      recordings.current = [];
      setStatus(null);
      router.push({ pathname: "/analyse/[id]", params: { id } });
    } catch (e) {
      if (ctl.current?.signal.aborted) setStatus({ msg: "Analyse gestopt." });
      else setStatus({ msg: e instanceof ApiError ? e.message : "Er ging iets mis. Probeer het opnieuw.", err: true });
    } finally {
      setBusy(false);
    }
  }

  const words = countWords(text);

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <Stack.Screen
        options={{
          headerRight: () => (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 18 }}>
              <Pressable
                onPress={() => router.push("/kleuren")}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel="Kleuren kiezen"
                style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
              >
                <KleurenKnopIcoon />
              </Pressable>
              <Pressable onPress={() => router.push("/plan")} hitSlop={10} accessibilityRole="button">
                <Text style={{ color: t.accent, fontSize: 16, fontWeight: "600" }}>
                  {openPlan ? `Mijn plan (${openPlan})` : "Mijn plan"}
                </Text>
              </Pressable>
            </View>
          ),
        }}
      />
      <ScrollView contentContainerStyle={st.page} keyboardShouldPersistTaps="handled">
        <P muted>Vertel hardop waar je vastloopt. Peter luistert naar hoe je het zegt en laat zien welke patronen je denken sturen.</P>

        <Card>
          <View style={[st.segment, { backgroundColor: t.sunk }]} accessibilityRole="tablist">
            {([["alleen", "Alleen ik"], ["gesprek", "Gesprek met 2"]] as const).map(([key, label]) => {
              const on = modus === key;
              return (
                <Pressable
                  key={key}
                  onPress={() => setModus(key)}
                  disabled={busy || listening}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: on }}
                  style={[st.segmentBtn, on && { backgroundColor: t.surface }]}
                >
                  <Text style={{ color: on ? t.ink : t.muted, fontWeight: on ? "700" : "500", fontSize: 15 }}>{label}</Text>
                </Pressable>
              );
            })}
          </View>

          <View style={[st.prompt, { backgroundColor: t.sunk }]}>
            {modus === "alleen" ? (
              <Text style={{ color: t.muted, lineHeight: 21 }}>
                Praat 2 tot 5 minuten vrijuit. Houvast:{" "}
                <Text style={{ color: t.ink, fontWeight: "600" }}>wat is de situatie nu</Text>,{" "}
                <Text style={{ color: t.ink, fontWeight: "600" }}>wat wil je in plaats daarvan</Text>, en{" "}
                <Text style={{ color: t.ink, fontWeight: "600" }}>wat houdt je tegen</Text>?
              </Text>
            ) : (
              <Text style={{ color: t.muted, lineHeight: 21 }}>
                Leg de telefoon tussen jullie in en voer het gesprek. Daarna haalt Peter de twee stemmen uit elkaar en{" "}
                <Text style={{ color: t.ink, fontWeight: "600" }}>geef jij aan wie wie is</Text>. Peter kijkt vooral naar jou.
              </Text>
            )}
          </View>

          <View style={st.micRow}>
            <Pressable
              onPress={toggleMic}
              accessibilityRole="button"
              accessibilityLabel={listening ? "Stop opname" : "Start opname"}
              style={({ pressed }) => [
                st.mic,
                { backgroundColor: listening ? t.alert : t.accent, transform: [{ scale: pressed ? 0.96 : 1 }] },
              ]}
            >
              <Text style={{ color: t.accentInk, fontSize: 15, fontWeight: "700" }}>{listening ? "Stop" : "Praat"}</Text>
            </Pressable>
            <Text style={{ color: t.muted, flex: 1, lineHeight: 20 }}>
              {listening ? "Peter luistert..." : "Tik om te praten. Je kunt ook typen of je tekst aanpassen."}
            </Text>
          </View>

          <Label>Transcript</Label>
          <TextInput
            value={text}
            onChangeText={changeText}
            multiline
            placeholder="Bijvoorbeeld: Ik zit al drie jaar in dezelfde baan en ik weet dat ik iets anders wil, maar..."
            placeholderTextColor={t.muted}
            style={[st.input, { color: t.ink, backgroundColor: t.bg, borderColor: t.line }]}
            textAlignVertical="top"
          />
          {!!partial && <Text style={{ color: t.muted, fontStyle: "italic" }}>{partial}</Text>}
          <Text style={{ color: t.muted, fontSize: 13 }}>{words} {words === 1 ? "woord" : "woorden"}</Text>

          {busy ? (
            <View style={{ gap: 10 }}>
              <ActivityIndicator color={t.accent} />
              <Button title="Stop analyse" variant="secondary" onPress={() => ctl.current?.abort()} />
            </View>
          ) : (
            <Button title={modus === "gesprek" ? "Verder: wie is wie?" : "Analyseer met Peter"} onPress={runAnalysis} />
          )}
          {status && (
            <View style={[st.status, { backgroundColor: status.err ? t.alertSoft : t.sunk }]}>
              <Text style={{ color: status.err ? t.alert : t.ink }}>{status.msg}</Text>
            </View>
          )}
        </Card>

        <View style={st.menu}>
          <Pressable
            onPress={() => router.push("/plan")}
            accessibilityRole="button"
            style={({ pressed }) => [st.tile, { backgroundColor: t.accentSoft, borderColor: t.accent, opacity: pressed ? 0.85 : 1 }]}
          >
            <Text style={[st.tileTitle, { color: t.ink }]}>Mijn plan</Text>
            <Text style={{ color: t.muted, fontSize: 13 }}>
              {openPlan ? `${openPlan} ${openPlan === 1 ? "advies" : "adviezen"} om te doen` : "Je bewaarde adviezen"}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => router.push("/sessies")}
            accessibilityRole="button"
            style={({ pressed }) => [st.tile, { backgroundColor: t.surface, borderColor: t.line, opacity: pressed ? 0.85 : 1 }]}
          >
            <Text style={[st.tileTitle, { color: t.ink }]}>Eerdere sessies</Text>
            <Text style={{ color: t.muted, fontSize: 13 }}>Je analyses terugzien</Text>
          </Pressable>
        </View>

        <View style={{ gap: 6 }}>
          <P muted>
            Privacy: spraak wordt waar mogelijk op je toestel omgezet naar tekst. Voor de analyse gaan je tekst en je
            opname naar Peter. De opname wordt daar alleen gemeten (tempo, pauzes, toonhoogte en volume) en niets wordt
            bewaard. Na de analyse wist de app de opname ook van je toestel. Je sessies blijven op dit toestel.
          </P>
          <P muted>NLPeter is een coachingshulpmiddel, geen therapie of diagnose. Bij een crisis: bel 113 via 0800-0113.</P>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const st = StyleSheet.create({
  page: { padding: 16, gap: 16, paddingBottom: 40 },
  prompt: { borderRadius: 12, padding: 12 },
  segment: { flexDirection: "row", borderRadius: 12, padding: 3 },
  segmentBtn: { flex: 1, alignItems: "center", paddingVertical: 9, borderRadius: 10 },
  micRow: { flexDirection: "row", alignItems: "center", gap: 14 },
  mic: { width: 72, height: 72, borderRadius: 36, alignItems: "center", justifyContent: "center" },
  input: { minHeight: 180, borderWidth: 1, borderRadius: 12, padding: 12, fontSize: 16, lineHeight: 23 },
  status: { borderRadius: 10, padding: 12 },
  menu: { flexDirection: "row", gap: 12 },
  tile: { flex: 1, borderWidth: 1, borderRadius: 14, padding: 14, gap: 4, minHeight: 76 },
  tileTitle: { fontSize: 16, fontWeight: "700" },
});
