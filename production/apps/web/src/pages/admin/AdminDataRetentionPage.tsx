import { InputDeNumero } from "../../shared/Formulario.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { InlineError } from "../../shared/InlineError.js";
import { useEffect, useState } from "react";
import { Badge, Button, EmptyState, SectionCard, SkeletonStack, Tabs } from "./ui.js";
import { Archive, FileDown, FileUser } from "lucide-react";

import { ApiError } from "../../api/client.js";
import {
  downloadTenantExport,
  executeDataSubjectRequest,
  listDataSubjectRequests,
  listRetentionPolicies,
  rejectDataSubjectRequest,
  runRetentionSweep,
  upsertRetentionPolicy,
  type DataSubjectRequestDto,
  type RetentionPolicyDto,
  type RetentionSweepResultDto,
} from "../../api/privacy.js";
import { AdminLayout } from "./AdminLayout.js";
import { RegisterDataSubjectRequestDialog } from "./DataSubjectRequestDialog.js";
import { formatEventTimestamp } from "../../shared/datetime.js";
import { formatDecimalBR } from "../../shared/number.js";
import { ConfirmarDialog } from "../../shared/ConfirmarDialog.js";
import { EsquecimentoDialog, ExpurgoDialog } from "./PreviasSemVolta.js";
import { AndamentoDoPedido, AtenderPedidoDialog } from "./AtenderPedidoDialog.js";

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

/** Prazo menor numa política LIGADA apaga mais no próximo expurgo: pede a mesma confirmação. */
function encurta(policy: RetentionPolicyDto, digitado: unknown): boolean {
  return (
    policy.enabled &&
    typeof digitado === "number" &&
    digitado >= 1 &&
    digitado < policy.retentionDays
  );
}

const acaoDoPrazo = (policy: RetentionPolicyDto) => (policy.enabled ? "Encurtar" : "Ativar");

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
  const [error, setError] = useState<string | null>(null);
  const [generation, setGeneration] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, number | string | null>>({});
  const [busyType, setBusyType] = useState<string | null>(null);
  const [sweepResult, setSweepResult] = useState<RetentionSweepResultDto | null>(null);
  // Ações sem volta só disparam de dentro do popup, depois da prévia e da confirmação.
  const [expurgo, setExpurgo] = useState(false);
  const [esquecer, setEsquecer] = useState<DataSubjectRequestDto | null>(null);
  const [atender, setAtender] = useState<DataSubjectRequestDto | null>(null);
  const [ativar, setAtivar] = useState<RetentionPolicyDto | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportInfo, setExportInfo] = useState<string | null>(null);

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

  async function executarExpurgo(senha?: string) {
    setSweepResult(null);
    setSweepResult(await runRetentionSweep(senha));
    refetch();
  }

  async function handleExport() {
    setExporting(true);
    setError(null);
    setExportInfo(null);
    try {
      const { blob, fileName } = await downloadTenantExport();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = fileName;
      anchor.click();
      URL.revokeObjectURL(url);
      setExportInfo(`Arquivo gerado: ${fileName} (${formatDecimalBR(blob.size / 1024, 0)} KB)`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível exportar.");
    } finally {
      setExporting(false);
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

  return (
    <AdminLayout
      active="retencao"
      title="Dados e retenção (LGPD)"
      publishTitle
      description={`${enabledCount} de ${policies.length} políticas de retenção ativas · ${
        requests.filter((r) => r.status === "pendente").length
      } ${
        requests.filter((r) => r.status === "pendente").length === 1
          ? "pedido de titular pendente"
          : "pedidos de titular pendentes"
      }`}
    >
      {error ? <InlineError message={error} variant="banner" className="mb-3 type-aux" /> : null}

      <Tabs
        ariaLabel="Abas de dados e retenção"
        defaultValue="retencao"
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
                                onClick={() =>
                                  encurta(policy, drafts[policy.dataType])
                                    ? setAtivar(policy)
                                    : savePolicy(policy, policy.enabled)
                                }
                              >
                                Salvar prazo
                              </Button>
                              <Button
                                type="button"
                                variant="secondary"
                                disabled={busyType === policy.dataType}
                                onClick={() =>
                                  policy.enabled ? savePolicy(policy, false) : setAtivar(policy)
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
                          <th className="px-3 py-2 type-th text-text-muted">Registrado em</th>
                          <th className="px-3 py-2 type-th text-text-muted">Executado em</th>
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
                                  {request.subjectType === "pessoa" ? "Pessoa" : "Lead"}
                                </span>
                              </td>
                              <td className="px-3 py-2 text-text-soft">
                                {REQUEST_KIND_LABEL[request.kind] ?? request.kind}
                              </td>
                              <td className="px-3 py-2 font-mono text-text-muted">
                                {formatDate(request.createdAt)}
                              </td>
                              <td className="px-3 py-2 font-mono text-text-muted">
                                {formatDate(request.executedAt)}
                              </td>
                              <td className="px-3 py-2">
                                <Badge variant={badge?.variant ?? "inactive"}>
                                  {badge?.label ?? request.status}
                                </Badge>
                                <AndamentoDoPedido pedido={request} />
                              </td>
                              <td className="w-px whitespace-nowrap px-3 py-2 align-top">
                                {request.status === "pendente" ? (
                                  <div className="flex justify-end gap-1.5">
                                    {request.kind === "esquecimento" ? (
                                      <Button
                                        type="button"
                                        variant="secondary"
                                        onClick={() => setEsquecer(request)}
                                      >
                                        Executar (irreversível)
                                      </Button>
                                    ) : (
                                      <Button
                                        type="button"
                                        variant="secondary"
                                        onClick={() => setAtender(request)}
                                      >
                                        Atender
                                      </Button>
                                    )}
                                    <Button
                                      type="button"
                                      variant="secondary"
                                      onClick={() => void recusar(request)}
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
            content: (
              <SectionCard bodyClassName="flex flex-col gap-3">
                <p className="max-w-2xl font-sans type-aux text-text-soft">
                  Gera um arquivo JSON com todos os dados desta organização, um manifesto com a
                  contagem por tabela e um checksum SHA-256 que permite verificar a integridade
                  depois. Credenciais de integração ficam de fora de propósito — o arquivo sai do
                  sistema e não deve carregar segredo de acesso a caixa de e-mail ou calendário.
                </p>
                <div>
                  <Button type="button" disabled={exporting} onClick={handleExport}>
                    {exporting ? "Gerando…" : "Exportar dados da organização"}
                  </Button>
                </div>
                {exportInfo ? <p className="type-aux text-text-soft">{exportInfo}</p> : null}
              </SectionCard>
            ),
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
      {ativar ? (
        <ConfirmarDialog
          titulo={`${acaoDoPrazo(ativar)} o prazo de ${ativar.label}`}
          texto={`Uma vez por dia, o que tiver mais de ${drafts[ativar.dataType] ?? ativar.retentionDays} dias será apagado em definitivo. É irreversível. A trilha de auditoria não é apagada.`}
          rotulo={acaoDoPrazo(ativar)}
          onConfirmar={() => savePolicy(ativar, true)}
          onFechar={() => setAtivar(null)}
        />
      ) : null}
    </AdminLayout>
  );
}
