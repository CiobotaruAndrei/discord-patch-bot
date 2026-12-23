"use strict";

export function parseNumericPrice(value: number | string | null | undefined): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed.replace(",", "."));
  return Number.isFinite(parsed) ? parsed : null;
}

function withDecimalPoint(amount: string): string {
  const parts = amount.split(/[.,]/);
  if (parts.length <= 2) return parts.join(".");
  const decimals = parts[parts.length - 1];
  return decimals.length === 3 ? parts.join("") : `${parts.slice(0, -1).join("")}.${decimals}`;
}

export function parseNonNegativePrice(value: number | string | null | undefined): number | null {
  if (typeof value === "number") return Number.isFinite(value) && value >= 0 ? value : null;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.startsWith("-")) return null;
  const normalized = withDecimalPoint(trimmed.replace(/[^0-9.,]/g, ""));
  if (!normalized) return null;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}
