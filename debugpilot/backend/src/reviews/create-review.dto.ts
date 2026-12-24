import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

export class CreateReviewDto {
  @IsIn(['APPROVED', 'REJECTED'])
  decision: 'APPROVED' | 'REJECTED';

  /** From GET, so that nobody decides about a fix they have not seen. */
  @Matches(/^[0-9a-f]{64}$/, {
    message: 'fixId must be the fixId of the reviewed fix',
  })
  fixId: string;

  @IsOptional()
  @IsString()
  @MaxLength(2_000)
  // PostgreSQL text cannot store NUL characters.
  @Matches(/^[^\0]*$/, { message: 'comment must not contain NUL characters' })
  comment?: string;

  /** Needed to approve a fix that the tests do not prove. */
  @IsOptional()
  @IsBoolean()
  acceptUnproven?: boolean;
}
