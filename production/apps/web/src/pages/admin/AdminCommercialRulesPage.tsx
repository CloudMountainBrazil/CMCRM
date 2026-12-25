import { EditarAlcadasDialog } from "./EditarAlcadasDialog.js";
import { FalhaDeCarga } from "./FalhaDeCarga.js";
import { mensagemDeCarregamento } from "../../shared/mensagens.js";
import { InlineError } from "../../shared/InlineError.js";
import { useEffect, useState } from "react";
import { Button, Checkbox, Field, SectionCard, SkeletonStack } from "./ui.js";
import { ApiError } from "../../api/client.js";
import {
  getMyOrganization,
  listApprovalTiers,
  updateApprovalSettings,
  type ApprovalTierDto,
} from "../../api/organizations.js";
import { AdminLayout } from "./AdminLayout.js";
import { temCapacidade, useShellData } from "../../shell/useSession.js";
import { InputNumero } from "../../shared/Formulario.js";
import { escreverNumero, lerNumero } from "../../shared/numero.js";

const MOTIVO_SOMENTE_ORG_ADMIN = "Apenas o Administrador da Organização pode fazer isso";

/**
 * `/app/admin/commercial-rules` (Fase 9, doc 10 §3/§6, decisão nova desta fase): diferente de
 * `AdminOrganizationPage` ("Dados e branding", somente leitura, gerenciado pelo CMSaaS, doc 10
 * §2 item 7), o limite de desconto sem escalonamento é uma regra de negócio do próprio CMCRM
 * — sem regra pronta no Spike 5 nem número específico no doc 07 §2.19, editável de verdade
 * aqui, só pelo Administrador da Organização (`OrgAdminGuard` no backend).
 *
 * Fase 8 (doc 14 §8.2, D30) — duas mudanças: (1) o interruptor de "aprovação acima do teto é
 * permitida" (migration 0063), lido de `GET /organizations/me`; (2) a coluna "Quem decide" para
 * de mostrar a capacidade crua (`approvals.decide`/`approvals.decide.exception`) — quem decide
 * de verdade agora é sempre o gestor real do vendedor (`teams.manager_user_id`), não mais
 * "qualquer um com esta capacidade". A capacidade continua sendo exigida DO gestor, mas dizer
 * só a capacidade sugeriria que qualquer detentor dela decide, o que deixou de ser verdade.
 */
export function AdminCommercialRulesPage() {
  // U-CRMA-18 resto (QA F2, 08/11/2026): `PATCH /organizations/me/approval-settings` já é
  // só-`org_admin` no servidor (`OrgAdminGuard`) — até aqui o botão ficava ativo para
  // qualquer um que abrisse a tela, que só descobria a recusa depois de editar os campos.
  const { user } = useShellData();
  const podeAdministrar = user?.role === "org_admin";
  // CMCRM-018 + F4-008 (QA F4, 10/11/2026): o Visualizador (único perfil de sistema sem
  // `business.write`) lia esta tela de configuração inteira por URL, enquanto Usuários,
  // Saúde e Agentes já negam — mesma fronteira usada em toda ação de escrita comercial,
  // aplicada aqui à tela de configuração em si, não só aos botões dela.
  const podeVer = temCapacidade(user, "business.write");
  const [thresholdInput, setThresholdInput] = useState("");
  const [tiers, setTiers] = useState<ApprovalTierDto[]>([]);
  const [escalationEnabled, setEscalationEnabled] = useState(true);
  // U-CRMB-14 (QA F2, 08/11/2026, CMCRM-033) — D-AUTOAPROVACAO (dono, 08/11/2026): exceção
  // configurável, default `false` (a organização nasce proibindo autoaprovação).
  const [selfDecisionAllowed, setSelfDecisionAllowed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [falhaDeCarga, setFalhaDeCarga] = useState<string | null>(null);
  const [tentativa, setTentativa] = useState(0);
  const [saved, setSaved] = useState(false);
  const [editandoAlcadas, setEditandoAlcadas] = useState(false);

  useEffect(() => {
    // `podeVer` já decide o retorno antecipado no render abaixo, antes de chequar `loading`
    // — não precisa zerar o estado aqui (e fazê-lo causaria render em cascata).
    if (!podeVer) return;
    let cancelled = false;
    /**
     * Fase 3 (doc 14 §2, escopo 5): o teto de auto-aprovação deixou de vir em
     * `GET /organizations/me` e passou a ser o `maxPercent` da faixa automática de
     * `GET /approval-tiers` — as alçadas viraram faixas com aprovador e prazo por nível.
     * A tela lê a escada inteira (para exibi-la) e mantém o campo de edição rápida do teto.
     */
    Promise.all([listApprovalTiers(), getMyOrganization()])
      .then(([loadedTiers, org]) => {
        if (cancelled) return;
        setTiers(loadedTiers);
        const auto = loadedTiers.find((tier) => tier.autoApprove);
        setThresholdInput(auto ? escreverNumero(Number(auto.maxPercent)) : "0");
        setEscalationEnabled(org.discountEscalationEnabled);
        setSelfDecisionAllowed(org.discountSelfDecisionAllowed);
      })
      .catch((err) => {
        if (!cancelled) setFalhaDeCarga(mensagemDeCarregamento(err, "as regras comerciais"));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [podeVer, tentativa]);

  async function handleSave() {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const parsed = lerNumero(thresholdInput);
      if (!thresholdInput.trim() || Number.isNaN(parsed)) {
        setError("Informe o limite de desconto em número, de 0 a 100.");
        setSaving(false);
        return;
      }
      const updated = await updateApprovalSettings({
        discountApprovalThresholdPercent: parsed,
        discountEscalationEnabled: escalationEnabled,
        discountSelfDecisionAllowed: selfDecisionAllowed,
      });
      setEscalationEnabled(updated.discountEscalationEnabled);
      setSelfDecisionAllowed(updated.discountSelfDecisionAllowed);
      // Relê as faixas: mover o teto de auto-aprovação empurra o piso da faixa seguinte no
      // backend, então a escada exibida tem de refletir as duas mudanças, não só a digitada.
      const reloaded = await listApprovalTiers();
      setTiers(reloaded);
      const auto = reloaded.find((tier) => tier.autoApprove);
      setThresholdInput(auto ? escreverNumero(Number(auto.maxPercent)) : "0");
      setSaved(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Não foi possível salvar.");
    } finally {
      setSaving(false);
    }
  }

  if (!podeVer) {
    return (
      <AdminLayout active="comercial" title="Regras comerciais" publishTitle>
        <InlineError
          message="Esta área é restrita a quem tem permissão de escrita em dados comerciais."
          variant="banner"
        />
      </AdminLayout>
    );
  }

  if (loading) {
    return (
      <AdminLayout active="comercial" title="Regras comerciais" publishTitle>
        <SkeletonStack />
      </AdminLayout>
    );
  }

  if (falhaDeCarga) {
    return (
      <AdminLayout active="comercial" title="Regras comerciais" publishTitle>
        <FalhaDeCarga
          message={falhaDeCarga}
          onRetry={() => {
            setFalhaDeCarga(null);
            setLoading(true);
            setTentativa((n) => n + 1);
          }}
        />
      </AdminLayout>
    );
  }

  return (
    <AdminLayout
      active="comercial"
      title="Regras comerciais"
      publishTitle
      description="Alçadas de aprovação de desconto por faixa: até onde vale a aprovação automática, quem decide acima disso e em quanto tempo."
    >
      <SectionCard bodyClassName="formulario flex max-w-3xl flex-col gap-3">
        <Field label="Limite de desconto sem aprovação (%)" htmlFor="discount-approval-threshold">
          <InputNumero
            id="discount-approval-threshold"
            value={thresholdInput}
            onChange={(event) => setThresholdInput(event.target.value)}
          />
        </Field>

        {/*
          Fase 8 (doc 14 §8.2, D30, migration 0063): desligado, a fila de aprovação volta a só
          permitir REJEITAR — nenhuma faixa manual pode ser aprovada, nem pelo Administrador da
          Organização. É o mesmo comportamento anterior à Fase 3 (§4.3 item 5), disponível de
          propósito para quem não quer alçada nenhuma acima do teto automático.
        */}
        <label className="flex items-start gap-2.5">
          <Checkbox
            id="discount-escalation-enabled"
            checked={escalationEnabled}
            onChange={(event) => setEscalationEnabled(event.target.checked)}
          />
          <span className="font-sans type-aux text-text">
            Permitir aprovação de desconto acima do teto
            <span className="mt-0.5 block text-text-muted">
              Desligado, a fila de aprovação só permite rejeitar — nenhum desconto acima do limite
              pode ser aprovado, nem pelo Administrador da Organização.
            </span>
          </span>
        </label>

        {/*
          U-CRMB-14 (QA F2, 08/11/2026, CMCRM-033) — D-AUTOAPROVACAO (dono, 08/11/2026): o
          solicitante de uma aprovação de desconto não decide a própria, a não ser que esta
          exceção esteja ligada. Desligada (padrão), o servidor recusa com 409 sem olhar para
          quem decide — ligar aqui não dispensa a justificativa obrigatória na decisão.
        */}
        <label className="flex items-start gap-2.5">
          <Checkbox
            id="discount-self-decision-allowed"
            checked={selfDecisionAllowed}
            onChange={(event) => setSelfDecisionAllowed(event.target.checked)}
          />
          <span className="font-sans type-aux text-text">
            Permitir que quem solicitou a aprovação decida a própria
            <span className="mt-0.5 block text-text-muted">
              Desligado (padrão): quem pediu a aprovação de desconto nunca pode aprová-la ou
              rejeitá-la — o servidor recusa com erro, mesmo para o Administrador da Organização.
              Ligado, a decisão própria passa a ser aceita, mas continua exigindo justificativa.
            </span>
          </span>
        </label>

        {error ? <InlineError message={error} /> : null}
        {saved ? <p className="type-aux text-success">Salvo.</p> : null}
        <Button
          variant="primary"
          className="self-start"
          disabled={saving || !podeAdministrar}
          title={podeAdministrar ? undefined : MOTIVO_SOMENTE_ORG_ADMIN}
          onClick={() => void handleSave()}
        >
          {saving ? "Salvando…" : "Salvar"}
        </Button>
      </SectionCard>

      {/*
        Fase 3 (doc 14 §2, escopo 5): a escada completa, visível. Antes desta fase existia um
        único percentual, e o efeito colateral era a pendência §4.3 item 5 — um item só entrava
        na fila por exceder o teto e aprovar acima do teto era proibido, então a fila só permitia
        REJEITAR. Mostrar quem decide em cada faixa é o que torna a correção verificável na tela,
        não só no banco.
      */}
      <SectionCard
        title="Escada de alçadas"
        headingLevel={3}
        bodyClassName="mt-4 flex max-w-2xl flex-col gap-2"
      >
        <Button
          variant="secondary"
          className="self-start"
          disabled={!podeAdministrar}
          title={podeAdministrar ? undefined : MOTIVO_SOMENTE_ORG_ADMIN}
          onClick={() => setEditandoAlcadas(true)}
        >
          Editar alçadas
        </Button>
        {editandoAlcadas ? (
          <EditarAlcadasDialog
            faixas={tiers}
            onFechar={() => setEditandoAlcadas(false)}
            onSalvo={async () => {
              const lidas = await listApprovalTiers();
              setTiers(lidas);
              const auto = lidas.find((tier) => tier.autoApprove);
              setThresholdInput(auto ? escreverNumero(Number(auto.maxPercent)) : "0");
            }}
          />
        ) : null}
        <div className="min-w-0 overflow-x-auto">
          <table className="w-full min-w-[32rem] border-collapse font-sans text-xs">
            <thead>
              <tr className="text-left text-text-muted">
                <th className="py-1.5 pr-3 type-th text-text-muted">Faixa</th>
                <th className="py-1.5 pr-3 type-th text-text-muted">Desconto</th>
                <th className="py-1.5 pr-3 type-th text-text-muted">Quem decide</th>
                <th className="py-1.5 type-th text-text-muted">Prazo</th>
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
                      <span
                        title={`exige o perfil de acesso com a capacidade "${tier.requiredCapability}"`}
                      >
                        gestor direto do vendedor
                      </span>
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
        <p className="type-aux text-text-muted">
          Desconto acima de{" "}
          <span className="font-mono">
            {tiers.length > 0 ? `${Math.max(...tiers.map((tier) => tier.maxPercent))}%` : "—"}
          </span>{" "}
          não é coberto por nenhuma alçada: o envio da proposta é recusado, em vez de criar uma fila
          que ninguém poderia aprovar.
        </p>
        <p className="type-aux text-text-muted">
          Quem decide uma faixa manual é sempre o gestor direto do vendedor que criou a proposta
          (equipe em Administração &gt; Equipes) — nunca qualquer usuário com a capacidade da faixa.
          Se o gestor direto não tiver a alçada exigida, não há hoje um "gestor do gestor" para
          escalonar (equipes não têm hierarquia recursiva); o Administrador da Organização continua
          podendo decidir qualquer faixa.
        </p>
      </SectionCard>
    </AdminLayout>
  );
}
