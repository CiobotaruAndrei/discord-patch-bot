type AdminRoleAccessMode = "role" | "role-or-higher";

export type AdminCommandAccessConfig = {
  mode?: AdminRoleAccessMode | null;
  roleId?: string | null;
  updatedBy?: string | null;
  updatedAt?: Date | string | null;
};

export type AdminCommandAccessByCommand =
  | Record<string, AdminCommandAccessConfig | null | undefined>
  | Map<string, AdminCommandAccessConfig | null | undefined>;
