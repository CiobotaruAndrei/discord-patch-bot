import { msg } from "../../shared/language/botLanguage.js";

"use strict";

export interface ReportType {
  value: string;
  label: string;
}

export const REPORT_TYPES: readonly ReportType[] = [
  { value: "update-gresit", label: msg("Update gresit/inexact") },
  { value: "duplicat", label: msg("Notificare duplicata") },
  { value: "joc-lipsa", label: msg("Joc sau sursa lipsa") },
  { value: "sursa-stricata", label: msg("Sursa stricata (nu mai vin update-uri)") },
  { value: "altceva", label: msg("Altceva") }
];
