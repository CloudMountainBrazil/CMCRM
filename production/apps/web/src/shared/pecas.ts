/*
 * Dado do registro no texto da tarefa. O que se grava é `\uE000empresa\uE001` (marcadores que
 * ninguém digita; contrato em `packages/db/src/automation-task.ts`). A tela só mostra a peça.
 */
import type { CustomFieldEntityType } from "../api/custom-fields.js";

export const PECA_LABEL: Record<string, string> = {
  empresa: "Empresa",
  negocio: "Negócio",
  valor: "Valor",
  vertical: "Vertical",
  responsavel: "Responsável",
};

export const PECAS_DA_ENTIDADE: Record<CustomFieldEntityType, string[]> = {
  opportunity: ["empresa", "negocio", "valor", "vertical", "responsavel"],
  company: ["empresa", "responsavel"],
  person: ["empresa", "responsavel"],
  lead: ["responsavel"],
};

const MARCA = /\uE000([a-z]+)\uE001/g;

export const marcar = (peca: string): string => `\uE000${peca}\uE001`;

/** Texto cortado em trechos: os ímpares são nomes de peça. */
export const partes = (texto: string): string[] => texto.split(MARCA);

/** Para frase e lista: a peça entre colchetes, nunca o marcador. */
export const legivel = (texto: string): string =>
  texto.replace(MARCA, (_, peca: string) => `[${PECA_LABEL[peca] ?? peca}]`);

export const semMarcadores = (texto: string): string => texto.replace(/[\uE000\uE001]/g, "");
