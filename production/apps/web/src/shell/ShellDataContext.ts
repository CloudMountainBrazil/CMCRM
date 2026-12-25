import { createContext } from "react";
import type { ShellData } from "./useSession.js";

/**
 * CRM-ADM — o `ShellData` que um ancestral JÁ buscou, para os descendentes não buscarem de novo.
 * `useShellData` é um hook de estado local: cada componente que o chama faz as suas sete
 * chamadas (`/session` e mais seis). Na tela de usuários isso se multiplicava por linha da
 * tabela (menu da linha + cinco diálogos, na pilha larga E no menu estreito, ambos montados):
 * 30 a 157 chamadas a `/session` em 6 s, 429 do limitador e "Convidar" falhando. Quem já tem o
 * dado (`AdminLayout`) o publica aqui; `useShellData` dentro dele só o lê. Fora de um provedor
 * (`null`) o hook segue buscando por conta própria, como sempre.
 */
export const ShellDataContext = createContext<ShellData | null>(null);

/** Usuário e modo de identidade que a guarda de rota já resolveu (`GET /session`). */
export const SessaoResolvidaContext = createContext<{
  user: ShellData["user"];
  cmiamAdminUrl: string | null;
} | null>(null);
