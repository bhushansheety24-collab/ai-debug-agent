import {
  IsBoolean,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';

export class CreateDebugJobDto {
  @IsUUID()
  repositoryId: string;

  @IsString()
  @MaxLength(20_000)
  @Matches(/\S/, { message: 'errorMessage should not be empty' })
  // PostgreSQL text cannot store NUL characters.
  @Matches(/^[^\0]*$/, {
    message: 'errorMessage must not contain NUL characters',
  })
  errorMessage: string;

  @Matches(/^[0-9a-f]{4,40}$/i, {
    message: 'commitSha must be a full or abbreviated Git commit SHA',
  })
  commitSha: string;

  /** Runs all steps up to the review by itself. */
  @IsOptional()
  @IsBoolean()
  autoRun?: boolean;
}
