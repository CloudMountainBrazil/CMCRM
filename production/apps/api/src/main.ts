import "reflect-metadata";
import { readFileSync } from "node:fs";
import fastifyHelmet from "@fastify/helmet";
import fastifyMultipart from "@fastify/multipart";
import { ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { AppModule } from "./app.module.js";
import { SECURITY_HEADERS_OPTIONS } from "./security-headers.config.js";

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
  // Fase 5 (doc 10 §3, achado real desta fase): `rawBody: true` é a opção NATIVA do NestJS
  // (Express e Fastify) para preservar o corpo bruto ao lado do corpo já parseado — tentativa
  // inicial de registrar um `addContentTypeParser("application/json", ...)` manual quebrou o
  // boot com `FastifyError: Content type parser 'application/json' already present` (o
  // próprio `FastifyAdapter.registerParserMiddleware()` do Nest já registra o parser padrão
  // durante `app.init()`/`listen()`; um parser manual adicionado antes colide com ele — só
  // reproduzível rodando o servidor de verdade, não no `typecheck`). Necessário para validar
  // a assinatura HMAC do webhook do WhatsApp (`X-Hub-Signature-256`, ADR 0007 §4.1) antes de
  // qualquer parse — `request.rawBody` fica disponível no app inteiro.
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter(httpsOptions ? { https: httpsOptions } : {}),
    {
      logger: ["error", "warn", "log"],
      rawBody: true,
    },
  );

  // Fase 2 (doc 10 §3): primeiro upload real da API (import de CSV de Empresas) — plugin
  // Fastify nativo, não Multer/`@nestjs/platform-express` (fora da stack Fastify, doc 06
  // §21.2). Limite de tamanho de arquivo é defesa de borda (não o critério de negócio "limite
  // do plano", que é aplicado por linha em `CompaniesService.importCsv`).
  await app.register(fastifyMultipart, { limits: { fileSize: 10 * 1024 * 1024 } });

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
    .addHook("onSend", async (_request, reply) => {
      reply.header("Cache-Control", "no-store");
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
  });
  app.setGlobalPrefix("api");

  // Fase 1 (doc 10 §3): primeiros DTOs reais com corpo de requisição (bootstrap de
  // organização, convite de usuário) — `whitelist` descarta campo não declarado no DTO em
  // vez de deixá-lo passar silenciosamente para o service; `forbidNonWhitelisted` rejeita
  // (400) em vez de descartar, expondo erro de integração cedo em vez de dado ignorado
  // silenciosamente.
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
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
