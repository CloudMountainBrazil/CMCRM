import { disconnectCustomEmailPersonalConnection, getCustomEmailPersonalConnection, saveCustomEmailPersonalConnection } from "../../api/integrations.js";
import { CustomEmailConnectionCard } from "../integrations/CustomEmailConnectionCard.js";

/**
 * Fase 12 (doc 12): primeira tela pessoal do CMCRM — antes desta fase o menu do usuário só
 * tinha "Ajuda"/"Sair" (achado registrado desde a Fase 0 deste plano), nenhuma superfície de
 * configuração por usuário existia. Escopo desta versão: só a conexão de e-mail pessoal
 * (IMAP/SMTP) — decisão do proprietário do produto ao abrir esta fase (suportar conexão da
 * organização E pessoal, coexistindo). Reaproveita o MESMO card/diálogo de
 * `AdminIntegrationsPage.tsx` (escopo organização) — só troca as 3 funções injetadas para as
 * variantes `/me` do backend (sempre a própria conexão do usuário autenticado, nunca um
 * `userId` escolhido pelo chamador).
 */
export function MyAccountPage() {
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
      </div>
    </div>
  );
}
