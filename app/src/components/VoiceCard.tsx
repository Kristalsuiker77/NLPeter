import { StyleSheet, Text, View } from "react-native";
import type { Analysis, Metingen } from "../lib/types";
import { useTheme } from "../lib/theme";
import { Card, H2, H3, Label, P, Quote } from "./ui";

type Stem = NonNullable<Analysis["stem"]>;

/** Zet meetwaarden om in gewone woorden. De grenzen zijn grof, de vergelijking per moment doet Peter. */
function tiles(m: Metingen): { label: string; value: string; note: string }[] {
  const out: { label: string; value: string; note: string }[] = [];
  if (m.woorden_per_minuut !== null) {
    const w = m.woorden_per_minuut;
    out.push({ label: "Tempo", value: w < 110 ? "Rustig" : w > 170 ? "Snel" : "Gemiddeld", note: `${w} woorden per minuut` });
  }
  out.push({
    label: "Stiltes",
    value: String(m.pauzes),
    note: m.gem_pauze_s !== null ? `langer dan 1 seconde, gemiddeld ${String(m.gem_pauze_s).replace(".", ",")} s` : "langer dan 1 seconde",
  });
  if (m.toonbereik_halve_tonen !== null) {
    const r = m.toonbereik_halve_tonen;
    out.push({ label: "Melodie", value: r < 4 ? "Vlak" : r > 9 ? "Levendig" : "Gemiddeld", note: "hoeveel je stem op en neer gaat" });
  }
  out.push({ label: "Aarzelingen", value: String(m.aarzelingen), note: "zoals \"eh\" of een woord herhalen" });
  return out;
}

export function VoiceCard({ stem }: { stem: Stem }) {
  const t = useTheme();
  return (
    <Card>
      <H2>Je stem</H2>
      <P>{stem.samenvatting}</P>
      {stem.metingen && (
        <View style={st.grid}>
          {tiles(stem.metingen).map((x) => (
            <View key={x.label} style={[st.tile, { backgroundColor: t.sunk }]} accessible accessibilityLabel={`${x.label}: ${x.value}, ${x.note}`}>
              <Label>{x.label}</Label>
              <Text style={[st.value, { color: t.ink }]}>{x.value}</Text>
              <Text style={[st.note, { color: t.muted }]}>{x.note}</Text>
            </View>
          ))}
        </View>
      )}
      {stem.momenten.length > 0 && (
        <View style={{ gap: 14 }}>
          <H3>Wat opvalt</H3>
          {stem.momenten.map((m, i) => (
            <View key={i} style={[{ gap: 6 }, i > 0 && { borderTopColor: t.line, borderTopWidth: 1, paddingTop: 12 }]}>
              <Quote>{m.citaat}</Quote>
              <P>{m.wat}</P>
              <P muted>{m.betekenis}</P>
              <Text style={[st.question, { color: t.accent }]}>{m.vraag}</Text>
            </View>
          ))}
        </View>
      )}
      <Text style={[st.note, { color: t.muted }]}>
        Gemeten uit je opname en vergeleken met hoe jij gewoonlijk praat. Afstand tot de telefoon en geluid om je heen
        tellen ook mee.
      </Text>
    </Card>
  );
}

const st = StyleSheet.create({
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  tile: { flexGrow: 1, flexBasis: "45%", borderRadius: 12, padding: 12, gap: 2 },
  value: { fontSize: 20, fontWeight: "700" },
  note: { fontSize: 12, lineHeight: 16 },
  question: { fontSize: 15, lineHeight: 22, fontStyle: "italic", fontWeight: "600" },
});
