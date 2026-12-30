const STEAM_STORE = "https://store.steampowered.com";

export function steamStoreUrl(id: string | number, page: "app" | "sub" | "bundle" = "app"): string {
  return `${STEAM_STORE}/${page}/${id}`;
}
