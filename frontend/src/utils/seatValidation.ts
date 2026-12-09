import { Seat } from '../types';

export interface SeatViolation {
  code: 'EDGE_SINGLE' | 'MIDDLE_SINGLE' | 'COUPLE_INCOMPLETE';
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
 * Mặc định tất cả các ghế xếp liền kề nhau, không chèn lối đi cắt ngang hàng.
 */
export function getDefaultAisleAfterIndices(_rowLength: number): Set<number> {
  return new Set();
}

/**
 * Kiểm tra 3 quy tắc ghế lẻ chuẩn CGV/Lotte phía Frontend:
 * 1. Cấm lẻ 1 ghế sát biên (biên tường hoặc lối đi / ghế hỏng).
 * 2. Cấm lẻ 1 ghế ở giữa.
 * 3. Ngoại lệ: Khe trống đúng 2 ghế kẹp sẵn cho phép khách mua 1 ghế.
 */
export function validateOrphanSeats(
  seats: Seat[],
  selectedSeats: Seat[],
): SeatValidationResult {
  const selectedSet = new Set(selectedSeats.map((s) => s.id));
  if (selectedSet.size === 0) {
    return { valid: true, violations: [], orphanSeatIds: [] };
  }

  const violations: SeatViolation[] = [];
  const orphanSeatSet = new Set<number>();

  const rowsMap = new Map<string, Seat[]>();
  for (const seat of seats) {
    const arr = rowsMap.get(seat.seatRow) || [];
    arr.push(seat);
    rowsMap.set(seat.seatRow, arr);
  }

  // Ghế đôi có coupleGroupId phải chọn đủ cặp
  const coupleGroups = new Map<string, Seat[]>();
  for (const seat of seats) {
    if (
      seat.seatType === 'COUPLE' &&
      seat.coupleGroupId &&
      seat.status !== 'MAINTENANCE' &&
      seat.status !== 'DISABLED'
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

  for (const [, rawRow] of rowsMap) {
    const rowSeats = [...rawRow].sort((a, b) => a.seatNumber - b.seatNumber);
    const hasExplicitAisle = rowSeats.some((s) => Boolean(s.isAisleAfter));
    const defaultAisleAfterIndices = hasExplicitAisle
      ? new Set<number>()
      : getDefaultAisleAfterIndices(rowSeats.length);

    const segments: Seat[][] = [];
    let current: Seat[] = [];

    for (let idx = 0; idx < rowSeats.length; idx++) {
      const seat = rowSeats[idx];
      const isInactive =
        seat.status === 'MAINTENANCE' ||
        seat.status === 'DISABLED' ||
        seat.physicalStatus === 'MAINTENANCE' ||
        seat.physicalStatus === 'DISABLED';

      if (isInactive) {
        if (current.length > 0) {
          segments.push(current);
          current = [];
        }
        continue;
      }

      if (current.length > 0) {
        const prev = current[current.length - 1];
        const prevIdx = idx - 1;
        const hasNumberGap = seat.seatNumber - prev.seatNumber > 1;
        const hasAisleSplit =
          Boolean(prev.isAisleAfter) || defaultAisleAfterIndices.has(prevIdx);
        const changesCoupleType =
          (prev.seatType === 'COUPLE') !== (seat.seatType === 'COUPLE');

        if (hasNumberGap || hasAisleSplit || changesCoupleType) {
          segments.push(current);
          current = [];
        }
      }

      current.push(seat);
    }

    if (current.length > 0) {
      segments.push(current);
    }

    for (const seg of segments) {
      if (seg.length <= 1 || seg[0].seatType === 'COUPLE') continue;
      if (!seg.some((s) => selectedSet.has(s.id))) continue;

      const n = seg.length;
      const preOccupied = seg.map(
        (s) => s.status === 'BOOKED' || s.status === 'PENDING',
      );
      const postOccupied = seg.map(
        (s, i) => preOccupied[i] || selectedSet.has(s.id),
      );

      // Quy tắc 3: Ngoại lệ khe đúng 2 hoặc 3 ghế kẹp sẵn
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
        if (!(leftBlocked && rightBlocked)) continue;

        const touchesSelection =
          (i > 0 && selectedSet.has(seg[i - 1].id)) ||
          (i < n - 1 && selectedSet.has(seg[i + 1].id));
        if (!touchesSelection) continue;

        if (inPreTwoSeatGap[i] || inPreThreeGapForPair[i]) continue;

        const seat = seg[i];
        const label = `${seat.seatRow}${seat.seatNumber}`;
        orphanSeatSet.add(seat.id);

        if (i === 0 || i === n - 1) {
          violations.push({
            code: 'EDGE_SINGLE',
            seatId: seat.id,
            seatLabel: label,
            message: `Không thể bỏ trống 1 ghế sát biên/lối đi (${label}). Vui lòng chọn sát vào hoặc chọn thêm ghế ${label}.`,
          });
        } else {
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
