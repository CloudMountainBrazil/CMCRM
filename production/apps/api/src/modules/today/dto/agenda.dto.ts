import { ApiProperty } from "@nestjs/swagger";

/**
 * Fase 4 do doc 20 — um item da pauta do dia.
 *
 * A diferença entre isto e a lista que o Meu Dia já mostrava está em `reason`: nenhum item entra
 * na pauta sem dizer, com um número real, POR QUE está naquela posição. Uma lista ordenada sem
 * motivo é o que o vendedor já tinha — e é exatamente o que o achado A06 descreve.
 */
export class TodayAgendaItemDto {
  @ApiProperty({ enum: ["aprovacao", "tarefa_vencida", "oportunidade_parada", "lacuna_funil"] })
  kind!: "aprovacao" | "tarefa_vencida" | "oportunidade_parada" | "lacuna_funil";

  @ApiProperty()
  title!: string;

  /** O motivo, com o número real que o produziu — nunca um rótulo genérico. */
  @ApiProperty()
  reason!: string;

  /** Peso de ordenação: maior primeiro. Derivado do próprio motivo, nunca arbitrário. */
  @ApiProperty()
  weight!: number;

  /** A ação pronta: para onde ir para resolver este item. */
  @ApiProperty()
  route!: string;

  @ApiProperty()
  actionLabel!: string;

  @ApiProperty({ required: false, nullable: true })
  entityId!: string | null;
}
