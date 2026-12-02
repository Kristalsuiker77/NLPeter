// Houd dit gelijk met server/src/schema.ts.
export type Analysis = {
  samenvatting: string;
  /** Woorden die de spraakherkenning waarschijnlijk verkeerd omzette. Ontbreekt bij oudere analyses. */
  verkeerd_verstaan?: { gehoord: string; bedoeld: string }[];
  huidige_situatie: string;
  gewenste_situatie: string;
  kernshift: string;
  /** Ontbreekt bij analyses van vóór december 2026. */
  opvallend?: { titel: string; uitleg: string; soort: "kracht" | "valkuil" | "patroon" }[];
  vak: {
    visueel: number;
    auditief: number;
    kinesthetisch: number;
    auditief_digitaal: number;
    voorbeelden: string[];
    toelichting: string;
  };
  metaprogrammas: { naam: string; links: string; rechts: string; positie: number; bewijs: string }[];
  waarden: { waarde: string; bewijs: string }[];
  overtuigingen: {
    citaat: string;
    overtuiging: string;
    type: "belemmerend" | "versterkend";
    categorie: "hopeloos" | "hulpeloos" | "waardeloos" | "steun";
    herformulering: string;
  }[];
  verandertaal: {
    verandering_pct: number;
    gereedheid: number;
    toelichting: string;
    uitspraken: {
      citaat: string;
      richting: "verandering" | "behoud";
      soort: "wens" | "vermogen" | "reden" | "noodzaak" | "commitment" | "activering" | "stappen";
    }[];
    vraag: string;
  };
  denkfouten: { citaat: string; denkfout: string; uitleg: string; alternatief: string }[];
  metamodel: { citaat: string; patroon: string; vraag: string }[];
  logische_niveaus: {
    omgeving: string;
    gedrag: string;
    vaardigheden: string;
    overtuigingen_waarden: string;
    identiteit: string;
    missie: string;
    knelpunt: "omgeving" | "gedrag" | "vaardigheden" | "overtuigingen_waarden" | "identiteit" | "missie";
  };
  advies: {
    stappen: { titel: string; uitleg: string; oefening: string; wanneer?: string }[];
    reflectievragen: string[];
    welgevormd_doel: {
      positief: string;
      zelf_te_beinvloeden: string;
      zintuiglijk_bewijs: string;
      context: string;
      ecologie: string;
    };
  };
  veiligheid: { signaal: boolean; toelichting: string };
};

export type Session = {
  id: string;
  at: number;
  transcript: string;
  analysis: Analysis;
};

/** Een advies dat iemand heeft bewaard om mee aan de slag te gaan. */
export type PlanItem = {
  id: string;
  sessionId: string;
  savedAt: number;
  titel: string;
  uitleg: string;
  oefening: string;
  wanneer?: string;
  /** De kernshift van de sessie waar het advies uit komt. */
  bron: string;
  done: boolean;
};
