export const ADMIN_ACCESS_MODES = ["role", "role-or-higher"] as const;

type AdminRoleAccessMode = typeof ADMIN_ACCESS_MODES[number];

export type AdminCommandAccessConfig = {
  mode?: AdminRoleAccessMode | null;
  roleId?: string | null;
  updatedBy?: string | null;
  updatedAt?: Date | string | null;
};

export type AdminCommandAccessByCommand =
  | Record<string, AdminCommandAccessConfig | null | undefined>
  | Map<string, AdminCommandAccessConfig | null | undefined>;
