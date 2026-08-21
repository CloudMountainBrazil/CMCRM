import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { InlineError } from "../../shared/InlineError.js";
import { useEffect, useState } from "react";
import { Badge, Button, Checkbox } from "design-system";
import { ApiError } from "../../api/client.js";
import {
  configureIntegration,
  getIntegrationCatalog,
  type IntegrationStatusDto,
} from "../../api/integrations.js";
import { updateWhatsappConfig } from "../../api/organizations.js";

/**
 * Fase 3 do plano de produção (doc 14 §2, escopos 2/3/4 — decisões D04, D10, D21) — a aba
 * **"Outras integrações"**, dirigida pelo catálogo.
 *
 * Esta tela não conhece nenhuma integração pelo nome. Ela lê `GET /integrations/catalog`, filtra a
 * aba `outras` e renderiza os campos que cada entrada declara — que é o ponto de D04 ("nova
 * integração é uma entrada, não uma tela"). Adicionar Read.ai ou a credencial Econodata por
 * organização não passa por aqui.
 *
 * A exceção deliberada é **para onde o formulário grava**: o WhatsApp mora em colunas de
 * `organizations` (o webhook precisa resolver o tenant por `phone_number_id` antes de existir
 * contexto de organização, então o dado não pode viver atrás de RLS), e por isso usa o endpoint
 * dono daquelas colunas. As de armazenamento genérico usam o endpoint do catálogo. A escolha é
 * feita por `storage`, não por um `if (key === "whatsapp")`.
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
    return <p className="font-sans text-xs text-text-muted">Carregando integrações…</p>;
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
        /**
         * Fase 3 (escopo 3, D10): **este é o chamador que faltava.** O endpoint
         * `PATCH /organizations/me/whatsapp-config` existe desde a Fase 5 e nenhuma UI o chamava,
         * então `whatsappConfigured` nunca virava true pela interface e o item de menu "Mensagens"
         * era inalcançável — recurso construído e trancado por fora.
         */
        await updateWhatsappConfig({
          whatsappPhoneNumberId: values.whatsappPhoneNumberId?.trim() || undefined,
          whatsappBusinessAccountId: values.whatsappBusinessAccountId?.trim() || undefined,
        });
      } else {
        await configureIntegration(entry.key, enabled, values);
      }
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
      className="flex flex-col gap-2.5 rounded-ds border border-border bg-surface p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex max-w-2xl flex-col gap-1">
          <span className="font-sans text-[13px] font-semibold text-text">{entry.name}</span>
          <span className="font-sans text-xs text-text-soft">{entry.description}</span>
        </div>
        <Badge variant={entry.configured ? "success" : "inactive"}>
          {entry.configured ? "Configurada" : "Não configurada"}
        </Badge>
      </div>

      {/*
        Honestidade sobre o que a integração faz de verdade (doc 14 §1.2 princípio 5). O gate do
        Pre-Sales destrava telas mas NÃO sincroniza nada — a integração em si é pendência declarada
        no §4.3 item 1. Dizer isso aqui evita o administrador concluir que habilitar importa
        produtos.
      */}
      {entry.unavailableReason ? (
        <p className="rounded-ds border border-warning/50 bg-warning/5 p-3 font-sans text-[11px] text-text-soft">
          {entry.unavailableReason}
        </p>
      ) : null}

      {hasFields
        ? (entry.fields ?? []).map((field) => (
            <label key={field.key} className="flex flex-col gap-1.5">
              <span className="font-sans text-xs font-medium text-text">
                {field.label}
                {field.required ? <span className="text-danger"> *</span> : null}
              </span>
              <input
                id={`integration-${entry.key}-${field.key}`}
                type={field.secret ? "password" : "text"}
                placeholder={field.placeholder}
                value={values[field.key] ?? ""}
                disabled={!canConfigure}
                onChange={(event) =>
                  setValues((current) => ({ ...current, [field.key]: event.target.value }))
                }
                className="h-9 rounded-ds border border-border bg-surface px-3 font-sans text-sm text-text disabled:opacity-60"
              />
              {field.help ? (
                <span className="font-sans text-[11px] text-text-muted">{field.help}</span>
              ) : null}
            </label>
          ))
        : null}

      {/*
        Integração de armazenamento genérico sem campo nenhum (o gate do Pre-Sales) precisa de um
        controle explícito de liga/desliga — é ele que destrava os menus. Para as de coluna de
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
          <span className="font-sans text-xs text-text">
            {entry.unlocks === "products_proposals"
              ? "Habilitar (libera os itens de menu Produtos e Propostas)"
              : "Habilitar esta integração"}
          </span>
        </label>
      ) : null}

      {error ? <InlineError message={error} /> : null}
      {saved && !error ? <p className="font-sans text-[12px] text-success">Salvo.</p> : null}

      {canConfigure ? (
        <Button
          variant="primary"
          className="h-8 self-start px-3 text-xs"
          disabled={saving}
          onClick={() => void handleSave()}
        >
          {saving ? "Salvando…" : "Salvar"}
        </Button>
      ) : (
        <p className="font-sans text-[11px] text-text-muted">
          Só o Administrador da Organização pode alterar integrações.
        </p>
      )}
    </div>
  );
}
