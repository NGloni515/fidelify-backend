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
  MAX_DETAILS_LENGTH,
  MAX_TITLE_LENGTH,
  MAX_USES,
} from '../coupon-rules.js';

const CALENDAR_DAY = /^\d{4}-\d{2}-\d{2}$/;

export const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CreateCouponDto {
  @Transform(trim)
  @IsString({ message: 'Escribe el nombre del cupón' })
  @IsNotEmpty({ message: 'Escribe el nombre del cupón' })
  @MaxLength(MAX_TITLE_LENGTH, {
    message: `El nombre del cupón no puede pasar de ${MAX_TITLE_LENGTH} caracteres`,
  })
  title: string;

  @Transform((params) => trim(params) || undefined)
  @IsOptional()
  @IsString({ message: 'El detalle tiene que ser un texto' })
  @MaxLength(MAX_DETAILS_LENGTH, {
    message: `El detalle no puede pasar de ${MAX_DETAILS_LENGTH} caracteres`,
  })
  details?: string;

  @Matches(CALENDAR_DAY, { message: 'Elige desde qué día vale el cupón' })
  startsOn: string;

  @Matches(CALENDAR_DAY, { message: 'Elige hasta qué día vale el cupón' })
  endsOn: string;

  @IsOptional()
  @IsInt({ message: 'El límite de usos tiene que ser un número entero' })
  @Min(1, { message: 'El límite de usos tiene que ser de al menos 1' })
  @Max(MAX_USES, {
    message: `El límite de usos no puede pasar de ${MAX_USES.toLocaleString('es-EC')}`,
  })
  maxUses?: number;
}
