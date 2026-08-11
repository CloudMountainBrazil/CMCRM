import { useEffect, useState } from "react";
import { Button, SkeletonStack } from "design-system";
import { ApiError } from "../../api/client.js";
import { getMyOrganization, updateApprovalSettings } from "../../api/organizations.js";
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
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getMyOrganization()
      .then((organization) => {
        if (!cancelled) setThresholdInput(organization.discountApprovalThresholdPercent);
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
      const updated = await updateApprovalSettings({ discountApprovalThresholdPercent: parsed });
      setThresholdInput(updated.discountApprovalThresholdPercent);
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
      description="Limite real de desconto sem escalonamento — acima disto, o envio de uma proposta exige aprovação real (fila de Aprovações)."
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
    </AdminLayout>
  );
}
