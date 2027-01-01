import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  getPlatformOperationsStatus,
  getShellNotices,
  type PlatformMessageDto,
} from "../api/platform-operations.js";
import {
  definirModoDeBloqueio,
  TEXTO_DO_BLOQUEIO,
  TEXTO_VERIFICACAO_INDISPONIVEL,
  useModoDeBloqueio,
  useVerificacaoDeLicencaIndisponivel,
} from "../shared/licenca.js";

const CHAVE_DISPENSADAS = "cmcrm.avisos-cmsaas.dispensados";

/**
 * Fase 2 de `fleet-manager:docs/cdc/14`, item 4 (ADR 0013 §2.2) — o aviso do CMSaaS no shell.
 *
 * ## O que este componente NÃO decide
 *
 * Nada sobre quem pode ver o quê. O recorte por `audience` e por assinatura acontece no backend
 * (`GET /platform-operations/notices`): só chega aqui mensagem com envelope Ed25519 verificado,
 * dentro da validade, e do público certo para o usuário do token. Esconder no cliente seria
 * mandar o texto para o navegador de quem não deve lê-lo.
 *
 * ## Por que o "dispensar" mora no navegador
 *
 * `platform_messages` é tabela da INSTALAÇÃO, sem `organization_id` e sem RLS — uma coluna
 * `dispensada` ali seria global: o primeiro usuário a fechar o aviso o esconderia de todo mundo.
 * Dispensar é preferência de quem lê, então vive no `localStorage` de quem leu. A mensagem
 * continua inteira no histórico da Subscrição.
 *
 * ## O texto nunca é renderizado como HTML
 *
 * Vem de fora desta instalação. `whitespace-pre-wrap` num nó de texto, jamais
 * `dangerouslySetInnerHTML` — mesmo verificado, mesmo assinado: a assinatura prova a origem, não
 * a inocência do conteúdo.
 */
export function ShellNotices() {
  const navigate = useNavigate();
  const [avisos, setAvisos] = useState<PlatformMessageDto[]>([]);
  // Estado compartilhado (`shared/licenca.ts`): a faixa, os botões de escrita e a tela de
  // Bloqueio Total leem o MESMO modo, e um 403 de licença também o atualiza.
  const blockMode = useModoDeBloqueio();
  const licencaNaoVerificada = useVerificacaoDeLicencaIndisponivel();
  const [dispensados, setDispensados] = useState<string[]>(() => {
    try {
      const bruto = window.localStorage.getItem(CHAVE_DISPENSADAS);
      return bruto ? (JSON.parse(bruto) as string[]) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    let cancelado = false;
    // Silencioso na falha, de propósito: um aviso de manutenção que não carregou não pode virar
    // uma faixa de erro no topo de toda tela do produto. A Subscrição mostra o estado real da
    // conexão com o CMSaaS, e é lá que um problema de verdade aparece.
    getShellNotices()
      .then((lista) => {
        if (!cancelado) setAvisos(lista);
      })
      .catch(() => undefined);
    getPlatformOperationsStatus()
      .then((status) => {
        const modo = status?.block_mode;
        if (!cancelado)
          definirModoDeBloqueio(modo === "read_only" || modo === "full_lockout" ? modo : null);
      })
      .catch(() => undefined);
    return () => {
      cancelado = true;
    };
  }, []);

  function dispensar(id: string) {
    const proximo = [...dispensados, id];
    setDispensados(proximo);
    try {
      window.localStorage.setItem(CHAVE_DISPENSADAS, JSON.stringify(proximo));
    } catch {
      // Navegador sem storage (aba anônima com restrição): o aviso volta no próximo carregamento.
      // Preferível a quebrar o clique de fechar.
    }
  }

  const visiveis = avisos.filter((aviso) => !dispensados.includes(aviso.id));
  if (visiveis.length === 0 && !blockMode && !licencaNaoVerificada) return null;

  return (
    <div className="flex flex-col" data-testid="avisos-cmsaas">
      {licencaNaoVerificada && (
        <div
          role="alert"
          data-testid="faixa-licenca-nao-verificada"
          className="flex items-center gap-3 border-b border-warning bg-warning/15 px-4 py-2 lg:px-6"
        >
          <p className="flex-1 font-sans type-aux text-text">{TEXTO_VERIFICACAO_INDISPONIVEL}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="flex-shrink-0 rounded-md px-2 py-1 font-sans text-xs text-text-soft transition-colors hover:bg-neutral-100 hover:text-text"
          >
            Tentar de novo
          </button>
        </div>
      )}
      {blockMode && (
        <div
          role="alert"
          data-testid="faixa-bloqueio-licenca"
          className={
            blockMode === "full_lockout"
              ? "flex items-center gap-3 border-b border-danger bg-danger-bg px-4 py-2 lg:px-6"
              : "flex items-center gap-3 border-b border-warning bg-warning/15 px-4 py-2 lg:px-6"
          }
        >
          <p
            className={`flex-1 font-sans type-aux ${blockMode === "full_lockout" ? "text-danger" : "text-text"}`}
          >
            {TEXTO_DO_BLOQUEIO[blockMode]}
          </p>
          {/* Em Bloqueio Total a Subscrição mostraria a mesma tela de bloqueio. */}
          {blockMode === "read_only" && (
            <button
              type="button"
              onClick={() => navigate({ to: "/app/admin/subscription" })}
              className="flex-shrink-0 rounded-md px-2 py-1 font-sans text-xs text-text-soft transition-colors hover:bg-neutral-100 hover:text-text"
            >
              Ver na Subscrição
            </button>
          )}
        </div>
      )}
      {visiveis.map((aviso) => (
        <div
          key={aviso.id}
          role="status"
          className="flex items-start gap-3 border-b border-warning/30 bg-warning/10 px-4 py-2 lg:px-6"
        >
          <div className="min-w-0 flex-1">
            <p className="type-eyebrow text-text-muted">
              Aviso do CMSaaS
              {aviso.audience === "admin_only" ? " — administradores" : ""}
            </p>
            <p className="whitespace-pre-wrap font-sans type-aux text-text">{aviso.body}</p>
          </div>
          <div className="flex flex-shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => navigate({ to: "/app/admin/subscription" })}
              className="rounded-md px-2 py-1 font-sans text-xs text-text-soft transition-colors hover:bg-neutral-100 hover:text-text"
            >
              Ver na Subscrição
            </button>
            <button
              type="button"
              aria-label="Dispensar este aviso"
              onClick={() => dispensar(aviso.id)}
              className="rounded-md px-2 py-1 font-sans text-xs text-text-soft transition-colors hover:bg-neutral-100 hover:text-text"
            >
              Dispensar
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
