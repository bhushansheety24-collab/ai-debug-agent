import { IsString, Matches, MaxLength, ValidateIf } from 'class-validator';

/** Unlike IsOptional, this does not let null through. */
const IfPresent = () =>
  ValidateIf((_object, value: unknown) => value !== undefined);

export class AnalyzeErrorDto {
  @IsString()
  @MaxLength(20_000)
  @Matches(/\S/, { message: 'errorMessage should not be empty' })
  errorMessage: string;

  @IfPresent()
  @IsString()
  @MaxLength(50_000)
  codeSnippet?: string;

  @IfPresent()
  @IsString()
  @MaxLength(50)
  language?: string;
}
