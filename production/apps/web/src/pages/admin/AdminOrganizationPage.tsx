import { useEffect, useState } from "react";
import { SkeletonStack } from "design-system";
import { getMyOrganization, type OrganizationDto } from "../../api/organizations.js";
import { AdminLayout } from "./AdminLayout.js";

/**
 * `/app/admin/organization` — evolução de `AdminOrganizationPage.tsx` do protótipo
 * (Gate D, Fase 11): lá já era somente leitura ("Gerenciado pelo CMSaaS"), decisão
 * reaproveitada aqui tal qual (doc 10 §2 item 7) — dado real vindo de `GET
 * /organizations/me`, sem formulário de edição.
 */
export function AdminOrganizationPage() {
  const [organization, setOrganization] = useState<OrganizationDto | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    getMyOrganization()
      .then((data) => {
        if (!cancelled) setOrganization(data);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (loading) {
    return (
      <AdminLayout active="organizacao" title="Dados e branding">
        <SkeletonStack />
      </AdminLayout>
    );
  }

  return (
    <AdminLayout active="organizacao" title="Dados e branding" description="Gerenciado pelo CMSaaS — dados reais, somente leitura nesta tela.">
      <div className="max-w-lg rounded-ds border border-border bg-surface p-4">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 font-sans text-xs">
          <dt className="text-text-muted">Nome de exibição</dt>
          <dd className="text-text">{organization?.name ?? "—"}</dd>
          <dt className="text-text-muted">Razão social</dt>
          <dd className="text-text">{organization?.legal_name ?? "—"}</dd>
          <dt className="text-text-muted">CNPJ</dt>
          <dd className="text-text">{organization?.tax_id ?? "—"}</dd>
          <dt className="text-text-muted">País</dt>
          <dd className="text-text">{organization?.country ?? "—"}</dd>
          <dt className="text-text-muted">Fuso horário</dt>
          <dd className="text-text">{organization?.timezone ?? "—"}</dd>
          <dt className="text-text-muted">Moeda</dt>
          <dd className="text-text">{organization?.currency ?? "—"}</dd>
        </dl>
      </div>
    </AdminLayout>
  );
}
