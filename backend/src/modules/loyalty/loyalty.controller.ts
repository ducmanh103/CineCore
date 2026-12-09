import {
  Controller,
  Get,
  Patch,
  Param,
  Body,
  ParseIntPipe,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { LoyaltyService } from './loyalty.service';
import { AdjustMemberDto } from './dto/loyalty.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { RoleName } from '@prisma/client';

@ApiTags('Loyalty')
@Controller('loyalty')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth()
export class LoyaltyController {
  constructor(private readonly loyaltyService: LoyaltyService) {}

  @Get('me')
  @ApiOperation({ summary: 'Xem thông tin hạng thành viên, điểm thưởng và sổ cái giao dịch điểm' })
  async getMe(@CurrentUser() user: AuthenticatedUser) {
    return this.loyaltyService.getMemberProfile(user.id);
  }

  @Get('members')
  @UseGuards(RolesGuard)
  @Roles(RoleName.ADMIN)
  @ApiOperation({ summary: 'Danh sách thành viên và điểm tích lũy (Admin)' })
  async getMembers() {
    return this.loyaltyService.getAllMembers();
  }

  @Patch('members/:userId/adjust')
  @UseGuards(RolesGuard)
  @Roles(RoleName.ADMIN)
  @ApiOperation({ summary: 'Điều chỉnh điểm hoặc gắn hạng U22/VIP cho thành viên (Admin)' })
  async adjustMember(
    @Param('userId', ParseIntPipe) userId: number,
    @Body() dto: AdjustMemberDto,
    @CurrentUser() admin: AuthenticatedUser,
  ) {
    return this.loyaltyService.adjustMember(admin.id, userId, dto);
  }
}
