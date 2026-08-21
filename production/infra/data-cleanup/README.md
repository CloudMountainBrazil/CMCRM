# Limpeza de registros de teste — Fase 8 do doc 19 (decisão D05)

`fase8-limpeza-cloudmountain.sql` é o script **exato** que rodou contra o tenant CloudMountain
em 20/08/2026, com autorização explícita do dono. Ele fica versionado por três motivos: é a
prova do escopo que foi removido, é reexecutável (idempotente — os alvos não existem mais,
então uma segunda execução remove zero linhas), e é o modelo para a próxima vez.

## Como ele foi usado

1. **Inventário antes.** Contagem por tabela do tenant inteiro, e leitura registro a registro
   das tabelas com conteúdo — não uma amostra.
2. **Backup do que sai.** As 20 linhas exportadas em JSON antes de qualquer `DELETE`
   (`~/e2e-runs/fase8/backup-removidos.jsonl` no host de desenvolvimento). É o que permite
   desfazer.
3. **Ensaio com `ROLLBACK`.** A mesma transação, terminada em `ROLLBACK` em vez de `COMMIT`.
   Ela imprime os alvos, executa os `DELETE` e mostra o que sobraria — e desfaz tudo. Os
   números do ensaio bateram exatamente com os da execução real.
4. **Execução com `COMMIT`.**
5. **Verificação depois**, incluindo a prova de que os registros preservados continuam lá.

## O que o script se recusa a fazer

Duas travas abortam a transação inteira, e são a parte mais importante do arquivo:

- se qualquer conversa com **dado pessoal real** entrar no escopo (as duas nomeadas no
  cabeçalho do `.sql`), ele levanta exceção e desfaz;
- se o **dado de trabalho** não sobreviver na contagem esperada (5 empresas), idem.

Um script de limpeza que só sabe apagar é mais perigoso que útil. Estas duas travas são o que
transforma "eu conferi o `SELECT`" numa garantia que o banco impõe.

## O que ele deliberadamente NÃO toca

- **`audit_log`.** Trilha de auditoria não entra em limpeza de dado — inclusive porque é nela
  que esta limpeza ficou registrada.
- **As duas conversas com dado real** (alertas de segurança do Google chegados por IMAP numa
  caixa real, e uma mensagem com assinatura pessoal). Decisão do dono, registrada no §5.8.
- **Os outros 4.417 tenants efêmeros do banco de desenvolvimento**, que somam 3.393.071 linhas
  contra as 370 do CloudMountain. Estão fora da D05, são achado registrado no §5.8, e a
  decisão sobre eles é da Fase 8.5.
