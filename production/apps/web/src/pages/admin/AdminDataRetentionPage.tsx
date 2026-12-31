import { InputDeNumero } from "../../shared/Formulario.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { InlineError, recarregar } from "../../shared/InlineError.js";
import { useEffect, useState } from "react";
import { Select, Badge, Button, EmptyState, SectionCard, SkeletonStack, Tabs } from "./ui.js";
import { listUsers, type UserDto } from "../../api/users-teams.js";
import { Archive, FileDown, FileUser } from "lucide-react";

import { ApiError } from "../../api/client.js";
import {
  assignDataSubjectRequest,
  executeDataSubjectRequest,
  listDataSubjectRequests,
  listRetentionPolicies,
  previaDoPrazo,
  rejectDataSubjectRequest,
  runRetentionSweep,
  upsertRetentionPolicy,
  type DataSubjectRequestDto,
  type RetentionPolicyDto,
  type RetentionSweepResultDto,
} from "../../api/privacy.js";
import { AdminLayout } from "./AdminLayout.js";
import { ExportacaoCard } from "./ExportacaoCard.js";
import { TrocasDeTexto } from "./TrocasDeTexto.js";
import { PedidosDoPreVendas, usePedidosDoPreVendas } from "./PedidosDoPreVendas.js";
import { RegisterDataSubjectRequestDialog } from "./DataSubjectRequestDialog.js";
import { formatEventTimestamp } from "../../shared/datetime.js";
import { formatDecimalBR } from "../../shared/number.js";
import { useConfirmacao } from "../../shared/useConfirmacao.js";
import { EsquecimentoDialog, ExpurgoDialog } from "./PreviasSemVolta.js";
import {
  AndamentoDoPedido,
  AtenderPedidoDialog,
  PrazoDoPedidoNaLista,
  protocoloDoPedido,
} from "./AtenderPedidoDialog.js";

const REQUEST_KIND_LABEL: Record<string, string> = {
  acesso: "Acesso aos dados",
  esquecimento: "Esquecimento",
  portabilidade: "Portabilidade",
};

const REQUEST_STATUS_BADGE: Record<
  string,
  { label: string; variant: "success" | "warning" | "danger" }
> = {
  pendente: { label: "Pendente", variant: "warning" },
  concluido: { label: "Concluído", variant: "success" },
  rejeitado: { label: "Rejeitado", variant: "danger" },
};

function formatDate(value: string | null): string {
  if (!value) return "—";
  return formatEventTimestamp(value);
}

const PASSO_QUE_FALTA: Record<string, string> = {
  trilha: "ocultar o titular na trilha de auditoria",
  livro: "registrar no livro de eliminações",
  texto: "terminar a troca do nome nos textos",
};

/**
 * Anonimizou e parou no meio: devolve o que falta. `null` quando não há o que retomar por botão
 * (pedido novo, concluído, ou só a troca de texto, que o worker termina sozinho).
 */
export function faltaDoEsquecimento(request: DataSubjectRequestDto): string | null {
  const r = request.result as { fase?: string; falta?: string[] } | null;
  if (request.status !== "pendente" || !r?.fase) return null;
  const falta = r.falta ?? ["trilha", "livro"];
  if (falta.every((passo) => passo === "texto")) return null;
  return falta.map((passo) => PASSO_QUE_FALTA[passo] ?? passo).join("; ");
}

function AcaoDoPedido({
  pedido,
  executar,
  atender,
}: {
  pedido: DataSubjectRequestDto;
  executar: () => void;
  atender: () => void;
}) {
  if (pedido.kind !== "esquecimento" && pedido.subjectErased)
    return (
      <span className="self-center whitespace-normal type-aux text-text-muted">
        Dados já eliminados: não há arquivo a entregar.
      </span>
    );
  return (
    <Button
      type="button"
      variant="secondary"
      onClick={pedido.kind === "esquecimento" ? executar : atender}
    >
      {pedido.kind === "esquecimento" ? "Executar (irreversível)" : "Atender"}
    </Button>
  );
}

/** Já executado, com a troca de texto ainda aberta: não se executa nem se recusa de novo. */
function trocaEmCurso(request: DataSubjectRequestDto): boolean {
  const r = request.result as { textoJobId?: string } | null;
  return request.status === "pendente" && Boolean(r?.textoJobId);
}

/**
 * `/app/admin/data-retention` — Fase 1 do doc 14. Até esta fase o repositório não tinha
 * NENHUMA linha de LGPD/retenção; esta tela é a superfície de tudo o que a fase entregou:
 * política por tipo de dado, execução do expurgo, pedidos de titular e exportação do tenant.
 *
 * Duas decisões de interface que valem registro: toda política aparece mesmo quando nunca foi
 * configurada (com o padrão sugerido e desligada, para o admin ver o que existe sem que nada
 * seja apagado por omissão), e as ações irreversíveis dizem em texto o que fazem antes do
 * botão — expurgo e esquecimento não têm desfazer.
 */
export function AdminDataRetentionPage() {
  const [policies, setPolicies] = useState<RetentionPolicyDto[]>([]);
  const [requests, setRequests] = useState<DataSubjectRequestDto[]>([]);
  // `loaded` (e não `loading`) controla o skeleton: usar o estado de carregamento a cada
  // refetch desmontava a página inteira e o `Tabs` voltava para a primeira aba — depois de
  // salvar uma política ou registrar um pedido, o administrador era jogado de volta ao começo.
  const [loaded, setLoaded] = useState(false);
  const [usuarios, setUsuarios] = useState<UserDto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [generation, setGeneration] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, number | string | null>>({});
  const [busyType, setBusyType] = useState<string | null>(null);
  const [sweepResult, setSweepResult] = useState<RetentionSweepResultDto | null>(null);
  // Ações sem volta só disparam de dentro do popup, depois da prévia e da confirmação.
  const [expurgo, setExpurgo] = useState(false);
  const [esquecer, setEsquecer] = useState<DataSubjectRequestDto | null>(null);
  const [atender, setAtender] = useState<DataSubjectRequestDto | null>(null);
  const { pedir, dialogo } = useConfirmacao();
  const preVendas = usePedidosDoPreVendas();

  useEffect(() => {
    listUsers({ assignable: true })
      .then(setUsuarios)
      .catch((err) => setError(mensagemDeCarregamento(err, "os usuários")));
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.all([listRetentionPolicies(), listDataSubjectRequests()])
      .then(([policyRows, requestRows]) => {
        if (cancelled) return;
        setPolicies(policyRows);
        setRequests(requestRows);
      })
      .catch((err) => {
        if (!cancelled) setError(mensagemDeCarregamento(err, "as políticas de retenção"));
      })
      .finally(() => {
        if (!cancelled) setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [generation]);

  const refetch = () => setGeneration((g) => g + 1);

  async function savePolicy(policy: RetentionPolicyDto, enabled: boolean) {
    const digitado = drafts[policy.dataType];
    const retentionDays = digitado === undefined ? policy.retentionDays : digitado;
    if (typeof retentionDays !== "number" || retentionDays < 1) {
      setError(`Informe o prazo de ${policy.label} em dias inteiros.`);
      return;
    }
    setBusyType(policy.dataType);
    setError(null);
    try {
      await upsertRetentionPolicy(policy.dataType, {
        retentionDays,
        enabled,
      });
      refetch();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível salvar a política.");
    } finally {
      setBusyType(null);
    }
  }

  /** Antes de salvar ou ativar: quantos registros passariam a sair com o prazo digitado. */
  async function pedirPrazo(policy: RetentionPolicyDto, ligar: boolean) {
    const digitado = drafts[policy.dataType];
    const dias = digitado === undefined ? policy.retentionDays : digitado;
    if (typeof dias !== "number" || dias < 1) {
      setError(`Informe o prazo de ${policy.label} em dias inteiros.`);
      return;
    }
    setBusyType(policy.dataType);
    setError(null);
    try {
      const { quantidade, antesDe } = await previaDoPrazo(policy.dataType, dias);
      const corte = new Date(antesDe).toLocaleDateString("pt-BR", {
        timeZone: "America/Sao_Paulo",
      });
      const ativando = ligar && !policy.enabled;
      const encurtando = policy.enabled && dias < (policy.retentionDays ?? 0);
      const rotulo = ativando ? "Ativar" : encurtando ? "Encurtar" : "Salvar prazo";
      pedir({
        titulo: `${rotulo === "Salvar prazo" ? "Salvar" : rotulo} o prazo de ${policy.label}`,
        texto: ligar
          ? `Com o prazo de ${dias} dias, ${formatDecimalBR(quantidade, 0)} registro(s) passam a sair (criados antes de ${corte}). Uma vez por dia eles são apagados em definitivo. É irreversível. A trilha de auditoria não é apagada.`
          : `Com o prazo de ${dias} dias, ${formatDecimalBR(quantidade, 0)} registro(s) passariam a sair (criados antes de ${corte}). A política está desligada: salvar não apaga nada.`,
        rotulo,
        perigo: ligar,
        acao: () => savePolicy(policy, ligar),
      });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível contar os registros.");
    } finally {
      setBusyType(null);
    }
  }

  async function executarExpurgo(senha?: string) {
    setSweepResult(null);
    setSweepResult(await runRetentionSweep(senha));
    refetch();
  }

  async function atribuir(request: DataSubjectRequestDto, userId: string) {
    setError(null);
    try {
      await assignDataSubjectRequest(request.id, userId);
      refetch();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível definir o responsável.");
    }
  }

  async function recusar(request: DataSubjectRequestDto) {
    setError(null);
    try {
      await rejectDataSubjectRequest(request.id);
      refetch();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível concluir a ação.");
    }
  }

  if (!loaded) {
    return (
      <AdminLayout active="retencao" title="Dados e retenção" publishTitle>
        <SkeletonStack />
      </AdminLayout>
    );
  }

  const enabledCount = policies.filter((p) => p.enabled).length;
  // Pedido vindo do pré-vendas sem decisão também é pedido de titular esperando alguém.
  const pendentes =
    requests.filter((r) => r.status === "pendente").length +
    (preVendas.data?.requests.filter((r) => !r.decision).length ?? 0);

  return (
    <AdminLayout
      active="retencao"
      title="Dados e retenção (LGPD)"
      publishTitle
      description={`${enabledCount} de ${policies.length} políticas de retenção ativas · ${pendentes} ${
        pendentes === 1 ? "pedido de titular pendente" : "pedidos de titular pendentes"
      }`}
    >
      {error ? (
        <InlineError
          message={error}
          variant="banner"
          className="mb-3 type-aux"
          onRetry={policies.length === 0 ? recarregar : undefined}
        />
      ) : null}

      <TrocasDeTexto versao={generation} onMudou={refetch} />

      <Tabs
        ariaLabel="Abas de dados e retenção"
        // O aviso de privacidade abre direto nos pedidos.
        defaultValue={
          new URLSearchParams(window.location.search).get("tab") === "titulares"
            ? "titulares"
            : "retencao"
        }
        items={[
          {
            value: "retencao",
            label: "Retenção",
            icon: <Archive />,
            content: (
              <div className="flex flex-col gap-3">
                <SectionCard bodyClassName="flex flex-wrap items-center justify-between gap-2">
                  <p className="max-w-2xl font-sans type-aux text-text-soft">
                    A varredura roda automaticamente uma vez por dia e apaga em definitivo tudo que
                    passou do prazo nas políticas <strong>ativas</strong>. Política desligada não
                    apaga nada. Executar agora vale só para esta organização.
                  </p>
                  <Button type="button" variant="secondary" onClick={() => setExpurgo(true)}>
                    Executar expurgo agora
                  </Button>
                </SectionCard>

                {sweepResult ? (
                  <div className="flex flex-col gap-1 rounded-lg border border-border bg-surface p-4 font-sans type-aux text-text-soft">
                    <span className="font-semibold text-text">Resultado da varredura</span>
                    <span>
                      {Object.keys(sweepResult.deletedByType).length === 0
                        ? "Nada estava fora do prazo — nenhum registro apagado."
                        : Object.entries(sweepResult.deletedByType)
                            .map(
                              ([type, count]) =>
                                `${policies.find((p) => p.dataType === type)?.label ?? type}: ${count}`,
                            )
                            .join(" · ")}
                    </span>
                    <span>
                      {sweepResult.storageObjectsDeleted} arquivo(s) removido(s) do storage
                    </span>
                    {sweepResult.errors.length > 0 ? (
                      <InlineError message={sweepResult.errors.join(" | ")} className="type-aux" />
                    ) : null}
                  </div>
                ) : null}

                <div className="retencao-cartoes prazos overflow-x-auto rounded-lg border border-border">
                  <table className="w-full border-collapse font-sans text-xs">
                    <thead>
                      <tr className="border-b border-border text-left type-eyebrow text-text-muted">
                        <th className="px-3 py-2 type-th text-text-muted">Tipo de dado</th>
                        <th className="px-3 py-2 type-th text-text-muted">Prazo (dias)</th>
                        <th className="px-3 py-2 type-th text-text-muted">Estado</th>
                        <th className="px-3 py-2 text-right type-th text-text-muted">Ações</th>
                      </tr>
                    </thead>
                    <tbody>
                      {policies.map((policy) => (
                        <tr
                          key={policy.dataType}
                          className="border-b border-border last:border-b-0"
                        >
                          <td className="px-3 py-2">
                            <span className="flex flex-col gap-0.5">
                              <span className="font-medium text-text">{policy.label}</span>
                              <span className="type-aux text-text-muted">{policy.description}</span>
                            </span>
                          </td>
                          <td className="px-3 py-2 align-top">
                            <InputDeNumero
                              inteiro
                              aria-label={`Prazo de retenção de ${policy.label}`}
                              className="w-24"
                              valor={
                                drafts[policy.dataType] === undefined
                                  ? policy.retentionDays
                                  : drafts[policy.dataType]
                              }
                              aoMudar={(valor) =>
                                setDrafts((current) => ({ ...current, [policy.dataType]: valor }))
                              }
                            />
                          </td>
                          <td className="px-3 py-2 align-top">
                            <Badge variant={policy.enabled ? "success" : "inactive"}>
                              {policy.enabled ? "Ativa" : "Desligada"}
                            </Badge>
                          </td>
                          <td className="w-px whitespace-nowrap px-3 py-2 align-top">
                            <div className="flex justify-end gap-1.5">
                              <Button
                                type="button"
                                variant="secondary"
                                disabled={busyType === policy.dataType}
                                onClick={() => void pedirPrazo(policy, policy.enabled)}
                              >
                                Salvar prazo
                              </Button>
                              <Button
                                type="button"
                                variant="secondary"
                                disabled={busyType === policy.dataType}
                                onClick={() =>
                                  policy.enabled
                                    ? pedir({
                                        titulo: `Desligar a retenção de ${policy.label}`,
                                        texto:
                                          "Nada mais sai por prazo neste tipo de dado. O que já foi apagado não volta.",
                                        rotulo: "Desligar",
                                        acao: () => savePolicy(policy, false),
                                      })
                                    : void pedirPrazo(policy, true)
                                }
                              >
                                {policy.enabled ? "Desligar" : "Ativar"}
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ),
          },
          {
            value: "titulares",
            label: "Pedidos de titular",
            icon: <FileUser />,
            content: (
              <div className="flex flex-col gap-3">
                <div className="flex justify-end">
                  <RegisterDataSubjectRequestDialog onDone={refetch} />
                </div>
                <PedidosDoPreVendas estado={preVendas} />
                {requests.length === 0 ? (
                  <EmptyState
                    title="Nenhum pedido registrado"
                    description="Pedidos de acesso, esquecimento ou portabilidade aparecem aqui assim que forem registrados."
                  />
                ) : (
                  <div className="retencao-cartoes pedidos overflow-x-auto rounded-lg border border-border">
                    <table className="w-full border-collapse font-sans text-xs">
                      <thead>
                        <tr className="border-b border-border text-left type-eyebrow text-text-muted">
                          <th className="px-3 py-2 type-th text-text-muted">Titular</th>
                          <th className="px-3 py-2 type-th text-text-muted">Tipo</th>
                          <th className="px-3 py-2 type-th text-text-muted">Registrado</th>
                          <th className="px-3 py-2 type-th text-text-muted">Prazo</th>
                          <th className="px-3 py-2 type-th text-text-muted">Responsável</th>
                          <th className="px-3 py-2 type-th text-text-muted">Concluído</th>
                          <th className="px-3 py-2 type-th text-text-muted">Status</th>
                          <th className="px-3 py-2 text-right type-th text-text-muted">Ações</th>
                        </tr>
                      </thead>
                      <tbody>
                        {requests.map((request) => {
                          const badge = REQUEST_STATUS_BADGE[request.status];
                          return (
                            <tr key={request.id} className="border-b border-border last:border-b-0">
                              <td className="px-3 py-2 font-medium text-text">
                                {request.subjectLabel}
                                <span className="block font-normal text-text-muted">
                                  {
                                    { pessoa: "Pessoa", lead: "Lead", usuario: "Usuário" }[
                                      request.subjectType
                                    ]
                                  }{" "}
                                  · protocolo {protocoloDoPedido(request.id)}
                                </span>
                              </td>
                              <td className="px-3 py-2 text-text-soft">
                                {REQUEST_KIND_LABEL[request.kind] ?? request.kind}
                              </td>
                              <td className="px-3 py-2 text-text-muted">
                                {formatDate(request.createdAt)}
                                <span className="block">
                                  por {request.requestedByName ?? "usuário removido"}
                                </span>
                              </td>
                              <td className="px-3 py-2 text-text-muted">
                                <PrazoDoPedidoNaLista pedido={request} />
                              </td>
                              <td className="px-3 py-2 text-text-muted">
                                {request.status === "pendente" ? (
                                  <Select
                                    aria-label={`Responsável pelo pedido de ${request.subjectLabel}`}
                                    value={request.responsibleUserId ?? ""}
                                    placeholder="Sem responsável"
                                    onValueChange={(value) => void atribuir(request, value)}
                                    options={usuarios.map((u) => ({ value: u.id, label: u.name }))}
                                  />
                                ) : (
                                  (request.responsibleName ?? "Sem responsável")
                                )}
                              </td>
                              <td className="px-3 py-2 text-text-muted">
                                {formatDate(request.executedAt)}
                                {request.executedAt ? (
                                  <span className="block">
                                    por {request.executedByName ?? "usuário removido"}
                                  </span>
                                ) : null}
                              </td>
                              <td className="px-3 py-2">
                                <Badge variant={badge?.variant ?? "inactive"}>
                                  {faltaDoEsquecimento(request)
                                    ? "Em andamento"
                                    : (badge?.label ?? request.status)}
                                </Badge>
                                {faltaDoEsquecimento(request) ? (
                                  <span className="mt-1 block type-aux text-text-muted">
                                    Falta: {faltaDoEsquecimento(request)}.
                                  </span>
                                ) : null}
                                <AndamentoDoPedido pedido={request} />
                              </td>
                              <td className="w-px whitespace-nowrap px-3 py-2 align-top">
                                {faltaDoEsquecimento(request) ? (
                                  <div className="flex justify-end">
                                    <Button
                                      type="button"
                                      variant="secondary"
                                      onClick={() => setEsquecer(request)}
                                    >
                                      Retomar
                                    </Button>
                                  </div>
                                ) : trocaEmCurso(request) ? (
                                  <span className="block text-right type-aux text-text-muted">
                                    Ver o andamento acima
                                  </span>
                                ) : request.status === "pendente" ? (
                                  <div className="flex justify-end gap-1.5">
                                    <AcaoDoPedido
                                      pedido={request}
                                      executar={() => setEsquecer(request)}
                                      atender={() => setAtender(request)}
                                    />
                                    <Button
                                      type="button"
                                      variant="secondary"
                                      onClick={() =>
                                        pedir({
                                          titulo: "Recusar o pedido",
                                          texto: `O pedido de ${request.subjectLabel} passa a constar como rejeitado e não pode ser reaberto. Os dados da pessoa não mudam.`,
                                          rotulo: "Recusar pedido",
                                          acao: () => recusar(request),
                                        })
                                      }
                                    >
                                      Recusar
                                    </Button>
                                  </div>
                                ) : (
                                  <span className="block text-right type-aux text-text-muted">
                                    —
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ),
          },
          {
            value: "exportacao",
            label: "Exportação",
            icon: <FileDown />,
            content: <ExportacaoCard />,
          },
        ]}
      />
      {expurgo ? (
        <ExpurgoDialog executar={executarExpurgo} onFechar={() => setExpurgo(false)} />
      ) : null}
      {esquecer ? (
        <EsquecimentoDialog
          pedidoId={esquecer.id}
          executar={async (senha) => {
            await executeDataSubjectRequest(esquecer.id, senha);
            refetch();
          }}
          // Relê ao fechar: se a conexão caiu no meio, o servidor pode ter concluído.
          onFechar={() => {
            setEsquecer(null);
            refetch();
          }}
        />
      ) : null}
      {atender ? (
        <AtenderPedidoDialog
          pedido={atender}
          onFechar={() => setAtender(null)}
          onConcluido={refetch}
        />
      ) : null}
      {dialogo}
    </AdminLayout>
  );
}
