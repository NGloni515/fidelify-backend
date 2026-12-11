import { Transform } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  MAX_PROGRAM_NAME_LENGTH,
  MAX_REWARD_LENGTH,
  MAX_STAMPS,
  MIN_STAMPS,
} from '../card-rules.js';

const HEX = /^#[0-9A-F]{6}$/;
const HEX_MESSAGE = 'Cada color tiene que ser un código como #591223';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

const upper = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toUpperCase() : value;

export class UpdateCardDto {
  @IsOptional()
  @Transform(trim)
  @IsString({ message: 'Escribe el nombre de la tarjeta' })
  @IsNotEmpty({ message: 'Escribe el nombre de la tarjeta' })
  @MaxLength(MAX_PROGRAM_NAME_LENGTH, {
    message: `El nombre de la tarjeta no puede pasar de ${MAX_PROGRAM_NAME_LENGTH} caracteres`,
  })
  programName?: string;

  @IsOptional()
  @Transform(trim)
  @IsString({ message: 'Escribe cuál es el premio' })
  @IsNotEmpty({ message: 'Escribe cuál es el premio' })
  @MaxLength(MAX_REWARD_LENGTH, {
    message: `El premio no puede pasar de ${MAX_REWARD_LENGTH} caracteres`,
  })
  rewardText?: string;

  @IsOptional()
  @IsInt({ message: 'Los sellos por premio tienen que ser un número entero' })
  @Min(MIN_STAMPS, {
    message: `La tarjeta tiene que pedir al menos ${MIN_STAMPS} sello`,
  })
  @Max(MAX_STAMPS, {
    message: `La tarjeta puede pedir hasta ${MAX_STAMPS} sellos`,
  })
  stampsRequired?: number;

  @IsOptional()
  @Transform(upper)
  @Matches(HEX, { message: HEX_MESSAGE })
  backgroundColor?: string;

  @IsOptional()
  @Transform(upper)
  @Matches(HEX, { message: HEX_MESSAGE })
  foregroundColor?: string;

  @IsOptional()
  @Transform(upper)
  @Matches(HEX, { message: HEX_MESSAGE })
  labelColor?: string;
}
