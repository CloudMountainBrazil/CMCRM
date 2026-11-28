export interface SetupStepMeta {
  key: string;
  label: string;
  route: string;
}

/**
 * Fase 1 (doc 10 §3): evolução do wizard de 12 etapas do protótipo (Gate D, Fase 5, doc
 * 08) — reduzido às etapas que ESTA fase religa a dado real (Administrador/Organização/
 * Equipes). "Pipeline"/"Usuários"/"IA"/"Integrações"/"Revisão" saem do stepper por ora:
 * seus backends chegam nas Fases 3/1(convite avulso)/10/7 — reaproveitados quando os
 * módulos donos existirem, mesma disciplina de `AdminLayout` (doc 10 §2 item 9: nenhuma
 * fase promete produto que ainda não construiu). Ao fim de "Equipes", o wizard chama a API
 * real (`POST /organizations/bootstrap`) e encerra em `/login` — não avança para etapas
 * sem backend.
 */
export const SETUP_STEPS: SetupStepMeta[] = [
  { key: "welcome", label: "Boas-vindas", route: "/setup/welcome" },
  { key: "system", label: "Próximos passos", route: "/setup/welcome" },
  { key: "admin", label: "Administrador", route: "/setup/organization" },
  { key: "organization", label: "Organização", route: "/setup/organization" },
  { key: "teams", label: "Equipes", route: "/setup/organization" },
];

export interface SetupAdminData {
  nomeCompleto: string;
  email: string;
  senha: string;
}

export interface SetupOrganizationData {
  nomeExibicao: string;
  razaoSocial: string;
  cnpj: string;
  pais: string;
  fusoHorario: string;
  moeda: string;
  idioma: string;
}

export interface SetupTeamsData {
  equipes: { nome: string }[];
}

export interface SetupWizardData {
  admin?: SetupAdminData;
  organization?: SetupOrganizationData;
  teams?: SetupTeamsData;
}

export const PERFIL_OPTIONS = [
  { value: "executivo-comercial", label: "Executivo Comercial" },
  { value: "gestor-comercial", label: "Gestor Comercial" },
  { value: "pre-vendas", label: "Pré-vendas" },
  { value: "visualizador", label: "Visualizador" },
];
