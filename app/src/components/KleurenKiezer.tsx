import { Pressable, StyleSheet, Text, View } from "react-native";
import { useKleuren } from "../lib/kleuren";
import { HUIDSKLEUREN, OOGKLEUREN, type Swatch } from "../lib/palette";
import { useTheme } from "../lib/theme";

/** Een rondje in de huidskleur. */
export function HuidRondje({ hex, size }: { hex: string; size: number }) {
  const t = useTheme();
  return (
    <View
      style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: hex, borderWidth: StyleSheet.hairlineWidth, borderColor: t.line }}
    />
  );
}

/** Een rondje in de oogkleur, met pupil en lichtje, zodat je ziet dat het om ogen gaat. */
export function OogRondje({ hex, size }: { hex: string; size: number }) {
  const pupil = size * 0.38;
  const glint = Math.max(3, size * 0.12);
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: hex, alignItems: "center", justifyContent: "center" }}>
      <View style={{ width: pupil, height: pupil, borderRadius: pupil / 2, backgroundColor: "#141110" }} />
      <View
        style={{
          position: "absolute", top: size * 0.26, right: size * 0.26,
          width: glint, height: glint, borderRadius: glint / 2, backgroundColor: "rgba(255,255,255,0.75)",
        }}
      />
    </View>
  );
}

function Rij({ label, uitleg, list, value, onChange, eye }: {
  label: string; uitleg: string; list: Swatch[]; value: string; onChange: (id: string) => void; eye?: boolean;
}) {
  const t = useTheme();
  const gekozen = list.find((s) => s.id === value);
  return (
    <View style={st.section}>
      <View style={st.head}>
        <Text style={[st.label, { color: t.ink }]} accessibilityRole="header">{label}</Text>
        <Text style={[st.current, { color: t.muted }]}>{gekozen?.naam}</Text>
      </View>
      <Text style={[st.uitleg, { color: t.muted }]}>{uitleg}</Text>
      <View style={st.grid} accessibilityRole="radiogroup" accessibilityLabel={label}>
        {list.map((s) => {
          const on = s.id === value;
          return (
            <Pressable
              key={s.id}
              onPress={() => onChange(s.id)}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              accessibilityLabel={s.naam}
              style={({ pressed }) => [st.cell, { opacity: pressed ? 0.7 : 1, transform: [{ scale: pressed ? 0.95 : 1 }] }]}
            >
              <View style={[st.ring, { borderColor: on ? t.accent : "transparent" }]}>
                {eye ? <OogRondje hex={s.hex} size={44} /> : <HuidRondje hex={s.hex} size={44} />}
              </View>
              <Text style={[st.naam, { color: on ? t.ink : t.muted, fontWeight: on ? "700" : "400" }]} numberOfLines={1}>
                {s.naam}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** Klein voorbeeld van waar de kleuren terechtkomen: kop, tekst, balk en knop. */
function Voorbeeld() {
  const t = useTheme();
  return (
    <View style={[st.preview, { backgroundColor: t.surface, borderColor: t.line }]} accessible accessibilityLabel="Voorbeeld van de kleuren">
      <View style={[st.previewHead, { backgroundColor: t.skin }]}>
        <Text style={[st.previewHeadText, { color: t.skinInk }]}>Wat opvalt</Text>
      </View>
      <View style={st.previewBody}>
        <Text style={[st.previewText, { color: t.ink }]}>Je wilt het graag goed doen voor anderen.</Text>
        <View style={st.barRow}>
          <Text style={[st.previewSmall, { color: t.muted }]}>Klaar om te veranderen?</Text>
          <View style={[st.bar, { backgroundColor: t.accentSoft }]}>
            <View style={[st.barFill, { backgroundColor: t.accent }]} />
          </View>
        </View>
        <View style={[st.previewBtn, { backgroundColor: t.accent }]}>
          <Text style={[st.previewBtnText, { color: t.accentInk }]}>Bewaar in Mijn plan</Text>
        </View>
      </View>
    </View>
  );
}

export function KleurenKiezer() {
  const { huid, oog, kies } = useKleuren();
  return (
    <View style={st.wrap}>
      <Voorbeeld />
      <Rij
        label="Huidskleur"
        uitleg="Kleurt de achtergrond en de koppen."
        list={HUIDSKLEUREN}
        value={huid}
        onChange={(id) => kies({ huid: id })}
      />
      <Rij
        label="Oogkleur"
        uitleg="Kleurt de knoppen en balken."
        list={OOGKLEUREN}
        value={oog}
        onChange={(id) => kies({ oog: id })}
        eye
      />
    </View>
  );
}

/** Twee overlappende rondjes met je eigen kleuren: de knop naar het kleurenscherm. */
export function KleurenKnopIcoon() {
  const { huid, oog } = useKleuren();
  const h = HUIDSKLEUREN.find((s) => s.id === huid) ?? HUIDSKLEUREN[0];
  const o = OOGKLEUREN.find((s) => s.id === oog) ?? OOGKLEUREN[0];
  return (
    <View style={{ flexDirection: "row", alignItems: "center" }}>
      <HuidRondje hex={h.hex} size={22} />
      <View style={{ marginLeft: -8 }}>
        <OogRondje hex={o.hex} size={22} />
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  wrap: { gap: 28 },
  section: { gap: 6 },
  head: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between" },
  label: { fontSize: 17, fontWeight: "700" },
  current: { fontSize: 15 },
  uitleg: { fontSize: 14, lineHeight: 20 },
  grid: { flexDirection: "row", flexWrap: "wrap", rowGap: 14, marginTop: 8 },
  cell: { width: "25%", alignItems: "center", gap: 6 },
  ring: { padding: 3, borderRadius: 999, borderWidth: 2.5 },
  naam: { fontSize: 13 },
  preview: { borderWidth: 1, borderRadius: 16, overflow: "hidden" },
  previewHead: { paddingVertical: 10, paddingHorizontal: 16 },
  previewHeadText: { fontSize: 15, fontWeight: "700" },
  previewBody: { padding: 16, gap: 14 },
  previewText: { fontSize: 15, lineHeight: 21 },
  previewSmall: { fontSize: 13 },
  barRow: { gap: 6 },
  bar: { height: 8, borderRadius: 4, overflow: "hidden" },
  barFill: { width: "65%", height: "100%", borderRadius: 4 },
  previewBtn: { borderRadius: 12, paddingVertical: 12, alignItems: "center" },
  previewBtnText: { fontSize: 15, fontWeight: "600" },
});
