import { ForbiddenException } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import { AuthenticatedUser } from '../decorators/current-user.decorator';

/**
 * Enforces branch-level access control for THEATER_MANAGER and STAFF.
 * ADMIN retains system-wide access across all theaters.
 * Returns the resolved theaterId scope (null for unrestricted ADMIN).
 */
export function resolveUserTheaterScope(
  user?: Pick<AuthenticatedUser, 'role' | 'theaterId'> | null,
): number | null {
  if (!user) return null;
  if (user.role === RoleName.ADMIN) return null;
  return user.theaterId ?? null;
}

/**
 * Asserts that the acting user has permission to operate on `targetTheaterId`.
 * - ADMIN: always allowed.
 * - THEATER_MANAGER / STAFF: must have an assigned `theaterId` matching `targetTheaterId`.
 */
export function assertTheaterScope(
  user: Pick<AuthenticatedUser, 'id' | 'role' | 'theaterId'> | undefined,
  targetTheaterId: number | null | undefined,
  actionLabel = 'thao tác trên cụm rạp này',
): void {
  if (!user) {
    throw new ForbiddenException('Không xác định được danh tính người thao tác.');
  }
  if (user.role === RoleName.ADMIN) {
    return;
  }
  if (user.role !== RoleName.THEATER_MANAGER && user.role !== RoleName.STAFF) {
    throw new ForbiddenException(`Bạn không có quyền ${actionLabel}.`);
  }
  if (!user.theaterId) {
    throw new ForbiddenException(
      `Tài khoản ${user.role} chưa được phân công cụm rạp phụ trách. Vui lòng liên hệ ADMIN.`,
    );
  }
  if (targetTheaterId != null && Number(user.theaterId) !== Number(targetTheaterId)) {
    throw new ForbiddenException(
      `Phân quyền theo rạp: Tài khoản chỉ được phép ${actionLabel} thuộc cụm rạp #${user.theaterId} (không thể thao tác rạp #${targetTheaterId}).`,
    );
  }
}
