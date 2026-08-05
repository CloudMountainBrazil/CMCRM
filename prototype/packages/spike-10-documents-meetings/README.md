# Spike 10 — Documentos e reunião

**Status: PARCIALMENTE VALIDADO DE VERDADE (05/08/2026).** Diferente dos Spikes 7/8/9 (bloqueados
por credencial de tenant), este spike conseguiu provar de ponta a ponta contra infraestrutura
real: storage (filesystem), scan (ClamAV via Docker, EICAR real), extração de PDF, chunking,
embeddings (OpenAI real) e o critério backend-first (Temporal real, pipeline completa sem cliente
vivo). Só o provider DEFAULT de transcrição (Deepgram Nova-3, com diarização) e o storage S3
gerenciado seguem sem credencial — mesma checagem já feita nos Spikes 7/8/9, nenhuma encontrada
em `home-comercial-01`, `saasmanager-01` ou `cmcrm-dev-01`. Ver `docs/adr/0010-*.md` para o
registro completo.

**Numeração:** Spike 10 do doc 09 §3 (Gate E) e "Spike 10" do doc 06 §22 — conferido, os dois
documentos batem desta vez (não é o padrão dos Spikes 6/8/9, onde a numeração diverge).

## O que já roda hoje, de verdade

| Comando | Prova | Precisa de credencial? |
|---|---|---|
| `pnpm test` | 22 testes automatizados: MIME real por magic bytes, storage filesystem (checksum/isolamento/URL assinada), chunking com overlap, custo, EICAR, WAV sintético, extração real de PDF (via `pdfjs-dist`) | Não |
| `pnpm exec tsx scripts/make-fixture-pdf.ts` | Gera `data/fixture.pdf` real (2 páginas, `pdf-lib`) | Não |
| `pnpm prove:storage-filesystem` | Upload real em disco, checksum SHA-256 real, MIME real, URL assinada HMAC (válida/expirada/adulterada), delete real | Não |
| `pnpm prove:pdf-extraction` | Extração real de texto de PDF real, por página, com offset | Não |
| `pnpm prove:chunking` / `prove:citation` | Chunking + citação reais a partir do PDF extraído | Não |
| `pnpm prove:cost` | Cálculo real de custo (embeddings/transcrição OpenAI; Deepgram só estimado, tabela pública) | Não |
| `pnpm prove:scan-clamav` | Scan REAL contra `clamav/clamav:stable` via Docker — arquivo limpo (`OK`) e string EICAR padrão (`Eicar-Test-Signature FOUND`) | Não (só `docker run clamav/clamav:stable`) |
| `pnpm prove:embeddings` | Embeddings REAIS via OpenAI `text-embedding-3-small` (vetor de 1536 dimensões) | `OPENAI_API_KEY` (reaproveitada do Spike 5) |
| `pnpm prove:transcription-mechanism` | Chamada REAL à API de transcrição da OpenAI (`whisper-1`) contra um WAV sintético — prova o mecanismo, NÃO o provider default nem diarização | `OPENAI_API_KEY` (reaproveitada do Spike 5) |
| `pnpm worker` + `pnpm start:document-pipeline` + `pnpm check:document-pipeline <id>` | Prova backend-first: pipeline real (storage→scan→extração→chunking→embeddings) completa no servidor Temporal sem nenhum cliente vivo | `OPENAI_API_KEY` (para a etapa de embeddings dentro da activity) |

## O que fica pendente (mesma checagem dos Spikes 7/8/9, nenhuma credencial reaproveitável)

- **Deepgram Nova-3** (`DEEPGRAM_API_KEY`) — provider default decidido (doc 07 decisão #4), com
  diarização nativa (requisito prático da jornada 14). Adapter escrito
  (`src/transcription/deepgramTranscription.ts`), sem teste real.
- **Whisper self-hosted** (`whisper.cpp`/`faster-whisper`) — caminho de instalação dedicada com
  exigência de residência de dados. Adapter escrito (`src/transcription/whisperSelfHostedTranscription.ts`),
  sem binário/modelo local neste host, sem teste real.
- **S3 gerenciado** (`S3_*`) — adapter real com assinatura AWS SigV4 escrita à mão
  (`src/storage/s3Storage.ts`, `putObject`/`deleteObject`), sem teste contra bucket real. O
  mecanismo de assinatura em si não depende de credencial para ser lido/revisado — só para
  validar contra um endpoint de verdade.

Ambos ficam adiados para o mesmo lote de testes consolidado ao final do Gate E já registrado
nos ADRs 0007 §9, 0008 §11 e 0009 §12.

## Como desbloquear o que falta

1. Deepgram: criar conta em `deepgram.com`, gerar uma API key, preencher `DEEPGRAM_API_KEY` no
   `.env`. Rodar contra um áudio real de reunião com 2+ falantes para validar diarização de
   verdade (não só o mecanismo).
2. Whisper self-hosted: instalar `whisper.cpp` (ou `faster-whisper`) neste host ou em um host
   dedicado, baixar um modelo (`ggml-medium.bin` ou equivalente), preencher
   `WHISPER_CPP_BINARY_PATH`/`WHISPER_CPP_MODEL_PATH`.
3. S3: provisionar um bucket (gerenciado ou compatível), preencher `S3_*` no `.env`, testar
   `putObject`/`getSignedUrl`/`deleteObject` contra o bucket real.
4. Atualizar `docs/adr/0010-*.md` com os resultados reais e marcar o Spike 10 como concluído
   (não mais "parcialmente validado") em `design/gate-e-painel-spikes.html`.
