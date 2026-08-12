# Runbooks — Fase 6 (Observabilidade) — Alertas do Grafana Alerting

Este documento cobre o item 7 do plano operacional da Fase 6: os alertas configurados no
Grafana Alerting nativo (`http://192.168.3.197:3300`, pasta **"Fase 6 - Alertas"**), usando
os datasources já provisionados (Prometheus, Loki, Tempo, GlitchTip Postgres).

**Canal de notificação (estado real desta fase):** contact point `fase6-webhook-teste-local`
(tipo `webhook`), apontando para um receptor HTTP local minúsculo (`/tmp/fase6_webhook_receiver.py`,
Python stdlib puro, ~30 linhas) rodando no próprio host `cmcrm-dev-01` durante a janela de
teste desta sessão, registrando cada payload recebido em `/tmp/fase6_webhook_received.log`.
**Isso NÃO é um canal real (Slack/e-mail)** — é um dry-run que prova o mecanismo de disparo
ponta a ponta do Grafana Alerting sem notificar ninguém de verdade, conforme a instrução do
programa (item 12: "qualquer alerta configurado para notificar um canal real deve ser testado
primeiro em modo silencioso/dry-run"). **A troca para Slack/e-mail real fica pendente de
credencial/decisão do usuário** — ver `CMCRM-P6-010` na Matriz de Achados. Quando essa
decisão vier, basta trocar o `url`/`type` do contact point (a policy de roteamento e as 4
regras de alerta não precisam mudar).

Todos os alertas usam a policy de roteamento com matcher `fase6_alert = "true"`,
`group_wait: 10s`, `group_interval: 1m`, `repeat_interval: 15m` (cooldown — não reenvia o
mesmo grupo de alertas antes de 15 minutos).

---

## Alerta A — API - Taxa de erro HTTP 5xx acima do limiar

- **UID da regra:** `cfuwx9pyqf37ka` · **Datasource:** Prometheus
- **Condição:** `sum(increase(http_server_request_duration_seconds_count{http_response_status_code=~"5.."}[5m])) > 0`
- **Severidade:** Alta · **`for`:** `0s` (dispara na primeira avaliação com a condição verdadeira)
- **Canal:** `fase6-webhook-teste-local` (dry-run, ver acima)

### Passo a passo de resposta
1. Abrir o dashboard "01 - Visão geral" (Grafana) e filtrar por `route`/`status_code` no
   painel de taxa de erro para identificar QUAL endpoint está gerando 5xx.
2. Checar o log estruturado no Loki (`service_name`/`route`/`request_id` do evento) para
   pegar o `trace_id` do primeiro request que falhou.
3. Seguir o `trace_id` no Tempo (link automático log→trace, item 4/6) para ver a árvore de
   spans e identificar em qual chamada (DB, integração externa, lógica interna) o erro
   começou.
4. Conferir se o GlitchTip já capturou uma Issue nova para o mesmo erro (fingerprint) — se
   sim, o stack trace real já está lá (ver Alerta D).
5. Se for uma regressão de deploy recente, avaliar rollback do commit (branch/tag) antes de
   investigar a causa raiz com calma.
6. Depois de corrigido, confirmar no mesmo painel que a taxa voltou a zero antes de fechar o
   incidente.

---

## Alerta B — API - Endpoint /api/health indisponível

- **UID da regra:** `dfuwx9pzmvrpcd` · **Datasource:** Prometheus (via `blackbox_exporter`,
  módulo `http_2xx`, sonda real a cada 15s contra `https://192.168.3.197:3000/api/health`)
- **Condição:** `probe_success{instance="https://192.168.3.197:3000/api/health"} < 1`
- **Severidade:** Crítica · **`for`:** `30s` (evita alarme falso por 1 scrape isolado) ·
  `noDataState`/`execErrState`: `Alerting` (ausência de sonda é tratada como tão grave
  quanto sonda falhando — se o `blackbox-exporter` cair, o alerta ainda dispara)
- **Canal:** `fase6-webhook-teste-local` (dry-run, ver acima)

### Passo a passo de resposta
1. `ssh -i ~/.ssh/openai_ops_ed25519 sakae@192.168.3.197` e confirmar se o processo de
   `apps/api` está de pé: `ps aux | grep 'tsx watch src/main.ts'` (dev) — NUNCA matar por
   nome, sempre validar o PID exato antes de qualquer ação.
2. Checar `tail -100 /tmp/cmcrm-api-dev.log` (dev) para a última linha antes de travar —
   crash, OOM, exceção não tratada no boot.
3. Se o processo caiu, reiniciar com o mesmo comando de start (`API_DEV_HTTPS=true pnpm
   exec tsx watch src/main.ts`, mesmo diretório `production/apps/api`) e confirmar
   `curl -sk https://127.0.0.1:3000/api/health` volta a responder `200`.
4. Se o processo está de pé mas não responde (deadlock/loop), capturar
   `kill -QUIT <PID exato>` (se aplicável) ou reiniciar mesmo assim — não há hot-fix de
   deadlock em produção viva.
5. Confirmar no Grafana que `probe_success` voltou a `1` antes de fechar o incidente.

---

## Alerta C — Worker Temporal - activity falhando repetidamente

- **UID da regra:** `afuwx9q0gujuob` · **Datasource:** Loki
- **Condição:** `sum(count_over_time({exporter="OTLP"} |= "activity falhou" [5m])) > 2`
  (baseado no log estruturado do `activity-logging-interceptor.ts`, item 1/6 da fase — cobre
  TODA activity do worker, não uma lista fixa)
- **Severidade:** Alta · **`for`:** `0s`
- **Canal:** `fase6-webhook-teste-local` (dry-run, ver acima)

### Passo a passo de resposta
1. No Loki, rodar `{exporter="OTLP"} |= "activity falhou"` no intervalo do alerta e olhar o
   campo `activity` de cada linha — confirma se é 1 activity específica falhando em loop ou
   várias diferentes (sintoma de problema mais amplo, ex. banco/integração externa fora).
2. Cruzar `workflow_id`/`run_id` do log com a Temporal UI
   (`http://192.168.3.197:8082`, só acessível de dentro da rede/túnel) para ver o histórico
   completo de tentativas e o erro real anexado ao evento de falha do Workflow.
3. Se for erro transiente de integração externa (IMAP/Calendar/etc.), confirmar que o
   retry policy do Workflow está ativo e aguardar — Temporal já reagenda automaticamente.
4. Se for bug de código introduzido em deploy recente, aplicar o fix e reiniciar o worker
   (PID exato — nunca por nome; comando de start documentado no handoff da fase:
   `pnpm run worker` a partir de `production/infra/temporal`).
5. Depois do restart, confirmar no mesmo painel Loki que não há mais `"activity falhou"`
   novas antes de fechar o incidente.

---

## Alerta D — GlitchTip - novo erro (fingerprint novo) capturado

- **UID da regra:** `bfuwx9q1atc00b` · **Datasource:** GlitchTip Postgres (consulta direta
  ao Postgres do próprio GlitchTip — banco isolado, sem RLS multi-tenant, já provisionado
  como datasource no item 6)
- **Condição:** `SELECT count(*) FROM issue_events_issue WHERE first_seen >= now() - interval
  '10 minutes' AND is_deleted = false` `> 0`
- **Severidade:** Média · **`for`:** `0s`
- **Canal:** `fase6-webhook-teste-local` (dry-run, ver acima)

### Passo a passo de resposta
1. Abrir `http://192.168.3.197:8000` (GlitchTip), organização `cmcrm`, projeto
   `cmcrm-api` ou `cmcrm-web` conforme o alerta indicar, e abrir a Issue nova pelo
   `short_id`/título.
2. Ler o stack trace real + `contexts.request` (rota, método, status code — nunca corpo da
   requisição, allowlist do programa) para entender onde o erro começou.
3. Confirmar se é uma regressão conhecida (buscar o texto do erro na Matriz de Achados,
   `docs/engineering-control/00-matriz-de-achados.md`) ou um bug novo.
4. Se novo: abrir achado na Matriz (`CMCRM-P6-0XX` ou fase seguinte), triar severidade,
   corrigir, cobrir com teste de regressão.
5. Fechar (`Resolve`) a Issue no GlitchTip depois do fix real em produção/dev — NUNCA antes
   de confirmar a correção rodando. Se o mesmo erro (mesmo fingerprint) voltar a ocorrer
   depois de resolvido, o GlitchTip reabre a Issue automaticamente (comportamento nativo do
   SDK/backend compatível com Sentry — provado ao vivo no item 8 desta fase, ver relatório
   de fechamento).

---

## Evidência de teste real (dry-run) — ver relatório de fechamento da Fase 6

Cada um dos 4 alertas acima foi disparado de verdade nesta sessão (estado `Firing` real no
Grafana Alerting + payload recebido pelo webhook local) antes de ser considerado "pronto".
Os comandos, timestamps e trechos de payload estão no relatório de fechamento entregue ao
usuário — não duplicados aqui para não desatualizar este runbook a cada teste futuro.
