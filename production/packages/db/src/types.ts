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

/** Dono: módulo `companies` (doc 10 §2 item 3) — nenhum outro módulo consulta esta tabela direto. */
export interface CompaniesTable {
  id: Generated<string>;
  organization_id: string;
  name: string;
  legal_name: string | null;
  tax_id: string | null;
  domain: string | null;
  sector: ColumnType<string, string | undefined, string>;
  segment: string | null;
  /** 'prospect' | 'cliente' | 'parceiro' | 'distribuidor' | 'integrador' | 'fornecedor' | 'concorrente' | 'orgao-publico' | 'inativa'. */
  type: ColumnType<string, string | undefined, string>;
  owner_user_id: string | null;
  relationship_status: ColumnType<string, string | undefined, string>;
  /** 'alto' | 'medio' | 'baixo', opcional. */
  potential: string | null;
  last_interaction_at: ColumnType<Date, string | undefined | null, string | null>;
  last_interaction_summary: string | null;
  next_action: string | null;
  origin: string | null;
  tags: ColumnType<string[], string[] | undefined, string[]>;
  /** Mantido por trigger (`companies_search_vector_update`) — nunca escrito pela aplicação. */
  search_vector: ColumnType<unknown, never, never>;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, never>;
}

/** Dono: módulo `people` (doc 10 §2 item 3). */
export interface PeopleTable {
  id: Generated<string>;
  organization_id: string;
  name: string;
  title: string | null;
  department: string | null;
  emails: ColumnType<string[], string[] | undefined, string[]>;
  phones: ColumnType<string[], string[] | undefined, string[]>;
  /** 'alta' | 'media' | 'baixa', opcional. */
  influence: string | null;
  decision_role: string | null;
  /** 'forte' | 'media' | 'fraca', opcional. */
  relationship_strength: string | null;
  owner_user_id: string | null;
  last_interaction_at: ColumnType<Date, string | undefined | null, string | null>;
  /** 'ativo' | 'inativo'. */
  status: ColumnType<string, string | undefined, string>;
  search_vector: ColumnType<unknown, never, never>;
  created_at: ColumnType<Date, string | undefined, never>;
  updated_at: ColumnType<Date, string | undefined, never>;
}

/** Vínculo N:N Empresa↔Pessoa (`PersonCompanyLink` do protótipo) — dono: módulo `people`. */
export interface CompanyPeopleTable {
  organization_id: string;
  company_id: string;
  person_id: string;
  title: string | null;
  department: string | null;
  is_current: ColumnType<boolean, boolean | undefined, boolean>;
  /** 'funcionario' | 'consultor' | 'terceiro'. */
  link_type: ColumnType<string, string | undefined, string>;
  created_at: ColumnType<Date, string | undefined, never>;
}

export interface Database {
  organizations: OrganizationsTable;
  users: UsersTable;
  teams: TeamsTable;
  permission_profiles: PermissionProfilesTable;
  companies: CompaniesTable;
  people: PeopleTable;
  company_people: CompanyPeopleTable;
}
