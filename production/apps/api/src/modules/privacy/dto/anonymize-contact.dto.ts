import { ApiProperty } from "@nestjs/swagger";
import { IsIn, IsUUID } from "class-validator";

export class AnonymizeContactDto {
  @ApiProperty({ enum: ["pessoa", "lead"] })
  @IsIn(["pessoa", "lead"])
  subjectType!: "pessoa" | "lead";

  @ApiProperty()
  @IsUUID()
  subjectId!: string;
}
