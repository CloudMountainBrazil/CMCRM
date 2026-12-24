# Limpeza do lixo de suíte do banco de desenvolvimento — 21/08/2026

Os três `.sql` deste diretório são os scripts **exatos** que rodaram contra o banco de
desenvolvimento (`cmcrm_prod` em `cmcrm-dev-01`) em 21/08/2026. Ficam versionados pelo mesmo
motivo dos da Fase 8 do doc 19: são a prova do escopo removido, são reexecutáveis (idempotentes —
os alvos não existem mais, então uma segunda execução remove zero linhas) e são o modelo para a
próxima vez.

**Autorização**: D06 emendada em 21/08/2026 — operação destrutiva no ambiente de desenvolvimento
não para para pedir aval, mas o método continua obrigatório. Pendência herdada e registrada nos
§5.0 e §5.1 do doc 20 como NÃO EXECUTADA por três fases seguidas.

## Resultado

| | antes | depois |
|---|---|---|
| banco `cmcrm_prod` | **3890 MB** | **15 MB** |
| volume `cmcrm_prod_db_data` | ~4 GB | **318 MB** |
| organizações | **5200** | **2** |
| `audit_log` | **3.161.347** linhas / 3752 MB | **255** linhas / 32 páginas |

Os dois tenants de trabalho sobreviveram inteiros: CloudMountain (2 usuários, 5 empresas, 8
oportunidades, 176 linhas de trilha) e CMCRM Dev (2 usuários, 3 empresas, 2 oportunidades, 79
linhas de trilha), com `admin@cmcrm-dev.test` ativo — a conta com TOTP que a suíte dirige.

## O critério, e por que ele é duplo

Nenhuma organização saiu por "parecer" de teste. Sai quem satisfaz **as duas** condições:

- **(a)** o nome contém 10+ dígitos seguidos — o carimbo epoch que a suíte gera a cada rodada
  (`Fase4 E2E 1787307815386`). Medido: das 5200 organizações, **exatamente 2** não casavam com
  isso, e eram justamente as duas de trabalho, nomeadas por gente;
- **(b)** o id não é um dos dois preservados, listados literalmente nos scripts.

A condição (b) sozinha bastaria hoje. A (a) é o que protege um tenant real futuro que ninguém se
lembrou de listar: sem carimbo epoch, ele nunca entra no escopo.

## Por que três fases, e não uma

A primeira tentativa foi uma transação única, e o **ensaio com `ROLLBACK` mostrou que ela não
terminava**: passou de 17 minutos só no `DELETE FROM organizations` e foi cancelada.

A causa é estrutural e vale registrar: `audit_log.actor_user_id` referencia `users` e **não tem
índice**, com 3,2 milhões de linhas. Ao apagar 6.419 usuários em cascata, o Postgres verifica essa
FK para cada um — uma varredura sequencial de 3,2 M linhas por usuário. Apagar as linhas antes, na
mesma transação, não resolve: elas continuam **fisicamente** na tabela até um `VACUUM`, e a
varredura as percorre igual. E `VACUUM` não roda dentro de transação.

Daí a separação:

> Os scripts `fase-a-audit.sql` e `fase-c-audit.sql` apagavam trilha e foram removidos (dono, 14/12/2026); ficam no histórico do git. A lista abaixo é o registro do que rodou em 21/08.

1. **Fase A** — `fase-a-audit.sql`: remove a trilha das organizações efêmeras (3.161.092 linhas,
   34s). Seguida de `VACUUM (FULL, ANALYZE) audit_log` (27s), que é o que torna a Fase B viável.
2. **Fase B** — `fase-b-orgs.sql`: remove as 5.198 organizações; as outras 67 tabelas com
   `organization_id` saem por `ON DELETE CASCADE`. **2m45s** — contra os 17+ minutos sem terminar
   da tentativa anterior.
3. **Fase C** — `fase-c-audit.sql`: remove a auditoria que a **própria remoção** gerou (241.774
   linhas — os triggers `audit_log_capture` registram cada `DELETE` em cascata).

O que se perde ao separar é a atomicidade entre as fases. O que cobre esse risco é o backup
completo restaurável e o fato de que cada fase tem as suas próprias travas.

## O que uma trava pegou

A trava 4 da Fase B **abortou a transação inteira** na primeira execução, exigindo `audit_log =
255` depois do `DELETE` e encontrando 242.029. Ela estava certa em abortar; a asserção é que
estava errada — apagar 5.198 organizações **gera** auditoria, e exigir o total de volta em 255
seria exigir que o banco não registrasse o que acabou de fazer. A trava passou a verificar o que
de fato precisa sobreviver: a trilha **dos preservados**.

Esse é o argumento inteiro a favor de escrever travas: ela custou uma rodada e evitou um `COMMIT`
sobre um estado que ninguém tinha previsto.

## O método, na ordem em que foi seguido

1. **Inventário** — tamanho por tabela, contagem de organizações, mapa de FKs (67 com `CASCADE`,
   1 sem), e a medição que definiu o critério.
2. **Backup em arquivo** — `pg_dump -Fc -Z6` do banco inteiro **antes de qualquer `DELETE`**:
   261 MB em 40s, TOC verificado com `pg_restore --list` (74 tabelas com dados),
   `sha256 3dc8a8a7f33954b918bc7720b6a66c01ef84a1d365a56f197e36de29ea0a2257`.
3. **Ensaio com `ROLLBACK`** — cada fase rodou primeiro terminando em `ROLLBACK`, com o corpo
   **verificado idêntico** (`diff`) ao da execução real. Os números do ensaio bateram com os da
   execução em todas as três fases.
4. **`COMMIT`**.
5. **Verificação** — estado final, sobrevivência do dado de trabalho, e a suíte e2e completa.

A stack ficou parada durante a operação: evita corrida com escritas da API/worker e libera o lock
que o `VACUUM FULL` exige.

## O que NÃO foi tocado, e por quê

- **O banco do Temporal** (`cmcrm_prod_temporal_pg`, **9,3 GB**) e os **traces do Tempo**
  (`cmcrm_observability_tempo`, **3,7 GB**). São hoje os maiores consumidores de disco do host —
  bem maiores do que o banco da aplicação era. Estão fora deste escopo, têm método próprio
  (retenção do Temporal e do OTel são configuração, não `DELETE`), e são achado registrado, não
  trabalho silenciosamente adiado.
- **A trilha dos dois tenants preservados** (255 linhas).

## Nota sobre o espaço em disco do host

O `df` do host não mostrou ganho líquido: 3,5 GB liberados aqui foram compensados, no mesmo
período, pelo crescimento do Postgres do Temporal e dos traces durante as horas de execução de
suíte da sessão. O ganho real está medido acima, no tamanho do banco e do seu volume.
