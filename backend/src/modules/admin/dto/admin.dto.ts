import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsInt, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { Type } from 'class-transformer';
import { RefundStatus, RoleName, UserStatus } from '@prisma/client';

export class UpdateUserStatusDto {
  @ApiProperty({ enum: UserStatus, example: UserStatus.LOCKED, description: 'Trạng thái tài khoản mới' })
  @IsEnum(UserStatus)
  @IsNotEmpty()
  status: UserStatus;
}

export class UpdateUserAssignmentDto {
  @ApiProperty({ enum: RoleName, example: RoleName.THEATER_MANAGER, description: 'Vai trò mới của người dùng' })
  @IsEnum(RoleName)
  @IsNotEmpty()
  role: RoleName;

  @ApiPropertyOptional({
    example: 1,
    nullable: true,
    description: 'ID cụm rạp phụ trách (bắt buộc cho THEATER_MANAGER / STAFF, null cho ADMIN / CUSTOMER)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  theaterId?: number | null;
}

export class ProcessRefundDto {
  @ApiProperty({
    enum: RefundStatus,
    example: RefundStatus.COMPLETED,
    description: 'Trạng thái xử lý yêu cầu hoàn tiền (APPROVED, REJECTED, COMPLETED)',
  })
  @IsEnum(RefundStatus)
  @IsNotEmpty()
  status: RefundStatus;

  @ApiPropertyOptional({ example: 'Đã hoàn tiền về thẻ ngân hàng', description: 'Ghi chú xử lý' })
  @IsOptional()
  @IsString()
  note?: string;
}
