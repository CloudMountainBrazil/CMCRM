import type { ColumnType, Generated } from "kysely";

type Timestamp = ColumnType<Date, Date | string, Date | string>;

export interface OrganizationsTable {
  id: Generated<string>;
  name: string;
  slug: string;
  created_at: Generated<Timestamp>;
}

export interface UsersTable {
  id: Generated<string>;
  organization_id: string;
  email: string;
  name: string;
  role: string;
  created_at: Generated<Timestamp>;
}

export interface CompaniesTable {
  id: Generated<string>;
  organization_id: string;
  name: string;
  segment: string | null;
  cnpj: string | null;
  owner_user_id: string | null;
  pipeline_value: ColumnType<string, string | number | null, string | number | null>;
  search_vector: ColumnType<unknown, never, never>;
  created_at: Generated<Timestamp>;
  updated_at: Generated<Timestamp>;
}

export interface AuditLogTable {
  id: Generated<string>;
  organization_id: string;
  actor_user_id: string | null;
  action: string;
  entity_table: string;
  entity_id: string;
  changes: ColumnType<unknown, unknown, never>;
  created_at: Generated<Timestamp>;
}

export interface CompanyEmbeddingsTable {
  id: Generated<string>;
  organization_id: string;
  company_id: string;
  model: string;
  embedding: ColumnType<string, string, string>;
  created_at: Generated<Timestamp>;
}

export interface Database {
  organizations: OrganizationsTable;
  users: UsersTable;
  companies: CompaniesTable;
  audit_log: AuditLogTable;
  company_embeddings: CompanyEmbeddingsTable;
}
