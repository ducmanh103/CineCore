import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Min,
} from 'class-validator';
import { ConcessionCategory, ConcessionPickupStatus } from '@prisma/client';

export class CreateConcessionItemDto {
  @ApiProperty({ example: 'Combo Solo Điện Ảnh' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiPropertyOptional({ example: '01 Bắp Rang Bơ Lớn + 01 Nước Ngọt 32oz' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty({ enum: ConcessionCategory, default: ConcessionCategory.COMBO })
  @IsEnum(ConcessionCategory)
  category: ConcessionCategory;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  imageUrl?: string;

  @ApiProperty({ example: 79000 })
  @Type(() => Number)
  @IsNumber()
  @Min(1000)
  price: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  sortOrder?: number;
}

export class UpdateConcessionItemDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ enum: ConcessionCategory })
  @IsOptional()
  @IsEnum(ConcessionCategory)
  category?: ConcessionCategory;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  imageUrl?: string;

  @ApiPropertyOptional()
  @Type(() => Number)
  @IsOptional()
  @IsNumber()
  @Min(1000)
  price?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  sortOrder?: number;
}

export class UpsertTheaterStockDto {
  @ApiProperty({ example: 1 })
  @Type(() => Number)
  @IsInt()
  theaterId: number;

  @ApiProperty({ example: 1 })
  @Type(() => Number)
  @IsInt()
  itemId: number;

  @ApiProperty({ example: 50 })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  stockQuantity: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isAvailable?: boolean;
}

export class UpdatePickupStatusDto {
  @ApiProperty({
    enum: [
      ConcessionPickupStatus.PENDING,
      ConcessionPickupStatus.PREPARING,
      ConcessionPickupStatus.PICKED_UP,
    ],
  })
  @IsEnum(ConcessionPickupStatus)
  status: ConcessionPickupStatus;
}
