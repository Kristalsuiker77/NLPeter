import { useEffect, useState } from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import type { Analysis, PlanItem } from "../lib/types";
import { addToPlan, listPlan, planId } from "../lib/plan";
import { useTheme, type Theme } from "../lib/theme";
import { Button, Card, Chip, H2, H3, Label, P, Quote } from "./ui";
import { VoiceCard } from "./VoiceCard";

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Number.isFinite(n) ? n : lo));
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// Gewone woorden voor de vaktermen uit de analyse.
const LEVELS = [
  ["missie", "Waar je het voor doet"],
  ["identiteit", "Wie je bent"],
  ["overtuigingen_waarden", "Wat je gelooft en belangrijk vindt"],
  ["vaardigheden", "Wat je kunt"],
  ["gedrag", "Wat je doet"],
  ["omgeving", "Waar en met wie"],
] as const;

const DENKFOUT: Record<string, string> = {
  "zwart-witdenken": "Alles of niets",
  overgeneraliseren: "Altijd en nooit",
  rampdenken: "Het ergste verwachten",
  gedachtelezen: "Invullen wat anderen denken",
  voorspellen: "Vooruitlopen op de afloop",
  "moeten-denken": "Moeten van jezelf",
  etiketteren: "Jezelf een stempel geven",
  personaliseren: "Alles op jezelf betrekken",
  "emotioneel redeneren": "Gevoel als bewijs zien",
  "mentaal filter": "Alleen het negatieve zien",
  "positieve wegredeneren": "Het goede wegpoetsen",
};

type Point = { titel: string; uitleg: string; soort: "kracht" | "valkuil" | "patroon" };

/** Oudere analyses hebben geen "opvallend"; maak dan iets vergelijkbaars uit de rest. */
function pointsFor(a: Analysis): Point[] {
  if (a.opvallend?.length) return a.opvallend;
  const out: Point[] = [];
  const strong = a.overtuigingen.find((o) => o.type === "versterkend");
  if (strong) out.push({ titel: "Wat je helpt", uitleg: strong.overtuiging, soort: "kracht" });
  for (const o of a.overtuigingen.filter((o) => o.type === "belemmerend").slice(0, 2)) {
    out.push({ titel: "Wat je tegenhoudt", uitleg: o.overtuiging, soort: "valkuil" });
  }
  const d = a.denkfouten?.[0];
  if (d) out.push({ titel: DENKFOUT[d.denkfout] ?? cap(d.denkfout), uitleg: d.uitleg, soort: "patroon" });
  return out;
}

const pointStyle = (t: Theme) => ({
  kracht: { mark: "+", fg: t.good, bg: t.goodSoft },
  valkuil: { mark: "!", fg: t.warn, bg: t.warnSoft },
  patroon: { mark: "↻", fg: t.accent, bg: t.accentSoft },
});

function SectionHeader({ n, title, sub, strong }: { n: number; title: string; sub: string; strong?: boolean }) {
  const t = useTheme();
  return (
    <View style={[st.section, { backgroundColor: strong ? t.accent : t.skin }]} accessibilityRole="header">
      <View style={[st.sectionNum, { backgroundColor: strong ? t.accentInk : t.skinInk }]}>
        <Text style={{ color: strong ? t.accent : t.skin, fontWeight: "800", fontSize: 16 }}>{n}</Text>
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[st.sectionTitle, { color: strong ? t.accentInk : t.skinInk }]}>{title}</Text>
        <Text style={{ color: strong ? t.accentInk : t.skinInk, opacity: strong ? 0.85 : 1, fontSize: 14 }}>{sub}</Text>
      </View>
    </View>
  );
}

function Readiness({ vt }: { vt: Analysis["verandertaal"] }) {
  const t = useTheme();
  const ready = Math.round(clamp(vt.gereedheid, 1, 10));
  const pct = Math.round(clamp(vt.verandering_pct, 0, 100));
  return (
    <Card>
      <H2>Klaar om te veranderen?</H2>
      <View style={st.dots} accessible accessibilityLabel={`${ready} op een schaal van 10`}>
        {Array.from({ length: 10 }, (_, i) => (
          <View key={i} style={[st.dot10, { backgroundColor: i < ready ? t.accent : t.sunk }]} />
        ))}
        <Text style={[st.readyNum, { color: t.accent }]}>{ready}/10</Text>
      </View>
      <P>{vt.toelichting}</P>
      <View style={{ gap: 6 }}>
        <View style={st.ends}>
          <Text style={{ color: t.good, fontSize: 13, fontWeight: "600" }}>Wil veranderen {pct}%</Text>
          <Text style={{ color: t.warn, fontSize: 13, fontWeight: "600" }}>Houdt vast {100 - pct}%</Text>
        </View>
        <View
          style={[st.split, { backgroundColor: t.warnSoft }]}
          accessible
          accessibilityLabel={`${pct} procent van wat je zegt gaat over veranderen`}
        >
          <View style={{ width: `${pct}%`, height: "100%", backgroundColor: t.good }} />
        </View>
      </View>
    </Card>
  );
}

function Thoughts({ a }: { a: Analysis }) {
  const t = useTheme();
  const items = [
    ...a.overtuigingen
      .filter((o) => o.type === "belemmerend")
      .map((o) => ({ tag: undefined as string | undefined, now: o.overtuiging, alt: o.herformulering })),
    ...(a.denkfouten ?? []).map((d) => ({ tag: DENKFOUT[d.denkfout] ?? cap(d.denkfout), now: d.citaat, alt: d.alternatief })),
  ].slice(0, 4);
  if (!items.length) return null;
  return (
    <Card>
      <H2>Gedachten die je tegenhouden</H2>
      {items.map((it, i) => (
        <View key={i} style={[st.thought, i > 0 && { borderTopColor: t.line, borderTopWidth: 1, paddingTop: 12 }]}>
          {!!it.tag && <Chip tone="limit">{it.tag}</Chip>}
          <View style={[st.tRow, { backgroundColor: t.warnSoft }]}>
            <Text style={[st.tLabel, { color: t.warn }]}>NU</Text>
            <Text style={[st.tText, { color: t.ink }]}>{it.now}</Text>
          </View>
          {!!it.alt && (
            <View style={[st.tRow, { backgroundColor: t.goodSoft }]}>
              <Text style={[st.tLabel, { color: t.good }]}>ANDERS</Text>
              <Text style={[st.tText, { color: t.ink }]}>{it.alt}</Text>
            </View>
          )}
        </View>
      ))}
    </Card>
  );
}

function Details({ a }: { a: Analysis }) {
  const t = useTheme();
  const [open, setOpen] = useState(false);
  const senses = [
    ["Zien", a.vak.visueel, t.v],
    ["Horen", a.vak.auditief, t.a],
    ["Voelen", a.vak.kinesthetisch, t.k],
    ["Denken", a.vak.auditief_digitaal, t.ad],
  ] as const;
  return (
    <View style={{ gap: 12 }}>
      <Pressable
        onPress={() => setOpen((o) => !o)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        style={({ pressed }) => [st.more, { borderColor: t.line, backgroundColor: t.surface, opacity: pressed ? 0.85 : 1 }]}
      >
        <Text style={{ color: t.ink, fontWeight: "600", fontSize: 15 }}>{open ? "Minder details" : "Meer details"}</Text>
        <Text style={{ color: t.muted, fontSize: 18 }}>{open ? "−" : "+"}</Text>
      </Pressable>
      {open && (
        <>
          <Card>
            <H2>Hoe je de wereld beleeft</H2>
            <P muted>Welke zintuigen je het meest gebruikt als je praat.</P>
            {senses.map(([label, n, color]) => {
              const pct = Math.round(clamp(n, 0, 100));
              return (
                <View key={label} style={st.bar}>
                  <Text style={[st.barLabel, { color: t.ink }]}>{label}</Text>
                  <View style={[st.track, { backgroundColor: t.sunk }]}>
                    <View style={{ width: `${pct}%`, height: "100%", borderRadius: 999, backgroundColor: color }} />
                  </View>
                  <Text style={[st.num, { color: t.muted }]}>{pct}%</Text>
                </View>
              );
            })}
            <P>{a.vak.toelichting}</P>
          </Card>

          <Card>
            <H2>Hoe je denkt</H2>
            {a.metaprogrammas.map((m, i) => (
              <View key={i} style={{ gap: 4 }}>
                <H3>{m.naam}</H3>
                <View style={st.ends}>
                  <Text style={{ color: t.muted, fontSize: 12, flex: 1 }}>{m.links}</Text>
                  <Text style={{ color: t.muted, fontSize: 12, flex: 1, textAlign: "right" }}>{m.rechts}</Text>
                </View>
                <View style={[st.rail, { backgroundColor: t.sunk }]}>
                  <View
                    style={[st.knob, { left: `${clamp(m.positie, 0, 1) * 100}%`, backgroundColor: t.accent, borderColor: t.surface }]}
                  />
                </View>
              </View>
            ))}
          </Card>

          <Card>
            <H2>Waar het knelpunt zit</H2>
            {LEVELS.map(([k, label]) => {
              const hot = a.logische_niveaus.knelpunt === k;
              if (!hot && !a.logische_niveaus[k]) return null;
              return (
                <View key={k} style={[st.lvl, { backgroundColor: hot ? t.warnSoft : t.bg }]}>
                  <Label>{hot ? `${label} · hier zit het` : label}</Label>
                  <P>{a.logische_niveaus[k] || "–"}</P>
                </View>
              );
            })}
          </Card>

          {a.metamodel.length > 0 && (
            <Card>
              <H2>Vragen om jezelf te stellen</H2>
              {a.metamodel.map((m, i) => (
                <View key={i} style={{ gap: 6 }}>
                  <Quote>{m.citaat}</Quote>
                  <Text style={[st.q, { color: t.accent }]}>{m.vraag}</Text>
                </View>
              ))}
            </Card>
          )}
        </>
      )}
    </View>
  );
}

function Advice({ a, sessionId }: { a: Analysis; sessionId: string }) {
  const t = useTheme();
  const steps = a.advies.stappen;
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [saved, setSaved] = useState<Set<number>>(new Set());

  useEffect(() => {
    listPlan().then((items) => {
      const ids = new Set(items.map((i) => i.id));
      setSaved(new Set(steps.map((_, i) => i).filter((i) => ids.has(planId(sessionId, i)))));
    });
  }, [sessionId, steps]);

  const toggle = (i: number) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(i)) n.delete(i);
      else n.add(i);
      return n;
    });

  async function save() {
    const now = Date.now();
    const items: PlanItem[] = [...picked].sort((x, y) => x - y).map((i) => ({
      id: planId(sessionId, i),
      sessionId,
      savedAt: now,
      titel: steps[i].titel,
      uitleg: steps[i].uitleg,
      oefening: steps[i].oefening,
      wanneer: steps[i].wanneer,
      bron: a.kernshift,
      done: false,
    }));
    await addToPlan(items);
    setSaved((s) => new Set([...s, ...picked]));
    setPicked(new Set());
  }

  const goal = a.advies.welgevormd_doel;
  const questions = [a.verandertaal?.vraag, ...a.advies.reflectievragen].filter(Boolean) as string[];

  return (
    <View style={{ gap: 12 }}>
      <P muted>Tik de adviezen aan waar je mee aan de slag wilt en bewaar ze in Mijn plan.</P>
      {steps.map((s, i) => {
        const isSaved = saved.has(i);
        const on = picked.has(i) || isSaved;
        return (
          <Pressable
            key={i}
            onPress={() => !isSaved && toggle(i)}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: on, disabled: isSaved }}
            accessibilityHint={isSaved ? "Al bewaard in Mijn plan" : "Tik om dit advies te kiezen"}
            style={({ pressed }) => [
              st.step,
              { backgroundColor: t.surface, borderColor: on ? t.accent : t.line, borderWidth: on ? 2 : 1, opacity: pressed ? 0.9 : 1 },
            ]}
          >
            <View style={st.stepHead}>
              <View style={[st.check, { borderColor: t.accent, backgroundColor: on ? t.accent : "transparent" }]}>
                {on && <Text style={{ color: t.accentInk, fontWeight: "800" }}>✓</Text>}
              </View>
              <Text style={[st.stepTitle, { color: t.ink }]}>{s.titel}</Text>
            </View>
            {!!s.wanneer && <Chip>{`⏱ ${s.wanneer}`}</Chip>}
            <P>{s.uitleg}</P>
            <View style={[st.how, { backgroundColor: t.accentSoft }]}>
              <Label>Zo doe je het</Label>
              <P>{s.oefening}</P>
            </View>
            {isSaved && <Text style={{ color: t.good, fontWeight: "600", fontSize: 13 }}>Bewaard in Mijn plan</Text>}
          </Pressable>
        );
      })}

      {picked.size > 0 && (
        <Button title={`Bewaar ${picked.size} ${picked.size === 1 ? "advies" : "adviezen"} in Mijn plan`} onPress={save} />
      )}
      {saved.size > 0 && picked.size === 0 && (
        <Button title="Bekijk Mijn plan" variant="secondary" onPress={() => router.push("/plan")} />
      )}

      <Card lead>
        <Label>Je doel</Label>
        <Text style={[st.goal, { color: t.ink }]}>{goal.positief}</Text>
        {!!goal.zintuiglijk_bewijs && (
          <View style={{ gap: 2 }}>
            <Label>Zo merk je dat het lukt</Label>
            <P>{goal.zintuiglijk_bewijs}</P>
          </View>
        )}
      </Card>

      {questions.length > 0 && (
        <Card>
          <H2>Om over na te denken</H2>
          {questions.map((q, i) => (
            <Text key={i} style={[st.q, { color: t.ink }]}>• {q}</Text>
          ))}
        </Card>
      )}
    </View>
  );
}

function Conversation({ g }: { g: NonNullable<Analysis["gesprek"]> }) {
  const t = useTheme();
  const pct = g.jouw_aandeel;
  return (
    <Card>
      <H2>Het gesprek</H2>
      {pct !== undefined && (
        <View style={{ gap: 6 }}>
          <View style={st.talkBar} accessibilityLabel={`Jij praatte ${pct} procent van de tijd`}>
            {pct > 0 && <View style={{ flex: pct, backgroundColor: t.accent }} />}
            {pct < 100 && <View style={{ flex: 100 - pct, backgroundColor: t.sunk }} />}
          </View>
          <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
            <Text style={{ color: t.ink, fontSize: 13, fontWeight: "600" }}>Jij {pct}%</Text>
            <Text style={{ color: t.muted, fontSize: 13 }}>De ander {100 - pct}%</Text>
          </View>
        </View>
      )}
      <P>{g.samenvatting}</P>
      <View style={{ gap: 4 }}>
        <Label>Wat goed gaat</Label>
        <P>{g.wat_goed_gaat}</P>
      </View>
      <View style={{ gap: 4 }}>
        <Label>Beter aansluiten bij de ander</Label>
        <P>{g.aansluiten}</P>
      </View>
      {g.momenten.map((m, i) => (
        <View key={i} style={{ gap: 6 }}>
          <Quote>{m.citaat}</Quote>
          <P>{m.wat}</P>
          <P muted>Volgende keer: {m.tip}</P>
        </View>
      ))}
    </Card>
  );
}

export function AnalysisView({ a, sessionId }: { a: Analysis; sessionId: string }) {
  const t = useTheme();
  const ps = pointStyle(t);
  const points = pointsFor(a);

  return (
    <View style={{ gap: 16 }}>
      {a.veiligheid.signaal && (
        <Card style={{ backgroundColor: t.alertSoft, borderColor: t.alert }}>
          <H2>Even stilstaan</H2>
          <P>
            {a.veiligheid.toelichting || "In wat je vertelt hoor ik dat het je zwaar valt."} Je hoeft dit niet
            alleen te dragen. Praat met iemand: 113 Zelfmoordpreventie is gratis en dag en nacht bereikbaar via
            0800-0113. Je kunt ook je huisarts bellen. Bij direct gevaar: 112.
          </P>
          <Button title="Bel 0800-0113" onPress={() => Linking.openURL("tel:08000113")} />
        </Card>
      )}

      <SectionHeader n={1} title="De analyse" sub="Wat Peter opvalt in hoe je praat" />

      <Card>
        <View style={[st.state, { backgroundColor: t.warnSoft }]}>
          <Label>Nu</Label>
          <P>{a.huidige_situatie}</P>
        </View>
        <Text style={[st.arrow, { color: t.muted }]} accessibilityElementsHidden>↓</Text>
        <View style={[st.state, { backgroundColor: t.goodSoft }]}>
          <Label>Wat je wilt</Label>
          <P>{a.gewenste_situatie}</P>
        </View>
        <View style={{ gap: 4, marginTop: 4 }}>
          <Label>De verandering in één zin</Label>
          <Text style={[st.kern, { color: t.ink }]}>{a.kernshift}</Text>
        </View>
        {!!a.samenvatting && <P muted>{a.samenvatting}</P>}
      </Card>

      {(a.verkeerd_verstaan ?? []).length > 0 && (
        <Card>
          <H2>Misschien verkeerd verstaan</H2>
          <P muted>De spraakherkenning maakte hier waarschijnlijk een fout. Peter is uitgegaan van wat je bedoelde.</P>
          {(a.verkeerd_verstaan ?? []).map((v, i) => (
            <View key={i} style={st.heard}>
              <Text style={[st.heardWrong, { color: t.muted }]}>{v.gehoord}</Text>
              <Text style={{ color: t.muted }} accessibilityLabel="werd waarschijnlijk">→</Text>
              <Text style={[st.heardRight, { color: t.ink }]}>{v.bedoeld}</Text>
            </View>
          ))}
        </Card>
      )}

      {points.length > 0 && (
        <Card>
          <H2>Wat opvalt</H2>
          {points.map((p, i) => {
            const s = ps[p.soort] ?? ps.patroon;
            return (
              <View key={i} style={st.point}>
                <View style={[st.mark, { backgroundColor: s.bg }]}>
                  <Text style={{ color: s.fg, fontWeight: "800", fontSize: 16 }}>{s.mark}</Text>
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={[st.pointTitle, { color: t.ink }]}>{p.titel}</Text>
                  <P>{p.uitleg}</P>
                </View>
              </View>
            );
          })}
        </Card>
      )}

      {a.gesprek && <Conversation g={a.gesprek} />}

      {a.verandertaal && <Readiness vt={a.verandertaal} />}

      {a.stem && <VoiceCard stem={a.stem} />}

      {a.waarden.length > 0 && (
        <Card>
          <H2>Wat je belangrijk vindt</H2>
          <View style={st.wrap}>
            {a.waarden.map((w, i) => (
              <View key={i} style={[st.val, { backgroundColor: t.accentSoft }]}>
                <Text style={{ color: t.ink, fontWeight: "600" }}>{cap(w.waarde)}</Text>
              </View>
            ))}
          </View>
        </Card>
      )}

      <Thoughts a={a} />
      <Details a={a} />

      <View style={{ height: 8 }} />
      <SectionHeader n={2} title="Het advies" sub="Wat je concreet kunt doen" strong />
      <Advice a={a} sessionId={sessionId} />
    </View>
  );
}

const st = StyleSheet.create({
  talkBar: { flexDirection: "row", height: 10, borderRadius: 5, overflow: "hidden" },
  section: { flexDirection: "row", alignItems: "center", gap: 12, borderRadius: 16, padding: 14 },
  sectionNum: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
  sectionTitle: { fontSize: 22, fontWeight: "800" },
  state: { borderRadius: 12, padding: 12, gap: 4 },
  arrow: { textAlign: "center", fontSize: 20, marginVertical: -6 },
  kern: { fontSize: 19, fontWeight: "700", lineHeight: 26 },
  point: { flexDirection: "row", gap: 12, alignItems: "flex-start" },
  mark: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  pointTitle: { fontSize: 16, fontWeight: "700" },
  dots: { flexDirection: "row", alignItems: "center", gap: 5 },
  dot10: { flex: 1, height: 12, borderRadius: 6 },
  readyNum: { fontSize: 20, fontWeight: "800", marginLeft: 8, fontVariant: ["tabular-nums"] },
  ends: { flexDirection: "row", justifyContent: "space-between", gap: 8 },
  split: { height: 12, borderRadius: 999, overflow: "hidden", flexDirection: "row" },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  val: { borderRadius: 999, paddingVertical: 8, paddingHorizontal: 14 },
  thought: { gap: 6 },
  tRow: { flexDirection: "row", gap: 10, borderRadius: 10, padding: 10, alignItems: "flex-start" },
  tLabel: { fontSize: 11, fontWeight: "800", letterSpacing: 0.6, width: 56, marginTop: 3 },
  tText: { flex: 1, fontSize: 15, lineHeight: 21 },
  more: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", borderWidth: 1, borderRadius: 12, padding: 14 },
  bar: { flexDirection: "row", alignItems: "center", gap: 10 },
  barLabel: { width: 64, fontSize: 14 },
  track: { flex: 1, height: 10, borderRadius: 999, overflow: "hidden" },
  num: { width: 40, textAlign: "right", fontVariant: ["tabular-nums"] },
  rail: { height: 6, borderRadius: 999, marginVertical: 6 },
  knob: { position: "absolute", top: -4, width: 14, height: 14, marginLeft: -7, borderRadius: 7, borderWidth: 2 },
  lvl: { borderRadius: 10, paddingVertical: 8, paddingHorizontal: 12, gap: 2 },
  q: { fontSize: 15, fontWeight: "500", lineHeight: 22 },
  step: { borderRadius: 16, padding: 16, gap: 8 },
  stepHead: { flexDirection: "row", gap: 12, alignItems: "center" },
  check: { width: 28, height: 28, borderRadius: 8, borderWidth: 2, alignItems: "center", justifyContent: "center" },
  stepTitle: { flex: 1, fontSize: 17, fontWeight: "700", lineHeight: 23 },
  how: { borderRadius: 10, padding: 10, gap: 2 },
  goal: { fontSize: 18, fontWeight: "700", lineHeight: 25 },
  heard: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
  heardWrong: { fontSize: 15, textDecorationLine: "line-through" },
  heardRight: { fontSize: 15, fontWeight: "700" },
});
