import type { Snapshot } from "../types";

export type ScenarioId =
  | "org-nova"
  | "sincronizacao-inicial"
  | "operacao-saudavel"
  | "integracao-desconectada"
  | "ia-indisponivel"
  | "orcamento-ia-atingido"
  | "usuario-executivo"
  | "usuario-gestor"
  | "usuario-visualizador"
  | "sem-registros"
  | "muitos-registros"
  | "dados-ambiguos"
  | "aprovacao-parcial"
  | "conflito-edicao"
  | "mobile"
  | "dia-concluido";

export interface ScenarioDefinition {
  id: ScenarioId;
  /** Número do cenário conforme a lista do doc 05 §7 (1-15). */
  number: number;
  label: string;
  description: string;
  apply: (base: Snapshot) => Snapshot;
}
