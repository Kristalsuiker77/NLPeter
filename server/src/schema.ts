import type { Metingen } from "./prosody.js";
import { z } from "zod";

/**
 * Het analyseformaat dat Claude teruggeeft en dat de app toont.
 * Houd dit gelijk met app/src/lib/types.ts.
 */
export const AnalysisSchema = z.object({
  samenvatting: z.string(),
  verkeerd_verstaan: z.array(z.object({ gehoord: z.string(), bedoeld: z.string() })),
  huidige_situatie: z.string(),
  gewenste_situatie: z.string(),
  kernshift: z.string(),
  opvallend: z.array(
    z.object({
      titel: z.string(),
      uitleg: z.string(),
      soort: z.enum(["kracht", "valkuil", "patroon"]),
    }),
  ),
  vak: z.object({
    visueel: z.number(),
    auditief: z.number(),
    kinesthetisch: z.number(),
    auditief_digitaal: z.number(),
    voorbeelden: z.array(z.string()),
    toelichting: z.string(),
  }),
  metaprogrammas: z.array(
    z.object({
      naam: z.string(),
      links: z.string(),
      rechts: z.string(),
      positie: z.number(),
      bewijs: z.string(),
    }),
  ),
  waarden: z.array(z.object({ waarde: z.string(), bewijs: z.string() })),
  overtuigingen: z.array(
    z.object({
      citaat: z.string(),
      overtuiging: z.string(),
      type: z.enum(["belemmerend", "versterkend"]),
      categorie: z.enum(["hopeloos", "hulpeloos", "waardeloos", "steun"]),
      herformulering: z.string(),
    }),
  ),
  verandertaal: z.object({
    verandering_pct: z.number(),
    gereedheid: z.number(),
    toelichting: z.string(),
    uitspraken: z.array(
      z.object({
        citaat: z.string(),
        richting: z.enum(["verandering", "behoud"]),
        soort: z.enum(["wens", "vermogen", "reden", "noodzaak", "commitment", "activering", "stappen"]),
      }),
    ),
    vraag: z.string(),
  }),
  denkfouten: z.array(
    z.object({
      citaat: z.string(),
      denkfout: z.enum([
        "zwart-witdenken",
        "overgeneraliseren",
        "rampdenken",
        "gedachtelezen",
        "voorspellen",
        "moeten-denken",
        "etiketteren",
        "personaliseren",
        "emotioneel redeneren",
        "mentaal filter",
        "positieve wegredeneren",
      ]),
      uitleg: z.string(),
      alternatief: z.string(),
    }),
  ),
  metamodel: z.array(
    z.object({ citaat: z.string(), patroon: z.string(), vraag: z.string() }),
  ),
  logische_niveaus: z.object({
    omgeving: z.string(),
    gedrag: z.string(),
    vaardigheden: z.string(),
    overtuigingen_waarden: z.string(),
    identiteit: z.string(),
    missie: z.string(),
    knelpunt: z.enum([
      "omgeving",
      "gedrag",
      "vaardigheden",
      "overtuigingen_waarden",
      "identiteit",
      "missie",
    ]),
  }),
  advies: z.object({
    stappen: z.array(
      z.object({ titel: z.string(), uitleg: z.string(), oefening: z.string(), wanneer: z.string() }),
    ),
    reflectievragen: z.array(z.string()),
    welgevormd_doel: z.object({
      positief: z.string(),
      zelf_te_beinvloeden: z.string(),
      zintuiglijk_bewijs: z.string(),
      context: z.string(),
      ecologie: z.string(),
    }),
  }),
  veiligheid: z.object({ signaal: z.boolean(), toelichting: z.string() }),
  stem: z
    .object({
      samenvatting: z.string(),
      momenten: z.array(
        z.object({ citaat: z.string(), wat: z.string(), betekenis: z.string(), vraag: z.string() }),
      ),
    })
    .nullable(),
  gesprek: z
    .object({
      samenvatting: z.string(),
      wat_goed_gaat: z.string(),
      aansluiten: z.string(),
      momenten: z.array(z.object({ citaat: z.string(), wat: z.string(), tip: z.string() })),
    })
    .nullable()
    .optional(),
});

type ClaudeAnalysis = z.infer<typeof AnalysisSchema>;

/** Wat de app krijgt: de analyse van Claude, met de gemeten stemcijfers erbij gezet door de server. */
export type Analysis = Omit<ClaudeAnalysis, "stem" | "gesprek"> & {
  stem: (NonNullable<ClaudeAnalysis["stem"]> & { metingen?: Metingen }) | null;
  gesprek: NonNullable<ClaudeAnalysis["gesprek"]> | null;
};
