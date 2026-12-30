import { useState } from "react";
import { usePageChrome } from "../../shell/PageChromeContext.js";
import { Button, Input, PAGE_FRAME, SectionCard } from "./ui.js";
import {
  clearCalendarCallbackFlags,
  connectPersonalCalendar,
  disconnectPersonalCalendar,
  getPersonalCalendarConnection,
  readCalendarCallbackFlags,
} from "../../api/calendar-connections.js";
import { ApiError } from "../../api/client.js";
import { updateMyProfile } from "../../api/users-teams.js";
import { useShellData } from "../../shell/useSession.js";
import { GoogleCalendarConnectionCard } from "../integrations/GoogleCalendarConnectionCard.js";

/**
 * A tela pessoal do CMCRM: perfil (assinatura) e a agenda própria. A conexão de e-mail pessoal
 * saiu em 30/12/2026 (R1-02): o CMCRM não lê nem escreve e-mail em nome de ninguém.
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
          : (flags.message ?? "Não foi possível conectar o Google Calendar."),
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

  usePageChrome({ subtitle: "Configurações pessoais do seu usuário." });

  return (
    <div className={PAGE_FRAME}>
      <SectionCard
        title="Perfil"
        headingLevel={2}
        description="Telefone e cargo entram automaticamente na sua assinatura de e-mail (quando a organização tiver um modelo configurado em Administração)."
        bodyClassName="flex flex-col gap-3"
      >
        <div className="formulario grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className="flex flex-col gap-1">
            <label className="type-eyebrow text-text-muted">Nome</label>
            <div className="rounded-lg border border-border bg-neutral-50 px-3 py-2 font-sans type-aux text-text-soft">
              {sessionLoading ? "…" : (user?.name ?? "—")}
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <label className="type-eyebrow text-text-muted">E-mail</label>
            <div className="rounded-lg border border-border bg-neutral-50 px-3 py-2 font-sans type-aux text-text-soft">
              {sessionLoading ? "…" : (user?.email ?? "—")}
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <label className="type-eyebrow text-text-muted">Telefone</label>
            <Input
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              placeholder="(11) 98765-4321"
              data-testid="my-account-phone"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label className="type-eyebrow text-text-muted">Cargo</label>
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
            <span className="font-sans type-aux text-text-soft">{profileFeedback}</span>
          ) : null}
        </div>
      </SectionCard>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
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
