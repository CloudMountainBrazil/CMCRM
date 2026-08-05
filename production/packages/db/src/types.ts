import type { ColumnType, Generated } from "kysely";

export interface OrganizationsTable {
  id: Generated<string>;
  name: string;
  slug: string;
  created_at: ColumnType<Date, string | undefined, never>;
}

export interface UsersTable {
  id: Generated<string>;
  organization_id: string;
  email: string;
  name: string;
  role: string;
  created_at: ColumnType<Date, string | undefined, never>;
}

export interface Database {
  organizations: OrganizationsTable;
  users: UsersTable;
}
