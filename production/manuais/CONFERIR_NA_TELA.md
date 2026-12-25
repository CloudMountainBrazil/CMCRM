# Conferir na tela antes de fechar o manual

Base lida no código: `c6819b30` e `crm-admin2-2512` (`05a82705`). Nada abaixo foi visto na tela.

## Processo com o CMPCP

1. O aviso de "demanda assumida" e os demais avisos "de marco" só aparecem se o CMPCP marcar o evento como marco.
2. Na aprovação interna (antes de **Enviar ao CMCRM**), o CMCRM avisa "Proposta entregue pelo CMPCP" e move o negócio para Proposta Enviada? Pelo código, sim. Ver se a aba Propostas já tem a proposta nessa hora.
3. Quando a proposta aparece na aba Propostas: só no envio, ou já como rascunho ou em aprovação.
4. O aceite registrado no CMPCP muda a situação da proposta no CMCRM para **Aceita**? (O processo de ganho não depende disso.)
5. Total no CMPCP com a tabela do caso: R$ 93.208,00 com preços que já incluem impostos, markup máximo zero.
6. Nomes exatos, no CMPCP, dos botões de enviar para aprovação e de aprovar.
7. Subvertical: se a tela deixa enviar sem ela (o código deixa).
8. Mensagem enviada antes de haver demanda entregue: chega ao CMPCP?
9. Data de entrega, na tabela do CMPCP, do prazo "Prazo do CMPCP" no cartão.
10. Falha da IA na ficha (pelo código, a lista de documentos continua e o envio funciona): negócio, aba CMPCP, janela de envio, Diego, com a IA indisponível.

## Outros processos

11. Botões **Qualificar** e **Descartar** na ficha do lead convertido ou já descartado.
12. Janela de perda com a lista de motivos na instalação do caso (a semente tem lista?).
13. Janela aberta por **Definir ação**.
14. Prévia do esquecimento e janela de confirmação da retenção, com o texto exato.

## Imagens velhas (pela leitura do código; a captura é de 24/12, anterior às duas versões)

| Imagem | O que mudou |
| --- | --- |
| `p1-negocio-criado`, `p1-avancar`, `p1-decisor-*`, `p1-ligacao-*`, `p1-diagnostico`, `p3-proposta-*`, `p3-aguardando-aprovacao`, `p4-*`, `p5-negocio` | ficha do negócio: sem as abas CMPCP e Mensagens em instalação sem integração; botões Trocar responsável e Reabrir |
| `p1-lead-ficha`, `p1-lead-convertido` | botões Qualificar e Descartar |
| `p3-gestora-decide`, `p3-aprovado`, `p4-gestora-recusa` | cartão de aprovação com cliente, negócio e quem decidiu |
| `p4-perder` | motivo da perda em lista |
| `p5-meu-dia`, `p5-foco`, `p6-meu-dia` | botão Ver ação ou Definir ação; meta com dono e período |
| `p7-desconto` | botão Editar alçadas |
| `p8-pedido-pendente`, `p8-pedidos`, `p8-concluido` | colunas de protocolo, prazo e quem concluiu; botão Atender |
| `p8-exportacao` | exportação preparada pelo worker, com Baixar arquivo |
| `p8-retencao` | confirmação com a contagem |
| `p8-trilha` | trilha em português, com nomes |

As demais telas também passaram pelo acerto de celular e de textos (`telas-crm-2412`). O mais seguro é rodar de novo `capturas/processos.mjs` inteiro na pilha nova; onde a tela pede confirmação nova (retenção, esquecimento), o roteiro de captura precisa do clique a mais.

## Imagens que faltam capturar

`p2c-01` a `p2c-09` (precisam de CMCRM e CMPCP ligados), `p5-definir-acao` e `p8-previa-eliminacao`. A marca de cada uma, no texto do manual, diz a tela, a pessoa e o estado.
