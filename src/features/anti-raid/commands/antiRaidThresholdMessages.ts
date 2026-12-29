"use strict";

import type { SetThresholdsOutcome } from "../setAntiRaidThresholdsUseCase.js";
import { tr } from "../../../shared/language/botLanguage.js";
import { refusal, success , type CommandReply } from "../../../shared/commandReply.js";
import { commandFailure } from "../../command-routing/commandFailure.js";

type ThresholdOutcome = SetThresholdsOutcome;

export function renderThresholdOutcome(outcome: ThresholdOutcome): CommandReply {
  if (outcome.kind === "nothing-provided") {
    return refusal(tr`nu ai dat niciun prag de modificat. Optiunile nedate raman la valoarea curenta, deci comanda fara optiuni nu ar schimba nimic.`);
  }
  if (outcome.kind === "read-failed") {
    return commandFailure(outcome.error, tr`pragurile curente nu au putut fi citite, deci nu se poate calcula ce se schimba. Nimic nu a fost modificat; reincearca.`);
  }
  if (outcome.kind === "save-failed") {
    return commandFailure(outcome.error, tr`pragurile NU au fost salvate. Valorile anterioare au ramas active.`);
  }

  const lines: string[] = [];
  if (outcome.applied.length > 0) {
    lines.push(success(tr`praguri actualizate: ${outcome.applied.join(", ")}.`));
  }
  if (outcome.rejected.length > 0) {
    lines.push(
      tr`Refuzate (valorile valide de mai sus au fost salvate): ${outcome.rejected
        .map(rejection => `\`${rejection.key}\` ${rejection.reason}`)
        .join("; ")}.`
    );
  }
  if (lines.length === 0) {
    return refusal(tr`niciun prag nu a fost acceptat, deci nimic nu s-a schimbat.`);
  }
  return lines.join("\n");
}
