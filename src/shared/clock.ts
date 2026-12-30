export const systemTime = { read: (): number => Date.now() };

export function timeNow(): number {
  return systemTime.read();
}

export function dateNow(): Date {
  return new Date(timeNow());
}
