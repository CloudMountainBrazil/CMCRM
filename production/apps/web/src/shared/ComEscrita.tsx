import type { ReactNode } from "react";
import { usePodeEscrever } from "./permissao.js";

/**
 * CRM-AUD2: o que só aparece para quem pode gravar (`business.write`, a capacidade do
 * `BusinessWriteGuard`). Quem só lê vê `fallback` (nada, por padrão). Existe para a decisão
 * morar num componente e não como mais um `if` dentro de telas que já passam do teto de
 * complexidade do lint.
 */
export function ComEscrita({
  children,
  fallback = null,
}: {
  children: ReactNode;
  fallback?: ReactNode;
}) {
  return <>{usePodeEscrever() ? children : fallback}</>;
}
