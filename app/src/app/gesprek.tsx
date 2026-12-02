import { useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { analyse, ApiError } from "../lib/api";
import { aandeel, alsTekst, pakGesprek, zetGesprek } from "../lib/gesprek";
import { saveSession } from "../lib/storage";
import { useTheme } from "../lib/theme";
import { Button, Card, H2, P } from "../components/ui";

type Wie = "A" | "B";
const ander = (w: Wie): Wie => (w === "A" ? "B" : "A");

/** Nakijken wie wat zei, en aangeven wie jij bent. Daarna analyseert Peter het gesprek. */
export default function GesprekScherm() {
  const t = useTheme();
  const g = useMemo(() => pakGesprek(), []);
  const [labels, setLabels] = useState<Wie[]>(() => g?.fragmenten.map((f) => f.spreker) ?? []);
  const [ik, setIk] = useState<Wie | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ msg: string; err?: boolean } | null>(null);
  const ctl = useRef<AbortController | null>(null);

  if (!g) {
    return (
      <View style={st.page}>
        <P muted>Er staat geen gesprek klaar. Ga terug en neem een gesprek op.</P>
        <Button title="Terug" onPress={() => router.back()} />
      </View>
    );
  }

  const naam = (w: Wie) => (ik ? (w === ik ? "Jij" : "De ander") : `Spreker ${w}`);
  const kleur = (w: Wie) => (w === "A" ? { bg: t.sunk, fg: t.ink } : { bg: t.accentSoft, fg: t.ink });
  const pctA = aandeel(g.fragmenten, labels, "A");

  async function start() {
    if (!g || !ik) return;
    ctl.current = new AbortController();
    setBusy(true);
    setStatus({ msg: "Peter bekijkt het gesprek. Dit duurt 1 tot 2 minuten. Laat de app zolang open." });
    try {
      const analysis = await analyse(g.transcript, g.uploads, ctl.current.signal, { labels, ik });
      if (analysis.gesprek) analysis.gesprek.jouw_aandeel = aandeel(g.fragmenten, labels, ik);
      const id = Date.now().toString(36);
      await saveSession({ id, at: Date.now(), transcript: alsTekst(g.fragmenten, labels, ik), analysis });
      g.klaar();
      zetGesprek(null);
      router.replace({ pathname: "/analyse/[id]", params: { id } });
    } catch (e) {
      if (ctl.current?.signal.aborted) setStatus({ msg: "Analyse gestopt." });
      else setStatus({ msg: e instanceof ApiError ? e.message : "Er ging iets mis. Probeer het opnieuw.", err: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={st.page}>
      <Card>
        <H2>Wie is wie?</H2>
        <P muted>
          {g.gescheiden
            ? "Peter hoorde twee stemmen. Klopt het? Tik op een stukje om het aan de ander te geven."
            : "Peter kon de stemmen niet goed uit elkaar halen. Tik op elk stukje dat van de ander is."}
        </P>

        <View style={st.bar} accessibilityLabel={`Spreker A ${pctA} procent, spreker B ${100 - pctA} procent van de tijd`}>
          {pctA > 0 && <View style={{ flex: pctA, backgroundColor: t.skin }} />}
          {pctA < 100 && <View style={{ flex: 100 - pctA, backgroundColor: t.accent }} />}
        </View>
        <View style={st.legend}>
          <Text style={{ color: t.ink, fontSize: 13 }}>{naam("A")} {pctA}%</Text>
          <Text style={{ color: t.ink, fontSize: 13 }}>{naam("B")} {100 - pctA}%</Text>
        </View>

        <Text style={[st.ask, { color: t.ink }]}>Wie ben jij?</Text>
        <View style={st.choice} accessibilityRole="radiogroup">
          {(["A", "B"] as Wie[]).map((w) => {
            const on = ik === w;
            return (
              <Pressable
                key={w}
                onPress={() => setIk(w)}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                style={({ pressed }) => [
                  st.choiceBtn,
                  { borderColor: on ? t.accent : t.line, backgroundColor: on ? t.accentSoft : t.surface, opacity: pressed ? 0.85 : 1 },
                ]}
              >
                <Text style={{ color: t.ink, fontWeight: "700", fontSize: 16 }}>Ik ben {w}</Text>
                <Text style={{ color: t.muted, fontSize: 13 }} numberOfLines={1}>
                  "{g.fragmenten.find((_, i) => labels[i] === w)?.tekst.split(" ").slice(0, 5).join(" ") ?? "…"}"
                </Text>
              </Pressable>
            );
          })}
        </View>
      </Card>

      <View style={{ gap: 8 }}>
        {g.fragmenten.map((f, i) => {
          const w = labels[i];
          const rechts = ik ? w === ik : w === "B";
          const c = kleur(w);
          return (
            <Pressable
              key={i}
              onPress={() => setLabels((l) => l.map((x, j) => (j === i ? ander(x) : x)))}
              accessibilityRole="button"
              accessibilityLabel={`${naam(w)}: ${f.tekst}. Tik om te wisselen.`}
              style={({ pressed }) => [
                st.bubble,
                {
                  alignSelf: rechts ? "flex-end" : "flex-start",
                  backgroundColor: c.bg,
                  borderColor: f.zeker ? "transparent" : t.line,
                  borderStyle: f.zeker ? "solid" : "dashed",
                  opacity: pressed ? 0.8 : 1,
                },
              ]}
            >
              <Text style={{ color: t.muted, fontSize: 12, fontWeight: "700" }}>
                {naam(w)}{f.zeker ? "" : " ?"}
              </Text>
              <Text style={{ color: c.fg, fontSize: 15, lineHeight: 21 }}>{f.tekst}</Text>
            </Pressable>
          );
        })}
      </View>

      {busy ? (
        <View style={{ gap: 10 }}>
          <ActivityIndicator color={t.accent} />
          <Button title="Stop analyse" variant="secondary" onPress={() => ctl.current?.abort()} />
        </View>
      ) : (
        <Button title={ik ? "Analyseer het gesprek" : "Kies eerst wie jij bent"} onPress={start} disabled={!ik} />
      )}
      {status && (
        <View style={[st.status, { backgroundColor: status.err ? t.alertSoft : t.sunk }]}>
          <Text style={{ color: status.err ? t.alert : t.ink }}>{status.msg}</Text>
        </View>
      )}
    </ScrollView>
  );
}

const st = StyleSheet.create({
  page: { padding: 16, gap: 16, paddingBottom: 40 },
  bar: { flexDirection: "row", height: 10, borderRadius: 5, overflow: "hidden" },
  legend: { flexDirection: "row", justifyContent: "space-between" },
  ask: { fontSize: 16, fontWeight: "700", marginTop: 4 },
  choice: { flexDirection: "row", gap: 10 },
  choiceBtn: { flex: 1, borderWidth: 2, borderRadius: 12, padding: 12, gap: 2 },
  bubble: { maxWidth: "85%", borderRadius: 14, borderWidth: 1.5, paddingVertical: 8, paddingHorizontal: 12, gap: 2 },
  status: { borderRadius: 10, padding: 12 },
});
