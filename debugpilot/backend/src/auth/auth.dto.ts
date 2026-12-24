import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class LoginDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(254)
  email: string;

  @IsString()
  @MaxLength(200)
  password: string;
}

export class RegisterDto extends LoginDto {
  @IsString()
  @MaxLength(100)
  @Matches(/\S/, { message: 'name should not be empty' })
  @Matches(/^\P{Cc}*$/u, {
    message: 'name must not contain control characters',
  })
  name: string;

  @IsString()
  @MinLength(10)
  @MaxLength(200)
  declare password: string;
}
