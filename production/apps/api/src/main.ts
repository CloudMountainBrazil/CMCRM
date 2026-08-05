import "reflect-metadata";
import { ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { AppModule } from "./app.module.js";

async function bootstrap() {
  const app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter(), {
    logger: ["error", "warn", "log"],
  });

  const webOrigin = process.env.WEB_ORIGIN ?? "http://localhost:5173";
  app.enableCors({ origin: [webOrigin], credentials: true });
  app.setGlobalPrefix("api");

  // Fase 1 (doc 10 §3): primeiros DTOs reais com corpo de requisição (bootstrap de
  // organização, convite de usuário) — `whitelist` descarta campo não declarado no DTO em
  // vez de deixá-lo passar silenciosamente para o service; `forbidNonWhitelisted` rejeita
  // (400) em vez de descartar, expondo erro de integração cedo em vez de dado ignorado
  // silenciosamente.
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));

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
  SwaggerModule.setup("api/docs", app, document);

  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port, "0.0.0.0");
  console.log(`CMCRM API ouvindo em http://localhost:${port}/api (docs em /api/docs)`);
}

void bootstrap();
