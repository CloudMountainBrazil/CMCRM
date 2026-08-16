import { useState } from "react";
import { Button, Input } from "design-system";
import {
  clearCalendarCallbackFlags,
  connectPersonalCalendar,
  disconnectPersonalCalendar,
  getPersonalCalendarConnection,
  readCalendarCallbackFlags,
} from "../../api/calendar-connections.js";
import { ApiError } from "../../api/client.js";
import {
  disconnectCustomEmailPersonalConnection,
  getCustomEmailPersonalConnection,
  saveCustomEmailPersonalConnection,
} from "../../api/integrations.js";
import { updateMyProfile } from "../../api/users-teams.js";
import { useShellData } from "../../shell/useSession.js";
import { CustomEmailConnectionCard } from "../integrations/CustomEmailConnectionCard.js";
import { GoogleCalendarConnectionCard } from "../integrations/GoogleCalendarConnectionCard.js";

/**
 * Fase 12 (doc 12): primeira tela pessoal do CMCRM — antes desta fase o menu do usuário só
 * tinha "Ajuda"/"Sair" (achado registrado desde a Fase 0 deste plano), nenhuma superfície de
 * configuração por usuário existia. Escopo desta versão: só a conexão de e-mail pessoal
 * (IMAP/SMTP) — decisão do proprietário do produto ao abrir esta fase (suportar conexão da
 * organização E pessoal, coexistindo). Reaproveita o MESMO card/diálogo de
 * `AdminIntegrationsPage.tsx` (escopo organização) — só troca as 3 funções injetadas para as
 * variantes `/me` do backend (sempre a própria conexão do usuário autenticado, nunca um
 * `userId` escolhido pelo chamador).
 *
 * Fase 11.2 (doc 12): "Google Calendar" standalone pessoal (Fase 11.1) — mesmo padrão dual já
 * usado para e-mail, gap real registrado ao fechar a Fase 11.2 (endpoint existia, nenhuma tela
 * chamava) e fechado nesta mesma sessão.
 */
export function MyAccountPage() {
  const { user, loading: sessionLoading } = useShellData();
  /**
   * Fase 2.5 (doc 18 §2.5 item 2): migrado de `useEffect(() => {...}, [])` para inicializador
   * lazy de `useState` — lê/limpa a flag de callback do OAuth uma única vez no mount, nunca
   * mais depois (mesmo padrão já usado em `CommunicationsQueueView.tsx` para `?communicationId=`).
   * `setCalendarBanner` não é usado em mais nenhum lugar do arquivo, então não precisa de setter.
   */
  const [calendarBanner] = useState<{ tone: "success" | "danger"; text: string } | null>(() => {
    const flags = readCalendarCallbackFlags();
    if (!flags) return null;
    clearCalendarCallbackFlags();
    return {
      tone: flags.status === "conectado" ? "success" : "danger",
      text:
        flags.status === "conectado"
          ? "Google Calendar conectado."
          : (flags.message ?? "Falha ao conectar o Google Calendar."),
    };
  });

  const [phone, setPhone] = useState("");
  const [jobTitle, setJobTitle] = useState("");
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileFeedback, setProfileFeedback] = useState<string | null>(null);

  /**
   * Fase 2.5 (doc 18 §2.5 item 2): migrado de `useEffect` para ajuste de estado DURANTE o
   * render (mesmo padrão de `AccountIntelligencePanel.tsx`) — `user` chega assíncrono de
   * `useShellData()`; quando a referência muda de verdade, os campos editáveis são
   * inicializados a partir dele (sem sobrescrever o que o usuário já digitou depois).
   */
  const [prevUser, setPrevUser] = useState(user);
  if (user !== prevUser) {
    setPrevUser(user);
    if (user) {
      setPhone(user.phone ?? "");
      setJobTitle(user.jobTitle ?? "");
    }
  }

  async function handleSaveProfile() {
    setProfileSaving(true);
    setProfileFeedback(null);
    try {
      await updateMyProfile({ phone, jobTitle });
      setProfileFeedback("Perfil salvo.");
    } catch (err) {
      setProfileFeedback(
        err instanceof ApiError ? err.message : "Não foi possível salvar o perfil.",
      );
    } finally {
      setProfileSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-3.5 px-6 py-8">
      <div>
        <h1 className="text-xl font-semibold text-text">Minha conta</h1>
        <p className="mt-0.5 font-sans text-[13px] text-text-soft">
          Configurações pessoais do seu usuário.
        </p>
      </div>

      <div className="flex flex-col gap-3 rounded-ds border border-border bg-surface p-4">
        <h4 className="font-sans text-[11px] font-semibold uppercase tracking-wide text-text-muted">
          Perfil
        </h4>
        <p className="font-sans text-[12px] text-text-soft">
          Telefone e cargo entram automaticamente na sua assinatura de e-mail (quando a organização
          tiver um modelo configurado em Administração).
        </p>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className="flex flex-col gap-1">
            <label className="font-sans text-[11px] font-medium text-text-muted">Nome</label>
            <div className="rounded-ds border border-border bg-neutral-50 px-3 py-2 font-sans text-xs text-text-soft">
              {sessionLoading ? "…" : (user?.name ?? "—")}
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <label className="font-sans text-[11px] font-medium text-text-muted">E-mail</label>
            <div className="rounded-ds border border-border bg-neutral-50 px-3 py-2 font-sans text-xs text-text-soft">
              {sessionLoading ? "…" : (user?.email ?? "—")}
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <label className="font-sans text-[11px] font-medium text-text-muted">Telefone</label>
            <Input
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              placeholder="(11) 98765-4321"
              data-testid="my-account-phone"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label className="font-sans text-[11px] font-medium text-text-muted">Cargo</label>
            <Input
              value={jobTitle}
              onChange={(event) => setJobTitle(event.target.value)}
              placeholder="Gerente Comercial"
              data-testid="my-account-job-title"
            />
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="primary"
            disabled={profileSaving || sessionLoading}
            onClick={() => void handleSaveProfile()}
            data-testid="save-my-profile"
          >
            {profileSaving ? "Salvando…" : "Salvar"}
          </Button>
          {profileFeedback ? (
            <span className="font-sans text-[12px] text-text-soft">{profileFeedback}</span>
          ) : null}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <CustomEmailConnectionCard
          title="Meu e-mail (IMAP/SMTP)"
          description="Conexão pessoal — usada para enviar e receber e-mail com a sua própria caixa, independente da conexão da organização"
          getConnection={getCustomEmailPersonalConnection}
          saveConnection={saveCustomEmailPersonalConnection}
          disconnectConnection={disconnectCustomEmailPersonalConnection}
        />
        <GoogleCalendarConnectionCard
          title="Meu Google Calendar"
          description="Conexão pessoal — para quem não usa a conta Google Workspace da organização"
          getConnection={getPersonalCalendarConnection}
          connect={connectPersonalCalendar}
          disconnect={disconnectPersonalCalendar}
          banner={calendarBanner}
        />
      </div>
    </div>
  );
}
