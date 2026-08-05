export { createDb, createPool } from "./db.js";
export { withTenant } from "./tenant-context.js";
export type { TenantContext } from "./tenant-context.js";
export type {
  Database,
  OrganizationsTable,
  UsersTable,
  TeamsTable,
  PermissionProfilesTable,
  PermissionProfileRow,
  CompaniesTable,
  PeopleTable,
  CompanyPeopleTable,
} from "./types.js";
