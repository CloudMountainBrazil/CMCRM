import { useEffect, useState } from "react";
import { listUsers, type UserDto } from "../api/users-teams.js";

/**
 * ES1 — carrega os usuários que podem ser dono (`listUsers()` devolve só os ativos) para o
 * `OwnerSelect`. `enabled` adia a busca (diálogo fechado não consulta). Falha vira `erro`, nunca
 * lista vazia em silêncio: um seletor sem opções por erro de rede pareceria "ninguém pode ser dono".
 */
export function useOwnerUsers(enabled = true): {
  users: UserDto[];
  loading: boolean;
  erro: string | null;
} {
  const [users, setUsers] = useState<UserDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- estado de carregamento do próprio fetch do efeito.
    setLoading(true);
    setErro(null);
    listUsers()
      .then((data) => {
        if (!cancelled) setUsers(data);
      })
      .catch(() => {
        if (!cancelled) setErro("Não foi possível carregar os usuários.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  return { users, loading, erro };
}
