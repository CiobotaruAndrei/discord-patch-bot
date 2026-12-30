type DiscordTimeStyle = "t" | "D" | "f" | "F" | "R";

export function discordTime(value: Date | string | number, style: DiscordTimeStyle): string {
  return `<t:${Math.floor(new Date(value).getTime() / 1000)}:${style}>`;
}

export function discordMoment(value: Date | null): string {
  return value ? discordTime(value, "f") : "-";
}
