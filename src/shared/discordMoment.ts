export function discordMoment(value: Date | null): string {
  return value ? `<t:${Math.floor(new Date(value).getTime() / 1000)}:f>` : "-";
}
