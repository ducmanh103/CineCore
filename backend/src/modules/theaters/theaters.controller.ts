import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { TheatersService } from './theaters.service';
import { Public } from '../../common/decorators/public.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser, AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { RoleName } from '@prisma/client';
import {
  CreateRoomDto,
  CreateTheaterDto,
  UpdateRoomDto,
  UpdateRoomSeatMapDto,
  UpdateTheaterDto,
} from './dto/theater.dto';

@ApiTags('Theaters')
@Controller('theaters')
export class TheatersController {
  constructor(private readonly theatersService: TheatersService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Lấy danh sách các cụm rạp chiếu' })
  @ApiQuery({ name: 'includeInactive', required: false, type: Boolean })
  async findAll(@Query('includeInactive') includeInactive?: string) {
    return this.theatersService.findAll(includeInactive === 'true');
  }

  @Get('rooms/:roomId/seat-map')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(RoleName.ADMIN, RoleName.THEATER_MANAGER)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Lấy sơ đồ ghế thiết kế của phòng chiếu (Admin / Theater Manager)' })
  async getRoomSeatMap(
    @Param('roomId', ParseIntPipe) roomId: number,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.theatersService.getRoomSeatMap(roomId, actor);
  }

  @Put('rooms/:roomId/seat-map')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(RoleName.ADMIN, RoleName.THEATER_MANAGER)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Lưu thiết kế sơ đồ ghế phòng chiếu (loại ghế, lối đi, bảo trì)' })
  async updateRoomSeatMap(
    @Param('roomId', ParseIntPipe) roomId: number,
    @Body() dto: UpdateRoomSeatMapDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.theatersService.updateRoomSeatMap(roomId, dto, actor);
  }

  @Patch('rooms/:roomId')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(RoleName.ADMIN, RoleName.THEATER_MANAGER)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Cập nhật thông tin / trạng thái phòng chiếu' })
  async updateRoom(
    @Param('roomId', ParseIntPipe) roomId: number,
    @Body() dto: UpdateRoomDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.theatersService.updateRoom(roomId, dto, actor);
  }

  @Post()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(RoleName.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Tạo cụm rạp chiếu mới (Admin)' })
  async createTheater(
    @Body() dto: CreateTheaterDto,
    @CurrentUser() admin: AuthenticatedUser,
  ) {
    return this.theatersService.createTheater(dto, admin);
  }

  @Patch(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(RoleName.ADMIN, RoleName.THEATER_MANAGER)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Cập nhật cụm rạp (Admin hoặc Quản lý rạp phụ trách)' })
  async updateTheater(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateTheaterDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.theatersService.updateTheater(id, dto, actor);
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(RoleName.ADMIN)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Xóa hoặc tạm ngưng cụm rạp (Admin)' })
  async deleteTheater(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() admin: AuthenticatedUser,
  ) {
    return this.theatersService.deleteTheater(id, admin);
  }

  @Post(':theaterId/rooms')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(RoleName.ADMIN, RoleName.THEATER_MANAGER)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Thêm phòng chiếu mới và tự động sinh sơ đồ ghế' })
  async createRoom(
    @Param('theaterId', ParseIntPipe) theaterId: number,
    @Body() dto: CreateRoomDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.theatersService.createRoom(theaterId, dto, actor);
  }

  @Public()
  @Get(':id')
  @ApiOperation({ summary: 'Chi tiết cụm rạp và các phòng chiếu' })
  async findById(@Param('id', ParseIntPipe) id: number) {
    return this.theatersService.findById(id);
  }
}
