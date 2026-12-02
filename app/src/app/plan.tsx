import { useCallback, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { listPlan, removeFromPlan, setDone } from "../lib/plan";
import { useTheme } from "../lib/theme";
import type { PlanItem } from "../lib/types";
import { Button, Chip, Label, P } from "../components/ui";

export default function PlanScreen() {
  const t = useTheme();
  const [items, setItems] = useState<PlanItem[] | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);

  useFocusEffect(useCallback(() => { listPlan().then(setItems); }, []));

  if (items === null) return null;

  const open = items.filter((i) => !i.done);
  const done = items.filter((i) => i.done);

  const card = (it: PlanItem) => (
    <View
      key={it.id}
      style={[st.card, { backgroundColor: t.surface, borderColor: it.done ? t.line : t.accent, opacity: it.done ? 0.75 : 1 }]}
    >
      <View style={st.head}>
        <Pressable
          onPress={async () => setItems(await setDone(it.id, !it.done))}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: it.done }}
          accessibilityLabel={it.done ? "Markeer als nog niet gedaan" : "Markeer als gedaan"}
          hitSlop={10}
          style={[st.check, { borderColor: t.good, backgroundColor: it.done ? t.good : "transparent" }]}
        >
          {it.done && <Text style={{ color: t.accentInk, fontWeight: "800" }}>✓</Text>}
        </Pressable>
        <Text style={[st.title, { color: t.ink, textDecorationLine: it.done ? "line-through" : "none" }]}>{it.titel}</Text>
      </View>
      {!!it.wanneer && <Chip>{`⏱ ${it.wanneer}`}</Chip>}
      {!it.done && (
        <>
          <View style={[st.how, { backgroundColor: t.accentSoft }]}>
            <Label>Zo doe je het</Label>
            <P>{it.oefening}</P>
          </View>
          <P muted>{it.uitleg}</P>
        </>
      )}
      <View style={st.foot}>
        <Pressable onPress={() => router.push({ pathname: "/analyse/[id]", params: { id: it.sessionId } })} hitSlop={8}>
          <Text style={{ color: t.accent, fontSize: 13, fontWeight: "600" }}>Bekijk de sessie</Text>
        </Pressable>
        {confirm === it.id ? (
          <View style={{ flexDirection: "row", gap: 16 }}>
            <Pressable onPress={() => setConfirm(null)} hitSlop={8}>
              <Text style={{ color: t.muted, fontSize: 13 }}>Annuleer</Text>
            </Pressable>
            <Pressable onPress={async () => { setItems(await removeFromPlan(it.id)); setConfirm(null); }} hitSlop={8}>
              <Text style={{ color: t.alert, fontSize: 13, fontWeight: "600" }}>Ja, verwijder</Text>
            </Pressable>
          </View>
        ) : (
          <Pressable onPress={() => setConfirm(it.id)} hitSlop={8}>
            <Text style={{ color: t.muted, fontSize: 13 }}>Verwijder</Text>
          </Pressable>
        )}
      </View>
    </View>
  );

  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 40 }}>
      {items.length === 0 ? (
        <View style={{ gap: 12 }}>
          <P>Hier komen de adviezen die je wilt uitproberen.</P>
          <P muted>Doe een analyse met Peter en tik onder "Het advies" de stappen aan die bij je passen. Bewaar ze, dan vind je ze hier terug.</P>
          <Button title="Naar het begin" onPress={() => router.navigate("/")} />
        </View>
      ) : (
        <>
          <P muted>
            {open.length === 0
              ? "Alles gedaan. Mooi werk! Doe een nieuwe analyse als je verder wilt."
              : `${open.length} ${open.length === 1 ? "advies" : "adviezen"} om mee aan de slag te gaan. Vink af wat je gedaan hebt.`}
          </P>
          {open.map(card)}
          {done.length > 0 && (
            <>
              <Text style={[st.group, { color: t.muted }]}>GEDAAN</Text>
              {done.map(card)}
            </>
          )}
        </>
      )}
    </ScrollView>
  );
}

const st = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 16, padding: 16, gap: 8 },
  head: { flexDirection: "row", gap: 12, alignItems: "center" },
  check: { width: 28, height: 28, borderRadius: 14, borderWidth: 2, alignItems: "center", justifyContent: "center" },
  title: { flex: 1, fontSize: 17, fontWeight: "700", lineHeight: 23 },
  how: { borderRadius: 10, padding: 10, gap: 2 },
  foot: { flexDirection: "row", justifyContent: "space-between", marginTop: 4 },
  group: { fontSize: 12, fontWeight: "700", letterSpacing: 0.8, marginTop: 12 },
});
