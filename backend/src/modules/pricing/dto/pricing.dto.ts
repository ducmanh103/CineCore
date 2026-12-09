import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  DayType,
  PriceAdjustmentType,
  SeatType,
  TicketCategory,
  TimeSlot,
} from '@prisma/client';

export class QuoteConcessionItemDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  itemId: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10)
  quantity: number;
}

export class PricingQuoteDto {
  @ApiProperty({ example: 1 })
  @Type(() => Number)
  @IsInt()
  showtimeId: number;

  @ApiPropertyOptional({ example: [1, 2] })
  @IsOptional()
  @IsArray()
  @Type(() => Number)
  @IsInt({ each: true })
  seatIds?: number[];

  @ApiPropertyOptional({ enum: TicketCategory, default: TicketCategory.ADULT })
  @IsOptional()
  @IsEnum(TicketCategory)
  ticketCategory?: TicketCategory;

  @ApiPropertyOptional({ type: [QuoteConcessionItemDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => QuoteConcessionItemDto)
  concessions?: QuoteConcessionItemDto[];

  @ApiPropertyOptional({ example: 10 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  usePoints?: number;
}

export class CreatePricingRuleDto {
  @ApiProperty({ example: 'Thứ Tư vui vẻ (Đồng giá 2D)' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiPropertyOptional({ example: '2D' })
  @IsOptional()
  @IsString()
  screenType?: string | null;

  @ApiPropertyOptional({ enum: SeatType })
  @IsOptional()
  @IsEnum(SeatType)
  seatType?: SeatType | null;

  @ApiProperty({ enum: DayType, default: DayType.ALL })
  @IsEnum(DayType)
  dayType: DayType;

  @ApiProperty({ enum: TimeSlot, default: TimeSlot.ALL })
  @IsEnum(TimeSlot)
  timeSlot: TimeSlot;

  @ApiProperty({ enum: TicketCategory, default: TicketCategory.ADULT })
  @IsEnum(TicketCategory)
  ticketCategory: TicketCategory;

  @ApiProperty({ enum: PriceAdjustmentType })
  @IsEnum(PriceAdjustmentType)
  adjustmentType: PriceAdjustmentType;

  @ApiProperty({ example: 50000 })
  @Type(() => Number)
  @IsNumber()
  amount: number;

  @ApiPropertyOptional({ example: 50, description: 'Số lớn hơn có độ ưu tiên cao hơn' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  priority?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdatePricingRuleDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  screenType?: string | null;

  @IsOptional()
  @IsEnum(SeatType)
  seatType?: SeatType | null;

  @IsOptional()
  @IsEnum(DayType)
  dayType?: DayType;

  @IsOptional()
  @IsEnum(TimeSlot)
  timeSlot?: TimeSlot;

  @IsOptional()
  @IsEnum(TicketCategory)
  ticketCategory?: TicketCategory;

  @IsOptional()
  @IsEnum(PriceAdjustmentType)
  adjustmentType?: PriceAdjustmentType;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  amount?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  priority?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateHolidayDto {
  @ApiProperty({ example: '2026-09-02' })
  @IsDateString()
  date: string;

  @ApiProperty({ example: 'Ngày Quốc Khánh 2/9' })
  @IsString()
  @IsNotEmpty()
  name: string;
}
