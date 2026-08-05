# ADR 0010 — Documentos e reunião: storage (filesystem real + S3 escrito), scan (ClamAV real via Docker), PDF, chunking, embeddings (OpenAI real), citação, custo e a prova real do critério backend-first via Temporal — TranscriptionProvider (Deepgram Nova-3 default) segue sem teste real

**Status:** proposto — arquitetura fechada e, diferente dos Spikes 7/8/9, **validada de verdade contra infraestrutura real** em quase todos os critérios (storage filesystem, scan ClamAV, extração de PDF, chunking, embeddings OpenAI, custo, e o critério backend-first via Temporal). Só o provider default de transcrição (Deepgram Nova-3, com diarização nativa) e o storage S3 gerenciado seguem sem teste real, por falta de credencial — adiados para o mesmo lote de testes consolidado ao final do Gate E já registrado nos ADRs 0007 §9, 0008 §11 e 0009 §12.
**Data:** criada em 05 de agosto de 2026
**Spike:** Gate E, Spike 10 (`docs/CMCRM_09_PLANO_GATE_E_E_OPERACAO_v1.0.md` §3, Grupo 3 — Integrações externas, quarto e último spike do grupo) — critério de prova em `docs/CMCRM_06_INVESTIGACAO_E_DECISAO_DE_STACK_v1.0.md` §22, **"Spike 10"**. Numeração conferida antes de começar (mesmo hábito já aplicado nos Spikes 7/8/9, onde a numeração dos dois documentos divergia): desta vez os dois documentos **batem** — "Spike 10" em ambos. Depende dos Spikes 4 (Temporal, ADR 0003, para jobs longos de transcrição/análise) e 5 (AI runtime, ADR 0005, para a credencial OpenAI e a interface `EmbeddingProvider`/`TranscriptionProvider` já definida em `ports.ts`).

---

## 1. Contexto

Quarto e último spike do Grupo 3 — Integrações externas (doc 09 §3). Os três spikes anteriores do grupo (WhatsApp/ADR 0007, Google Workspace/ADR 0008, Microsoft 365/ADR 0009) ficaram bloqueados por ausência total de credencial de tenant de terceiro (Meta App, Google Cloud, Microsoft 365/Entra ID) — nenhuma existia em lugar nenhum do ecossistema. Este spike começou com a mesma checagem (05/08/2026, `home-comercial-01`, `saasmanager-01`, `cmcrm-dev-01`): nenhuma credencial Deepgram, AWS/S3 gerenciado, MinIO ou ClamAV foi encontrada em lugar nenhum — confirmando que a mesma política de "não bloquear, documentar, adiar" (decisão do proprietário do produto, 05/08/2026) se aplicaria de novo.

Mas um achado mudou a profundidade real deste spike em relação aos três anteriores: `spike-05-ai-runtime/.env` já tem `OPENAI_API_KEY`/`ANTHROPIC_API_KEY`/`GOOGLE_GENERATIVE_AI_API_KEY` reais e não-vazias, copiadas com autorização explícita do proprietário do produto para validar o ADR 0005. Diferente do WhatsApp/Google/Microsoft (onde a integração *é* com o provedor bloqueado, sem alternativa), aqui **parte do que o spike precisa provar (embeddings, mecanismo de transcrição) é servida pela MESMA OpenAI já credenciada** — permitindo testes reais que os três spikes anteriores não puderam ter. Além disso, ClamAV (scan) e o adapter filesystem de storage não dependem de credencial nenhuma, só de recurso local (Docker) — outra diferença estrutural em relação aos spikes anteriores, cujo bloqueio era 100% de credencial de terceiro.

Protótipo de validação isolado em `prototype/packages/spike-10-documents-meetings` (não é o backend de produção do Gate F, mesmo padrão dos Spikes 2–9). Depende de workspace de `spike-04-temporal` (`"spike-04-temporal": "workspace:*"`, reaproveitando `client-helper.ts` por import direto) e de `spike-05-ai-runtime` (idem, reaproveitando `ports.ts` — as interfaces `EmbeddingProvider`/`TranscriptionProvider`/`ModelCallUsage` já definidas lá, doc 06 §11.2 — e a credencial OpenAI) — mesmo padrão de dependência de workspace já usado pelos Spikes 7/9.

## 2. Critérios avaliados (doc 09 §3 + doc 06 §22, Spike 10)

Upload; storage; scan; PDF; áudio; transcrição; chunking; embeddings; citação; custo. Mais o pipeline completo do doc 06 §12.1 (upload→validação→antivírus→extração→classificação→chunking→embeddings→versão→publicação→retrieval→citação) e as regras do doc 06 §12.3 (URLs assinadas, bucket privado, checksum, MIME real, limites, lifecycle, retenção, criptografia, isolamento, scan, nenhuma URL externa permanente do provedor). Mais o critério backend-first (doc 09 §1), explicitamente obrigatório para este spike ("critério de aceite explícito para os spikes 2, 3, 4, 6, 7, 8 e 10").

## 3. Bloqueio parcial — nenhuma credencial Deepgram/S3 gerenciado, mas credencial OpenAI já reaproveitável

Checado antes de escrever qualquer código (05/08/2026), mesma checagem dos Spikes 7/8/9:

- `home-comercial-01` (PreSales) — `AWS_ACCESS_KEY_ID`/`AWS_S3_BUCKET` existem como variáveis no `.env`, mas **vazias** (só `AWS_DEFAULT_REGION=us-east-1` como default, sem chave nem bucket real); nenhuma referência a Deepgram, MinIO ou ClamAV.
- `saasmanager-01` (CMSaaS) — nenhuma referência a Deepgram, S3/AWS, MinIO ou ClamAV em nenhum lugar.
- `cmcrm-dev-01` (este repositório) — idem, nenhuma variável `DEEPGRAM_*`/`S3_*`/`MINIO_*` além dos placeholders vazios do próprio `.env.example` deste spike.

**Achado que muda o escopo real deste spike:** `spike-05-ai-runtime/.env` tem `OPENAI_API_KEY` real (usada para validar o ADR 0005). Reaproveitada aqui, via dependência de workspace, para dois testes reais que os Spikes 7/8/9 não puderam ter: embeddings reais (`text-embedding-3-small`) e o mecanismo real de `TranscriptionProvider` (chamada/autenticação/parsing/custo) contra a API de transcrição da OpenAI (`whisper-1`). **Isto não substitui a validação do provider default decidido** (Deepgram Nova-3, doc 07 decisão #4) nem prova diarização — a API de transcrição da OpenAI não diariza, e diarização é requisito prático não-opcional (jornada 14 depende de atribuir decisões/tarefas por pessoa na reunião). Decisão explícita: **não mockar a chamada ao Deepgram para "fechar" o spike** — mesmo motivo dos Spikes 7/8/9.

Scan (ClamAV) e storage (filesystem) não dependem de nenhuma credencial — só de Docker local, já disponível no host (mesmo padrão de containers isolados dos Spikes 2–4) — por isso puderam ser testados de verdade sem nenhum provisionamento externo.

## 4. O que já está provado de verdade

22 testes automatizados (`pnpm test`, sem rede) + 8 scripts `prove:*` + a prova backend-first via Temporal, rodando contra infraestrutura real (Docker/ClamAV, filesystem, OpenAI), sem mock.

### 4.1 Storage — adapter filesystem real (`src/storage/filesystemStorage.ts`)

Doc 06 §12.2 permite explicitamente "filesystem somente para instalação pequena, se aprovado" — implementado e testado de ponta a ponta sem nenhuma credencial: `pnpm prove:storage-filesystem` grava um objeto real em disco, calcula checksum SHA-256 real, gera uma URL assinada com HMAC + expiração (verificada como válida dentro do prazo, rejeitada após expirar e rejeitada quando adulterada — `verifySignedUrl`, comparação em tempo constante via `timingSafeEqual`), e remove o objeto de verdade. Isolamento por tenant (doc 06 §12.3 "isolamento"): toda chave é prefixada por `organizationId`, com checagem explícita que recusa qualquer `key` que tente escapar do diretório do tenant via `../` (`test/filesystemStorage.test.ts`, "isola objetos por organizationId").

### 4.2 Storage — adapter S3-compatible (`src/storage/s3Storage.ts`), escrito e tipado, sem teste real

Doc 06 §12.2 "S3 gerenciado"/"storage compatível". Implementado com assinatura AWS Signature V4 manual (`fetch` puro, sem SDK pesado — mesma decisão de custo/benefício já registrada no ADR 0009 §11 para as chamadas do Graph) para `putObject`/`deleteObject`. **Sem teste real** contra bucket algum — nenhuma credencial S3/MinIO gerenciada existe no ecossistema (§3). `getSignedUrl` lança erro explícito de "pendente de credencial" em vez de implementar um presigned URL sem poder validá-lo contra um bucket de verdade.

### 4.3 Scan — ClamAV real via Docker (`src/scan/clamavDockerScan.ts`)

Diferente do Google/Microsoft/WhatsApp, scan **não depende de credencial nenhuma** — só de um container Docker local (mesmo padrão de infraestrutura isolada dos Spikes 2–4). Container `clamav/clamav:stable` rodado de verdade (`docker run`), já sobe com uma base de assinaturas pré-carregada na imagem (clamd iniciou pronto, sem esperar `freshclam` completar antes do primeiro teste). Dois resultados reais, sem mock:

```
[prove-scan] resultado (limpo): { verdict: 'clean', raw: '/tmp/sample: OK' }
[prove-scan] resultado (EICAR): { verdict: 'infected', signature: 'Eicar-Test-Signature', raw: '/tmp/sample: Eicar-Test-Signature FOUND' }
```

Usa a string de teste EICAR (`src/scan/eicar.ts`) — padrão público e seguro da indústria, reconhecido por qualquer antivírus real como "vírus de teste", nunca uma amostra de malware de fato. `docker cp` copia o arquivo para dentro do container e `clamdscan` roda de verdade contra ele — não é uma simulação de resposta.

### 4.4 PDF — extração real via `pdfjs-dist` (`src/documents/pdf.ts`)

Extração real de texto de um PDF real de 2 páginas (gerado com `pdf-lib`, `scripts/make-fixture-pdf.ts`), preservando página e offset por página (`pnpm prove:pdf-extraction`, `test/pdfAndChunking.test.ts`). **Achado real de compatibilidade, não previsto:** a primeira tentativa usou `pdf-parse@1.1.1`, que empacota uma versão de pdf.js de 2017 (v1.10.100) — tanto um PDF hand-rolled (offsets de xref verificados byte a byte, corretos) quanto um PDF gerado por `pdf-lib` (com e sem `useObjectStreams`) foram rejeitados por esse parser antigo (`UnknownErrorException: bad XRef entry`, depois `InvalidPDFException`). Trocado por `pdfjs-dist` (distribuição mantida ativamente do mesmo motor usado pelo Firefox) — resolveu de imediato e trouxe granularidade de página nativa (`page.getTextContent()`), melhor do que o hack de `pagerender` que o `pdf-parse` exigiria.

### 4.5 Chunking (`src/documents/chunking.ts`)

Lógica pura, sem rede: chunking por tamanho fixo com overlap, preservando a página e o offset originais do PDF extraído (necessário para citação real, não sintética). Testado com overlap real (chunk N+1 começa dentro do chunk N) e com validação de parâmetro inválido (`overlapChars >= maxChars` lança erro) — `test/pdfAndChunking.test.ts`, `pnpm prove:chunking`.

### 4.6 Embeddings — real via OpenAI (`src/documents/embeddings.ts`)

`pnpm prove:embeddings` gera embeddings **reais** (`text-embedding-3-small`) para os chunks extraídos do PDF real de fixture, reaproveitando a credencial OpenAI do Spike 5 via workspace:

```
[prove-embeddings] vetores recebidos: 1
[prove-embeddings] dimensao do primeiro vetor: 1536
[prove-embeddings] usage real: { inputTokens: 25, outputTokens: 0, costUsd: 0.000001 }
```

Implementa a interface `EmbeddingProvider` já definida em `spike-05-ai-runtime/src/ports.ts` (reaproveitada por re-export literal em `src/ports.ts` deste pacote, não redefinida) — mesmo padrão do ADR 0009 §6 para o motor de retenção.

### 4.7 Transcrição — mecanismo real via OpenAI, NÃO o provider default (`src/transcription/openaiWhisperTranscription.ts`)

`pnpm prove:transcription-mechanism` chama de verdade a API de transcrição da OpenAI (`whisper-1`) contra um WAV sintético gerado em Node puro (`src/transcription/wavFixture.ts`, onda senoidal com cabeçalho RIFF/WAVE válido — sem ffmpeg/TTS, indisponíveis neste host):

```
[prove-transcription] texto transcrito (onda senoidal, sem fala real, esperado vazio/ruido): "Beeeeeeeeeeep"
[prove-transcription] usage real: { inputTokens: 0, outputTokens: 0, costUsd: 0.0002 }
```

Prova o mecanismo real de `TranscriptionProvider` (chamada HTTP real, autenticação real, parsing real, custo real) — mas **não é o provider default decidido** (Deepgram Nova-3) **nem prova diarização** (a API da OpenAI não diariza). O texto "Beeeeeeeeeeep" confirma que não há fala real na fixture — resultado esperado e documentado, não uma falha: o objetivo deste teste é o transporte, não a qualidade de reconhecimento.

### 4.8 Citação (`src/documents/citation.ts`)

Lógica pura: monta um objeto de citação real (documento, página, trecho, offset, score opcional) a partir de um chunk com proveniência real (página/offset do PDF extraído) — `pnpm prove:citation`, `test/pdfAndChunking.test.ts`. O retrieval por similaridade vetorial em si (pgvector) já foi validado de forma independente pelo Spike 2 (ADR 0002) — não precisou ser reprovado aqui.

### 4.9 Custo (`src/documents/cost.ts`)

Custo real calculado a partir do `usage` retornado pelas chamadas reais de embeddings e transcrição da OpenAI (§4.6, §4.7); custo do Deepgram Nova-3 é só **estimado** (tabela pública documentada, doc 07 decisão #4, sem chamada real) — `pnpm prove:cost`, `test/cost.test.ts`.

### 4.10 Critério backend-first (doc 09 §1) — prova real e literal, específica deste spike

Prova mais crítica do spike, mesma exigência literal do ADR 0003 §3.3 ("nenhuma execução longa pode depender da aba do navegador continuar aberta"), aplicada aqui à pipeline REAL deste spike (storage → scan → extração → chunking → embeddings, `src/workflows/workflows.ts`, `documentProcessingWorkflow`), não a um timer genérico reaproveitado do Spike 4:

1. Worker real subido (`pnpm worker`, task queue própria `cmcrm-spike10-documents`) contra o mesmo servidor Temporal já validado no Spike 4 (`cmcrm-spike04-temporal`, rodando há 6h no host, reaproveitado — não um novo cluster).
2. `pnpm exec tsx scripts/start-document-pipeline.ts` inicia o workflow com um PDF real em base64 e **encerra o processo cliente imediatamente** (`process.exit(0)`, PID 1620381 impresso no log).
3. Confirmado por `ps aux` que o PID 1620381 não existe mais — nenhum processo cliente vivo.
4. Esperado 15s de tempo real (a pipeline roda scan + extração + chunking + embeddings de verdade, incluindo uma chamada de rede real à OpenAI).
5. Um processo **novo**, nunca conectado ao anterior, reconecta (`pnpm exec tsx scripts/check-document-pipeline.ts document-pipeline-proof-1785906362683`) e obtém:

```
[check-document-pipeline] status: COMPLETED
[check-document-pipeline] resultado: {
  "storedChecksum": "f0721c06706d65d644e8f53d00ea0d5a1258cb38a6aead7a26b7f49fcc08fc6a",
  "detectedMimeType": "application/pdf",
  "numPages": 2,
  "numChunks": 1,
  "embeddedChunks": 1,
  "totalEmbeddingCostUsd": 0.000001,
  "scanVerdict": "clean"
}
[check-document-pipeline] total de eventos no historico: 11
```

A pipeline inteira — armazenamento real, scan real, extração real, chunking real e embeddings reais via OpenAI — completou inteiramente no servidor Temporal + worker, sem qualquer processo cliente vivo durante a execução. Mais forte que a prova do ADR 0003 §3.3 (um timer + uma activity simples): aqui é a pipeline de negócio real e completa deste spike que sobrevive ao encerramento do cliente.

## 5. O que depende de credencial real — nenhuma prova ainda

- **Deepgram Nova-3** (provider default, doc 07 decisão #4) — adapter escrito e tipado (`src/transcription/deepgramTranscription.ts`, `POST /v1/listen?model=nova-3&diarize=true`), sem teste real. Precisa de uma API key Deepgram e, para validar o requisito de diarização de fato (não só o mecanismo), um áudio real com 2+ falantes.
- **Whisper self-hosted** (`whisper.cpp`/`faster-whisper`) — adapter escrito contra o CLI real (`src/transcription/whisperSelfHostedTranscription.ts`), sem binário/modelo baixado neste host — não é bloqueio de credencial, é ausência de instalação local, fora do escopo deste spike de scaffold.
- **S3 gerenciado** — adapter com assinatura SigV4 real escrita (§4.2), sem bucket real para validar contra.
- **Diarização real** — consequência direta da falta de credencial Deepgram; é o único requisito funcional (não só de mecanismo) que fica genuinamente pendente, porque é prático (jornada 14) e nenhum provider disponível hoje o cobre sem essa credencial.

## 6. Correspondência com o ADR obrigatório "11. Storage" (doc 09 §23)

O doc 09 §23 lista 17 ADRs obrigatórios para o Gate E, com o item 11 ("Storage") ainda sem um ADR isolado até este spike. Como o escopo do Spike 10 já cobre upload/storage/scan por inteiro (doc 06 §22), **este ADR 0010 satisfaz também o item 11** — não é necessário um ADR de storage separado. Registrado aqui explicitamente para não ser esquecido na auditoria de saída do Gate E (doc 09 §5).

## 7. Achados técnicos adicionais

- **Incompatibilidade de `pdf-parse` com PDFs modernos** (§4.4): a versão de pdf.js empacotada dentro de `pdf-parse@1.1.1` é de 2017 e rejeita tanto um PDF hand-rolled correto (offsets de xref conferidos byte a byte) quanto a saída de `pdf-lib` (com e sem cross-reference streams). Achado relevante para o Gate F: **não usar `pdf-parse` para extração de produção** — `pdfjs-dist` (mesmo motor do Firefox, mantido ativamente) é o caminho correto, com o benefício adicional de granularidade de página nativa via `page.getTextContent()`.
- **Imagem oficial `clamav/clamav:stable` já sobe com base de assinaturas pronta** — não foi necessário esperar `freshclam` completar antes do primeiro scan real, diferente do que a documentação do ClamAV sugere ser necessário em alguns cenários de instalação manual. Relevante para o Gate F: o tempo de partida do container em produção pode ser mais curto do que o pior caso assumido inicialmente.
- **Credencial OpenAI do Spike 5 é reaproveitável para mais do que geração de texto** — o mesmo `OPENAI_API_KEY` cobre embeddings e transcrição, sem custo de provisionamento adicional. Relevante para o Gate F: ao desenhar o gateway CloudMountain (ADR 0005 §3.6/§7, trabalho futuro), considerar que um único credential/proxy por tenant pode cobrir `ModelProvider`+`EmbeddingProvider`+`TranscriptionProvider` da OpenAI, não apenas chat.

## 8. Consequências

- Débito técnico documentado, não bloqueante: nenhuma prova real de Deepgram (incluindo diarização), Whisper self-hosted ou S3 gerenciado — a lacuna é exclusivamente falta de credencial/instalação, não uma decisão de arquitetura em aberto.
- Diferente dos Spikes 7/8/9, a maior parte do escopo deste spike (upload, storage filesystem, scan, PDF, chunking, embeddings, custo, backend-first) já está validada com evidência real, reduzindo o risco de retrabalho no Gate F para essas partes especificamente.
- O código deste spike (`prototype/packages/spike-10-documents-meetings`) não é o backend de produção — é a evidência executável desta decisão, fica no repositório como referência viva (mesmo padrão dos Spikes 2–9).
- O achado sobre `pdf-parse`/`pdfjs-dist` (§7) precisa ser levado como restrição de dependência para quem for implementar extração de documentos no Gate F — evita redescobrir a mesma incompatibilidade.
- Painel de Integrações do CMCRM ainda não tem uma tela de configuração de provider de transcrição/storage (mesma pendência de UI já registrada para Google/Microsoft nos Spikes 8/9) — não bloqueia este spike técnico.

## 9. Alternativas descartadas

- **Mockar Deepgram/S3 para "fechar" o spike sem credencial** — descartado pelo mesmo motivo dos Spikes 7/8/9: daria falsa confiança sobre diarização real e sobre presigned URLs reais contra um bucket de verdade.
- **Usar `pdf-parse` (mantendo a primeira escolha) e contornar o bug com um PDF "mais simples"** — descartado: o bug (§4.4/§7) se repetiu tanto com um PDF hand-rolled quanto com `pdf-lib`, dois geradores válidos e independentes — não era um problema do PDF de teste, era do parser antigo empacotado. Trocar de biblioteca (`pdfjs-dist`) resolveu na primeira tentativa e é a escolha mais robusta para o Gate F.
- **Usar `@aws-sdk/client-s3` para o adapter S3** — descartado por ora: a mesma decisão de custo/benefício do ADR 0009 §11 (poucas operações uniformes — `putObject`/`getSignedUrl`/`deleteObject` — não justificam uma dependência pesada extra); assinatura SigV4 manual sobre `fetch` mantém a mesma filosofia de baixo acoplamento já usada nas integrações REST anteriores.
- **Pular a prova real de scan por "não ter credencial Deepgram mesmo"** — descartado: scan não tem NENHUMA dependência de credencial (só Docker local), então não havia motivo real para adiá-la junto com transcrição; tratá-las com a mesma política de adiamento teria sido preguiça de investigação, não uma decisão técnica.
- **Gerar áudio de fala real via TTS para o teste de transcrição** — descartado por indisponibilidade de `espeak`/`festival`/`ffmpeg` neste host e por não valer a pena instalar pacotes de sistema extras só para um teste de mecanismo (não de qualidade de reconhecimento); a onda senoidal sintética já prova tudo que este teste específico precisa provar (chamada/autenticação/parsing/custo).

## 10. Registro de alterações

| Versão | Data | Alteração |
|---|---|---|
| 1.0 | 05/08/2026 | Primeira versão. Numeração doc 06/doc 09 conferida (batem, "Spike 10" nos dois). Nenhuma credencial Deepgram/S3 gerenciado/MinIO/ClamAV reaproveitável no ecossistema, mas achado de que `OPENAI_API_KEY` do Spike 5 é reaproveitável para embeddings reais e mecanismo real de transcrição. Validado de verdade: storage filesystem (checksum/isolamento/URL assinada HMAC), scan real via ClamAV em Docker (EICAR), extração real de PDF via `pdfjs-dist` (troca de `pdf-parse`, incompatível com PDFs modernos), chunking com overlap, embeddings reais via OpenAI (1536 dimensões), mecanismo real de transcrição via OpenAI (sem diarização, sem ser o provider default), citação, custo real das chamadas OpenAI. Critério backend-first (doc 09 §1) provado com a pipeline real completa deste spike via Temporal, cliente morto, processo novo confirma COMPLETED. Pendente: Deepgram (default, diarização), Whisper self-hosted, S3 gerenciado — adiados para o lote de testes do fim do Gate E. Corresponde também ao ADR obrigatório "11. Storage" do doc 09 §23. |
