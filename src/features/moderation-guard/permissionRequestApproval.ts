"use strict";

import { canonicalAction, canonicalTarget } from "./permissionRequestTypes.js";

import { isElevatedPermissionName } from "./elevatedPermissions.js";

import type { ApprovalRestriction } from "./permissionRequestRepository.js";
import type { PermissionRequestRecord } from "./permissionRequestTypes.js";
import { DAY_MS, parseDurationWithin } from "../../shared/durationText.js";
import { tr } from "../../shared/language/botLanguage.js";
import { textFrom } from "../../shared/plainValues.js";

export const RESTRICTION_INPUT_IDS = {
  target: "permission-request-target",
  action: "permission-request-action",
  amount: "permission-request-amount",
  permissions: "permission-request-permissions",
  botId: "permission-request-bot",
  duration: "permission-request-duration"
} as const;

const VALIDITY_LIMITS = { min: 60_000, max: 30 * DAY_MS };

export function parseRequestedValidity(text: string | undefined): number | null {
  return parseDurationWithin(String(text ?? ""), VALIDITY_LIMITS);
}

function joinPermissionWords(segment: string): string[] {
  const words = segment.split(/\s+/).filter(Boolean);
  const names: string[] = [];
  let pairedUntil = 0;
  for (const [index, word] of words.entries()) {
    if (index < pairedUntil) continue;
    const following = words[index + 1];
    const pair = following === undefined ? word : `${word} ${following}`;
    const isPair = following !== undefined && isElevatedPermissionName(pair);
    names.push(isPair ? pair : word);
    if (isPair) pairedUntil = index + 2;
  }
  return names;
}

export function parsePermissionList(value: string | undefined): string[] {
  return String(value ?? "").split(/[,+]/).flatMap(joinPermissionWords);
}
export function unreadableRestriction(raw: { amount?: string; duration?: string }): string | null {
  const amountText = String(raw.amount ?? "").trim();
  if (amountText && !(Number.isInteger(Number(amountText)) && Number(amountText) > 0)) {
    return tr`Cantitatea \`${amountText}\` nu este valida: scrie un numar intreg mai mare ca zero sau lasa campul gol.`;
  }
  const durationText = String(raw.duration ?? "").trim();
  if (durationText && parseRequestedValidity(durationText) === null) {
    return tr`Valabilitatea \`${durationText}\` nu este valida: foloseste un format ca 30m, 2h sau 1d, intre 1 minut si 30 de zile.`;
  }
  return null;
}

export function restrictionFromModal(
  record: PermissionRequestRecord,
  raw: { target?: string; action?: string; amount?: string; permissions?: string; botId?: string; duration?: string }
): ApprovalRestriction {
  const restriction: ApprovalRestriction = {};
  const target = canonicalTarget(String(raw.target ?? ""));
  const action = canonicalAction(String(raw.action ?? ""));
  if (target && target !== canonicalTarget(record.target)) restriction.target = target;
  if (action && action !== canonicalAction(record.action)) restriction.action = action;

  const amount = Number(String(raw.amount ?? "").trim());
  if (Number.isFinite(amount) && amount > 0) restriction.amount = amount;

  const permissions = parsePermissionList(raw.permissions);
  if (permissions.length > 0) restriction.permissions = permissions;

  const botId = raw.botId === undefined ? "" : canonicalTarget(String(raw.botId));
  if (botId && botId !== record.botId) restriction.botId = botId;

  const ttlMs = parseRequestedValidity(raw.duration);
  if (ttlMs !== null) restriction.ttlMs = ttlMs;
  return restriction;
}
const NEWLINE = String.fromCharCode(10);

function requestedValueText(value: unknown): string {
  if (value === null || value === undefined || value === "") return "-";
  if (Array.isArray(value)) return value.length > 0 ? value.join(", ") : "-";
  return textFrom(value);
}

export function compareRequestedApproved(record: PermissionRequestRecord): string {
  const rows: ReadonlyArray<readonly [string, unknown, unknown]> = [
    [tr`tinta`, record.target, record.approvedTarget ?? record.target],
    [tr`actiune`, record.action, record.approvedAction ?? record.action],
    [tr`cantitate`, record.amount, record.approvedAmount ?? record.amount],
    [tr`permisiuni`, record.permissions, record.approvedPermissions ?? record.permissions],
    [tr`bot executor`, record.botId, record.approvedBotId ?? record.botId]
  ];

  const lines = rows.map(([label, requested, approved]) => {
    const left = requestedValueText(requested);
    const right = requestedValueText(approved);
    const marker = left === right ? "=" : "->";
    return `- ${label}: ${left} ${marker} ${right}`;
  });

  const narrowed = rows.some(([, requested, approved]) => requestedValueText(requested) !== requestedValueText(approved));
  return [narrowed ? tr`Cerut -> aprobat (restrans):` : tr`Cerut -> aprobat (neschimbat):`, ...lines].join(NEWLINE);
}
