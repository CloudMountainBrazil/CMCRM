import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from "class-validator";

/** Uma conversa é com um colega (`peer`) ou num grupo (`group`): exatamente um dos dois. */
export class LetterTarget {
  @IsOptional() @IsUUID() peer?: string;
  @IsOptional() @IsUUID() group?: string;
}
export class SendLetter extends LetterTarget {
  @IsUUID() requestId!: string;
  @IsString() @Matches(/\S/u) @MaxLength(4000) text!: string;
}
export class FindLetters extends LetterTarget {
  @IsOptional() @IsString() @MaxLength(80) query?: string;
  @IsOptional() @Matches(/^[1-9]\d{0,17}$/) before?: string;
}
export class CreateTeamGroup {
  @IsString() @Matches(/\S/u) @MaxLength(80) name!: string;
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(49)
  @IsUUID(undefined, { each: true })
  members!: string[];
}
export class ChangeTeamMembers {
  @IsOptional() @IsArray() @ArrayMaxSize(49) @IsUUID(undefined, { each: true }) add?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(49) @IsUUID(undefined, { each: true }) remove?: string[];
}
