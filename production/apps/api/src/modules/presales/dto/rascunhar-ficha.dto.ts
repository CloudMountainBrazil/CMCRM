import { ArrayMaxSize, IsArray, IsOptional, IsUUID } from "class-validator";

/** Os arquivos que a IA pode ler para propor a ficha. Sem a lista, nenhum. */
export class RascunharFichaDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID("4", { each: true })
  documentIds?: string[];
}
