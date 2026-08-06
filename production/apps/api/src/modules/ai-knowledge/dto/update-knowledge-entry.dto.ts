import { IsArray, IsBoolean, IsOptional, IsString } from "class-validator";

export class UpdateKnowledgeEntryDto {
  @IsString()
  @IsOptional()
  title?: string;

  @IsString()
  @IsOptional()
  content?: string;

  @IsArray()
  @IsOptional()
  tags?: string[];

  @IsString()
  @IsOptional()
  source?: string;

  @IsBoolean()
  @IsOptional()
  archived?: boolean;
}
