import test from "node:test";
import assert from "node:assert/strict";

import { MODERATION_GUARD_TYPES } from "../../features/command-security/permissions-and-delegation/moderationGuardDecision.js";
import { moderationGuardReadiness } from "../../features/command-security/permissions-and-delegation/moderationGuardReadiness.js";
import { MODERATION_GUARD_ENFORCERS } from "./moderationGuardEnforcers.js";
import { calls, loadModule } from "./sourceStructureQueries.js";
import type { PermissionRequestType } from "../../features/command-security/permissions-and-delegation/permissionRequestTypes.js";

const READINESS_EFFECTS: Readonly<Record<PermissionRequestType, readonly string[]>> = {
  "bot-add": ["kick", "sanctiune roluri"],
  "permission-grant": ["sanctiune roluri", "retragere overwrite canal"],
  "moderation-mass": ["ridicare ban", "sanctiune roluri"],
  webhook: ["corectie webhook", "sanctiune roluri"],
  "server-structure": ["rollback canal", "rollback rol", "sanctiune roluri"],
  "protected-resource-change": ["restaurare canal", "restaurare rol", "sanctiune roluri"]
};

const EFFECT_PERMISSION: Readonly<Record<string, string>> = {
  kick: "Kick Members",
  "ridicare ban": "Ban Members",
  "sanctiune roluri": "Manage Roles",
  "retragere overwrite canal": "Manage Roles",
  "corectie webhook": "Manage Webhooks",
  "rollback canal": "Manage Channels",
  "rollback rol": "Manage Roles",
  "restaurare canal": "Manage Channels",
  "restaurare rol": "Manage Roles"
};

const EFFECT_CALLS: Readonly<Record<string, readonly string[]>> = {
  kick: ["kick.call"],
  "sanctiune roluri": ["executeElevatedRoleSanction", "sanctionDelegationAuthor"],
  "rollback canal": ["executeStructureRollback"],
  "rollback rol": ["executeStructureRollback"],
  "restaurare canal": ["guild.restoreChannel"],
  "restaurare rol": ["guild.restoreRole"],
  "corectie webhook": ["channel.deleteWebhook", "channel.editWebhook", "channel.recreateWebhook"]
};

test("fiecare subprotectie isi declara efectele, fara omisiuni", () => {
  assert.deepEqual(
    [...MODERATION_GUARD_TYPES].sort(),
    Object.keys(READINESS_EFFECTS).sort(),
    "o subprotectie fara efecte declarate nu poate avea readiness derivat din ce face runtime-ul"
  );
});

test("permisiunile declarate acopera fiecare efect al subprotectiei (F-18)", () => {
  const gaps = moderationGuardReadiness({ permissions: { has: () => false } }).flatMap(entry =>
    READINESS_EFFECTS[entry.type]
      .filter(effect => !entry.missing.includes(EFFECT_PERMISSION[effect]))
      .map(effect => `${entry.type}: ${effect} cere ${EFFECT_PERMISSION[effect]}`));

  assert.deepEqual(
    gaps,
    [],
    "un efect fara permisiunea lui inseamna ca subprotectia apare ready si esueaza abia cand incearca sa corecteze"
  );
});

test("efectele declarate exista chiar in codul enforcerului, nu doar in tabel (F-18)", () => {
  const unbacked: string[] = [];

  for (const enforcer of MODERATION_GUARD_ENFORCERS) {
    const used = new Set(
      enforcer.modules.flatMap(name => calls(loadModule("features", "command-security", `${name}.ts`)).map(call => call.callee))
    );
    for (const effect of READINESS_EFFECTS[enforcer.type]) {
      const candidates = EFFECT_CALLS[effect];
      if (!candidates) continue;
      if (!candidates.some(callee => used.has(callee))) unbacked.push(`${enforcer.type}: ${effect}`);
    }
  }

  assert.deepEqual(
    unbacked,
    [],
    "un efect declarat pe care runtime-ul nu il mai executa cere o permisiune degeaba si ascunde ce s-a pierdut"
  );
});
