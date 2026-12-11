import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { MAX_DETAILS_LENGTH, MAX_TITLE_LENGTH } from '../coupon-rules.js';
import { trim } from './create-coupon.dto.js';

export class UpdateBirthdayCouponDto {
  @IsBoolean({ message: 'Indica si el regalo de cumpleaños está activo' })
  active: boolean;

  @Transform(trim)
  @IsString({ message: 'Escribe qué le regalas al cliente' })
  @IsNotEmpty({ message: 'Escribe qué le regalas al cliente' })
  @MaxLength(MAX_TITLE_LENGTH, {
    message: `El regalo no puede pasar de ${MAX_TITLE_LENGTH} caracteres`,
  })
  title: string;

  @Transform((params) => trim(params) || undefined)
  @IsOptional()
  @IsString({ message: 'El detalle tiene que ser un texto' })
  @MaxLength(MAX_DETAILS_LENGTH, {
    message: `El detalle no puede pasar de ${MAX_DETAILS_LENGTH} caracteres`,
  })
  details?: string;
}
