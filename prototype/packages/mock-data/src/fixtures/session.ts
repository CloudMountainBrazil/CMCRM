import type { AIAvailability, Session, SyncStatus } from "../types";

// Sessão padrão do cenário "operacao-saudavel": Álvaro Sakae, perspectiva de
// executivo. Cenários 7/8/9 (doc 05 §7) trocam este objeto para simular
// outras perspectivas de usuário — afeta dados retornados e, nas fases
// seguintes, navegação/permissões (decisão estrutural 6 do doc 08).
export const session: Session = {
  currentUserId: "user-alvaro",
  role: "executivo",
  permissions: { canEdit: true, canApprove: false, canManageTeam: false, dataScope: "propria" },
};

export const syncStatus: SyncStatus = { inProgress: false };

export const aiAvailability: AIAvailability = { available: true };
