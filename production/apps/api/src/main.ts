// Fase 6, item 2 (doc 10 §3): PRECISA ser o primeiro import do processo — o SDK do
// OpenTelemetry instrumenta módulos (pg/http/fastify) interceptando o carregamento deles;
// se algum desses módulos já tiver sido carregado por um import anterior, a instrumentação
// não o alcança mais. Desativável via `OTEL_SDK_DISABLED=true` sem novo deploy (ver
// `observability/tracing.ts`).
import "./observability/tracing.js";
import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { assertThreadpoolSize } from "@cmiam/product-sdk";
import fastifyHelmet from "@fastify/helmet";
import fastifyMultipart from "@fastify/multipart";
import { ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { LIMITE_DO_ENVELOPE } from "./modules/radar/supplier-inlet.js";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { Logger } from "nestjs-pino";
import * as Sentry from "@sentry/node";
import { installConsoleRedaction } from "integrations-security/redaction";
import { AppModule } from "./app.module.js";
import { initSentry } from "./observability/sentry.js";
import { SECURITY_HEADERS_OPTIONS } from "./security-headers.config.js";
import { exceptionFactoryEmPortugues } from "./common/validation-exception-factory.js";
import { parseTrustedProxies } from "./common/trusted-proxies.js";
import { registrarPortaoOctetStream } from "./modules/presales-inbound/octet-stream-pair-gate.js";
import { PairKeyVerifierService } from "./modules/presales-inbound/pair-key-verifier.service.js";
import { registerCmiamBackchannelMediaType } from "./modules/cmiam-integration/cmiam-form-body.js";

// Fase 6, item 5 (doc 10 §3): mesma razão do tracing acima -- inicializar o quanto antes
// para capturar o máximo de contexto; diferente do tracing, não precisa ser
// necessariamente o PRIMEIRO import (Sentry não faz patch de módulo por require
// interception), mas cedo o bastante para cobrir qualquer exceção de bootstrap.
installConsoleRedaction();
initSentry();

// CMCRM-P6-015: valida formato UUID v4 (o mesmo gerado por crypto.randomUUID(),
// usado tanto pelo servidor quanto por apps/web) antes de confiar num x-request-id
// vindo do cliente para a correlacao forense com audit_log.
const UUID_V4_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// HTTPS local opcional (API_DEV_HTTPS=true), NUNCA o padrão — mesmo padrão/motivo de
// `apps/web/vite.config.ts`: testar via IP da rede local em vez de localhost exige que
// TODO endpoint chamado pela página seja HTTPS (a própria página já precisa ser HTTPS por
// causa do Web Crypto/PKCE do login; misturar HTTPS+HTTP nessa cadeia é bloqueado como
// mixed content pelo navegador). Reaproveita o certificado autoassinado de apps/web/.certs.
const httpsOptions =
  process.env.API_DEV_HTTPS === "true"
    ? {
        cert: readFileSync(new URL("../../web/.certs/dev-cert.pem", import.meta.url)),
        key: readFileSync(new URL("../../web/.certs/dev-key.pem", import.meta.url)),
      }
    : undefined;

async function bootstrap() {
  // F3 do CMIaM, C-2a (doc 02 §6): o verificador de contingência calcula scrypt de 128 MiB no
  // threadpool do libuv, que divide com o scrypt/argon2 do login. Com o padrão (4) dois cálculos
  // simultâneos travariam o resto do login. Falha na partida, alto e cedo, em vez de degradar sob
  // carga: exige `UV_THREADPOOL_SIZE >= 8` (o compose já fixa 8; `pnpm dev`/`start` também).
  assertThreadpoolSize();
  // Fase 5 (doc 10 §3, achado real desta fase): `rawBody: true` é a opção NATIVA do NestJS
  // (Express e Fastify) para preservar o corpo bruto ao lado do corpo já parseado — tentativa
  // inicial de registrar um `addContentTypeParser("application/json", ...)` manual quebrou o
  // boot com `FastifyError: Content type parser 'application/json' already present` (o
  // próprio `FastifyAdapter.registerParserMiddleware()` do Nest já registra o parser padrão
  // durante `app.init()`/`listen()`; um parser manual adicionado antes colide com ele — só
  // reproduzível rodando o servidor de verdade, não no `typecheck`). Necessário para validar
  // a assinatura HMAC de webhooks reais antes de qualquer parse (hoje o do Read.ai,
  // `verify-readai-signature.ts` — o do WhatsApp, motivo original desta opção na Fase 5, foi
  // removido junto com a integração) — `request.rawBody` fica disponível no app inteiro.
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter({
      ...(httpsOptions ? { https: httpsOptions } : {}),
      /**
       * F3 do CMIaM, bloco F: `request.ip` passa a ser o cliente REAL atrás do nginx. Até aqui o
       * `trustProxy` ficava desligado, e atrás do `proxy` da instalação (`docker-compose.install.yml`)
       * `request.ip` era o IP do contêiner do nginx: o teto global por IP e os 20 logins/min por IP
       * eram compartilhados por TODOS os usuários da instalação.
       *
       * `TRUSTED_PROXIES` é uma LISTA FECHADA de IPs/CIDRs (`parseTrustedProxies` recusa `true`, `*` e
       * `/0`). Só os saltos cujo endereço de socket está na lista são descontados, e `request.ip` é o
       * primeiro endereço não confiável lido da DIREITA do `X-Forwarded-For` — o nginx ACRESCENTA o
       * cliente, então o que o cliente forja fica à esquerda e é ignorado. Ausente: comportamento de
       * sempre (IP do socket).
       */
      trustProxy: parseTrustedProxies(process.env.TRUSTED_PROXIES),
      // Fase 6, item 1 (doc 10 §3, achado real desta fase): `pino-http`/`nestjs-pino` NÃO
      // gera o `request.id` sob o adapter Fastify -- quem gera é o próprio Fastify (via
      // esta opção do server), e o `nestjs-pino` só correlaciona com o `request.id` que já
      // existe; configurar `genReqId` só dentro de `pinoHttp` (como a doc do pacote sugere
      // para o adapter Express) fica sem efeito aqui -- confirmado rodando o servidor de
      // verdade (log real mostrava `request_id: "req-1"`, o contador sequencial padrão do
      // Fastify, não um UUID). Reaproveita `x-request-id` recebido do cliente
      // (`apps/web`/chamada externa) quando presente, mesmo princípio de correlação
      // ponta a ponta do item 4.
      genReqId: (req: { headers: Record<string, string | string[] | undefined> }) => {
        const header = req.headers["x-request-id"];
        const incoming = Array.isArray(header) ? header[0] : header;
        // CMCRM-P6-015 (achado do revisor independente de seguranca da Fase 6): o valor
        // anterior era aceito sem validacao e alimentava audit_log.request_id (ledger
        // imutavel) via TenantContext -- qualquer chamador podia gravar ali um valor
        // arbitrario (tamanho/formato livre, inclusive repetindo o de outra requisicao
        // real), enfraquecendo a garantia forense de correlacao. apps/web ja gera
        // crypto.randomUUID() (observability/trace-propagation.ts), entao validar
        // formato UUID nao quebra a correlacao legitima -- so rejeita entrada nao
        // confiavel, caindo para um UUID gerado no servidor.
        return incoming && UUID_V4_PATTERN.test(incoming) ? incoming : randomUUID();
      },
    }),
    {
      // Fase 6, item 1 (doc 10 §3): substitui o logger padrão do Nest (`console`) por
      // pino (`ObservabilityLoggerModule`, ver `app.module.ts`) -- `bufferLogs: true`
      // retém as linhas de log do próprio bootstrap até `app.useLogger()` ser chamado logo
      // abaixo, para não perdê-las nem misturar formato (console vs. JSON estruturado).
      bufferLogs: true,
      rawBody: true,
    },
  );
  app.useLogger(app.get(Logger));

  // L10: o envelope da caixa de fornecedores leva os anexos para o antivírus. Antes das rotas.
  app
    .getHttpAdapter()
    .getInstance()
    .addHook("onRoute", (rota) => {
      if (rota.url.includes("/supplier-events/inbound/")) rota.bodyLimit = LIMITE_DO_ENVELOPE;
    });

  /*
   * F4 do doc 16: `PUT /api/external/presales/v1/demands/{ref}/proposals/{version}/document` recebe
   * o arquivo da proposta como `application/octet-stream`, que é o que o contrato declara. O
   * Fastify não tem parser para esse tipo e responderia **415 antes de qualquer handler rodar** —
   * um "não implementado" falso, indistinguível de rota ausente para quem chama.
   *
   * Registrado DEPOIS de `NestFactory.create` e ANTES de `listen()`, que é a única janela em que o
   * `FastifyAdapter` já existe e o parser padrão do Nest ainda não colidiu (a tentativa de
   * registrar um parser de `application/json` manual quebrou o boot exatamente por isso, ver o
   * comentário acima). `octet-stream` está livre.
   *
   * O teto é o mesmo 25 MB da borda de multipart logo abaixo: um caminho de upload não pode ter
   * um limite mais generoso que o outro só por falar outro dialeto.
   */
  // Sem chave de par válida, o corpo octet-stream nem chega ao parser (achado do piloto).
  registrarPortaoOctetStream(app.getHttpAdapter().getInstance(), app.get(PairKeyVerifierService));
  app
    .getHttpAdapter()
    .getInstance()
    .addContentTypeParser(
      "application/octet-stream",
      { parseAs: "buffer", bodyLimit: 25 * 1024 * 1024 },
      (_request, body, done) => done(null, body),
    );

  // F3 do CMIaM, M3-2: o backchannel-logout só aceita formulário; JSON é 415 antes do parse.
  registerCmiamBackchannelMediaType(app.getHttpAdapter().getInstance());

  // Fase 6, item 5: hook de erro do Fastify que repassa toda exceção não capturada ao
  // GlitchTip (SDK compatível com Sentry) -- no-op seguro se `GLITCHTIP_DSN` não estiver
  // configurada (initSentry() não inicializou o SDK, ver observability/sentry.ts).
  if (process.env.GLITCHTIP_DSN) {
    Sentry.setupFastifyErrorHandler(app.getHttpAdapter().getInstance());
  }

  // Fase 2 (doc 10 §3): primeiro upload real da API (import de CSV de Empresas) — plugin
  // Fastify nativo, não Multer/`@nestjs/platform-express` (fora da stack Fastify, doc 06
  // §21.2). Limite de tamanho de arquivo é defesa de borda (não o critério de negócio "limite
  // do plano", que é aplicado por linha em `CompaniesService.importCsv`).
  /**
   * Fase 3 do doc 14 (escopo 6 / auditoria A6): o teto de BORDA subiu de 10MB para 25MB — o valor
   * que o dono do produto confirmou em 12/08/2026 e que `platform_settings.upload_max_bytes_ceiling`
   * também guarda. É um valor por PROCESSO: o `@fastify/multipart` corta o stream antes de o tenant
   * ser conhecido, então não pode variar por organização. O limite por organização
   * (`organizations.upload_max_bytes`) é verificado depois, em `readUploads()`, e a API recusa
   * configurá-lo acima deste teto.
   *
   * ⚠ Mudar este número exige mudar `upload_max_bytes_ceiling` junto, senão uma organização pode
   * ser configurada com um limite que o processo corta antes de qualquer regra de negócio rodar.
   */
  await app.register(fastifyMultipart, {
    limits: {
      fileSize: 25 * 1024 * 1024,
      /**
       * Teto de BORDA para a quantidade de arquivos — achado da revisão de segurança desta fase.
       * Sem ele, `fileSize` sozinho limita cada arquivo e nada limita quantos vêm na requisição.
       * O teto agregado em bytes fica em `multipart-upload.ts` (`MAX_AGGREGATE_BYTES`); este aqui
       * corta o stream antes de o handler ser chamado.
       */
      files: 20,
    },
  });

  // CMCRM-P3-004 (Fase 3, segurança — Alto): API sem NENHUM header de segurança HTTP até
  // aqui (confirmado por probe real contra /api/health). `contentSecurityPolicy: false`
  // porque esta API só serve JSON (exceto o Swagger UI em /api/docs, já restrito a
  // NODE_ENV !== "production" — CMCRM-P3-010) — CSP de página não se aplica a respostas
  // JSON; os headers relevantes aqui são os que protegem contra sniffing/framing/vazamento
  // de referrer independente de content-type.
  await app.register(fastifyHelmet, SECURITY_HEADERS_OPTIONS);

  // Achado Baixo do ZAP baseline (Fase 3): nenhuma resposta definia `Cache-Control` --
  // praticamente toda rota devolve dado de tenant (contato, e-mail, token de sessão
  // indireto), então cache HTTP intermediário/navegador nunca deveria reter nada daqui.
  app
    .getHttpAdapter()
    .getInstance()
    .addHook("onSend", async (request, reply) => {
      reply.header("Cache-Control", "no-store");
      // Fase 6, item 1/4: devolve o `request_id` desta requisição ao chamador -- permite
      // ao usuário/suporte reportar um erro citando o valor exato que aparece no log
      // estruturado/na linha de auditoria correspondente.
      reply.header("x-request-id", request.id);
    });

  // WEB_ORIGIN aceita uma lista separada por vírgula (ex. acesso via localhost E via IP da
  // rede local ao mesmo tempo) — split defensivo, comportamento de origem única inalterado.
  const webOrigins = (process.env.WEB_ORIGIN ?? "http://localhost:5173")
    .split(",")
    .map((o) => o.trim());
  // Achado real da Fase 2 (doc 10 §6): o default de `@fastify/cors` (herdado por
  // `app.enableCors()` no adapter Fastify) NÃO inclui PATCH em `Access-Control-Allow-
  // Methods` — Fases 0/1 nunca chamaram PATCH do browser (só GET/POST), então o bug ficou
  // latente até `EditCompanyDialog` (primeiro PATCH real disparado do navegador em todo o
  // Gate F): preflight OPTIONS aprovava, mas o browser bloqueava a PATCH real com "Method
  // PATCH is not allowed by Access-Control-Allow-Methods in preflight response" — 100%
  // client-side (nem chega a logar no backend), só reproduzível via `fetch()` real no
  // browser, não via `page.request` do Playwright (que não passa pelo CORS do browser).
  app.enableCors({
    origin: webOrigins,
    credentials: true,
    methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    // O nome do arquivo baixado vem neste cabeçalho; sem expor, a web em outra origem não o lê.
    exposedHeaders: ["Content-Disposition"],
  });
  app.setGlobalPrefix("api");

  // Fase 1 (doc 10 §3): primeiros DTOs reais com corpo de requisição (bootstrap de
  // organização, convite de usuário) — `whitelist` descarta campo não declarado no DTO em
  // vez de deixá-lo passar silenciosamente para o service; `forbidNonWhitelisted` rejeita
  // (400) em vez de descartar, expondo erro de integração cedo em vez de dado ignorado
  // silenciosamente.
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      // CMCRM-024 (QA E2E 08/11/2026): sem isto, erro de validação vai pra tela com a
      // mensagem padrão do class-validator -- sempre em inglês, sempre com o nome técnico
      // do campo ("value must not be less than 0").
      exceptionFactory: exceptionFactoryEmPortugues,
    }),
  );

  // OpenAPI real servido pela própria API (doc 06 §21.2 "OpenAPI integrado") — fonte do
  // codegen de packages/contracts (mesmo padrão do Spike 11, ADR 0011), não uma spec
  // escrita à mão.
  const config = new DocumentBuilder()
    .setTitle("CMCRM API")
    .setDescription("Gate F — backend de produção do CMCRM")
    .setVersion("0.1.0")
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, config);
  // CMCRM-P3-013 (Fase 3, segurança — Médio): estava incondicional em qualquer ambiente --
  // probe real confirmou GET /api/docs-json (122 rotas, incluindo administrativas/bootstrap)
  // acessível sem nenhuma autenticação. `packages/contracts` gera contra a API de DEV
  // (NODE_ENV != production), então desligar em produção não quebra o codegen.
  if (process.env.NODE_ENV !== "production") {
    SwaggerModule.setup("api/docs", app, document);
  }

  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port, "0.0.0.0");
  console.log(`CMCRM API ouvindo em http://localhost:${port}/api (docs em /api/docs)`);
}

void bootstrap();
