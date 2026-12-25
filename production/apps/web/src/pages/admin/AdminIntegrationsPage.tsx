import { useConfirmacao } from "../../shared/useConfirmacao.js";
import { AvisoSemAplicativo } from "../../shared/AvisoSemAplicativo.js";
import { FilaDoCmpex } from "./FilaDoCmpex.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { InlineError } from "../../shared/InlineError.js";
import { useEffect, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Badge, Button, Dialog, Field, Input, SkeletonStack, Tabs } from "./ui.js";
import { ArrowLeftRight, Calendar, Mail, Puzzle } from "lucide-react";

import { ApiError } from "../../api/client.js";
import {
  clearCalendarCallbackFlags,
  connectOrgCalendar,
  disconnectOrgCalendar,
  getOrgCalendarConnection,
  readCalendarCallbackFlags,
} from "../../api/calendar-connections.js";
import {
  connectGoogleIntegration,
  connectMicrosoftIntegration,
  disconnectCustomEmailOrgConnection,
  disconnectIntegration,
  getCustomEmailOrgConnection,
  listIntegrations,
  saveCustomEmailOrgConnection,
  type IntegrationConnectionDto,
  type IntegrationProvider,
} from "../../api/integrations.js";
import { CustomEmailConnectionCard } from "../integrations/CustomEmailConnectionCard.js";
import { DecisionMakersCard } from "../integrations/DecisionMakersCard.js";
import { GoogleCalendarConnectionCard } from "../integrations/GoogleCalendarConnectionCard.js";
import { useShellData } from "../../shell/useSession.js";
import { AdminLayout } from "./AdminLayout.js";
import { OtherIntegrationsTab } from "../integrations/OtherIntegrationsTab.js";
import { PresalesIntegrationTab } from "../integrations/PresalesIntegrationTab.js";
import { formatEventTimestamp } from "../../shared/datetime.js";
import { Acoes } from "../../shared/Formulario.js";

const PROVIDER_LABEL: Record<IntegrationProvider, string> = {
  google: "Google Workspace",
  microsoft: "Microsoft 365",
};
const PROVIDER_ACCOUNT_LABEL: Record<IntegrationProvider, string> = {
  google: "Agenda (e-mail em revisão)",
  microsoft: "Agenda (e-mail em revisão)",
};
const RESOURCE_LABEL: Record<string, string> = {
  gmail: "Gmail",
  google_calendar: "Google Calendar",
  graph_mail: "Outlook",
  graph_calendar: "Outlook Calendar",
};

function readCallbackFlags(): {
  provider: IntegrationProvider;
  status: "conectado" | "erro";
  message: string | null;
} | null {
  const params = new URLSearchParams(window.location.search);
  const provider = params.get("provider");
  const status = params.get("status");
  if (
    (provider !== "google" && provider !== "microsoft") ||
    (status !== "conectado" && status !== "erro")
  )
    return null;
  return { provider, status, message: params.get("message") };
}

function clearCallbackFlags() {
  const url = new URL(window.location.href);
  url.searchParams.delete("provider");
  url.searchParams.delete("status");
  url.searchParams.delete("message");
  window.history.replaceState(window.history.state, "", url);
}

interface IntegrationsData {
  connections: IntegrationConnectionDto[];
  loading: boolean;
  /** Fase 8 do doc 19: leitura que falhou tem nome próprio — ver `shared/mensagens.ts`. */
  erroDeCarregamento: string | null;
}

function useIntegrationsData(): IntegrationsData & { refetch: () => void } {
  const [erroDeCarregamento, setErroDeCarregamento] = useState<string | null>(null);
  const [data, setData] = useState<Omit<IntegrationsData, "erroDeCarregamento">>({
    connections: [],
    loading: true,
  });
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    let cancelled = false;
    listIntegrations().then(
      (connections) => {
        if (!cancelled) setData({ connections, loading: false });
      },
      (erro: unknown) => {
        if (!cancelled) {
          setErroDeCarregamento(mensagemDeCarregamento(erro, "as integrações"));
          setData((atual) => ({ ...atual, loading: false }));
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [generation]);

  return { ...data, erroDeCarregamento, refetch: () => setGeneration((g) => g + 1) };
}

function statusBadge(status: IntegrationConnectionDto["status"]): {
  label: string;
  variant: "success" | "inactive" | "danger" | "warning";
} {
  switch (status) {
    case "conectado":
      return { label: "Conectado", variant: "success" };
    case "conectando":
      return { label: "Conectando…", variant: "warning" };
    case "erro":
      return { label: "Erro", variant: "danger" };
    default:
      return { label: "Desconectado", variant: "inactive" };
  }
}

function formatDateTime(iso: string | null): string {
  if (!iso) return "—";
  return formatEventTimestamp(iso);
}

/**
 * Fase 7 (doc 10 §3): primeira vez que esta tela existe em `production/apps/web` — nem o
 * scaffold técnico do WhatsApp (Fase 5) chegou a religar um formulário aqui (achado registrado
 * no doc 10, não corrigido fora do escopo desta fase). Status real (nunca mock, doc 00 §5
 * regra 7): sem credencial de Google Workspace/Microsoft 365 provisionada em nenhum lugar do
 * ecossistema, sem o aplicativo cadastrado o botão fica desabilitado e a tela diz por quê.
 */
export function AdminIntegrationsPage() {
  /**
   * Fase 3 do doc 14: só o Administrador da Organização escreve integração (`OrgAdminGuard` no
   * backend). A tela desabilita os campos para os demais em vez de deixar salvar e receber 403.
   */
  const { pedir, dialogo } = useConfirmacao();
  const { user } = useShellData();
  const isOrgAdmin = user?.role === "org_admin";
  const data = useIntegrationsData();
  const [banner, setBanner] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [calendarBanner, setCalendarBanner] = useState<{
    tone: "success" | "danger";
    text: string;
  } | null>(null);
  const [connectingProvider, setConnectingProvider] = useState<IntegrationProvider | null>(null);
  const [connectError, setConnectError] = useState<Record<string, string>>({});
  const [microsoftDialogOpen, setMicrosoftDialogOpen] = useState(false);

  useEffect(() => {
    const calendarFlags = readCalendarCallbackFlags();
    if (calendarFlags) {
      setCalendarBanner({
        tone: calendarFlags.status === "conectado" ? "success" : "danger",
        text:
          calendarFlags.status === "conectado"
            ? "Google Calendar conectado."
            : (calendarFlags.message ?? "Não foi possível conectar o Google Calendar."),
      });
      clearCalendarCallbackFlags();
    }
  }, []);

  useEffect(() => {
    const flags = readCallbackFlags();
    if (!flags) return;
    setBanner({
      tone: flags.status === "conectado" ? "success" : "danger",
      text:
        flags.status === "conectado"
          ? `${PROVIDER_LABEL[flags.provider]} conectado.`
          : (flags.message ?? `Não foi possível conectar ${PROVIDER_LABEL[flags.provider]}.`),
    });
    clearCallbackFlags();
    data.refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (data.erroDeCarregamento) {
    return (
      <AdminLayout active="integracoes" title="Integrações" publishTitle>
        <InlineError message={data.erroDeCarregamento} variant="banner" />
      </AdminLayout>
    );
  }

  if (data.loading) {
    return (
      <AdminLayout active="integracoes" title="Integrações" publishTitle>
        <SkeletonStack />
      </AdminLayout>
    );
  }

  async function connectGoogle() {
    setConnectingProvider("google");
    setConnectError((current) => ({ ...current, google: "" }));
    try {
      const { authUrl } = await connectGoogleIntegration();
      window.location.href = authUrl;
    } catch (err) {
      setConnectError((current) => ({
        ...current,
        google:
          err instanceof ApiError
            ? err.message
            : "Não foi possível iniciar a conexão com o Google Workspace.",
      }));
      setConnectingProvider(null);
    }
  }

  async function disconnect(provider: IntegrationProvider) {
    setConnectingProvider(provider);
    try {
      await disconnectIntegration(provider);
      setBanner({ tone: "success", text: `${PROVIDER_LABEL[provider]} desconectado.` });
      data.refetch();
    } catch (err) {
      setBanner({
        tone: "danger",
        text:
          err instanceof ApiError
            ? err.message
            : `Não foi possível desconectar ${PROVIDER_LABEL[provider]}.`,
      });
    } finally {
      setConnectingProvider(null);
    }
  }

  return (
    <AdminLayout
      active="integracoes"
      title="Integrações"
      publishTitle
      description="Conecte e-mail, agenda e outros serviços da sua organização."
    >
      {banner ? (
        <div
          className={`rounded-lg border border-border px-4 py-3 font-sans type-aux ${banner.tone === "success" ? "bg-success-bg text-success" : "bg-danger-bg text-danger"}`}
        >
          {banner.text}
        </div>
      ) : null}
      {/*
        Fase 3 do doc 14 (escopo 2, decisão D04): a tela passou a ser dividida em
        E-mail / Calendário / Outras integrações. Antes era um grid único misturando conexão de
        e-mail com conexão de agenda, e não havia lugar nenhum para uma integração que não fosse
        OAuth — por isso o formulário do WhatsApp nunca existiu e o menu "Mensagens" ficou
        inalcançável (escopo 3).
      */}
      <Tabs
        ariaLabel="Abas de integrações"
        defaultValue="email"
        items={[
          {
            value: "email",
            label: "E-mail",
            icon: <Mail />,
            content: (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {/* eslint-disable-next-line sonarjs/cognitive-complexity -- achado fora do escopo da Fase 2.5 (doc 18 §2.5/§4.3: só as 4 funções 63/55/46/45 foram decompostas nesta fase; cc18 não estava na lista original e fica registrado como dívida explícita, não corrigido em silêncio). */}
                {data.connections.map((connection) => {
                  const badge = statusBadge(connection.status);
                  const error = connectError[connection.provider] || connection.errorMessage;
                  const isBusy = connectingProvider === connection.provider;
                  return (
                    <div
                      key={connection.provider}
                      data-testid={`integration-${connection.provider}`}
                      className="flex flex-col gap-2.5 rounded-lg border border-border bg-surface p-4"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex flex-col gap-0.5">
                          <span className="type-card-title text-text">
                            {PROVIDER_LABEL[connection.provider]}
                          </span>
                          <span className="font-sans type-aux text-text-muted">
                            {PROVIDER_ACCOUNT_LABEL[connection.provider]}
                          </span>
                        </div>
                        <Badge variant={badge.variant}>{badge.label}</Badge>
                      </div>

                      {connection.accountEmail ? (
                        <p className="font-sans type-aux text-text-muted">
                          Conta: {connection.accountEmail}
                        </p>
                      ) : null}

                      {connection.watches.length > 0 ? (
                        <div className="flex flex-col gap-1 border-t border-border pt-2">
                          {connection.watches.map((watch) => (
                            <div
                              key={watch.resource}
                              className="flex items-center justify-between gap-2 type-aux text-text-muted"
                            >
                              <span>{RESOURCE_LABEL[watch.resource] ?? watch.resource}</span>
                              <span className={watch.lastRenewalError ? "text-danger" : undefined}>
                                {watch.lastRenewalError
                                  ? watch.lastRenewalError
                                  : `renovado até ${formatDateTime(watch.watchExpiresAt)}`}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : null}

                      {error ? (
                        <InlineError message={error} className="break-words type-aux" />
                      ) : null}

                      <AvisoSemAplicativo
                        fornecedor={PROVIDER_LABEL[connection.provider]}
                        connection={connection}
                      />

                      <div className="flex justify-end gap-2 pt-1">
                        {connection.status === "conectado" ? (
                          <Button
                            variant="secondary"
                            disabled={isBusy}
                            onClick={() =>
                              pedir({
                                titulo: `Desconectar ${PROVIDER_LABEL[connection.provider]}`,
                                texto:
                                  "A sincronização para e a autorização guardada é apagada. Para voltar, é preciso conectar de novo. O que já foi trazido continua.",
                                rotulo: "Desconectar",
                                acao: () => disconnect(connection.provider),
                              })
                            }
                          >
                            {isBusy ? "Desconectando…" : "Desconectar"}
                          </Button>
                        ) : connection.provider === "google" ? (
                          <Button
                            variant="primary"
                            disabled={isBusy || connection.appConfigured === false}
                            onClick={connectGoogle}
                          >
                            {isBusy
                              ? "Conectando…"
                              : connection.status === "erro"
                                ? "Tentar novamente"
                                : "Conectar"}
                          </Button>
                        ) : (
                          <Button
                            variant="primary"
                            disabled={isBusy || connection.appConfigured === false}
                            onClick={() => setMicrosoftDialogOpen(true)}
                          >
                            {connection.status === "erro" ? "Tentar novamente" : "Conectar"}
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
                <CustomEmailConnectionCard
                  title="E-mail personalizado (IMAP/SMTP)"
                  description="Compartilhado pela organização — para quem não usa Google Workspace nem Microsoft 365"
                  getConnection={getCustomEmailOrgConnection}
                  saveConnection={saveCustomEmailOrgConnection}
                  disconnectConnection={disconnectCustomEmailOrgConnection}
                />
              </div>
            ),
          },
          {
            value: "calendario",
            label: "Calendário",
            icon: <Calendar />,
            content: (
              <div className="flex flex-col gap-3">
                <p className="max-w-2xl font-sans type-aux text-text-soft">
                  Conectar Google Workspace ou Microsoft 365 na aba <strong>E-mail</strong> já cobre
                  o calendário daquela conta. A conexão abaixo é para quem usa uma conta Google
                  comum, sem Workspace.
                </p>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <GoogleCalendarConnectionCard
                    title="Google Calendar (sem Workspace)"
                    description="Compartilhado pela organização — para quem não usa Google Workspace nem Microsoft 365 (a agenda do Google Workspace é conectada na aba E-mail)"
                    getConnection={getOrgCalendarConnection}
                    connect={connectOrgCalendar}
                    disconnect={disconnectOrgCalendar}
                    banner={calendarBanner}
                  />
                </div>
              </div>
            ),
          },
          {
            value: "outras",
            label: "Outras integrações",
            icon: <Puzzle />,
            content: (
              <div className="flex flex-col gap-3">
                <DecisionMakersCard canConfigure={isOrgAdmin} />
                {isOrgAdmin ? <FilaDoCmpex /> : null}
                <OtherIntegrationsTab
                  canConfigure={isOrgAdmin}
                  onConfigured={() => window.location.reload()}
                />
              </div>
            ),
          },
          {
            value: "presales",
            label: "CMPCP",
            icon: <ArrowLeftRight />,
            /*
             * F14 (feedback do dono, `fleet-manager:docs/cdc/16-integracao-cmcrm-presales.md`):
             * o estado do par com o PreSales é da INSTALAÇÃO (D01 — declarado no CMSaaS, nunca
             * por oportunidade), e vivia repetido na aba PreSales de toda oportunidade. Não é uma
             * entrada do catálogo genérico de `OtherIntegrationsTab` (D04 é para integrações que
             * o CMCRM configura — chave, credencial; o par com o PreSales o CMCRM só REFLETE, não
             * configura nada aqui) — por isso ganha aba própria, não uma linha do catálogo.
             */
            content: <PresalesIntegrationTab />,
          },
        ]}
      />

      <ConnectMicrosoftDialog
        open={microsoftDialogOpen}
        onOpenChange={setMicrosoftDialogOpen}
        onError={(message) => setConnectError((current) => ({ ...current, microsoft: message }))}
      />
      {dialogo}
    </AdminLayout>
  );
}

const microsoftSchema = z.object({
  tenantId: z.string().min(1, "Informe o Tenant ID (Directory ID) do Entra ID."),
});

type MicrosoftFormValues = z.infer<typeof microsoftSchema>;

/**
 * Entra ID exige o tenant no próprio authority (ADR 0009 §4.1) — diferente do Google (authority
 * único e fixo), por isso Microsoft precisa de um dado extra ANTES do redirect para a tela de
 * consentimento: só o Administrador da organização sabe o Tenant ID do cliente.
 */
function ConnectMicrosoftDialog({
  open,
  onOpenChange,
  onError,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onError: (message: string) => void;
}) {
  const [submitting, setSubmitting] = useState(false);
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<MicrosoftFormValues>({
    resolver: zodResolver(microsoftSchema),
    defaultValues: { tenantId: "" },
  });

  function handleOpenChange(next: boolean) {
    onOpenChange(next);
    if (!next) reset();
  }

  async function onSubmit(values: MicrosoftFormValues) {
    setSubmitting(true);
    try {
      const { authUrl } = await connectMicrosoftIntegration(values.tenantId);
      // Navegação intencional (início do fluxo OAuth) — não é mutação de estado de módulo.
      // eslint-disable-next-line react-hooks/immutability
      window.location.href = authUrl;
    } catch (err) {
      onError(
        err instanceof ApiError
          ? err.message
          : "Não foi possível iniciar a conexão com a Microsoft 365.",
      );
      setSubmitting(false);
      handleOpenChange(false);
    }
  }

  return (
    <Dialog
      title="Conectar Microsoft 365"
      description="O Tenant ID (Directory ID) identifica a organização no Entra ID — disponível no Azure Portal, em Microsoft Entra ID › Visão geral."
      tamanho="curto"
      open={open}
      onOpenChange={handleOpenChange}
    >
      <form className="flex flex-col gap-3" noValidate onSubmit={handleSubmit(onSubmit)}>
        <Field
          label="Tenant ID"
          htmlFor="ms-tenant-id"
          error={Boolean(errors.tenantId)}
          help={errors.tenantId?.message}
        >
          <Input
            id="ms-tenant-id"
            placeholder="Ex.: 3f2504e0-4f89-11d3-9a0c-0305e82c3301"
            error={Boolean(errors.tenantId)}
            {...register("tenantId")}
          />
        </Field>
        <Acoes rotulo="Continuar" rotuloEnviando="Conectando…" enviando={submitting} />
      </form>
    </Dialog>
  );
}
