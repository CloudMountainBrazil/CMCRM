# Roteiro de publicação do CMCRM (DEV e demo)

## Resumo

1. Vai ao ar a branch `entrega-2312` (junta login, formulários e vertical sobre a `integracao-2212`): DEV sai de `63135bbb` (11 migrações) e a demo sai de `9ceba434` (15 migrações).
2. O produto fica parado enquanto o banco é atualizado e a API sobe, por alguns minutos em cada servidor.
3. A volta troca as imagens pelas anteriores e deixa o banco como ficou. Migração não se desfaz.
4. O DEV vai primeiro. A demo só recebe o que passou no DEV.
5. A `.110` já está no SSD, com espaço: as imagens podem ser construídas nela.
6. Não há passo de backup, por ordem do dono.
7. O que se perde: nenhum dado. Nenhuma migração pendente apaga linha, coluna ou tabela, e o par de chaves da IA direta continua guardado. Saem permissões e funções de apagar trilha e registros do CMIaM, que não voltam (ver "O que se perde").

## Estado medido em 23/12/2026

| | DEV (cmcrm-dev-01) | Demo (cmcrm-demo-01) |
|---|---|---|
| Código no ar | `63135bbb` | `9ceba434` (tag `demo-9ceba434`) |
| Última migração | 0164 | 0160 |
| Migrações a aplicar | 0165 a 0177 | 0161 a 0177 |
| Proxy | Caddy do host (sem contêiner `proxy`) | Caddy do host e `cmcrm-dedicated-proxy` em nginx 1.27.4 |
| Pasta do compose | `/home/sakae/projects/cmcrm/production/infra/dedicated` | `/home/sakae/cmcrm-demo` |
| Arquivos do compose (api, worker, web) | `docker-compose.yml`, `.override.yml`, `.cmiam-dev.yml`, `.dev-web-host.yml` | `docker-compose.install.yml`, `.demo-host.yml` |

Acesso: `agent-cmcrm` por SSH e `sudo -n -u sakae` nos dois.

## Antes de começar

- Esteira verde no SHA exato que vai ao ar. A 0165 e a 0176 têm, cada uma, uma exceção `ban-drop-constraint` numa só instrução, por decisão do dono (23 e 24/12/2026).
- Anote o SHA (8 dígitos) como `NOVO`. Os comandos abaixo usam esse nome.
- A última migração desta versão é a `0177_automation_date_trigger_validar`.

## Migrações, na ordem

| Migração | O que faz | Desfazer |
|---|---|---|
| 0161 | fila de saída do CMPEX e revisões de oportunidade | apaga as tabelas e o que houver nelas |
| 0162 | vínculo oportunidade e projeto | apaga a tabela |
| 0163 | aditivos, colunas `kind` e `origin_opportunity_id` | apaga a tabela e as colunas |
| 0164 | par com o CMPEX e país ISO | apaga a tabela do par |
| 0165 | trilha passa a ocultar dado pessoal; nada se apaga | **não volta**: voltaria a permitir alterar a trilha; dado ocultado não reaparece |
| 0166 | registros do CMIaM sem `DELETE` | **não volta**: devolveria o direito de apagar |
| 0167 | cria a opção de importar decisores, desligada; marca como revogada a IA direta que estiver ativa e **não apaga chave** | apaga a coluna; o estado `revoked` fica |
| 0168 | sem expurgo de trilha por prazo | **não volta**: devolveria o expurgo |
| 0169 | senha provisória de uso único | apaga a coluna |
| 0170 | identidade vinda do CMIaM | apaga as colunas |
| 0171 | leitura do material de emergência na virada | só retira permissão |
| 0172 | valida restrições do CMPEX | nada a desfazer |
| 0173 | marca do mestre desligado no CMIaM | apaga a coluna |
| 0174 | cadastro de vertical e subvertical e duas colunas na oportunidade | apaga as tabelas, as colunas e as escolhas feitas |
| 0175 | valida as restrições da 0174 | nada a desfazer |
| 0176 | gatilho de automação "chegar a data": tipo novo e duas colunas em `automation_rules` | apaga as colunas; **recusa** se houver regra do tipo novo |
| 0177 | valida as restrições da 0176 | nada a desfazer |

Nenhuma se desfaz neste roteiro: **não rode `migrate.ts down`**. Ele, sim, apaga tabelas e colunas, como mostra a coluna "Desfazer".

## O que se perde

Lido em 23/12 no `up()` das migrações 0160 a 0177. A 0160 já está aplicada no DEV e na demo.

| Migração | O que sai na publicação | Efeito medido no DEV e na demo |
|---|---|---|
| 0165 | o direito e as funções de apagar ou expurgar a trilha; a chave estrangeira `audit_log.actor_user_id`; políticas de prazo da trilha passam a desligadas | nenhuma política ligada |
| 0166 | o direito de apagar `iam_event_outbox` e `iam_contingency_event` | só permissão |
| 0167 | o estado `active` da IA direta vira `revoked` | uma linha em cada servidor, com estado `none`: não muda. O par de chaves fica |
| 0168 | o expurgo da trilha por prazo; políticas de prazo passam a desligadas | nenhuma política ligada |

As demais (0161 a 0164 e 0169 a 0177) só criam ou validam estrutura. Nenhum banco persistente do CMCRM (DEV, demo, `n13-cmcrm` na .60) tinha a 0167 aplicada.

## DEV

O checkout do compose está em `fix/crm-video3` com mudança sem commit. Não faça `checkout`, `reset` nem `pull` nele. Os arquivos do compose do DEV só mudaram em comentário.

1. **Construir:** leve o commit por `git bundle` para um clone em `/home/sakae/cmcrm-src` e rode, como `sakae`, `CMCRM_BUILD_DEV=1 SRC_REPO=<clone> build.sh NOVO` com o `build.sh` desse commit.
   Conferir: o label `org.opencontainers.image.revision` de `cmcrm-api`, `cmcrm-worker` e `cmcrm-web` é o SHA de `NOVO`.
2. **Marcar as imagens do compose:** `docker tag cmcrm-api:NOVO cmcrm-dedicated-api:latest`, e o mesmo para `worker` e `web`. As anteriores continuam como `cmcrm-api:63135bbb`, `cmcrm-worker:63135bbb` e `cmcrm-web:63135bbb`.
3. Na pasta do compose, defina `C="docker compose -f docker-compose.yml -f docker-compose.override.yml -f docker-compose.cmiam-dev.yml -f docker-compose.dev-web-host.yml"`.
4. **Parar** (começa o tempo parado): `$C stop api worker`.
5. **Migrar:**
   ```
   $C run --rm --no-deps api sh -c "cd ../../packages/db && pnpm exec tsx scripts/bootstrap-roles.ts"
   $C run --rm --no-deps api sh -c "cd ../../packages/db && pnpm exec tsx scripts/migrate.ts up"
   $C run --rm --no-deps api sh -c "cd ../../packages/db && pnpm exec tsx scripts/bootstrap-roles.ts"
   ```
   Conferir: saída 0 e `[ok]` até `0177_automation_date_trigger_validar`. Se uma migração falhar (por exemplo, `lock_timeout`), pare aqui e vá para a volta.
6. **Subir:** `$C up -d --no-deps --no-build api worker web`.
   Conferir: os três `running`, API e web `healthy`, `http://127.0.0.1:3200/api/health` responde 200, nenhum `28P01` no log da API.
7. **Agendadores:** `$C exec worker pnpm run ensure-retention-schedule` e `$C exec worker pnpm run ensure-automation-date-sweep-schedule` (novo, de hora em hora). Conferir: saída 0 nos dois e, na lista de agendadores, `cmcrm-automation-date-sweep` e `cmcrm-automation-sweep`. A varredura de data só enfileira; quem executa é o `cmcrm-automation-sweep`. Se ele não estiver na lista, siga antes o `INSTALACAO.md` §7 (descarte do acúmulo).
8. **Tela:** pelo endereço do CMIaM, o login único chega à tela do CMIaM; pelo nome Tailscale, a página abre.
9. O timer `cmcrm-purge-e2e` saiu do repositório. No DEV ele está `disabled` e `inactive`; confira que continua assim.

### Filtro do Caddy no DEV (precisa de root)

O `acesso.log` grava `x-pair-key` em claro. No `/etc/caddy/Caddyfile`, troque o bloco `log` de `(app)` por:

```
log {
    output file /var/log/caddy/acesso.log
    format filter {
        wrap json
        fields {
            request>headers>X-Pair-Key delete
            request>headers>X-Api-Key delete
            request>headers>X-Cmcrm-Worker-Secret delete
            request>uri regexp (\?.*|webhooks/read-ai/.*) REDACTED
        }
    }
}
```

`caddy validate --config /etc/caddy/Caddyfile` e `systemctl reload caddy`. Conferir: depois de um pedido com `?x=teste`, a linha nova do log traz `REDACTED` e nenhum `X-Pair-Key`. Não dá parada. Apagar o log antigo e trocar as chaves é decisão do dono.

## Demo

1. **Construir na .110:** `CMSAAS_LICENSE_PUBLIC_KEY=<pública da demo> build.sh NOVO`. Nunca `CMCRM_BUILD_DEV` na demo. A chave entra por entrada padrão, lida do worker que já roda, sem aparecer na tela.
2. **Levar**, uma imagem por vez: `docker save | gzip` na .110 para `gunzip | docker load` na demo, com tag `demo-NOVO`. Não suba nada durante o `load`.
3. **Compose:** a cópia da demo só difere do repositório de `9ceba434` em um comentário. Copie o `docker-compose.install.yml` de `NOVO` por cima; o `demo-host.yml` fica.
4. **Nginx:** `docker compose -f docker-compose.install.yml -f docker-compose.demo-host.yml pull proxy` (a demo alcança o Docker Hub). A imagem está presa por digest; `docker save` e `load` não conservam o digest, então baixe na própria demo.
5. `./check-release-env.sh .env api.env worker.env` precisa dar OK. Defina `CMCRM_IMAGE_TAG=demo-NOVO` no `.env` e `C="docker compose -f docker-compose.install.yml -f docker-compose.demo-host.yml"`.
6. **Parar** (começa o tempo parado): `$C stop api worker`.
7. **Migrar:** os três comandos do passo 5 do DEV, com este `$C`. Conferir: `[ok]` de 0161 a 0177.
8. **Subir:** `$C up -d --no-deps --no-build --force-recreate api worker web proxy`.
   Conferir: label de revisão igual a `NOVO`, `docker exec cmcrm-dedicated-proxy nginx -v` responde 1.30.9, `license_verified` verdadeiro, `/api/health` 200. Em 14/12 a API levou cerca de 2 minutos para ficar `healthy` (502 antes disso).
9. **IP do cliente:** em 23/12 o proxy estava em `172.18.0.4` e o `TRUSTED_PROXIES` do `api.env` era `172.18.0.1,172.18.0.9`: a API não confiava no proxy e todos dividiam o mesmo IP nos limites de login. Depois de subir, leia o IP do `proxy` (`docker inspect`), ponha em `TRUSTED_PROXIES` junto do gateway `172.18.0.1` e recrie só a `api` (`$C up -d --no-deps --force-recreate api`), depois `docker exec cmcrm-dedicated-proxy nginx -s reload`.
   Conferir: um login errado de fora grava o IP de quem pediu.
10. **Agendadores:** os dois do passo 7 do DEV, com este `$C`, e a mesma conferência. Em instalação nova valem os 16 do `INSTALACAO.md` §7, que já incluem a varredura por data.
11. **Tela:** `https://cmcrm.demo.cloudmountain.com.br` abre, o login funciona, uma oportunidade abre e um arquivo pequeno sobe.
12. **Rotação do log do proxy** (precisa de root): copie o `logrotate-cmcrm-proxy` de `NOVO` para `/etc/logrotate.d/cmcrm-proxy`. A demo recebeu essa correção em 23/12; a cópia mantém o arquivo igual ao do repositório. Conferir: `grep -c 'docker kill --signal=USR1' /etc/logrotate.d/cmcrm-proxy` responde 0 e `logrotate -d /etc/logrotate.d/cmcrm-proxy` não dá erro. Nunca use `docker kill` no proxy: ele não volta na partida do servidor.

## Depois de subir: vertical

A lista de verticais começa vazia, e sem ela **nenhuma oportunidade vai ao Pré-vendas**. Logo após a publicação, o administrador da organização cadastra em Administração › Comercial e Cadastros › Verticais.

Conferir: criar uma oportunidade com vertical e subvertical, filtrar por ela na lista e abrir a ficha de Pré-vendas, que deve vir preenchida. A subvertical só viaja ao CMPCP que já aceita a lista; o que não aceita recebe o mesmo de antes.

## Tempo parado

Do `stop` até a API ficar `healthy`. Na demo, a subida da API levou cerca de 2 minutos em 14/12. O tempo das migrações sobre os dados reais dos dois ambientes não foi medido; o ensaio rodou em banco vazio.

## A volta

Só imagens; o banco fica em 0177 (não desfaça a 0176). **Não foi provado** que o código anterior roda inteiro sobre o esquema novo. Sabe-se que ele perde o direito de apagar trilha e registros do CMIaM, e qualquer rotina antiga que apague vai falhar com 42501.

**Antes de trocar as imagens**, por causa do "chegar a data":

1. Em Administração › Automações, desligue as regras "chegar a data" e as que usam Fechamento previsto, Próxima ação ou Prazo final na condição. O código anterior não conhece esses campos na condição e trataria todos como vazios, e mostraria o "Quando" em branco.
2. Apague o agendador novo, que o worker anterior não sabe executar: `docker run --rm --network cmcrm_dedicated temporalio/admin-tools:1.28.1-tctl-1.18.4-cli-1.4.1 temporal schedule delete --schedule-id cmcrm-automation-date-sweep --address temporal:7233` (no DEV, confira o nome da rede com `docker network ls`). Disparos já enfileirados são executados pelo worker anterior. Conferir com `temporal schedule list` (mesmo `docker run`): `cmcrm-automation-date-sweep` não aparece e `cmcrm-automation-sweep` continua.

Ao publicar de novo, recrie o agendador (`$C exec worker pnpm run ensure-automation-date-sweep-schedule`) e religue as regras: o que venceu enquanto estavam desligadas não dispara.

- DEV: `docker tag cmcrm-api:63135bbb cmcrm-dedicated-api:latest` (idem `worker` e `web`) e `$C up -d --no-deps --no-build --force-recreate api worker web`.
- Demo: `CMCRM_IMAGE_TAG=demo-9ceba434` no `.env`, devolva o `docker-compose.install.yml` de `9ceba434` (`git show 9ceba434:production/infra/dedicated/docker-compose.install.yml`) e `$C up -d --no-deps --force-recreate api worker web proxy`, depois `nginx -s reload`. Isso devolve também o nginx 1.27.4 e as falhas conhecidas dele: é volta de minutos, não estado para ficar.
- Não devolva o arquivo de rotação antigo: a correção do proxy fica.
- Conferir como no passo de subida, com o SHA anterior.
