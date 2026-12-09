import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { RoomStatus, SeatStatus, SeatType } from '@prisma/client';

export class CreateTheaterDto {
  @ApiProperty({ example: 'CineCore Thủ Đức' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ example: '216 Võ Văn Ngân, Thủ Đức' })
  @IsString()
  @IsNotEmpty()
  address: string;

  @ApiProperty({ example: 'TP. Hồ Chí Minh' })
  @IsString()
  @IsNotEmpty()
  city: string;

  @ApiPropertyOptional({ example: '028 3899 9999' })
  @IsOptional()
  @IsString()
  phone?: string;

  @ApiPropertyOptional({ example: '08:00' })
  @IsOptional()
  @IsString()
  openTime?: string;

  @ApiPropertyOptional({ example: '23:30' })
  @IsOptional()
  @IsString()
  closeTime?: string;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateTheaterDto {
  @ApiPropertyOptional({ example: 'CineCore Nguyễn Huệ Flagship' })
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional({ example: '123 Nguyễn Huệ, Quận 1' })
  @IsOptional()
  @IsString()
  address?: string;

  @ApiPropertyOptional({ example: 'TP. Hồ Chí Minh' })
  @IsOptional()
  @IsString()
  city?: string;

  @ApiPropertyOptional({ example: '028 3822 1234' })
  @IsOptional()
  @IsString()
  phone?: string;

  @ApiPropertyOptional({ example: '08:00' })
  @IsOptional()
  @IsString()
  openTime?: string;

  @ApiPropertyOptional({ example: '23:59' })
  @IsOptional()
  @IsString()
  closeTime?: string;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateRoomDto {
  @ApiProperty({ example: 'Phòng 3 (IMAX)' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiPropertyOptional({ example: 'IMAX Laser 4K' })
  @IsOptional()
  @IsString()
  screenType?: string;

  @ApiPropertyOptional({ example: 6, minimum: 1, maximum: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(20)
  rowsCount?: number;

  @ApiPropertyOptional({ example: 10, minimum: 4, maximum: 24 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(4)
  @Max(24)
  colsCount?: number;

  @ApiPropertyOptional({ example: 20, minimum: 0, maximum: 90 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(90)
  cleaningBufferMinutes?: number;

  @ApiPropertyOptional({ example: true, description: 'Tự động đánh dấu hàng cuối là ghế đôi' })
  @IsOptional()
  @IsBoolean()
  coupleLastRow?: boolean;
}

export class UpdateRoomDto {
  @ApiPropertyOptional({ example: 'Phòng 3 (Gold Class)' })
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional({ example: 'Gold Class 3D' })
  @IsOptional()
  @IsString()
  screenType?: string;

  @ApiPropertyOptional({ enum: RoomStatus, example: RoomStatus.ACTIVE })
  @IsOptional()
  @IsEnum(RoomStatus)
  status?: RoomStatus;

  @ApiPropertyOptional({ example: 20, minimum: 0, maximum: 90 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(90)
  cleaningBufferMinutes?: number;
}

export class SeatLayoutCellDto {
  @ApiPropertyOptional({ example: 101 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  id?: number;

  @ApiProperty({ example: 'A' })
  @IsString()
  @IsNotEmpty()
  seatRow: string;

  @ApiProperty({ example: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(30)
  seatNumber: number;

  @ApiProperty({ enum: SeatType, example: SeatType.STANDARD })
  @IsEnum(SeatType)
  seatType: SeatType;

  @ApiProperty({ enum: SeatStatus, example: SeatStatus.ACTIVE })
  @IsEnum(SeatStatus)
  status: SeatStatus;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  isAisleAfter?: boolean;

  @ApiPropertyOptional({ example: 'D-1-2', nullable: true })
  @IsOptional()
  @IsString()
  coupleGroupId?: string | null;
}

export class UpdateRoomSeatMapDto {
  @ApiPropertyOptional({ example: 5 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(20)
  rowsCount?: number;

  @ApiPropertyOptional({ example: 10 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(4)
  @Max(24)
  colsCount?: number;

  @ApiProperty({ type: [SeatLayoutCellDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => SeatLayoutCellDto)
  seats: SeatLayoutCellDto[];
}
