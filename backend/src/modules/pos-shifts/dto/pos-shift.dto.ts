import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsNumber, IsOptional, IsString, Min } from 'class-validator';
import { Type } from 'class-transformer';

export class OpenPosShiftDto {
  @ApiPropertyOptional({ example: 1, description: 'ID cụm rạp mở ca (Admin bắt buộc truyền, Staff/Manager tự lấy theo rạp được phân công)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  theaterId?: number;

  @ApiProperty({ example: 1000000, description: 'Tiền mặt đầu ca trong két (VNĐ)' })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  openingCash: number;

  @ApiPropertyOptional({ example: 'Ca sáng phòng vé #1' })
  @IsOptional()
  @IsString()
  notes?: string;
}

export class ClosePosShiftDto {
  @ApiProperty({ example: 1550000, description: 'Tiền mặt thực tế kiểm đếm cuối ca (VNĐ)' })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  closingCash: number;

  @ApiPropertyOptional({ example: 'Bàn giao đủ tiền mặt cuối ca' })
  @IsOptional()
  @IsString()
  notes?: string;
}
