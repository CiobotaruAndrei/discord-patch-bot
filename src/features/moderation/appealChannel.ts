export interface AppealChannelSettings {
  adminAlertChannelId?: string | null;
  permissionRequestChannelId?: string | null;
}

export function appealChannelId(settings: AppealChannelSettings | null): string | null {
  return settings?.adminAlertChannelId || settings?.permissionRequestChannelId || null;
}
