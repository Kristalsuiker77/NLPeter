import { Modal, Pressable, ScrollView, Text, View, useColorScheme } from "react-native";
import { Stack, router } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { KleurenKiezer, KleurenKnopIcoon } from "../components/KleurenKiezer";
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
            Kies een huidskleur en een oogkleur. De app kleurt mee. Je kunt dit later altijd veranderen met de rondjes rechtsboven.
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
        <Stack.Screen
          name="index"
          options={{
            title: "NLPeter",
            headerRight: () => (
              <Pressable
                onPress={() => router.push("/kleuren")}
                accessibilityRole="button"
                accessibilityLabel="Kleuren kiezen"
                hitSlop={12}
                style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1, paddingHorizontal: 4 })}
              >
                <KleurenKnopIcoon />
              </Pressable>
            ),
          }}
        />
        <Stack.Screen name="analyse/[id]" options={{ title: "Analyse" }} />
        <Stack.Screen name="sessies" options={{ title: "Eerdere sessies" }} />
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
