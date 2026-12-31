import { apiGet, apiPost } from "./client.js";

export interface EventoDeFornecedor {
  id: string;
  domain: string;
  cnpj: string;
  agency: string;
  process: string;
  lot: string;
  kind: "convite" | "prazo" | "documentos" | "suspensao" | "cancelamento" | "status";
  revision: number;
  title: string;
  deadline: string;
  body: string | null;
  ownerName: string | null;
  triage: "parecida" | "contas" | "sem-responsavel" | null;
  mine: boolean;
  leadId: string | null;
  opportunityId: string | null;
}
export interface FilaDeFornecedores {
  canTriage: boolean;
  items: EventoDeFornecedor[];
}
export interface CaixaDeFornecedores {
  inbox: { address: string; domains: string[]; enabled: boolean; keyAt: string | null } | null;
  isolated: { id: string; reason: string; domain: string; at: string }[];
}

export const listarEventos = (): Promise<FilaDeFornecedores> => apiGet("/supplier-events");
export const decidirEvento = (
  id: string,
  approve: boolean,
  opportunityId?: string,
): Promise<{ taskId: string | null }> =>
  apiPost(`/supplier-events/${id}/decision`, { approve, opportunityId });
export const atribuirEvento = (id: string, ownerId: string) =>
  apiPost(`/supplier-events/${id}/assign`, { ownerId });
export const verCaixa = (): Promise<CaixaDeFornecedores> => apiGet("/supplier-events/inbox");
export const salvarCaixa = (dados: {
  address: string;
  domains: string[];
  enabled: boolean;
}): Promise<CaixaDeFornecedores> => apiPost("/supplier-events/inbox", dados);
export const gerarChave = (): Promise<{ key: string; organizationId: string }> =>
  apiPost("/supplier-events/inbox/key", {});
