import { apiGet, apiPut } from "./client.js";

/**
 * F3 do doc 17 (01/09/2026) — a política de senha da organização.
 *
 * Os SETE CAMPOS têm a mesma semântica em PreSales, CMSaaS e CMCRM: a mesma política escrita pelo
 * mesmo administrador tem de produzir a mesma senha nos três. Os nomes em português com
 * `snake_case` são deliberados — são os mesmos do outro lado, e traduzi-los aqui para `camelCase`
 * criaria um segundo vocabulário para a mesma coisa.
 *
 * NENHUMA REGRA MORA NESTE ARQUIVO. Os `requisitos` chegam do servidor já avaliados: no CMCRM a
 * tela não valida senha nenhuma, porque quem troca senha aqui ainda é o Keycloak (até a F4). Ela
 * mostra a política e a edita, e é só isso que precisa saber fazer.
 */
export interface PoliticaDeSenhaDto {
  comprimento_minimo: number;
  exigir_maiuscula: boolean;
  exigir_minuscula: boolean;
  exigir_numero: boolean;
  exigir_especial: boolean;
  /** Quantas senhas anteriores não podem ser reusadas. 0 desliga. Aplicado a partir da F4. */
  historico_de_reuso: number;
  /** Dias até a senha vencer. 0 = sem validade. Aplicado a partir da F4. */
  validade_em_dias: number;
}

export interface FaixaDaPolitica {
  minimo: number;
  maximo: number;
}

export interface LimitesDaPolitica {
  comprimento_minimo: FaixaDaPolitica;
  historico_de_reuso: FaixaDaPolitica;
  validade_em_dias: FaixaDaPolitica;
}

export interface RequisitoDeSenhaDto {
  chave: string;
  texto: string;
  atendido: boolean;
}

export interface RespostaDaPoliticaDeSenha {
  politica: PoliticaDeSenhaDto;
  limites: LimitesDaPolitica;
  requisitos: RequisitoDeSenhaDto[];
}

export function getPasswordPolicy(): Promise<RespostaDaPoliticaDeSenha> {
  return apiGet<RespostaDaPoliticaDeSenha>("/password-policy");
}

/**
 * O servidor GRAMPEIA aos limites em vez de recusar (comprimento 4 vira 8), e devolve o que
 * passou a valer — a tela adota a resposta, não o que foi digitado.
 */
export function updatePasswordPolicy(
  politica: Partial<PoliticaDeSenhaDto>,
): Promise<RespostaDaPoliticaDeSenha> {
  return apiPut<RespostaDaPoliticaDeSenha>("/password-policy", politica);
}
