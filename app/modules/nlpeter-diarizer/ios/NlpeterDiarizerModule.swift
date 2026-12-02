import ExpoModulesCore
import FluidAudio

public class NlpeterDiarizerModule: Module {
  // Eén manager per app-sessie, zodat de modellen maar één keer geladen worden.
  private var manager: OfflineDiarizerManager?

  public func definition() -> ModuleDefinition {
    Name("NlpeterDiarizer")

    AsyncFunction("diarize") { (uri: String) async throws -> [[String: Any]] in
      let url: URL
      if let parsed = URL(string: uri), parsed.isFileURL {
        url = parsed
      } else {
        url = URL(fileURLWithPath: uri)
      }
      let manager = try await self.preparedManager()
      let result = try await manager.process(url)
      return result.segments.map { segment in
        [
          "speaker": segment.speakerId,
          "start": Double(segment.startTimeSeconds),
          "end": Double(segment.endTimeSeconds),
        ]
      }
    }
  }

  private func preparedManager() async throws -> OfflineDiarizerManager {
    if let manager { return manager }
    let created = OfflineDiarizerManager(config: .default)
    try await created.prepareModels()
    manager = created
    return created
  }
}
