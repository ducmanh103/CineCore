import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  MessageBody,
  ConnectedSocket,
} from '@nestjs/websockets';
import { Logger } from '@nestjs/common';
import { Server, Socket } from 'socket.io';

export interface SeatStatusUpdatePayload {
  seatId: number;
  status: 'AVAILABLE' | 'PENDING' | 'BOOKED';
  heldByUserId?: number | null;
  heldUntil?: string | null;
}

const wsOrigins = Array.from(
  new Set(
    [
      process.env.FRONTEND_URL || 'http://localhost:5173',
      ...(process.env.CORS_ORIGINS ? process.env.CORS_ORIGINS.split(',') : []),
      'http://localhost:3000',
      'http://localhost',
      'http://localhost:8080',
    ]
      .map((s) => s.trim())
      .filter(Boolean),
  ),
);

@WebSocketGateway({
  namespace: '/seats',
  cors: {
    origin: wsOrigins,
    credentials: true,
  },
})
export class SeatsGateway {
  private readonly logger = new Logger(SeatsGateway.name);

  @WebSocketServer()
  server: Server;

  private getRoomName(showtimeId: number): string {
    return `showtime:${showtimeId}`;
  }

  @SubscribeMessage('joinShowtime')
  handleJoinShowtime(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { showtimeId: number } | number,
  ) {
    const showtimeId = typeof data === 'number' ? data : Number(data?.showtimeId);
    if (!Number.isFinite(showtimeId) || showtimeId <= 0) return { joined: false };

    const room = this.getRoomName(showtimeId);
    client.join(room);
    return { joined: true, room };
  }

  @SubscribeMessage('leaveShowtime')
  handleLeaveShowtime(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { showtimeId: number } | number,
  ) {
    const showtimeId = typeof data === 'number' ? data : Number(data?.showtimeId);
    if (!Number.isFinite(showtimeId) || showtimeId <= 0) return { left: false };

    const room = this.getRoomName(showtimeId);
    client.leave(room);
    return { left: true, room };
  }

  emitSeatsUpdated(showtimeId: number, updates: SeatStatusUpdatePayload[]): void {
    if (!this.server || !updates.length) return;
    try {
      this.server.to(this.getRoomName(showtimeId)).emit('seatsUpdated', {
        showtimeId,
        updates,
        timestamp: new Date().toISOString(),
      });
    } catch (err: any) {
      this.logger.warn(`Không thể phát sự kiện seatsUpdated: ${err.message}`);
    }
  }

  emitShowtimeCancelled(showtimeId: number, reason: string): void {
    if (!this.server) return;
    try {
      this.server.to(this.getRoomName(showtimeId)).emit('showtimeCancelled', {
        showtimeId,
        reason,
        timestamp: new Date().toISOString(),
      });
    } catch (err: any) {
      this.logger.warn(`Không thể phát sự kiện showtimeCancelled: ${err.message}`);
    }
  }
}
