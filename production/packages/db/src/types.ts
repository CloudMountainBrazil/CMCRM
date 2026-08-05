import type { ColumnType, Generated } from "kysely";

export interface OrganizationsTable {
  id: Generated<string>;
  name: string;
  slug: string;
  legal_name: string | null;
  tax_id: string | null;
  country: ColumnType<string, string | undefined, string>;
  timezone: ColumnType<string, string | undefined, string>;
  currency: ColumnType<string, string | undefined, string>;
  created_at: ColumnType<Date, string | undefined, never>;
}

export interface UsersTable {
  id: Generated<string>;
  organization_id: string;
  email: string;
  name: string;
  /** Papel estrutural (doc 01 §13.2 vs §13.3-13.6): 'org_admin' | 'member'. */
  role: string;
  team_id: string | null;
  permission_profile_id: string | null;
  /** 'ativo' | 'convite-pendente'. */
  status: ColumnType<string, string | undefined, string>;
  created_at: ColumnType<Date, string | undefined, never>;
}

export interface TeamsTable {
  id: Generated<string>;
  organization_id: string;
  name: string;
  description: string | null;
  manager_user_id: string | null;
  created_at: ColumnType<Date, string | undefined, never>;
}

export interface PermissionProfileRow {
  category: string;
  level: string;
  restricted?: boolean;
}

export interface PermissionProfilesTable {
  id: Generated<string>;
  slug: string;
  name: string;
  job_role: string | null;
  permissions: ColumnType<PermissionProfileRow[], string, never>;
  created_at: ColumnType<Date, string | undefined, never>;
}

export interface Database {
  organizations: OrganizationsTable;
  users: UsersTable;
  teams: TeamsTable;
  permission_profiles: PermissionProfilesTable;
}
