/**
 * Recusa a subida da API quando `ORGANIZATIONS_BOOTSTRAP_ALLOW_MULTIPLE=true` convive com
 * `NODE_ENV=production`.
 *
 * Entrada: o mapa de configuração (`.env` mesclado com `process.env`, que o `ConfigModule` entrega
 * ao `validate`). Saída: o mesmo mapa, intacto, ou uma exceção que derruba o processo na partida.
 *
 * Por quê: `POST /organizations/bootstrap` é a única rota sem guard de sessão. O single-shot (409
 * a partir da segunda organização, `organizations.service.ts`) é a única barreira contra um
 * anônimo criar organizações sem limite; a flag desliga essa barreira e só existe para a suíte
 * e2e em desenvolvimento. Até aqui a proteção era convenção (`check-release-env.sh`, doc 11);
 * agora o processo não sobe com a combinação.
 *
 * Só o valor `true` (a mesma comparação do serviço) conta como ligado. Ausente, `false` ou
 * qualquer outro valor mantêm o single-shot e sobem normalmente.
 */
export function assertBootstrapFlagSafe<T extends Record<string, unknown>>(config: T): T {
  const ligada = config.ORGANIZATIONS_BOOTSTRAP_ALLOW_MULTIPLE === "true";
  const producao = config.NODE_ENV === "production";
  if (ligada && producao) {
    throw new Error(
      "ORGANIZATIONS_BOOTSTRAP_ALLOW_MULTIPLE=true é proibida com NODE_ENV=production: ela desliga o " +
        "single-shot de POST /organizations/bootstrap (rota sem sessão) e deixa qualquer anônimo criar " +
        "organizações sem limite. Remova a linha do api.env/.env da instalação.",
    );
  }
  return config;
}
