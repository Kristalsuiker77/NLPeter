import { ScrollView } from "react-native";
import { KleurenKiezer } from "../components/KleurenKiezer";

export default function KleurenScherm() {
  return (
    <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }} contentInsetAdjustmentBehavior="automatic">
      <KleurenKiezer />
    </ScrollView>
  );
}
