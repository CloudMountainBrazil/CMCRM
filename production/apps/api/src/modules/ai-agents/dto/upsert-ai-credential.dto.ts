import { IsString, MinLength } from "class-validator";

/**
 * Fase 3 (doc 14 §2, decisões D01+D03) — corpo do cadastro/troca de chave de UM provedor.
 *
 * O provedor vem no path (`PUT /ai/credentials/:provider`), não aqui: a rota é o recurso, e
 * validá-lo no serviço contra a lista canônica evita duplicar o enum em dois lugares.
 *
 * Só a chave trafega, e só nesta direção — a resposta nunca a devolve (write-only, D03).
 */
export class UpsertAiCredentialDto {
  @IsString()
  @MinLength(10)
  apiKey!: string;
}
