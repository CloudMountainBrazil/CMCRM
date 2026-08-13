import { ApiProperty } from "@nestjs/swagger";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from "class-validator";

/** doc 14 Fase 5 escopo 5 — ação em lote da aba de Qualidade dos dados / Pipeline em risco. */
export class BulkActionDto {
  @ApiProperty({ enum: ["criar_tarefa", "atribuir_responsavel"] })
  @IsIn(["criar_tarefa", "atribuir_responsavel"])
  action!: "criar_tarefa" | "atribuir_responsavel";

  @ApiProperty({ enum: ["opportunity", "company"] })
  @IsIn(["opportunity", "company"])
  entity!: "opportunity" | "company";

  /** Teto de 100 também no DTO: o serviço recusa acima disso, mas barrar na borda evita
   * desserializar um corpo gigante antes de rejeitar. */
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsUUID("4", { each: true })
  entityIds!: string[];

  @ApiProperty({ required: false })
  @IsOptional()
  @IsUUID()
  assigneeUserId?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  taskTitle?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsISO8601()
  dueAt?: string;
}
