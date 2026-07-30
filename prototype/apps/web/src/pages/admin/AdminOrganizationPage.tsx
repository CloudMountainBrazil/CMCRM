import { Badge, Button, SkeletonStack } from "design-system";
import { useToast } from "../../shell/ToastContext";
import { AdminLayout } from "./AdminLayout";
import { formatDateBR } from "./format";
import { useAdminData } from "./useAdminData";

function ReadOnlyField({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1">
      <label className="font-sans text-[11px] font-medium text-text-muted">{label}</label>
      <div className="rounded-ds border border-border bg-neutral-50 px-3 py-2 font-sans text-xs text-text-soft">{value}</div>
    </div>
  );
}

function InfoRow({ name, value }: { name: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-2 border-b border-border py-2 font-sans text-xs last:border-b-0">
      <span className="text-text-muted">{name}</span>
      <span className="font-medium text-text">{value}</span>
    </div>
  );
}

/**
 * Organização (Fase 11, `/app/admin/organization`, doc 07 §2.17): "Dados e
 * branding" e "Assinatura e contrato" são somente leitura, dado vindo do
 * CMSaaS (mesmo padrão do PreSales) — sem formulário de edição, decisão já
 * fechada. "Editar no CMSaaS"/"Ver detalhes no CMSaaS" abrem um toast
 * honesto (não há CMSaaS real para linkar dentro deste protótipo), mesmo
 * padrão usado em Fase 8 para links cross-project ("Abrir Diagnostics
 * Center completo"). "Diagnóstico" não ganhou rota própria: doc 07 §2.17
 * já fechou que não há tela dedicada — fica fora do escopo desta fase, sem
 * rota no doc 05 §5 que a exija.
 */
export function AdminOrganizationPage() {
  const data = useAdminData();
  const { showToast } = useToast();

  if (data.loading || !data.organization || !data.subscription) {
    return (
      <AdminLayout active="organizacao" title="Dados e branding">
        <SkeletonStack />
      </AdminLayout>
    );
  }

  const { organization, subscription } = data;

  return (
    <AdminLayout
      active="organizacao"
      title="Dados e branding"
      description="Gerenciado pelo CMSaaS — mesmo padrão do PreSales."
      actions={<Badge variant="inactive">Somente leitura</Badge>}
    >
      <div className="flex flex-col gap-3 rounded-ds border border-border bg-surface p-4">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <ReadOnlyField label="Nome de exibição" value={organization.displayName} />
          <ReadOnlyField label="Identificação fiscal" value={organization.taxId ?? "—"} />
          <ReadOnlyField label="País" value={organization.country} />
          <ReadOnlyField label="Fuso horário" value={organization.timezone} />
          <ReadOnlyField label="Moeda padrão" value={`${organization.currency} — Real`} />
          <ReadOnlyField label="Idioma" value="Português (Brasil)" />
        </div>
        <div className="flex justify-end">
          <Button variant="secondary" onClick={() => showToast("Gerenciado pelo CMSaaS — abra o CMSaaS para editar.")}>
            Editar no CMSaaS
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-2 rounded-ds border border-border bg-surface p-4">
        <h4 className="flex items-center gap-1.5 font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
          Assinatura e contrato
          <Badge variant="inactive">CMSaaS</Badge>
        </h4>
        <InfoRow name="Plano" value={subscription.plan} />
        <InfoRow name="Renovação do contrato" value={formatDateBR(subscription.renewalDate)} />
        <InfoRow name="Usuários contratados" value={`${subscription.seatsUsed} de ${subscription.seatsLimit} em uso`} />
        <div className="flex justify-end pt-1">
          <Button variant="secondary" onClick={() => showToast("Gerenciado pelo CMSaaS — abra o CMSaaS para ver detalhes completos.")}>
            Ver detalhes no CMSaaS
          </Button>
        </div>
      </div>
    </AdminLayout>
  );
}
