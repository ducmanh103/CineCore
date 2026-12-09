import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { MembershipTier } from '@prisma/client';

export class AdjustMemberDto {
  @ApiPropertyOptional({ example: 20, description: 'Số điểm cộng (+) hoặc trừ (-)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  pointsDelta?: number;

  @ApiPropertyOptional({ enum: MembershipTier, description: 'Cập nhật hạng thành viên (VD: U22, VIP)' })
  @IsOptional()
  @IsEnum(MembershipTier)
  membershipTier?: MembershipTier;

  @ApiProperty({ example: 'Xác minh thẻ HSSV U22 tại quầy' })
  @IsString()
  @IsNotEmpty()
  reason: string;
}
