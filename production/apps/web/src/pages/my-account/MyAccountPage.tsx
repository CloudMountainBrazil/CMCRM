import { useEffect, useState } from "react";
import { clearCalendarCallbackFlags, connectPersonalCalendar, disconnectPersonalCalendar, getPersonalCalendarConnection, readCalendarCallbackFlags } from "../../api/calendar-connections.js";
import { disconnectCustomEmailPersonalConnection, getCustomEmailPersonalConnection, saveCustomEmailPersonalConnection } from "../../api/integrations.js";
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
  const [calendarBanner, setCalendarBanner] = useState<{ tone: "success" | "danger"; text: string } | null>(null);

  useEffect(() => {
    const flags = readCalendarCallbackFlags();
    if (!flags) return;
    setCalendarBanner({
      tone: flags.status === "conectado" ? "success" : "danger",
      text: flags.status === "conectado" ? "Google Calendar conectado." : (flags.message ?? "Falha ao conectar o Google Calendar."),
    });
    clearCalendarCallbackFlags();
  }, []);

  return (
    <div className="flex flex-col gap-3.5 px-6 py-8">
      <div>
        <h1 className="text-xl font-semibold text-text">Minha conta</h1>
        <p className="mt-0.5 font-sans text-[13px] text-text-soft">Configurações pessoais do seu usuário.</p>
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
