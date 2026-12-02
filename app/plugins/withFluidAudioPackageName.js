// FluidAudio gebruikt Swift `package`-toegang. Onder CocoaPods krijgt de pod daarvoor geen
// -package-name mee; deze plugin voegt dat toe in de post_install van de Podfile.
const { withPodfile } = require("expo/config-plugins");

const MARK = "# nlpeter: FluidAudio package-name";
const SNIPPET = `
    ${MARK}
    installer.pods_project.targets.each do |target|
      next unless target.name.start_with?('FluidAudio')
      target.build_configurations.each do |cfg|
        flags = cfg.build_settings['OTHER_SWIFT_FLAGS'] || '$(inherited)'
        cfg.build_settings['OTHER_SWIFT_FLAGS'] = "#{flags} -package-name FluidAudio" unless flags.include?('-package-name')
      end
    end
`;

module.exports = function withFluidAudioPackageName(config) {
  return withPodfile(config, (cfg) => {
    let src = cfg.modResults.contents;
    if (!src.includes(MARK)) {
      src = src.replace(/post_install do \|installer\|\n/, (m) => m + SNIPPET);
    }
    cfg.modResults.contents = src;
    return cfg;
  });
};
