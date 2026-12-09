import { Injectable } from '@nestjs/common';

export type SeatOccupancy = 'AVAILABLE' | 'PENDING' | 'MY_PENDING' | 'BOOKED';
export type PhysicalSeatStatus = 'ACTIVE' | 'MAINTENANCE' | 'DISABLED';

export interface SeatValidationNode {
  id: number;
  seatRow: string;
  seatNumber: number;
  seatType: 'STANDARD' | 'VIP' | 'COUPLE' | string;
  occupancy: SeatOccupancy;
  physicalStatus?: PhysicalSeatStatus;
  isAisleAfter?: boolean;
  coupleGroupId?: string | null;
}

export type SeatViolationCode =
  | 'EDGE_SINGLE'
  | 'MIDDLE_SINGLE'
  | 'COUPLE_INCOMPLETE';

export interface SeatViolation {
  code: SeatViolationCode;
  seatId: number;
  seatLabel: string;
  message: string;
}

export interface SeatValidationResult {
  valid: boolean;
  violations: SeatViolation[];
  orphanSeatIds: number[];
  message?: string;
}

/**
 * Mặc định tất cả các ghế trong hàng xếp liền kề nhau không chèn lối đi cắt ngang.
 * Chỉ tách segment theo lối đi nếu quản trị viên cấu hình tường minh `isAisleAfter = true`.
 */
export function getDefaultAisleAfterIndices(_rowLength: number): Set<number> {
  return new Set();
}

/**
 * Thuật toán kiểm tra 3 quy tắc ghế lẻ chuẩn CGV / Lotte:
 * 1. Cấm để trống 1 ghế sát biên (biên tường hoặc sát lối đi / ghế hỏng).
 * 2. Cấm để trống 1 ghế ở giữa (giữa 2 ghế đã bán hoặc giữa ghế vừa chọn).
 * 3. Ngoại lệ: Nếu trước khi chọn đã tồn tại khe trống đúng 2 ghế kẹp giữa 2 rào cản
 *    (biên/lối đi/ghế đã bán), khách đi 1 mình được phép chọn 1 ghế trong khe đó.
 */
export function validateOrphanSeats(
  seats: SeatValidationNode[],
  selectedSeatIds: number[],
): SeatValidationResult {
  const selectedSet = new Set(selectedSeatIds.map(Number));
  if (selectedSet.size === 0) {
    return { valid: true, violations: [], orphanSeatIds: [] };
  }

  const violations: SeatViolation[] = [];
  const orphanSeatSet = new Set<number>();

  // Nhóm theo hàng ghế
  const rowsMap = new Map<string, SeatValidationNode[]>();
  for (const seat of seats) {
    const list = rowsMap.get(seat.seatRow) || [];
    list.push(seat);
    rowsMap.set(seat.seatRow, list);
  }

  // Kiểm tra ghế đôi có coupleGroupId phải được chọn trọn cặp
  const coupleGroups = new Map<string, SeatValidationNode[]>();
  for (const seat of seats) {
    if (
      seat.seatType === 'COUPLE' &&
      seat.coupleGroupId &&
      seat.physicalStatus !== 'MAINTENANCE' &&
      seat.physicalStatus !== 'DISABLED'
    ) {
      const group = coupleGroups.get(seat.coupleGroupId) || [];
      group.push(seat);
      coupleGroups.set(seat.coupleGroupId, group);
    }
  }

  for (const [, groupSeats] of coupleGroups) {
    if (groupSeats.length < 2) continue;
    const selectedInGroup = groupSeats.filter((s) => selectedSet.has(s.id));
    if (selectedInGroup.length > 0 && selectedInGroup.length < groupSeats.length) {
      const missing = groupSeats.find((s) => !selectedSet.has(s.id))!;
      const label = `${missing.seatRow}${missing.seatNumber}`;
      orphanSeatSet.add(missing.id);
      violations.push({
        code: 'COUPLE_INCOMPLETE',
        seatId: missing.id,
        seatLabel: label,
        message: `Ghế đôi phải được đặt trọn cặp (thiếu ghế ${label}).`,
      });
    }
  }

  // Kiểm tra từng hàng theo các đoạn liên tục (Segments)
  for (const [, rawRowSeats] of rowsMap) {
    const rowSeats = [...rawRowSeats].sort((a, b) => a.seatNumber - b.seatNumber);
    const hasExplicitAisle = rowSeats.some((s) => Boolean(s.isAisleAfter));
    const defaultAisleAfterIndices = hasExplicitAisle
      ? new Set<number>()
      : getDefaultAisleAfterIndices(rowSeats.length);

    // Cắt thành các segment liên tục ngăn bởi ghế bảo trì, khe hở số ghế, lối đi, hoặc ghế đôi
    const segments: SeatValidationNode[][] = [];
    let currentSegment: SeatValidationNode[] = [];

    for (let idx = 0; idx < rowSeats.length; idx++) {
      const seat = rowSeats[idx];
      const isInactive =
        seat.physicalStatus === 'MAINTENANCE' || seat.physicalStatus === 'DISABLED';

      if (isInactive) {
        if (currentSegment.length > 0) {
          segments.push(currentSegment);
          currentSegment = [];
        }
        continue;
      }

      if (currentSegment.length > 0) {
        const prev = currentSegment[currentSegment.length - 1];
        const prevIdx = idx - 1;
        const hasNumberGap = seat.seatNumber - prev.seatNumber > 1;
        const hasAisleSplit =
          Boolean(prev.isAisleAfter) || defaultAisleAfterIndices.has(prevIdx);
        const changesCoupleType =
          (prev.seatType === 'COUPLE') !== (seat.seatType === 'COUPLE');

        if (hasNumberGap || hasAisleSplit || changesCoupleType) {
          segments.push(currentSegment);
          currentSegment = [];
        }
      }

      currentSegment.push(seat);
    }

    if (currentSegment.length > 0) {
      segments.push(currentSegment);
    }

    // Áp dụng 3 quy tắc cho mỗi segment ghế đơn (STANDARD / VIP)
    for (const seg of segments) {
      if (seg.length <= 1 || seg[0].seatType === 'COUPLE') {
        continue;
      }

      // Chỉ xét segment có liên quan tới ghế khách vừa chọn
      if (!seg.some((s) => selectedSet.has(s.id))) {
        continue;
      }

      const n = seg.length;
      const preOccupied = seg.map(
        (s) => s.occupancy === 'BOOKED' || s.occupancy === 'PENDING',
      );
      const postOccupied = seg.map(
        (s, i) => preOccupied[i] || selectedSet.has(s.id),
      );

      // Quy tắc 3: Xác định các khe trống có độ dài ĐÚNG BẰNG 2 hoặc 3 ghế kẹp sẵn trước khi chọn
      const inPreTwoSeatGap = new Array<boolean>(n).fill(false);
      const inPreThreeGapForPair = new Array<boolean>(n).fill(false);
      let ptr = 0;
      while (ptr < n) {
        if (preOccupied[ptr]) {
          ptr++;
          continue;
        }
        let end = ptr;
        while (end + 1 < n && !preOccupied[end + 1]) {
          end++;
        }
        const runLen = end - ptr + 1;
        if (runLen === 2) {
          inPreTwoSeatGap[ptr] = true;
          inPreTwoSeatGap[end] = true;
        } else if (runLen === 3) {
          // Ngoại lệ khe 3 ghế cho cặp đôi (chọn 2 ghế liền nhau, chỉ để trống 1 ghế đầu hoặc cuối khe)
          const sel0 = selectedSet.has(seg[ptr].id);
          const sel1 = selectedSet.has(seg[ptr + 1].id);
          const sel2 = selectedSet.has(seg[end].id);
          if (sel0 && sel1 && !sel2) {
            inPreThreeGapForPair[end] = true;
          } else if (!sel0 && sel1 && sel2) {
            inPreThreeGapForPair[ptr] = true;
          }
        }
        ptr = end + 1;
      }

      for (let i = 0; i < n; i++) {
        if (postOccupied[i]) continue;

        const leftBlocked = i === 0 || postOccupied[i - 1];
        const rightBlocked = i === n - 1 || postOccupied[i + 1];

        // Chỉ kiểm tra nếu ghế i trở thành 1 ghế lẻ đơn độc
        if (!(leftBlocked && rightBlocked)) continue;

        // Chỉ bắt lỗi nếu ghế lẻ này tạo ra ngay cạnh ghế khách vừa chọn
        const touchesSelection =
          (i > 0 && selectedSet.has(seg[i - 1].id)) ||
          (i < n - 1 && selectedSet.has(seg[i + 1].id));

        if (!touchesSelection) continue;

        // Quy tắc 3 & Ngoại lệ khe 3 ghế cho cặp đôi
        if (inPreTwoSeatGap[i] || inPreThreeGapForPair[i]) continue;

        const seat = seg[i];
        const label = `${seat.seatRow}${seat.seatNumber}`;
        orphanSeatSet.add(seat.id);

        if (i === 0 || i === n - 1) {
          // Quy tắc 1: Cấm lẻ 1 ghế sát biên / lối đi
          violations.push({
            code: 'EDGE_SINGLE',
            seatId: seat.id,
            seatLabel: label,
            message: `Không thể bỏ trống 1 ghế sát biên/lối đi (${label}). Vui lòng chọn sát vào hoặc chọn thêm ghế ${label}.`,
          });
        } else {
          // Quy tắc 2: Cấm lẻ 1 ghế ở giữa
          violations.push({
            code: 'MIDDLE_SINGLE',
            seatId: seat.id,
            seatLabel: label,
            message: `Không thể để trống 1 ghế ở giữa (${label}). Vui lòng chọn liền kề hoặc lấp đầy khe trống.`,
          });
        }
      }
    }
  }

  return {
    valid: violations.length === 0,
    violations,
    orphanSeatIds: Array.from(orphanSeatSet),
    message: violations.length > 0 ? violations[0].message : undefined,
  };
}

@Injectable()
export class SeatValidationService {
  validate(seats: SeatValidationNode[], selectedSeatIds: number[]): SeatValidationResult {
    return validateOrphanSeats(seats, selectedSeatIds);
  }
}
