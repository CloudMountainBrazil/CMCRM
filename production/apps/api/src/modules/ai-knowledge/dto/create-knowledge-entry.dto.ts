import { IsArray, IsNotEmpty, IsOptional, IsString } from "class-validator";

export class CreateKnowledgeEntryDto {
  @IsString()
  @IsNotEmpty()
  title!: string;

  @IsString()
  @IsNotEmpty()
  content!: string;

  @IsArray()
  @IsOptional()
  tags?: string[];

  @IsString()
  @IsOptional()
  source?: string;
}
