export interface SetupStepMeta {
  key: string;
  label: string;
  route: string;
}

/**
 * As 12 etapas do stepper de `design/administracao-setup-v1.html`, mapeadas
 * às 6 rotas mínimas do doc 05 §5 (decisão nova da Fase 5, ver doc 08): cada
 * rota agrupa de 1 a 3 etapas do wireframe como sub-passos locais, navegados
 * por "Voltar"/"Continuar" sem trocar de URL dentro do grupo — só ao cruzar
 * a fronteira entre grupos.
 */
export const SETUP_STEPS: SetupStepMeta[] = [
  { key: "welcome", label: "Boas-vindas", route: "/setup/welcome" },
  { key: "system", label: "Sistema", route: "/setup/welcome" },
  { key: "admin", label: "Administrador", route: "/setup/organization" },
  { key: "organization", label: "Organização", route: "/setup/organization" },
  { key: "teams", label: "Equipes", route: "/setup/organization" },
  { key: "pipeline", label: "Pipeline", route: "/setup/pipeline" },
  { key: "users", label: "Usuários", route: "/setup/pipeline" },
  { key: "ai", label: "IA", route: "/setup/ai" },
  { key: "google", label: "Google", route: "/setup/integrations" },
  { key: "microsoft", label: "Microsoft", route: "/setup/integrations" },
  { key: "whatsapp", label: "WhatsApp", route: "/setup/integrations" },
  { key: "review", label: "Revisão", route: "/setup/review" },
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

export type PipelineModo = "padrao" | "personalizado";

export interface SetupPipelineData {
  modo: PipelineModo;
  nomePersonalizado?: string;
}

export interface SetupUsersData {
  convites: { nome: string; email: string; perfil: string }[];
}

export type AiModo = "cloudmountain" | "byo" | "pular";

export interface SetupAiData {
  modo: AiModo;
  provedor?: string;
  apiKey?: string;
}

export type ConexaoStatus = "conectado" | "pulado";

export interface SetupIntegrationsData {
  google: ConexaoStatus;
  microsoft: ConexaoStatus;
  whatsapp: ConexaoStatus;
}

export interface SetupWizardData {
  admin?: SetupAdminData;
  organization?: SetupOrganizationData;
  teams?: SetupTeamsData;
  pipeline?: SetupPipelineData;
  users?: SetupUsersData;
  ai?: SetupAiData;
  integrations?: SetupIntegrationsData;
}

export const PERFIL_OPTIONS = [
  { value: "executivo-comercial", label: "Executivo Comercial" },
  { value: "gestor-comercial", label: "Gestor Comercial" },
  { value: "pre-vendas", label: "Pré-vendas" },
  { value: "visualizador", label: "Visualizador" },
];
