import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { InlineError } from "../../shared/InlineError.js";
import { useEffect, useState } from "react";
import { Badge, Button, Checkbox, Field, Input } from "./ui.js";
import { Select } from "../admin/ui.js";
import { ApiError } from "../../api/client.js";
import {
  configureIntegration,
  getIntegrationCatalog,
  type IntegrationStatusDto,
} from "../../api/integrations.js";

/**
 * Fase 3 do plano de produção (doc 14 §2, escopos 2/3/4 — decisões D04, D10, D21) — a aba
 * **"Outras integrações"**, dirigida pelo catálogo.
 *
 * Esta tela não conhece nenhuma integração pelo nome. Ela lê `GET /integrations/catalog`, filtra a
 * aba `outras` e renderiza os campos que cada entrada declara — que é o ponto de D04 ("nova
 * integração é uma entrada, não uma tela"). Adicionar Read.ai ou a credencial Econodata por
 * organização não passa por aqui.
 *
 * A integração WhatsApp Cloud API (única entrada que já usou `storage: "organization_columns"`
 * — o webhook precisava resolver o tenant por `phone_number_id` antes de existir contexto de
 * organização, então o dado não podia viver atrás de RLS, e por isso gravava por um endpoint
 * dono daquelas colunas em vez do endpoint genérico do catálogo) foi descontinuada e removida
 * do catálogo. Nenhuma entrada ativa usa mais `organization_columns` hoje — só `generic`, que
 * grava pelo endpoint do catálogo (`configureIntegration`).
 */

export interface OtherIntegrationsTabProps {
  /** Só o Administrador da Organização escreve (`OrgAdminGuard` no backend). */
  canConfigure: boolean;
  /** Chamado após salvar, para o shell reavaliar os gates de menu sem recarregar a página. */
  onConfigured?: () => void;
}

export function OtherIntegrationsTab({ canConfigure, onConfigured }: OtherIntegrationsTabProps) {
  const [entries, setEntries] = useState<IntegrationStatusDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getIntegrationCatalog()
      .then((catalog) => {
        if (!cancelled) setEntries(catalog.integrations.filter((entry) => entry.tab === "outras"));
      })
      .catch((err) => {
        if (!cancelled) {
          setError(mensagemDeCarregamento(err, "as integrações"));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function reload() {
    const catalog = await getIntegrationCatalog();
    setEntries(catalog.integrations.filter((entry) => entry.tab === "outras"));
    onConfigured?.();
  }

  if (loading) {
    return <p className="font-sans type-aux text-text-muted">Carregando integrações…</p>;
  }
  if (error) {
    return <InlineError message={error} />;
  }

  return (
    <div className="flex flex-col gap-3">
      {entries.map((entry) => (
        <IntegrationCard
          key={entry.key}
          entry={entry}
          canConfigure={canConfigure}
          onSaved={reload}
        />
      ))}
    </div>
  );
}

/**
 * CMCRM-035 (QA F2, 08/11/2026): esta aba só mostrava o interruptor COMERCIAL (libera o menu
 * de Propostas, decisão do Administrador da Organização) e a aba dedicada do PreSales só
 * mostrava o par TÉCNICO (CMSaaS) — a mesma integração parecia "Integrada" numa tela e "Não
 * configurada" na outra. Este selo mostra o MESMO par técnico que a aba dedicada usa
 * (`avaliarEstadoDoPar()`, packages/db) — nunca uma segunda conta dele — lado a lado com o
 * interruptor comercial, em vez de uma das duas telas ficar muda sobre ele.
 */
function TechnicalPairBadge({
  technicalPair,
}: {
  technicalPair: IntegrationStatusDto["technicalPair"];
}) {
  if (!technicalPair) return null;
  return (
    <span title={technicalPair.integrated ? undefined : (technicalPair.motivo ?? undefined)}>
      <Badge variant={technicalPair.integrated ? "success" : "warning"}>
        Ligação com o CMPCP: {technicalPair.integrated ? "ativa" : "inativa"}
      </Badge>
    </span>
  );
}

function IntegrationCard({
  entry,
  canConfigure,
  onSaved,
}: {
  entry: IntegrationStatusDto;
  canConfigure: boolean;
  onSaved: () => Promise<void>;
}) {
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      (entry.fields ?? []).map((field) => [field.key, String(entry.values[field.key] ?? "")]),
    ),
  );
  const [enabled, setEnabled] = useState(entry.enabled);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSave() {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      if (entry.storage === "organization_columns") {
        // Nenhuma entrada ativa do catálogo usa esta estratégia hoje (a integração WhatsApp
        // Cloud API, que a motivou, foi descontinuada e removida do catálogo — ver
        // `integration-catalog.ts`/`integration-catalog.service.ts`). Uma futura integração
        // com o mesmo formato precisaria do seu próprio endpoint de gravação aqui, como
        // `updateWhatsappConfig` era para o WhatsApp (removido).
        throw new Error(`Não é possível gravar a integração "${entry.key}" nesta versão.`);
      }
      await configureIntegration(entry.key, enabled, values);
      await onSaved();
      setSaved(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível salvar.");
    } finally {
      setSaving(false);
    }
  }

  const hasFields = (entry.fields ?? []).length > 0;

  return (
    <div
      data-testid={`integration-catalog-${entry.key}`}
      className="formulario flex flex-col gap-2.5 rounded-lg border border-border bg-surface p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex max-w-2xl flex-col gap-1">
          {entry.key === "presales" ? (
            /* logo oficial, sobre branco nos dois temas: não se recolore */
            <img
              src="/brand/cmpcp.svg"
              alt="CloudMountain CMPCP"
              className="h-9 w-fit rounded bg-white p-1"
            />
          ) : null}
          <span className="type-card-title text-text">{entry.name}</span>
          <span className="font-sans type-aux text-text-soft">{entry.description}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={entry.configured ? "success" : "inactive"}>
            {entry.configured ? "Configurada" : "Não configurada"}
          </Badge>
          <TechnicalPairBadge technicalPair={entry.technicalPair} />
        </div>
      </div>

      {/*
        Honestidade sobre o que a integração faz de verdade (doc 14 §1.2 princípio 5). O gate do
        Pre-Sales destrava telas mas NÃO sincroniza nada — a integração em si é pendência declarada
        no §4.3 item 1. Dizer isso aqui evita o administrador concluir que habilitar importa
        produtos.
      */}
      {entry.unavailableReason ? (
        <p className="rounded-lg border border-warning/50 bg-warning/5 p-3 font-sans type-aux text-text-soft">
          {entry.unavailableReason}
        </p>
      ) : null}

      {hasFields
        ? (entry.fields ?? []).map((field) =>
            field.type === "sim_nao" ? (
              <label key={field.key} className="flex items-start gap-2.5">
                <Checkbox
                  id={`integration-${entry.key}-${field.key}`}
                  checked={values[field.key] === "true"}
                  disabled={!canConfigure}
                  onChange={(event) =>
                    setValues((current) => ({
                      ...current,
                      [field.key]: event.target.checked ? "true" : "",
                    }))
                  }
                />
                <span className="font-sans type-aux text-text">{field.label}</span>
              </label>
            ) : field.type === "escolha" ? (
              <Field
                key={field.key}
                label={field.label}
                htmlFor={`integration-${entry.key}-${field.key}`}
                help={field.help}
              >
                <Select
                  id={`integration-${entry.key}-${field.key}`}
                  disabled={!canConfigure}
                  value={values[field.key] || "nenhuma"}
                  onValueChange={(v) =>
                    setValues((current) => ({ ...current, [field.key]: v === "nenhuma" ? "" : v }))
                  }
                  options={[
                    { value: "nenhuma", label: "Ainda comparando as duas" },
                    ...(field.options ?? []),
                  ]}
                />
              </Field>
            ) : (
              <label key={field.key} className="flex flex-col gap-1.5">
                <span className="type-eyebrow text-text">
                  {field.label}
                  {field.required ? <span className="text-danger"> *</span> : null}
                </span>
                <Input
                  id={`integration-${entry.key}-${field.key}`}
                  type={field.secret ? "password" : "text"}
                  placeholder={field.placeholder}
                  value={values[field.key] ?? ""}
                  disabled={!canConfigure}
                  onChange={(event) =>
                    setValues((current) => ({ ...current, [field.key]: event.target.value }))
                  }
                  className="disabled:opacity-60"
                />
                {field.help ? (
                  <span className="font-sans type-aux text-text-muted">{field.help}</span>
                ) : null}
              </label>
            ),
          )
        : null}

      {/*
        Integração de armazenamento genérico sem campo nenhum (o gate do Pre-Sales) precisa de um
        controle explícito de liga/desliga — é ele que destrava o menu. Para as de coluna de
        organização, "configurada" é ter o dado, então um toggle separado seria um segundo estado
        para a mesma coisa.
      */}
      {entry.storage === "generic" ? (
        <label className="flex items-start gap-2.5">
          <Checkbox
            id={`integration-${entry.key}-enabled`}
            checked={enabled}
            disabled={!canConfigure}
            onChange={(event) => setEnabled(event.target.checked)}
          />
          <span className="font-sans type-aux text-text">
            {entry.unlocks === "proposals"
              ? "Habilitar (libera o item de menu Propostas)"
              : "Habilitar esta integração"}
          </span>
        </label>
      ) : null}

      {error ? <InlineError message={error} /> : null}
      {saved && !error ? <p className="font-sans type-aux text-success">Salvo.</p> : null}

      {canConfigure ? (
        <Button
          variant="primary"
          className="h-8 self-start px-3 type-aux"
          disabled={saving}
          onClick={() => void handleSave()}
        >
          {saving ? "Salvando…" : "Salvar"}
        </Button>
      ) : (
        <p className="font-sans type-aux text-text-muted">
          Só o Administrador da Organização pode alterar integrações.
        </p>
      )}
    </div>
  );
}
