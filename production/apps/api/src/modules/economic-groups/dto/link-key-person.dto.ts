import { ApiProperty } from "@nestjs/swagger";
import { IsOptional, IsString, IsUUID } from "class-validator";

export class LinkKeyPersonDto {
  @ApiProperty()
  @IsUUID()
  personId!: string;

  @ApiProperty({ required: false, description: "Por que esta pessoa é estratégica para o grupo" })
  @IsOptional()
  @IsString()
  note?: string;
}
