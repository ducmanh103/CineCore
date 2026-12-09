import { Seat } from '../types';
import { getDefaultAisleAfterIndices, validateOrphanSeats } from './seatValidation';

export interface LotteChunkOption {
  size: number;
  label: string;
  squareCount: number;
  enabled: boolean;
}

export interface LottePlacementAnalysis {
  placementBySeatId: Map<number, Seat[]>;
  validPlacements: Seat[][];
  validCount: number;
}

function isInactiveSeat(seat: Seat): boolean {
  return (
    seat.status === 'MAINTENANCE' ||
    seat.status === 'DISABLED' ||
    seat.physicalStatus === 'MAINTENANCE' ||
    seat.physicalStatus === 'DISABLED'
  );
}

function isSelectableSeat(seat: Seat, baseSelectedIds: Set<number>): boolean {
  return (
    !isInactiveSeat(seat) &&
    seat.status === 'AVAILABLE' &&
    !baseSelectedIds.has(seat.id)
  );
}

/**
 * Tính toán trước toàn bộ các cụm `chunkSize` ghế liền kề hợp lệ trên sơ đồ.
 * Chỉ những ghế thuộc ít nhất 1 cụm thỏa mãn quy tắc chống ghế lẻ mới cho phép bấm.
 */
export function computeLottePlacementMap(
  seats: Seat[],
  baseSelectedSeats: Seat[],
  chunkSize: number,
): LottePlacementAnalysis {
  const placementBySeatId = new Map<number, Seat[]>();
  const validPlacements: Seat[][] = [];

  if (chunkSize <= 0 || seats.length === 0) {
    return { placementBySeatId, validPlacements, validCount: 0 };
  }

  const baseSelectedIds = new Set(baseSelectedSeats.map((s) => s.id));
  const rowsMap = new Map<string, Seat[]>();
  for (const seat of seats) {
    const list = rowsMap.get(seat.seatRow) || [];
    list.push(seat);
    rowsMap.set(seat.seatRow, list);
  }

  for (const [, rawRow] of rowsMap) {
    const rowSeats = [...rawRow].sort((a, b) => a.seatNumber - b.seatNumber);
    const hasExplicitAisle = rowSeats.some((s) => Boolean(s.isAisleAfter));
    const defaultAisles = hasExplicitAisle
      ? new Set<number>()
      : getDefaultAisleAfterIndices(rowSeats.length);

    // 1. Hàng ghế đôi (COUPLE có coupleGroupId): chỉ hợp lệ khi chunkSize là số chẵn
    if (chunkSize % 2 === 0) {
      const pairsNeeded = chunkSize / 2;
      const coupleRuns: Array<Array<{ pair: [Seat, Seat]; endRowIdx: number }>> = [];
      let currentCoupleRun: Array<{ pair: [Seat, Seat]; endRowIdx: number }> = [];

      for (let idx = 0; idx < rowSeats.length; idx++) {
        const seat = rowSeats[idx];
        const nextSeat = rowSeats[idx + 1];
        const isPair =
          seat.seatType === 'COUPLE' &&
          Boolean(seat.coupleGroupId) &&
          nextSeat?.seatType === 'COUPLE' &&
          nextSeat.coupleGroupId === seat.coupleGroupId;

        if (!isPair || !nextSeat) {
          if (currentCoupleRun.length > 0) {
            coupleRuns.push(currentCoupleRun);
            currentCoupleRun = [];
          }
          continue;
        }

        const endIdx = idx + 1;
        const pairSelectable =
          isSelectableSeat(seat, baseSelectedIds) &&
          isSelectableSeat(nextSeat, baseSelectedIds);

        if (!pairSelectable) {
          if (currentCoupleRun.length > 0) {
            coupleRuns.push(currentCoupleRun);
            currentCoupleRun = [];
          }
          idx++;
          continue;
        }

        if (currentCoupleRun.length > 0) {
          const prevEntry = currentCoupleRun[currentCoupleRun.length - 1];
          const prevRightSeat = prevEntry.pair[1];
          const hasNumberGap = seat.seatNumber - prevRightSeat.seatNumber > 1;
          const hasAisleSplit =
            Boolean(prevRightSeat.isAisleAfter) || defaultAisles.has(prevEntry.endRowIdx);

          if (hasNumberGap || hasAisleSplit || prevEntry.endRowIdx !== idx - 1) {
            coupleRuns.push(currentCoupleRun);
            currentCoupleRun = [];
          }
        }

        currentCoupleRun.push({ pair: [seat, nextSeat], endRowIdx: endIdx });
        idx++;
      }

      if (currentCoupleRun.length > 0) {
        coupleRuns.push(currentCoupleRun);
      }

      for (const run of coupleRuns) {
        if (run.length < pairsNeeded) continue;
        const validWindows: Array<{ start: number; seats: Seat[] }> = [];

        for (let start = 0; start <= run.length - pairsNeeded; start++) {
          const candidateSeats = run
            .slice(start, start + pairsNeeded)
            .flatMap((entry) => entry.pair);
          const check = validateOrphanSeats(seats, [...baseSelectedSeats, ...candidateSeats]);
          if (check.valid) {
            validWindows.push({ start, seats: candidateSeats });
            validPlacements.push(candidateSeats);
          }
        }

        for (let pIdx = 0; pIdx < run.length; pIdx++) {
          const containing = validWindows.filter(
            (w) => w.start <= pIdx && pIdx < w.start + pairsNeeded,
          );
          if (containing.length === 0) continue;
          const exactStart = containing.find((w) => w.start === pIdx);
          const chosen = exactStart || containing[containing.length - 1];
          const [leftSeat, rightSeat] = run[pIdx].pair;
          placementBySeatId.set(leftSeat.id, chosen.seats);
          placementBySeatId.set(rightSeat.id, chosen.seats);
        }
      }
    }

    // 2. Ghế đơn (STANDARD / VIP) xếp liền kề trong hàng
    const singleRuns: Array<Array<{ seat: Seat; rowIdx: number }>> = [];
    let currentRun: Array<{ seat: Seat; rowIdx: number }> = [];

    for (let idx = 0; idx < rowSeats.length; idx++) {
      const seat = rowSeats[idx];
      if (seat.seatType === 'COUPLE' || !isSelectableSeat(seat, baseSelectedIds)) {
        if (currentRun.length > 0) {
          singleRuns.push(currentRun);
          currentRun = [];
        }
        continue;
      }

      if (currentRun.length > 0) {
        const prevEntry = currentRun[currentRun.length - 1];
        const hasNumberGap = seat.seatNumber - prevEntry.seat.seatNumber > 1;
        const hasAisleSplit =
          Boolean(prevEntry.seat.isAisleAfter) || defaultAisles.has(prevEntry.rowIdx);

        if (hasNumberGap || hasAisleSplit || prevEntry.rowIdx !== idx - 1) {
          singleRuns.push(currentRun);
          currentRun = [];
        }
      }

      currentRun.push({ seat, rowIdx: idx });
    }

    if (currentRun.length > 0) {
      singleRuns.push(currentRun);
    }

    for (const run of singleRuns) {
      if (run.length < chunkSize) continue;
      const validWindows: Array<{ start: number; seats: Seat[] }> = [];

      for (let start = 0; start <= run.length - chunkSize; start++) {
        const candidateSeats = run.slice(start, start + chunkSize).map((entry) => entry.seat);
        const check = validateOrphanSeats(seats, [...baseSelectedSeats, ...candidateSeats]);
        if (check.valid) {
          validWindows.push({ start, seats: candidateSeats });
          validPlacements.push(candidateSeats);
        }
      }

      for (let i = 0; i < run.length; i++) {
        const containing = validWindows.filter(
          (w) => w.start <= i && i < w.start + chunkSize,
        );
        if (containing.length === 0) continue;
        const exactStart = containing.find((w) => w.start === i);
        const chosen = exactStart || containing[containing.length - 1];
        placementBySeatId.set(run[i].seat.id, chosen.seats);
      }
    }
  }

  return {
    placementBySeatId,
    validPlacements,
    validCount: validPlacements.length,
  };
}

/**
 * Tạo danh sách tùy chọn "Chọn ghế liền nhau" kiểu Lotte Cinema (1 / 2 / 3 / 4 / Cả nhóm).
 * Tự động khóa các kích thước cụm không khả dụng hoặc sẽ ép lượt cuối thành 1 ghế lẻ,
 * đồng thời có fallback an toàn khi rạp sắp hết chỗ.
 */
export function getLotteChunkOptions(
  seats: Seat[],
  selectedSeats: Seat[],
  partySize: number,
): {
  options: LotteChunkOption[];
  defaultChunkSize: number | null;
  usedFallback: boolean;
} {
  const candidateSizes = [1, 2, 3, 4];
  if (partySize > 4) {
    candidateSizes.push(partySize);
  }

  const remaining = Math.max(0, partySize - selectedSeats.length);
  const toOption = (size: number, enabled: boolean): LotteChunkOption => ({
    size,
    label: size > 4 ? `Cả nhóm (${size})` : String(size),
    squareCount: size > 4 ? 0 : size,
    enabled,
  });

  if (remaining <= 0) {
    return {
      options: candidateSizes.map((s) => toOption(s, false)),
      defaultChunkSize: null,
      usedFallback: false,
    };
  }

  const canPlaceMap = new Map<number, boolean>();
  for (const size of candidateSizes) {
    if (size > remaining) {
      canPlaceMap.set(size, false);
      continue;
    }
    const analysis = computeLottePlacementMap(seats, selectedSeats, size);
    canPlaceMap.set(size, analysis.validCount > 0);
  }

  const strictEnabled = new Set<number>();
  for (const size of candidateSizes) {
    if (!canPlaceMap.get(size)) continue;
    const leavesSingleNext = remaining - size === 1;
    const forceSingleInGroup = partySize >= 2 && remaining >= 2 && size === 1;
    if (!leavesSingleNext && !forceSingleInGroup) {
      strictEnabled.add(size);
    }
  }

  let activeEnabled = strictEnabled;
  let usedFallback = false;

  if (activeEnabled.size === 0) {
    const fallbackMulti = new Set<number>();
    for (const size of candidateSizes) {
      if (size >= 2 && canPlaceMap.get(size)) {
        fallbackMulti.add(size);
      }
    }
    if (fallbackMulti.size > 0) {
      activeEnabled = fallbackMulti;
      usedFallback = true;
    } else if (canPlaceMap.get(1)) {
      activeEnabled = new Set([1]);
      usedFallback = true;
    }
  }

  const options = candidateSizes.map((size) => toOption(size, activeEnabled.has(size)));
  const enabledOptions = options.filter((o) => o.enabled);
  const defaultChunkSize =
    enabledOptions.length > 0 ? enabledOptions[enabledOptions.length - 1].size : null;

  return {
    options,
    defaultChunkSize,
    usedFallback,
  };
}

/**
 * Suy luận lại các nhóm ghế từ danh sách ghế đã khôi phục (VD khi quay lại từ bước Checkout).
 */
export function inferSelectedGroups(selectedSeats: Seat[]): number[][] {
  if (selectedSeats.length === 0) return [];
  const groups: number[][] = [];
  const handledCoupleGroups = new Set<string>();
  const singleSeatsByRow = new Map<string, Seat[]>();

  for (const seat of selectedSeats) {
    if (seat.seatType === 'COUPLE' && seat.coupleGroupId) {
      if (handledCoupleGroups.has(seat.coupleGroupId)) continue;
      handledCoupleGroups.add(seat.coupleGroupId);
      const pairIds = selectedSeats
        .filter((s) => s.coupleGroupId === seat.coupleGroupId)
        .map((s) => s.id);
      if (pairIds.length > 0) {
        groups.push(pairIds);
      }
    } else {
      const list = singleSeatsByRow.get(seat.seatRow) || [];
      list.push(seat);
      singleSeatsByRow.set(seat.seatRow, list);
    }
  }

  for (const [, rowSeats] of singleSeatsByRow) {
    const sorted = [...rowSeats].sort((a, b) => a.seatNumber - b.seatNumber);
    let current: number[] = [];
    for (let i = 0; i < sorted.length; i++) {
      if (i > 0 && sorted[i].seatNumber - sorted[i - 1].seatNumber > 1) {
        if (current.length > 0) groups.push(current);
        current = [];
      }
      current.push(sorted[i].id);
    }
    if (current.length > 0) groups.push(current);
  }

  return groups;
}

/**
 * Tìm tập ID ghế cần bỏ chọn khi bấm vào một ghế thuộc cụm đã chọn.
 */
export function findDeselectGroupIds(
  seatId: number,
  selectedGroups: number[][],
  selectedSeats: Seat[],
): Set<number> {
  const existing = selectedGroups.find((group) => group.includes(seatId));
  if (existing) {
    return new Set(existing);
  }
  const inferred = inferSelectedGroups(selectedSeats);
  const inferredGroup = inferred.find((group) => group.includes(seatId));
  if (inferredGroup) {
    return new Set(inferredGroup);
  }
  return new Set([seatId]);
}
