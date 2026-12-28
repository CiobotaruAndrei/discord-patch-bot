"use strict";

import { type DeferredText, msg } from "../../shared/language/botLanguage.js";

export interface ReportType {
  value: string;
  label: DeferredText;
}

export const REPORT_TYPES: readonly ReportType[] = [
  { value: "update-gresit", label: msg("Update gresit/inexact") },
  { value: "duplicat", label: msg("Notificare duplicata") },
  { value: "joc-lipsa", label: msg("Joc sau sursa lipsa") },
  { value: "sursa-stricata", label: msg("Sursa stricata (nu mai vin update-uri)") },
  { value: "altceva", label: msg("Altceva") }
];
