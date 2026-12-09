import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { PaymentMethod, TicketCategory } from '@prisma/client';

export class ConcessionOrderItemDto {
  @ApiProperty({ example: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  itemId: number;

  @ApiProperty({ example: 2 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10)
  quantity: number;
}

export class CreateBookingDto {
  @ApiProperty({ example: 1, description: 'ID suất chiếu' })
  @Type(() => Number)
  @IsInt()
  @IsNotEmpty()
  showtimeId: number;

  @ApiProperty({ example: [1, 2], description: 'Danh sách ID các ghế cần đặt' })
  @IsArray()
  @ArrayNotEmpty()
  @Type(() => Number)
  @IsInt({ each: true })
  seatIds: number[];

  @ApiProperty({
    enum: PaymentMethod,
    default: PaymentMethod.VNPAY,
    description: 'Phương thức thanh toán trực tuyến (VNPAY hoặc VIETQR)',
  })
  @IsEnum(PaymentMethod)
  paymentMethod: PaymentMethod;

  @ApiPropertyOptional({
    enum: TicketCategory,
    default: TicketCategory.ADULT,
    description: 'Đối tượng vé (ADULT, U22, CHILD, SENIOR)',
  })
  @IsOptional()
  @IsEnum(TicketCategory)
  ticketCategory?: TicketCategory;

  @ApiPropertyOptional({
    type: [ConcessionOrderItemDto],
    description: 'Danh sách combo bắp nước đặt kèm vé',
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ConcessionOrderItemDto)
  concessions?: ConcessionOrderItemDto[];

  @ApiPropertyOptional({
    example: 10,
    description: 'Số điểm thành viên muốn sử dụng để giảm giá (1 điểm = 1.000đ)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  usePoints?: number;
}

export class CreatePosBookingDto {
  @ApiProperty({ example: 1, description: 'ID suất chiếu' })
  @Type(() => Number)
  @IsInt()
  @IsNotEmpty()
  showtimeId: number;

  @ApiProperty({ example: [1], description: 'Danh sách ID các ghế bán tại quầy POS' })
  @IsArray()
  @ArrayNotEmpty()
  @Type(() => Number)
  @IsInt({ each: true })
  seatIds: number[];

  @ApiProperty({
    enum: PaymentMethod,
    default: PaymentMethod.CASH,
    description: 'Phương thức thanh toán tại quầy (CASH, POS_CARD, VIETQR)',
  })
  @IsEnum(PaymentMethod)
  paymentMethod: PaymentMethod;

  @ApiPropertyOptional({
    enum: TicketCategory,
    default: TicketCategory.ADULT,
  })
  @IsOptional()
  @IsEnum(TicketCategory)
  ticketCategory?: TicketCategory;

  @ApiPropertyOptional({ type: [ConcessionOrderItemDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ConcessionOrderItemDto)
  concessions?: ConcessionOrderItemDto[];

  @ApiPropertyOptional({ example: 'khachhang@gmail.com', description: 'Email nhận vé điện tử (tùy chọn)' })
  @IsOptional()
  @IsEmail({}, { message: 'Địa chỉ email không hợp lệ.' })
  customerEmail?: string;

  @ApiPropertyOptional({ example: 'Nguyễn Văn A', description: 'Tên khách hàng tại quầy (tùy chọn)' })
  @IsOptional()
  @IsString()
  customerName?: string;
}

export class CancelBookingDto {
  @ApiPropertyOptional({ example: 'Thay đổi lịch cá nhân', description: 'Lý do hủy vé' })
  @IsOptional()
  @IsString()
  reason?: string;
}

export class CheckInTicketDto {
  @ApiPropertyOptional({ description: 'Mã QR đã ký HMAC từ vé điện tử' })
  @IsOptional()
  @IsString()
  qrToken?: string;

  @ApiPropertyOptional({ description: 'Mã đặt vé (tra cứu dự phòng khi quét tay)' })
  @IsOptional()
  @IsString()
  bookingCode?: string;

  @ApiPropertyOptional({ description: 'ID vé cụ thể trong đơn' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  ticketId?: number;

  @ApiPropertyOptional({ description: 'Cho phép nhân viên soát vé sớm hơn khung giờ chuẩn' })
  @IsOptional()
  @IsBoolean()
  forceOverride?: boolean;
}
