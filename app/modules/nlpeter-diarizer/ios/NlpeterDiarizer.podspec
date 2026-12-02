Pod::Spec.new do |s|
  s.name           = 'NlpeterDiarizer'
  s.version        = '0.1.0'
  s.summary        = 'Sprekerscheiding op het toestel voor NLPeter'
  s.description    = 'Splitst een opname op in stukken per stem met FluidAudio (Core ML), zonder dat het geluid het toestel verlaat.'
  s.author         = 'NLPeter'
  s.homepage       = 'https://github.com/Kristalsuiker77/NLPeter'
  s.license        = { :type => 'Proprietary' }
  s.platforms      = { :ios => '17.0' }
  s.source         = { git: '' }
  s.static_framework = true
  s.swift_version  = '5.9'

  s.dependency 'ExpoModulesCore'
  # FluidAudio staat niet in een recente versie op CocoaPods trunk; de Podfile haalt hem via git
  # (zie expo-build-properties ios.extraPods in app.json).
  s.dependency 'FluidAudio'

  s.source_files = '**/*.swift'
end
