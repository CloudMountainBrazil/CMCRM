import { formatUsd } from "../../shared/currency.js";
import { CODIGO_SEM_NOME, rotuloDoCodigo } from "../../shared/codigos.js";
import { textoLegivel } from "../../shared/rotulos.js";
import { useEffect, useState } from "react";
import {
  Badge,
  Button,
  DataPanel,
  DataPanelGrid,
  type DataPanelTone,
  SectionCard,
  SkeletonStack,
} from "./ui.js";
import { ApiError } from "../../api/client.js";
import { InlineError } from "../../shared/InlineError.js";
import { TEXTO_DA_CHAVE_NO_BLOQUEIO, useModoDeBloqueio } from "../../shared/licenca.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { formatEventTimestamp } from "../../shared/datetime.js";
import {
  forceHeartbeat,
  getCmsaasCredential,
  getIacacheStatus,
  getPlatformCommands,
  getPlatformMessages,
  getPlatformOperationsStatus,
  testCmsaasConnection,
  updateCmsaasCredential,
  type CmsaasCredentialDto,
  type IacacheStatusDto,
  type PlatformCommandDto,
  type PlatformInstallationStatusDto,
  type PlatformMessageDto,
} from "../../api/platform-operations.js";
import { AdminLayout } from "./AdminLayout.js";

/**
 * `/app/admin/subscription` — Fase 2 de `fleet-manager:docs/cdc/14` (ADR 0013 §2.3).
 *
 * ## A separação é por DONO DO DADO, não por assunto
 *
 * Tudo o que o CMSaaS manda vive aqui: contrato, vigência, vencimento, licença, plano, módulos,
 * `block_mode`, chave da API — **e também nome, cidade e logo do cliente**, que estavam em "Dados
 * e branding". Não são do tenant: são da instalação, e o CMSaaS os assina dentro da licença
 * Ed25519. "Dados e branding" fica com o que é do tenant.
 *
 * É **migração, não remoção**: nenhum campo desapareceu, todos têm endereço novo, e a tela de
 * origem aponta para cá em vez de simplesmente perder as seções.
 *
 * ## Por que "Testar conexão" e "Forçar heartbeat" são dois botões, e não um
 *
 * Não é redundância: eles rodam em **processos diferentes**. "Testar conexão" bate no CMSaaS a
 * partir da API (poll leve, `GET /heartbeat/license-status`); "Forçar heartbeat" executa o
 * workflow no worker Temporal. Os dois liam a chave de `process.env` de arquivos `.env`
 * separados — agora leem do banco. Ter os dois botões é o que permite a um administrador provar,
 * sem reiniciar nada, que uma troca de chave chegou aos dois lugares (item 6, decisão D8).
 *
 * ## Anatomia dos painéis de dado (Fase de feedback 12/10, censo do PreSales)
 *
 * Toda lista de pares rótulo/valor desta tela era uma pilha de linhas com o rótulo à esquerda e
 * o valor na extrema direita — em 1600px o olho precisa atravessar a tela inteira para ligar os
 * dois. `DataPanel` é a mesma anatomia do cartão "Plano e Contrato" do PreSales
 * (`AdminConsole.tsx`, `activeAdminSection === "subscription"`): rótulo e valor ficam no MESMO
 * quadrado, em painéis de largura igual lado a lado. Fonte do dado, handler de botão e máscara
 * da chave não mudaram — só a apresentação.
 */

interface DadosDaSubscricao {
  platform: PlatformInstallationStatusDto | null;
  credential: CmsaasCredentialDto;
  messages: PlatformMessageDto[];
  commands: PlatformCommandDto[];
  /** null = a leitura falhou: o cartão some, a tela da subscrição segue. */
  iacache: IacacheStatusDto | null;
}

async function buscarDados(): Promise<DadosDaSubscricao> {
  const [platform, credential, messages, commands, iacache] = await Promise.all([
    getPlatformOperationsStatus(),
    getCmsaasCredential(),
    getPlatformMessages(50),
    getPlatformCommands(20),
    getIacacheStatus().catch(() => null),
  ]);
  return { platform, credential, messages, commands, iacache };
}

function formatDateTimeBR(iso: string | null): string {
  if (!iso) return "—";
  return formatEventTimestamp(iso);
}

/**
 * Data de CONTRATO é data civil, não instante — e por isso é formatada em UTC, e não no fuso do
 * usuário como o resto desta tela.
 *
 * Achado real da prova desta fase (23/08/2026): o CMSaaS grava `contract_start_date` como
 * meia-noite UTC (`2026-08-06T00:00:00Z`). Convertida para `America/Sao_Paulo`, três horas atrás,
 * essa meia-noite vira 21h do dia ANTERIOR — e a tela exibia uma vigência começando em
 * **05/08/2026**, um dia antes do que consta no contrato. O e2e pegou porque afirmava a data
 * real, não a que o código produzia.
 *
 * `formatDateTimeBR` continua no fuso local, e está certo: heartbeat e validade de licença são
 * instantes, e um instante deve ser lido no fuso de quem lê.
 */
function formatDateBR(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("pt-BR", { timeZone: "UTC" });
}

/**
 * Dias até o vencimento. Negativo = vencido, e a tela diz "vencido", não "faltam -3 dias" — um
 * número negativo de dias restantes é a forma mais fácil de uma tela mentir com aritmética certa.
 *
 * `Math.ceil` sobre a diferença em milissegundos: o alvo é meia-noite UTC do dia do vencimento,
 * então enquanto faltar qualquer fração de dia a conta devolve o dia inteiro — que é como uma
 * pessoa conta prazo ("vence amanhã" até virar amanhã).
 */
function diasAte(iso: string | null): number | null {
  if (!iso) return null;
  const alvo = new Date(iso).getTime();
  if (Number.isNaN(alvo)) return null;
  return Math.ceil((alvo - Date.now()) / (24 * 60 * 60 * 1000));
}

function VencimentoBadge({ contractEndDate }: { contractEndDate: string | null }) {
  const dias = diasAte(contractEndDate);
  if (dias === null) return <Badge variant="inactive">Sem vigência definida</Badge>;
  if (dias < 0) return <Badge variant="danger">Vencido há {Math.abs(dias)} dia(s)</Badge>;
  if (dias <= 30) return <Badge variant="warning">Vence em {dias} dia(s)</Badge>;
  return <Badge variant="success">Vigente — {dias} dia(s) restantes</Badge>;
}

const ROTULO_BLOCK_MODE: Record<string, string> = {
  full_lockout: "Bloqueio total",
  read_only: "Somente leitura",
};

const ROTULO_ORIGEM_CHAVE: Record<string, string> = {
  banco: "Banco de dados (cifrada)",
  env: "Definida no servidor. Grave a chave por esta tela para que valha em todo o sistema",
  ausente: "Não configurada",
};

function rotuloDeStatusDaLicenca(status: string | null): string {
  if (status === "active") return "Ativa";
  if (status === "suspended") return "Suspensa";
  if (status === "vencida") return "Vencida";
  if (status === "nao_verificada") return "Não verificada";
  return status ?? "—";
}

/** Mesmo critério de cor do PreSales para "Status da Assinatura": ativa é sucesso, bloqueio
 * somente-leitura é alerta, qualquer outro estado conhecido é perigo. */
function tomDeStatusDaLicenca(status: string | null, blockMode: string | null): DataPanelTone {
  if (status === "active") return "sucesso";
  if (blockMode === "read_only") return "alerta";
  if (status) return "perigo";
  return "neutro";
}

function rotuloDeVigencia(inicio: string | null, fim: string | null): string {
  if (!inicio && !fim) return "—";
  return `${formatDateBR(inicio)} → ${formatDateBR(fim)}`;
}

function rotuloDeHeartbeat(ok: boolean | null | undefined): string {
  if (ok === null || ok === undefined) return "—";
  return ok ? "Sucesso" : "Falha";
}

/** Os módulos chegam da licença pelo código; a pessoa lê o nome. */
const NOME_DO_MODULO: Record<string, string> = {
  base: "Plano base",
  integracao_crm_presales: "Integração com o CMPCP",
  ia_kb: "IA e base de conhecimento",
};

function nomeDoModulo(codigo: string): string {
  const nome = NOME_DO_MODULO[codigo];
  if (nome) return nome;
  const texto = codigo.replace(/_/g, " ");
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

/** O código não aparece na tela: quem precisa dele copia e manda ao suporte. */
function CopiarCodigo({ codigo }: { codigo: string }) {
  const [copiado, setCopiado] = useState(false);
  return (
    <Button
      variant="secondary"
      onClick={() => void navigator.clipboard.writeText(codigo).then(() => setCopiado(true))}
    >
      {copiado ? "Copiado" : "Copiar código"}
    </Button>
  );
}

function CartaoContrato({ platform }: { platform: PlatformInstallationStatusDto }) {
  return (
    <SectionCard bodyClassName="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="type-card-title text-text">Contrato e licença</h4>
        <div className="flex flex-wrap gap-1.5">
          <VencimentoBadge contractEndDate={platform.contract_end_date} />
          <Badge variant={platform.license_verified ? "success" : "danger"}>
            {platform.license_verified ? "Licença verificada" : "Licença não verificada"}
          </Badge>
        </div>
      </div>
      <DataPanelGrid count={6}>
        <DataPanel label="Plano" value={platform.plan_name ?? "—"} />
        <DataPanel
          label="Código da instalação (para o suporte)"
          value={
            platform.installation_id ? <CopiarCodigo codigo={platform.installation_id} /> : "—"
          }
        />
        <DataPanel
          label="Vigência do contrato"
          value={rotuloDeVigencia(platform.contract_start_date, platform.contract_end_date)}
        />
        <DataPanel
          label="Licença válida até"
          value={formatDateTimeBR(platform.license_valid_until)}
        />
        <DataPanel
          label="Status da licença"
          value={rotuloDeStatusDaLicenca(platform.license_status)}
          tone={tomDeStatusDaLicenca(platform.license_status, platform.block_mode)}
        />
        {/*
          `block_mode` nulo é o estado NORMAL (nada bloqueado) e por isso é dito com palavras, e não
          com um traço: um "—" aqui leria como "não sei", que é a leitura errada do campo mais
          consequente desta tela.
        */}
        <DataPanel
          label="Modo de bloqueio"
          value={
            platform.block_mode
              ? (ROTULO_BLOCK_MODE[platform.block_mode] ?? platform.block_mode)
              : platform.block_pending_confirmation
                ? "Nenhum — bloqueio antigo aguardando confirmação do CMSaaS"
                : "Nenhum — operação normal"
          }
        />
      </DataPanelGrid>
      <div>
        <span className="mb-1 block type-meta text-text-muted">Módulos habilitados</span>
        <div className="flex flex-wrap gap-1.5">
          {platform.modules.length > 0 ? (
            platform.modules.map((m) => (
              <span
                key={m}
                className="type-badge rounded border border-border bg-mist px-2 py-0.5 text-accent"
              >
                {nomeDoModulo(m)}
              </span>
            ))
          ) : (
            <span className="type-aux text-text-muted">Nenhum</span>
          )}
        </div>
      </div>
    </SectionCard>
  );
}

function CartaoCliente({ platform }: { platform: PlatformInstallationStatusDto }) {
  const cidadeEstado = [platform.customer_city, platform.customer_state]
    .filter(Boolean)
    .join(" / ");
  return (
    <SectionCard bodyClassName="flex flex-col gap-3">
      <h4 className="flex items-center gap-1.5 type-card-title text-text">
        Cliente
        <Badge variant="inactive">CMSaaS</Badge>
      </h4>
      {/*
        Migrado de "Dados e branding" (ADR 0013 §2.3): nome, cidade e logo vêm assinados dentro da
        licença do CMSaaS — são dado da instalação, não do tenant.
      */}
      <DataPanelGrid count={2}>
        <DataPanel label="Nome de exibição" value={platform.customer_name ?? "—"} />
        <DataPanel label="Cidade / Estado" value={cidadeEstado || "—"} />
      </DataPanelGrid>
      {platform.customer_logo_base64 ? (
        <img
          src={platform.customer_logo_base64}
          alt={`Logo de ${platform.customer_name ?? "cliente"}`}
          className="h-12 w-auto self-start rounded-lg border border-border bg-media-bg p-1"
        />
      ) : null}
    </SectionCard>
  );
}

function ItemDeMensagem({ mensagem }: { mensagem: PlatformMessageDto }) {
  return (
    <li className="rounded-lg border border-border bg-surface p-3">
      <div className="mb-1 flex flex-wrap items-center gap-1.5">
        <Badge variant={mensagem.audience === "admin_only" ? "warning" : "inactive"}>
          {mensagem.audience === "admin_only" ? "Só administradores" : "Todos os usuários"}
        </Badge>
        {/*
          Uma mensagem não verificada NÃO é exibida como aviso a ninguém — mas continua aqui,
          marcada, porque a entrega do CMSaaS é única: descartá-la destruiria o dado para sempre.
          Quem julga é o administrador, com o rótulo na frente.
        */}
        {mensagem.signatureOk ? (
          <Badge variant="success">Origem confirmada</Badge>
        ) : (
          <Badge variant="danger">Origem não confirmada: não exibida aos usuários</Badge>
        )}
        <span className="type-aux text-text-muted">
          recebida em {formatDateTimeBR(mensagem.receivedAt)}
        </span>
        {mensagem.expiresAt ? (
          <span className="type-aux text-text-muted">
            • expira em {formatDateTimeBR(mensagem.expiresAt)}
          </span>
        ) : null}
      </div>
      {/* Texto puro, nunca `dangerouslySetInnerHTML`: o corpo vem de fora desta instalação. */}
      <p className="whitespace-pre-wrap type-aux text-text">{mensagem.body}</p>
    </li>
  );
}

function badgeDeAck(ackOk: boolean | null): {
  variant: "success" | "danger" | "inactive";
  texto: string;
} {
  if (ackOk === true) return { variant: "success", texto: "Confirmado ao CMSaaS" };
  if (ackOk === false) return { variant: "danger", texto: "Falha ao confirmar" };
  return { variant: "inactive", texto: "Não confirmado" };
}

const TEXTO_COMANDO_RECUSADO =
  "Este pedido do CMSaaS não foi executado: não deu para confirmar que ele veio mesmo de lá. Ele não será reenviado sozinho. Avise o suporte da CloudMountain, que atualiza o CMSaaS e envia o pedido de novo.";

function ItemDeComando({ comando }: { comando: PlatformCommandDto }) {
  const naoFeito = ["nao_executado", "registrado_sem_executor", "falhou"].includes(comando.outcome);
  const ack =
    comando.outcome === "recusado_assinatura"
      ? { variant: "danger" as const, texto: "Recusado" }
      : naoFeito && comando.ackOk
        ? { variant: "inactive" as const, texto: "Não executado, avisado ao CMSaaS" }
        : badgeDeAck(comando.ackOk);
  return (
    <li className="rounded-lg border border-border bg-surface p-3">
      <div className="mb-1 flex flex-wrap items-center gap-1.5">
        <span className="type-badge text-accent">
          {rotuloDoCodigo(comando.type) ?? CODIGO_SEM_NOME}
        </span>
        <Badge variant={ack.variant}>{ack.texto}</Badge>
        <span className="type-aux text-text-muted">
          recebido em {formatDateTimeBR(comando.receivedAt)}
        </span>
      </div>
      {comando.outcome === "recusado_assinatura" ? (
        // O texto gravado nas recusas antigas fala em "assinatura", que aqui se lê como contrato.
        <p className="type-aux text-text-soft">{TEXTO_COMANDO_RECUSADO}</p>
      ) : comando.outcomeDetail ? (
        <p className="type-aux text-text-soft">{comando.outcomeDetail}</p>
      ) : null}
      {comando.ackError ? <InlineError message={comando.ackError} /> : null}
    </li>
  );
}

/** Motivo que o CMSaaS devolveu para recusar o item, em palavras de quem administra. Código desconhecido aparece cru. */
function explicarMotivoDoItemMorto(codigo: string | null): string {
  switch (codigo) {
    case "unpriceable":
      return "O CMSaaS não tem preço cadastrado para este modelo, então não pôde cobrar o uso.";
    case "too_late":
      return "O uso chegou depois da janela em que o CMSaaS ainda aceita prestação de contas (ciclo aberto e o anterior).";
    case "clock_skew":
      return "A data do uso está adiantada em relação ao relógio do CMSaaS. Confira a hora desta instalação.";
    case "batch_conflict":
      return "O CMSaaS já tinha um lote com este número e conteúdo diferente.";
    case null:
      return "O CMSaaS recusou o item sem informar o motivo.";
    default:
      return `Motivo informado pelo CMSaaS: ${textoLegivel(codigo)}.`;
  }
}

function CartaoIaForaDaPlataforma({ iacache }: { iacache: IacacheStatusDto | null }) {
  return (
    <SectionCard bodyClassName="flex flex-col gap-3">
      <h4 className="type-card-title text-text">IA somente pela plataforma da CloudMountain</h4>
      <p className="type-aux text-text-muted">
        A chamada direta ao provedor de IA está desligada. Se a plataforma ficar indisponível, as
        funções de IA ficam indisponíveis até ela voltar, e nada é enviado a outro destino. O
        restante do CRM continua funcionando.
      </p>
      {iacache && (iacache.pendentes > 0 || iacache.mortosTotal > 0) ? (
        <DataPanelGrid count={2}>
          <DataPanel label="Usos antigos aguardando envio" value={String(iacache.pendentes)} />
          <DataPanel
            label="Usos recusados pelo CMSaaS"
            value={String(iacache.mortosTotal)}
            tone={iacache.mortosTotal > 0 ? "alerta" : "neutro"}
          />
        </DataPanelGrid>
      ) : null}
      {iacache && iacache.mortos.length > 0 ? (
        <>
          <h5 className="type-aux font-semibold text-text">Usos recusados e o motivo</h5>
          <ul className="flex flex-col gap-2" data-testid="iacache-mortos">
            {iacache.mortos.map((m) => (
              <li key={m.itemId} className="rounded-lg border border-border bg-surface p-3">
                <div className="mb-1 flex flex-wrap items-center gap-1.5">
                  <span className="type-badge text-accent">{textoLegivel(m.taskType)}</span>
                  <span className="type-aux text-text-muted">
                    {m.provider} · {m.model} · {formatUsd(Number(m.estimatedBilledUsd))} · em{" "}
                    {formatDateTimeBR(m.occurredAt)}
                  </span>
                </div>
                <p className="type-aux text-text-soft">{explicarMotivoDoItemMorto(m.reason)}</p>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </SectionCard>
  );
}

function CartaoConexao({
  platform,
  onRecarregar,
}: {
  platform: PlatformInstallationStatusDto | null;
  onRecarregar: () => Promise<void>;
}) {
  const [testando, setTestando] = useState(false);
  const [resultadoTeste, setResultadoTeste] = useState<string | null>(null);
  const [erroTeste, setErroTeste] = useState<string | null>(null);
  const [batendo, setBatendo] = useState(false);
  const [resultadoHeartbeat, setResultadoHeartbeat] = useState<string | null>(null);
  const [erroHeartbeat, setErroHeartbeat] = useState<string | null>(null);
  const erroHeartbeatVisivel = Boolean(platform?.last_heartbeat_error);

  async function handleTestarConexao() {
    setTestando(true);
    setResultadoTeste(null);
    setErroTeste(null);
    try {
      const resultado = await testCmsaasConnection();
      const origem = ROTULO_ORIGEM_CHAVE[resultado.source] ?? resultado.source;
      if (resultado.ok) {
        setResultadoTeste(
          `Conexão com o CMSaaS confirmada pelo processo da API (HTTP ${resultado.httpStatus}). Chave em uso: ${origem}.`,
        );
      } else {
        setErroTeste(
          `O CMSaaS recusou ou não respondeu (HTTP ${resultado.httpStatus}): ${resultado.message ?? "sem detalhe"}. Chave em uso: ${origem}.`,
        );
      }
    } catch (err) {
      setErroTeste(err instanceof ApiError ? err.message : "Não foi possível testar a conexão.");
    } finally {
      setTestando(false);
    }
  }

  async function handleForcarHeartbeat() {
    setBatendo(true);
    setResultadoHeartbeat(null);
    setErroHeartbeat(null);
    try {
      const resultado = await forceHeartbeat();
      if (resultado.ok && resultado.error) {
        setErroHeartbeat(resultado.error);
      } else if (resultado.ok) {
        setResultadoHeartbeat(resumoDoHeartbeat(resultado));
      } else {
        setErroHeartbeat(
          `Sinal de vida enviado e recusado pelo CMSaaS (HTTP ${resultado.httpStatus}): ${resultado.error ?? "sem detalhe"}.`,
        );
      }
      await onRecarregar();
    } catch (err) {
      setErroHeartbeat(
        err instanceof ApiError ? err.message : "Não foi possível enviar o sinal de vida.",
      );
    } finally {
      setBatendo(false);
    }
  }

  return (
    <SectionCard bodyClassName="flex flex-col gap-3">
      <h4 className="type-card-title text-text">Conexão com o CMSaaS</h4>
      {(platform?.heartbeat_failures ?? 0) > 0 ? (
        <p role="alert" className="type-aux text-danger">
          {platform?.heartbeat_failures === 1
            ? "A última verificação falhou"
            : `As últimas ${platform?.heartbeat_failures} verificações falharam`}
          , a primeira em {formatDateTimeBR(platform?.heartbeat_failing_since ?? null)}. O sistema
          tenta de novo sozinho.
        </p>
      ) : null}
      <AvisoSemAssinatura itens={platform?.cmsaas_unsigned ?? []} />
      <DataPanelGrid count={erroHeartbeatVisivel ? 3 : 2}>
        <DataPanel
          label="Último sinal de vida"
          value={formatDateTimeBR(platform?.last_heartbeat_at ?? null)}
        />
        <DataPanel
          label="Resultado do último sinal de vida"
          // Respondido mas com assinatura recusada também é falha: há erro gravado.
          value={rotuloDeHeartbeat(
            platform?.last_heartbeat_error ? false : platform?.last_heartbeat_ok,
          )}
          tone={platform?.last_heartbeat_error ? "perigo" : "neutro"}
        />
        {platform?.last_heartbeat_error ? (
          /* O erro REAL, não "não foi possível conectar": é o que distingue chave errada de rede fora. */
          <DataPanel label="Erro do último sinal de vida" value={platform.last_heartbeat_error} />
        ) : null}
      </DataPanelGrid>

      <div className="flex flex-wrap gap-2 border-t border-border pt-3">
        <Button
          variant="secondary"
          disabled={testando}
          onClick={() => void handleTestarConexao()}
          data-testid="testar-conexao-cmsaas"
        >
          {testando ? "Testando…" : "Testar conexão"}
        </Button>
        <Button
          variant="secondary"
          disabled={batendo}
          onClick={() => void handleForcarHeartbeat()}
          data-testid="forcar-heartbeat"
        >
          {batendo ? "Executando…" : "Enviar sinal de vida agora"}
        </Button>
      </div>
      {erroTeste ? <InlineError message={erroTeste} /> : null}
      {resultadoTeste ? (
        <p
          className="rounded-lg border border-border bg-neutral-50 p-2 type-aux text-text"
          data-testid="resultado-teste-conexao"
        >
          {resultadoTeste}
        </p>
      ) : null}
      {erroHeartbeat ? <InlineError message={erroHeartbeat} /> : null}
      {resultadoHeartbeat ? (
        <p
          className="rounded-lg border border-border bg-neutral-50 p-2 type-aux text-text"
          data-testid="resultado-heartbeat"
        >
          {resultadoHeartbeat}
        </p>
      ) : null}
    </SectionCard>
  );
}

/** Estado esperado (Loki não configurado), não falha: sem o "ATENÇÃO". */
function notaDeLogs(aviso?: string): string[] {
  return aviso ? [`Nota: ${aviso}.`] : [];
}

const EFEITO_SEM_ASSINATURA: Record<string, string> = {
  comandos:
    "Os pedidos remotos do CMSaaS e o aviso de versão nova não são aplicados. Os já enviados precisam ser enviados de novo por lá.",
  mensagens: "O texto das mensagens da CloudMountain não é exibido. As recebidas assim não voltam.",
  notas: "As notas da versão nova não aparecem.",
};

/** O sinal de vida segue bom: este aviso diz o que deixou de chegar, e por quê. */
function AvisoSemAssinatura({ itens }: { itens: { item: string; reason: string }[] }) {
  if (itens.length === 0) return null;
  return (
    <div role="status" className="type-aux text-danger" data-testid="cmsaas-sem-assinatura">
      <p>
        {itens.every((i) => i.reason === "ausente")
          ? "O CMSaaS, sistema da CloudMountain que controla a licença, está numa versão antiga. Este sistema não consegue confirmar que parte do que chegou veio mesmo de lá, e por segurança não a aceita."
          : "Parte do que chegou do CMSaaS, sistema da CloudMountain que controla a licença, não passou na conferência de origem, e por segurança não foi aceita."}{" "}
        Este aviso não é sobre pagamento nem sobre o contrato.
      </p>
      <p>O que não está chegando:</p>
      <ul className="list-disc pl-5">
        {itens.map((i) => (
          <li key={i.item}>{EFEITO_SEM_ASSINATURA[i.item] ?? i.item}</li>
        ))}
      </ul>
      <p>
        Quem resolve é a CloudMountain, que atualiza o CMSaaS: avise o suporte. Nesta tela não há
        nada para ajustar.
      </p>
    </div>
  );
}

/** Frase única sobre o heartbeat que acabou de rodar — incluindo de onde o WORKER leu a chave. */
function resumoDoHeartbeat(resultado: Awaited<ReturnType<typeof forceHeartbeat>>): string {
  const inbox = resultado.inbox;
  const partes = [
    "Sinal de vida enviado.",
    `Licença ${resultado.licenseVerified ? "verificada" : "NÃO verificada"}.`,
  ];
  if (resultado.apiKeySource) {
    partes.push(
      `Chave lida de: ${ROTULO_ORIGEM_CHAVE[resultado.apiKeySource] ?? resultado.apiKeySource}.`,
    );
  }
  if (inbox) {
    partes.push(
      `Recebidos ${inbox.comandosRecebidos} comando(s) e ${inbox.mensagensRecebidas} mensagem(ns); ${inbox.comandosConfirmados} confirmado(s), ${inbox.mensagensNovas} mensagem(ns) nova(s).`,
    );
    if (inbox.comandosRecebidos > 0 && !inbox.commandsSignatureOk) {
      partes.push(
        "ATENÇÃO: não deu para confirmar a origem dos pedidos do CMSaaS, e nada foi executado. Veja os comandos recusados abaixo.",
      );
    }
  }
  // Fase 3: o que o heartbeat LEVOU. Sem isto, "executado (HTTP 200)" seria a única resposta da
  // tela, e um Loki fora do ar apareceria como sucesso — o heartbeat de fato não falha quando uma
  // coleta falha, de propósito, e é justamente por isso que a tela precisa dizer o que faltou.
  const coleta = resultado.coleta;
  if (coleta) {
    partes.push(
      `Levou ${coleta.logsEnviados} log(s) — ${coleta.logsGraves} de nível grave — e ${coleta.findingsEnviados} achado(s) de vulnerabilidade${coleta.scanDoCache ? " (laudo do cache de 24h)" : " (laudo recém-produzido)"}.`,
    );
    if (coleta.logsErro) partes.push(`ATENÇÃO: ${coleta.logsErro}`);
    partes.push(...notaDeLogs(coleta.logsAviso));
    if (coleta.scanErro) partes.push(`ATENÇÃO: ${coleta.scanErro}`);
    if (coleta.reenviadoPorComando) {
      partes.push(
        "Um comando do CMSaaS pediu coleta forçada, e o sinal de vida foi reenviado na mesma execução.",
      );
    }
  }
  return partes.join(" ");
}

function CartaoChave({
  credential,
  onTrocada,
}: {
  credential: CmsaasCredentialDto | null;
  onTrocada: (atualizada: CmsaasCredentialDto) => void;
}) {
  const [novaChave, setNovaChave] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const bloqueio = useModoDeBloqueio();

  async function handleSalvar() {
    setSalvando(true);
    setFeedback(null);
    setErro(null);
    try {
      const atualizada = await updateCmsaasCredential(novaChave);
      onTrocada(atualizada);
      setNovaChave("");
      setFeedback(
        "Chave gravada cifrada e já em uso. Teste a conexão e envie um sinal de vida para confirmar, sem reiniciar nada.",
      );
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : "Não foi possível gravar a chave.");
    } finally {
      setSalvando(false);
    }
  }

  return (
    <SectionCard bodyClassName="flex flex-col gap-3">
      <h4 className="type-card-title text-text">Chave da API do CMSaaS</h4>
      <p className="type-aux text-text-soft">
        Gravada cifrada no banco desta instalação e usada para o sinal de vida, a IA e o consumo. A
        troca vale na hora, sem reiniciar nada.
      </p>
      {bloqueio ? <p className="type-aux text-text">{TEXTO_DA_CHAVE_NO_BLOQUEIO}</p> : null}
      <DataPanelGrid count={4}>
        <DataPanel
          label="Origem da chave em uso"
          value={ROTULO_ORIGEM_CHAVE[credential?.source ?? "ausente"] ?? "—"}
          testId="origem-chave-cmsaas"
        />
        <DataPanel
          label="Final da chave"
          value={credential?.maskedHint ? `••••${credential.maskedHint}` : "—"}
        />
        <DataPanel label="Trocada em" value={formatDateTimeBR(credential?.updatedAt ?? null)} />
        <DataPanel label="Trocada por" value={credential?.updatedByName ?? "—"} />
      </DataPanelGrid>

      <div className="formulario flex flex-col gap-2 border-t border-border pt-3">
        <label className="flex flex-col gap-1.5">
          <span className="type-eyebrow text-text-muted">Nova chave</span>
          <input
            type="password"
            autoComplete="off"
            value={novaChave}
            onChange={(event) => setNovaChave(event.target.value)}
            placeholder="Cole a chave da instalação gerada no CMSaaS"
            className="h-9 w-full rounded-lg border border-border bg-surface px-3 font-mono text-xs text-text"
            data-testid="nova-chave-cmsaas"
          />
        </label>
        <Button
          variant="primary"
          className="self-start"
          disabled={salvando || novaChave.trim().length < 8}
          onClick={() => void handleSalvar()}
          data-testid="salvar-chave-cmsaas"
        >
          {salvando ? "Gravando…" : "Gravar chave"}
        </Button>
        {erro ? <InlineError message={erro} /> : null}
        {feedback ? <p className="type-aux text-text-soft">{feedback}</p> : null}
      </div>
    </SectionCard>
  );
}

export function AdminSubscriptionPage() {
  const [dados, setDados] = useState<DadosDaSubscricao | null>(null);
  const [loading, setLoading] = useState(true);
  const [erroDeCarregamento, setErroDeCarregamento] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    buscarDados()
      .then((novos) => {
        if (!cancelled) setDados(novos);
      })
      .catch((erro: unknown) => {
        // Mesmo cuidado da Fase 8 do doc 19 em "Dados e branding": sem este ramo, uma leitura que
        // falhou cairia no texto de estado vazio e a tela afirmaria que nenhum heartbeat chegou —
        // que é exatamente o que ninguém sabe quando a resposta não veio.
        if (!cancelled)
          setErroDeCarregamento(mensagemDeCarregamento(erro, "os dados da subscrição"));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function recarregar() {
    setDados(await buscarDados());
  }

  if (loading) {
    return (
      <AdminLayout active="subscricao" title="Subscrição">
        <SkeletonStack />
      </AdminLayout>
    );
  }

  const platform = dados?.platform ?? null;

  return (
    <AdminLayout
      active="subscricao"
      title="Subscrição"
      description="Tudo o que vem do CMSaaS: contrato, licença, módulos, credencial e as mensagens recebidas. Somente leitura, exceto a chave da API."
    >
      {erroDeCarregamento ? <InlineError message={erroDeCarregamento} variant="banner" /> : null}

      {/*
        CRM-F (G-03): com a leitura falhada NÃO se sabe se houve heartbeat nem qual é a chave — o
        banner acima é a única afirmação possível. Estado vazio ("nenhum heartbeat"), cartão da
        chave ("Não configurada") e as ações (forçar heartbeat) só valem com dado lido.
      */}
      {erroDeCarregamento ? null : (
        <>
          {platform ? (
            <>
              <CartaoContrato platform={platform} />
              <CartaoCliente platform={platform} />
            </>
          ) : (
            <div className="rounded-lg border border-border bg-surface p-4 font-sans type-aux text-text-muted">
              Ainda não há sinal de vida do CMSaaS. Confira se a instalação está registrada e use
              "Enviar sinal de vida agora", abaixo.
            </div>
          )}

          <CartaoConexao platform={platform} onRecarregar={recarregar} />

          <CartaoChave
            credential={dados?.credential ?? null}
            onTrocada={(atualizada) =>
              setDados((atual) => (atual ? { ...atual, credential: atualizada } : atual))
            }
          />

          {dados ? <CartaoIaForaDaPlataforma iacache={dados.iacache} /> : null}

          <SectionCard bodyClassName="flex flex-col gap-3">
            <h4 className="type-card-title text-text">Mensagens recebidas do CMSaaS</h4>
            {!dados || dados.messages.length === 0 ? (
              <p className="type-aux text-text-muted">
                Nenhuma mensagem recebida até agora. Mensagens são entregues uma única vez pelo
                CMSaaS, a cada sinal de vida, e ficam guardadas aqui a partir do momento em que
                chegam.
              </p>
            ) : (
              <ul className="flex flex-col gap-2">
                {dados.messages.map((mensagem) => (
                  <ItemDeMensagem key={mensagem.id} mensagem={mensagem} />
                ))}
              </ul>
            )}
          </SectionCard>

          <SectionCard bodyClassName="flex flex-col gap-3">
            <h4 className="type-card-title text-text">Comandos recebidos do CMSaaS</h4>
            {!dados || dados.commands.length === 0 ? (
              <p className="type-aux text-text-muted">Nenhum comando recebido até agora.</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {dados.commands.map((comando) => (
                  <ItemDeComando key={comando.id} comando={comando} />
                ))}
              </ul>
            )}
          </SectionCard>
        </>
      )}
    </AdminLayout>
  );
}
