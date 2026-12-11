/**
 * CRM-L14 — serialização de CSV para as exportações de Pessoas e Leads.
 *
 * Separador `;` e BOM UTF-8: é o que o Excel em pt-BR abre sem assistente. Toda célula de texto é
 * entre aspas e começa neutra: valor iniciado por `= + - @` (ou tab/CR) ganha `'` na frente, para a
 * planilha não executar fórmula plantada num nome ou e-mail (injeção de CSV).
 */
export const CSV_SEPARATOR = ";";
const CSV_BOM = "﻿";
const FORMULA_START = /^[=+\-@\t\r]/;

export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  let text: string;
  if (value instanceof Date) text = value.toISOString();
  else if (Array.isArray(value)) text = value.map((v) => String(v)).join(" | ");
  else text = String(value);
  if (FORMULA_START.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

export function buildCsv(header: readonly string[], rows: readonly unknown[][]): string {
  const lines = [header, ...rows].map((row) => row.map(csvCell).join(CSV_SEPARATOR));
  return `${CSV_BOM}${lines.join("\r\n")}\r\n`;
}
