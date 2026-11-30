# Documentação do CMCRM

Comece pelo [README da raiz](../README.md). Esta página é o mapa.

## Para quem usa

- [Guia do usuário](usuario/guia-usuario.md)
- [Guia do administrador](usuario/guia-administrador.md)
- [Perguntas frequentes](usuario/faq.md)
- [Integração com o PreSales](manual/MANUAL_DO_USUARIO.md)

## Para quem constrói e opera

- [Arquitetura](tecnico/arquitetura.md)
- [Instalação e configuração](tecnico/instalacao-e-configuracao.md)
- [Operação: deploy, backup, logs e saúde](tecnico/operacao.md)
- [API](tecnico/api.md)
- [Decisões](tecnico/decisoes.md)

## Documentação de engenharia

Medida diretamente no código e no banco em 09/09/2026, com acréscimos posteriores. Cada arquivo diz a data da última medição.

| Arquivo | Responde a |
|---|---|
| [00-VISAO.md](00-VISAO.md) | o que o CMCRM é, quem usa e o que ele não faz |
| [01-ARQUITETURA.md](01-ARQUITETURA.md) | stack, serviços, rotas, filas, build e deploy, em detalhe |
| [02-DOMINIO.md](02-DOMINIO.md) | entidades, modelo de dados e invariantes |
| [03-FLUXOS.md](03-FLUXOS.md) | fluxos de ponta a ponta |
| [04-INTEGRACOES.md](04-INTEGRACOES.md) | com quem fala, por qual contrato e o que quebra se cair |
| [05-DECISOES.md](05-DECISOES.md) | registro de decisões, com data e razão |
| [06-LICOES.md](06-LICOES.md) | o que já quebrou e como se detecta |
| [07-PROVA.md](07-PROVA.md) | como provar que está de pé |
| [08-PENDENCIAS.md](08-PENDENCIAS.md) | o que falta e quem destrava |

## Material de produto e histórico

- `CMCRM_00` a `CMCRM_22`: pacote de definição de produto, planos de gate e auditorias. Parte dele descreve decisões já superadas (por exemplo, o Keycloak foi aposentado em 09/09/2026). Em caso de conflito, valem os documentos acima e o código.
- [adr/](adr): registros de decisão de arquitetura.
- `design/`, `evidence/`, `engineering-control/`, `reference/`: material de apoio.
