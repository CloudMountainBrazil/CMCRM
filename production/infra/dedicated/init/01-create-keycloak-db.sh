#!/bin/sh
set -e

# Instalação dedicada (doc 09 §3): um único servidor Postgres para os 3 consumidores
# (app CMCRM, Keycloak, Temporal), não um container por serviço como nos Spikes 2/3/4
# isolados — reduz de 3 processos Postgres para 1 no footprint mínimo de um cliente
# on-premise pequeno (doc 06 §17.1). O isolamento lógico continua sendo RLS (Spike 2,
# ADR 0002), não mudou; isto é só empacotamento de infraestrutura.
#
# O banco da app (POSTGRES_DB, ver .env) já é criado automaticamente pela imagem oficial.
# O banco do Keycloak precisa existir antes do Keycloak subir (ele não cria sozinho).
# Os bancos do Temporal (temporal / temporal_visibility) são criados pelo próprio
# container temporalio/auto-setup, que usa o mesmo usuário admin (precisa de CREATEDB,
# concedido por padrão ao POSTGRES_USER inicial pela imagem oficial).
# --dbname explícito é obrigatório: sem ele, psql conecta por padrão num banco com o MESMO
# NOME do usuário (aqui, "cmcrm_admin"), que não existe — achado real ao rodar este script
# pela primeira vez (FATAL: database "cmcrm_admin" does not exist), não um passo óbvio.
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-EOSQL
    CREATE DATABASE keycloak;
EOSQL
