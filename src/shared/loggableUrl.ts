const SECRET_PARAMETER = /key|token|secret|pass|auth|sig|credential/i;
const HIDDEN = "ascuns";

export function loggableUrl(rawUrl: string): string {
  if (!URL.canParse(rawUrl)) return rawUrl;
  const url = new URL(rawUrl);
  for (const name of new Set(url.searchParams.keys())) {
    if (SECRET_PARAMETER.test(name)) url.searchParams.set(name, HIDDEN);
  }
  return url.href;
}
