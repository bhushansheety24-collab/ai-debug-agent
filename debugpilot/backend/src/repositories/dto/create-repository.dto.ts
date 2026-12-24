import { IsString, MaxLength } from 'class-validator';

export class CreateRepositoryDto {
  /** The exact format is checked by parseGitHubUrl. */
  @IsString()
  @MaxLength(200)
  repositoryUrl: string;
}
