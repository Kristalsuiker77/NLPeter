import { Modal, ScrollView, Text, View, useColorScheme } from "react-native";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { KleurenKiezer } from "../components/KleurenKiezer";
import { Button } from "../components/ui";
import { KleurenProvider, useKleuren } from "../lib/kleuren";
import { useTheme } from "../lib/theme";

/** De eerste keer dat iemand de app opent: kies je kleuren. Wegvegen of "Klaar" bewaart de keuze. */
function EersteKeer() {
  const { gekozen, kies } = useKleuren();
  const t = useTheme();
  return (
    <Modal
      visible={!gekozen}
      animationType="slide"
      presentationStyle="pageSheet"
      allowSwipeDismissal
      onRequestClose={() => kies()}
    >
      <ScrollView style={{ backgroundColor: t.bg }} contentContainerStyle={{ padding: 20, paddingTop: 28, paddingBottom: 48, gap: 24 }}>
        <View style={{ gap: 8 }}>
          <Text style={{ fontSize: 26, fontWeight: "700", color: t.ink, letterSpacing: -0.3 }} accessibilityRole="header">
            Maak NLPeter van jou
          </Text>
          <Text style={{ fontSize: 15, lineHeight: 22, color: t.muted }}>
            Kies een huidskleur en een oogkleur. De app kleurt mee. Je kunt dit later altijd veranderen met de gekleurde rondjes rechtsboven op het beginscherm.
          </Text>
        </View>
        <KleurenKiezer />
        <Button title="Klaar" onPress={() => kies()} />
      </ScrollView>
    </Modal>
  );
}

function Navigatie() {
  const t = useTheme();
  return (
    <>
      <StatusBar style="auto" />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: t.bg },
          headerTintColor: t.ink,
          headerShadowVisible: false,
          contentStyle: { backgroundColor: t.bg },
        }}
      >
        <Stack.Screen name="index" options={{ title: "NLPeter" }} />
        <Stack.Screen name="analyse/[id]" options={{ title: "Analyse" }} />
        <Stack.Screen name="sessies" options={{ title: "Eerdere sessies" }} />
        <Stack.Screen name="plan" options={{ title: "Mijn plan" }} />
        <Stack.Screen name="gesprek" options={{ title: "Gesprek met 2" }} />
        <Stack.Screen name="kleuren" options={{ title: "Kleuren" }} />
      </Stack>
      <EersteKeer />
    </>
  );
}

export default function RootLayout() {
  const dark = useColorScheme() === "dark";
  return (
    <KleurenProvider loading={<View style={{ flex: 1, backgroundColor: dark ? "#0E0C0B" : "#FFFFFF" }} />}>
      <Navigatie />
    </KleurenProvider>
  );
}
