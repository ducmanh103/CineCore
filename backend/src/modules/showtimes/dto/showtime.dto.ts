import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMinSize,
  IsArray,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsString,
  Min,
  MinLength,
} from 'class-validator';
import { Type } from 'class-transformer';

export class CreateShowtimeDto {
  @ApiProperty({ example: 1, description: 'ID bộ phim' })
  @Type(() => Number)
  @IsInt()
  @IsNotEmpty()
  movieId: number;

  @ApiProperty({ example: 1, description: 'ID phòng chiếu' })
  @Type(() => Number)
  @IsInt()
  @IsNotEmpty()
  roomId: number;

  @ApiProperty({ example: '2026-12-20T19:00:00.000Z', description: 'Thời gian bắt đầu suất chiếu (ISO 8601)' })
  @IsString()
  @IsNotEmpty()
  startTime: string;

  @ApiProperty({ example: 95000, description: 'Giá vé cơ bản (VNĐ)' })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  price: number;
}

export class BulkCreateShowtimeDto {
  @ApiProperty({ example: 1, description: 'ID bộ phim' })
  @Type(() => Number)
  @IsInt()
  @IsNotEmpty()
  movieId: number;

  @ApiProperty({ example: 1, description: 'ID phòng chiếu' })
  @Type(() => Number)
  @IsInt()
  @IsNotEmpty()
  roomId: number;

  @ApiProperty({
    example: ['2026-12-20', '2026-12-21'],
    description: 'Danh sách ngày chiếu (YYYY-MM-DD)',
  })
  @IsArray()
  @ArrayMinSize(1)
  @IsString({ each: true })
  dates: string[];

  @ApiProperty({
    example: ['09:30', '13:00', '16:30', '20:00'],
    description: 'Các khung giờ bắt đầu chiếu trong ngày (HH:mm theo giờ VN +07:00)',
  })
  @IsArray()
  @ArrayMinSize(1)
  @IsString({ each: true })
  timeSlots: string[];

  @ApiProperty({ example: 95000, description: 'Giá vé cơ bản (VNĐ)' })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  price: number;
}

export class EmergencyCancelShowtimeDto {
  @ApiProperty({
    example: 'Sự cố mất điện cục bộ tại phòng chiếu IMAX',
    description: 'Lý do hủy suất chiếu khẩn cấp',
  })
  @IsString()
  @IsNotEmpty()
  @MinLength(5, { message: 'Vui lòng nhập lý do hủy suất chiếu tối thiểu 5 ký tự.' })
  reason: string;
}
