import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { Button, SkeletonStack } from "./ui.js";
import { useShellData } from "./useSession.js";
import { InlineError } from "../shared/InlineError.js";

/**
 * Fase 3 do plano de produção (doc 14 §2, escopos 3 e 4 — decisões D10 e D21) — **guard de rota**
 * para telas que dependem de uma integração configurada.
 *
 * Esconder o item de menu não é um guard: `/app/messages` e `/app/products` continuam acessíveis
 * digitando a URL, por um link salvo, por um histórico do navegador ou por uma notificação antiga.
 * Sem isto, a tela abriria vazia ou com erro de API e o usuário concluiria que o produto está
 * quebrado, em vez de descobrir que falta configurar a integração.
 *
 * A postura é **explicar e oferecer o caminho**, não um 404 seco: quem tem permissão vê o botão
 * que leva direto à tela de Integrações; quem não tem vê o que pedir a quem administra.
 */

export interface IntegrationGateProps {
  /** Recurso exigido — as duas chaves do catálogo que destravam navegação. */
  requires: "messages" | "proposals";
  children: ReactNode;
}

const COPY: Record<
  IntegrationGateProps["requires"],
  { title: string; body: string; integrationName: string }
> = {
  messages: {
    title: "Mensagens exige a integração Pre-Sales",
    integrationName: "Pre-Sales Compliance Platform",
    body: "As mensagens trocadas com o Pré-vendas chegam aqui pela mesma integração que traz as propostas prontas. Habilite a integração em Administração > Integrações para liberar esta tela.",
  },
  proposals: {
    title: "Propostas exige a integração Pre-Sales",
    integrationName: "Pre-Sales Compliance Platform",
    body: "As propostas montadas no Pre-Sales chegam prontas ao CRM, com itens, valor e documento. Habilite a integração em Administração > Integrações para liberar esta tela. O catálogo de Produtos é do CRM e não depende dela.",
  },
};

export function IntegrationGate({ requires, children }: IntegrationGateProps) {
  const { presalesConfigured, user, loading, motivoDaIndisponibilidade } = useShellData();

  /*
   * Fase 8 do doc 19: este gate é a razão pela qual `/app/products` e `/app/messages` ficavam
   * em esqueleto para sempre. Ele devolve o esqueleto enquanto `loading` for verdadeiro, e
   * `loading` vinha de `organization === null` — que uma falha de carregamento tornava
   * permanente. Agora a falha do shell tem nome, e o gate diz o que houve em vez de girar.
   */
  if (motivoDaIndisponibilidade) {
    return <InlineError message={motivoDaIndisponibilidade} variant="banner" />;
  }

  if (loading) return <SkeletonStack />;

  // "messages" e "proposals" espelham o MESMO gate desde que a integração WhatsApp Cloud API
  // foi descontinuada (`unlocked.messages`/`unlocked.proposals`, ambos derivados de
  // `unlockedBy("proposals")` em `integration-catalog.service.ts`) — sem integração própria
  // para "Mensagens" destravar, ela passou a depender da mesma integração Pre-Sales.
  if (presalesConfigured) return <>{children}</>;

  const copy = COPY[requires];
  // `org_admin` é o papel estrutural que edita integrações (`OrgAdminGuard` no backend). Para
  // qualquer outro perfil, oferecer um botão que vai dar 403 seria pior que não oferecer.
  const canConfigure = user?.role === "org_admin";

  return (
    <div className="flex max-w-xl flex-col gap-3 rounded-lg border border-border bg-surface p-6">
      {/*
        `h2`, não `h1` (ordem do dono, 29/09/2026): o `h1` da rota vive no `PageHeader`
        (`pages/AppShellLayout.tsx`), publicado uma única vez pelo shell antes deste gate
        montar — `TopNav.tsx`/`Topbar.tsx`, que faziam esse papel, foram aposentados na Fase 4
        (etapa C1, 12/10/2026). Um segundo `h1` aqui duplicaria o cabeçalho de documento da
        mesma rota — a hierarquia certa é `h1` = a página (no cabeçalho), `h2` = o conteúdo que
        o gate está substituindo.
      */}
      <h2 className="type-card-title text-text">{copy.title}</h2>
      <p className="type-body text-text-soft">{copy.body}</p>
      {/*
        doc 19 Fase 7: o `<Button>` era filho do `<Link>` — conteúdo interativo dentro de
        âncora. O alvo que o axe mediu era o do `<a>`, e ele tinha 2,5px de altura: a área
        clicável de verdade estava toda no botão de dentro. `asChild` faz o Link virar a
        própria âncora do botão, então há UM controle, com o tamanho que ele aparenta.
      */}
      {canConfigure ? (
        <Button variant="primary" className="self-start" asChild>
          <Link to="/app/admin/integrations">Configurar {copy.integrationName}</Link>
        </Button>
      ) : (
        <p className="type-aux text-text-muted">
          Peça a quem administra a organização para habilitar “{copy.integrationName}” em
          Administração &gt; Integrações.
        </p>
      )}
    </div>
  );
}
