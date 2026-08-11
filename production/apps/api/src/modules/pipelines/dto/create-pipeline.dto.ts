import { ApiProperty } from "@nestjs/swagger";
import { IsString, MinLength } from "class-validator";

export class CreatePipelineDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  name!: string;
}
