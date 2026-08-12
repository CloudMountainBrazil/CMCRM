import { useEffect, useState } from "react";
import { Button, SkeletonStack } from "design-system";
import { ApiError } from "../../api/client.js";
import {
  listApprovalTiers,
  updateApprovalSettings,
  type ApprovalTierDto,
} from "../../api/organizations.js";
import { AdminLayout } from "./AdminLayout.js";

/**
 * `/app/admin/commercial-rules` (Fase 9, doc 10 §3/§6, decisão nova desta fase): diferente de
 * `AdminOrganizationPage` ("Dados e branding", somente leitura, gerenciado pelo CMSaaS, doc 10
 * §2 item 7), o limite de desconto sem escalonamento é uma regra de negócio do próprio CMCRM
 * — sem regra pronta no Spike 5 nem número específico no doc 07 §2.19, editável de verdade
 * aqui, só pelo Administrador da Organização (`OrgAdminGuard` no backend).
 */
export function AdminCommercialRulesPage() {
  const [thresholdInput, setThresholdInput] = useState("");
  const [tiers, setTiers] = useState<ApprovalTierDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let cancelled = false;
    /**
     * Fase 3 (doc 14 §2, escopo 5): o teto de auto-aprovação deixou de vir em
     * `GET /organizations/me` e passou a ser o `maxPercent` da faixa automática de
     * `GET /approval-tiers` — as alçadas viraram faixas com aprovador e prazo por nível.
     * A tela lê a escada inteira (para exibi-la) e mantém o campo de edição rápida do teto.
     */
    listApprovalTiers()
      .then((loaded) => {
        if (cancelled) return;
        setTiers(loaded);
        const auto = loaded.find((tier) => tier.autoApprove);
        setThresholdInput(auto ? String(auto.maxPercent) : "0");
      })
      .catch((err) => {
        if (!cancelled)
          setError(
            err instanceof ApiError
              ? err.message
              : "Não foi possível carregar as regras comerciais.",
          );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleSave() {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const parsed = Number(thresholdInput.replace(",", "."));
      await updateApprovalSettings({ discountApprovalThresholdPercent: parsed });
      // Relê as faixas: mover o teto de auto-aprovação empurra o piso da faixa seguinte no
      // backend, então a escada exibida tem de refletir as duas mudanças, não só a digitada.
      const reloaded = await listApprovalTiers();
      setTiers(reloaded);
      const auto = reloaded.find((tier) => tier.autoApprove);
      setThresholdInput(auto ? String(auto.maxPercent) : "0");
      setSaved(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível salvar.");
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <AdminLayout active="comercial" title="Regras comerciais">
        <SkeletonStack />
      </AdminLayout>
    );
  }

  return (
    <AdminLayout
      active="comercial"
      title="Regras comerciais"
      description="Alçadas de aprovação de desconto por faixa: até onde vale a aprovação automática, quem decide acima disso e em quanto tempo."
    >
      <div className="flex max-w-sm flex-col gap-3 rounded-ds border border-border bg-surface p-4">
        <label className="flex flex-col gap-1.5">
          <span className="font-sans text-xs font-medium text-text">
            Limite de desconto sem aprovação (%)
          </span>
          <input
            id="discount-approval-threshold"
            type="text"
            inputMode="decimal"
            value={thresholdInput}
            onChange={(event) => setThresholdInput(event.target.value)}
            className="h-9 rounded-ds border border-border bg-surface px-3 font-sans text-sm text-text"
          />
        </label>
        {error ? <p className="font-sans text-[12px] text-danger">{error}</p> : null}
        {saved ? <p className="font-sans text-[12px] text-success">Salvo.</p> : null}
        <Button
          variant="primary"
          className="self-start"
          disabled={saving}
          onClick={() => void handleSave()}
        >
          {saving ? "Salvando…" : "Salvar"}
        </Button>
      </div>

      {/*
        Fase 3 (doc 14 §2, escopo 5): a escada completa, visível. Antes desta fase existia um
        único percentual, e o efeito colateral era a pendência §4.3 item 5 — um item só entrava
        na fila por exceder o teto e aprovar acima do teto era proibido, então a fila só permitia
        REJEITAR. Mostrar quem decide em cada faixa é o que torna a correção verificável na tela,
        não só no banco.
      */}
      <div className="mt-4 flex max-w-2xl flex-col gap-2 rounded-ds border border-border bg-surface p-4">
        <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
          Escada de alçadas
        </h4>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[32rem] border-collapse font-sans text-xs">
            <thead>
              <tr className="text-left text-text-muted">
                <th className="py-1.5 pr-3 font-medium">Faixa</th>
                <th className="py-1.5 pr-3 font-medium">Desconto</th>
                <th className="py-1.5 pr-3 font-medium">Quem decide</th>
                <th className="py-1.5 font-medium">Prazo</th>
              </tr>
            </thead>
            <tbody>
              {tiers.map((tier) => (
                <tr key={tier.level} className="border-t border-border text-text">
                  <td className="py-1.5 pr-3">{tier.level}</td>
                  <td className="py-1.5 pr-3 font-mono">
                    {tier.minPercent}% – {tier.maxPercent}%
                  </td>
                  <td className="py-1.5 pr-3">
                    {tier.autoApprove ? (
                      <span className="text-text-soft">aprovação automática</span>
                    ) : (
                      <span className="font-mono text-[11px]">{tier.requiredCapability}</span>
                    )}
                  </td>
                  <td className="py-1.5">
                    {tier.deadlineHours === null ? (
                      <span className="text-text-muted">—</span>
                    ) : (
                      `${tier.deadlineHours}h`
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="font-sans text-[11px] text-text-muted">
          Desconto acima de{" "}
          <span className="font-mono">
            {tiers.length > 0 ? `${Math.max(...tiers.map((tier) => tier.maxPercent))}%` : "—"}
          </span>{" "}
          não é coberto por nenhuma alçada: o envio da proposta é recusado, em vez de criar uma fila
          que ninguém poderia aprovar.
        </p>
      </div>
    </AdminLayout>
  );
}
