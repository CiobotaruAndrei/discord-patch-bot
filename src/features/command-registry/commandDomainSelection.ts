"use strict";

import { pickDeclaredKeys } from "../../shared/dependencyKeyContract.js";
import type { CommandDomainDeps } from "./commandDomainDeps.js";

type DomainName = keyof CommandDomainDeps;


export function selectHandlerDeps<D extends DomainName, K extends keyof CommandDomainDeps[D]>(
  context: CommandDomainDeps[D],
  needs: readonly K[]
): Pick<CommandDomainDeps[D], K> {
  return pickDeclaredKeys(context, needs);
}
