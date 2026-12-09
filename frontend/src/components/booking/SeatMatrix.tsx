import React from 'react';
import { Seat } from '../../types';
import { useBookingStore } from '../../store/bookingStore';
import { getDefaultAisleAfterIndices } from '../../utils/seatValidation';

interface SeatMatrixProps {
  seats: Seat[];
  orphanSeatIds?: number[];
  posMode?: boolean;
  lockedSeatIds?: number[];
  hoveredSeatIds?: number[];
  isAwaitingPartySize?: boolean;
  onSeatClickOverride?: (seat: Seat) => void;
  onSeatHover?: (seat: Seat | null) => void;
}

export const SeatMatrix: React.FC<SeatMatrixProps> = ({
  seats,
  orphanSeatIds = [],
  posMode = false,
  lockedSeatIds = [],
  hoveredSeatIds = [],
  isAwaitingPartySize = false,
  onSeatClickOverride,
  onSeatHover,
}) => {
  const { selectedSeats, toggleSeat, toggleSeatGroup } = useBookingStore();

  const orphanSet = new Set(orphanSeatIds);
  const lockedSet = new Set(lockedSeatIds);
  const hoveredSet = new Set(hoveredSeatIds);
  const hasMaintenance = seats.some(
    (s) =>
      s.status === 'MAINTENANCE' ||
      s.status === 'DISABLED' ||
      s.physicalStatus === 'MAINTENANCE' ||
      s.physicalStatus === 'DISABLED',
  );
  const hasCouple = seats.some((s) => s.seatType === 'COUPLE');

  const standardPrice = seats.find(
    (s) => s.seatType === 'STANDARD' && s.computedPrice != null,
  )?.computedPrice;
  const vipPrice = seats.find(
    (s) => s.seatType === 'VIP' && s.computedPrice != null,
  )?.computedPrice;
  const couplePrice = seats.find(
    (s) => s.seatType === 'COUPLE' && s.computedPrice != null,
  )?.computedPrice;

  const rowsMap: Record<string, Seat[]> = {};
  seats.forEach((seat) => {
    if (!rowsMap[seat.seatRow]) {
      rowsMap[seat.seatRow] = [];
    }
    rowsMap[seat.seatRow].push(seat);
  });

  const sortedRows = Object.keys(rowsMap).sort();

  const handleSeatClick = (seat: Seat) => {
    if (onSeatClickOverride) {
      onSeatClickOverride(seat);
      return;
    }
    if (!posMode && seat.seatType === 'COUPLE' && seat.coupleGroupId) {
      const pairSeats = seats.filter(
        (s) =>
          s.seatType === 'COUPLE' &&
          s.coupleGroupId === seat.coupleGroupId &&
          (s.status === 'AVAILABLE' ||
            selectedSeats.some((sel) => sel.id === s.id)),
      );
      if (pairSeats.length >= 2) {
        toggleSeatGroup(pairSeats);
        return;
      }
    }
    toggleSeat(seat);
  };

  const getStatusDesc = (
    seat: Seat,
    isSelected: boolean,
    isOrphanHighlight: boolean,
    isGroupLocked = false,
  ) => {
    const isMaint =
      seat.status === 'MAINTENANCE' ||
      seat.status === 'DISABLED' ||
      seat.physicalStatus === 'MAINTENANCE' ||
      seat.physicalStatus === 'DISABLED';
    if (isMaint) return 'Đang bảo trì';
    if (seat.status === 'BOOKED') return 'Đã đặt';
    if (seat.status === 'MY_PENDING')
      return 'Đơn giữ chỗ cũ của bạn (sẽ tự hủy nếu đặt mới)';
    if (seat.status === 'PENDING') return 'Đang giữ chỗ';
    if (isSelected) return 'Bạn đang chọn';
    if (isGroupLocked) {
      return isAwaitingPartySize
        ? 'Vui lòng chọn số người trước'
        : 'Không đủ cụm ghế hợp lệ với nhóm đang chọn';
    }
    if (isOrphanHighlight) return 'Vị trí cần điều chỉnh';
    return 'Còn trống';
  };

  return (
    <div className="flex flex-col items-center w-full space-y-5">
      <p className="sm:hidden text-[11px] text-slate-400 text-center">
        Vuốt ngang để xem toàn bộ sơ đồ ghế
      </p>

      <div
        className="w-full overflow-x-auto pb-2"
        onMouseLeave={() => onSeatHover?.(null)}
      >
        <div className="min-w-fit mx-auto flex flex-col items-center gap-2 py-2 px-2">
          {sortedRows.map((rowName) => {
            const rowSeats = [...rowsMap[rowName]].sort(
              (a, b) => a.seatNumber - b.seatNumber,
            );
            const hasExplicitAisle = rowSeats.some((s) => Boolean(s.isAisleAfter));
            const defaultAisles = hasExplicitAisle
              ? new Set<number>()
              : getDefaultAisleAfterIndices(rowSeats.length);

            const renderedItems: React.ReactNode[] = [];

            for (let idx = 0; idx < rowSeats.length; idx++) {
              const seat = rowSeats[idx];
              const nextSeat = rowSeats[idx + 1];

              const isCouplePair =
                !posMode &&
                seat.seatType === 'COUPLE' &&
                Boolean(seat.coupleGroupId) &&
                nextSeat?.seatType === 'COUPLE' &&
                nextSeat?.coupleGroupId === seat.coupleGroupId;

              if (isCouplePair && nextSeat) {
                const isBooked =
                  seat.status === 'BOOKED' || nextSeat.status === 'BOOKED';
                const isPending =
                  seat.status === 'PENDING' ||
                  seat.status === 'MY_PENDING' ||
                  nextSeat.status === 'PENDING' ||
                  nextSeat.status === 'MY_PENDING';
                const isMaintenance =
                  seat.status === 'MAINTENANCE' ||
                  seat.status === 'DISABLED' ||
                  seat.physicalStatus === 'MAINTENANCE' ||
                  seat.physicalStatus === 'DISABLED' ||
                  nextSeat.status === 'MAINTENANCE' ||
                  nextSeat.status === 'DISABLED' ||
                  nextSeat.physicalStatus === 'MAINTENANCE' ||
                  nextSeat.physicalStatus === 'DISABLED';
                const isSelected =
                  selectedSeats.some((s) => s.id === seat.id) &&
                  selectedSeats.some((s) => s.id === nextSeat.id);
                const isOrphanHighlight =
                  orphanSet.has(seat.id) || orphanSet.has(nextSeat.id);
                const isGroupLocked =
                  !posMode &&
                  !isSelected &&
                  !isBooked &&
                  !isPending &&
                  !isMaintenance &&
                  (isAwaitingPartySize || lockedSet.has(seat.id) || lockedSet.has(nextSeat.id));
                const isHovered =
                  !posMode &&
                  !isSelected &&
                  !isGroupLocked &&
                  !isBooked &&
                  !isPending &&
                  !isMaintenance &&
                  (hoveredSet.has(seat.id) || hoveredSet.has(nextSeat.id));

                let pairClass =
                  'bg-[#382230] hover:bg-[#4A2B3F] border border-pink-400/55 text-pink-200 cursor-pointer';
                if (isSelected) {
                  pairClass =
                    'bg-[#E11D48] border border-[#FB7185] text-white font-bold cursor-pointer';
                } else if (isHovered) {
                  pairClass =
                    'bg-[#E11D48]/35 border border-[#FB7185] text-white font-semibold cursor-pointer';
                } else if (isMaintenance) {
                  pairClass =
                    'bg-[#12151C] border border-white/[0.05] text-slate-600 cursor-not-allowed';
                } else if (isBooked) {
                  pairClass =
                    'bg-[#151820] border border-white/[0.06] text-slate-600 cursor-not-allowed';
                } else if (isPending) {
                  pairClass =
                    'bg-[#1B2F4A] border border-sky-400/60 text-sky-200 cursor-not-allowed';
                } else if (isGroupLocked) {
                  pairClass =
                    'bg-[#161922] border border-white/[0.06] text-slate-600/70 opacity-40 cursor-not-allowed';
                } else if (isOrphanHighlight) {
                  pairClass = `${pairClass} ring-2 ring-rose-500`;
                }

                const coord1 = `${seat.seatRow}${seat.seatNumber}`;
                const coord2 = `${nextSeat.seatRow}${nextSeat.seatNumber}`;
                const pairTotalPrice =
                  seat.computedPrice != null && nextSeat.computedPrice != null
                    ? Number(seat.computedPrice) + Number(nextSeat.computedPrice)
                    : null;
                const pairStatusDesc = isBooked
                  ? 'Đã đặt'
                  : isPending
                    ? 'Đang giữ chỗ'
                    : isMaintenance
                      ? 'Đang bảo trì'
                      : isSelected
                        ? 'Bạn đang chọn'
                        : isGroupLocked
                          ? isAwaitingPartySize
                            ? 'Vui lòng chọn số người trước'
                            : 'Không đủ cụm ghế hợp lệ với nhóm đang chọn'
                          : 'Còn trống';

                const showAisleAfterPair =
                  Boolean(nextSeat.isAisleAfter) || defaultAisles.has(idx + 1);

                renderedItems.push(
                  <React.Fragment key={seat.coupleGroupId || seat.id}>
                    <button
                      type="button"
                      disabled={isBooked || isPending || isMaintenance || isGroupLocked}
                      aria-pressed={isSelected}
                      aria-label={`Ghế đôi ${coord1}-${coord2}${
                        pairTotalPrice != null
                          ? `, ${pairTotalPrice.toLocaleString('vi-VN')}đ mỗi cặp`
                          : ''
                      }, ${pairStatusDesc}`}
                      title={`Ghế đôi ${coord1} - ${coord2}${
                        pairTotalPrice != null
                          ? ` • ${pairTotalPrice.toLocaleString('vi-VN')}đ/cặp`
                          : ''
                      } (${pairStatusDesc})`}
                      onClick={() => handleSeatClick(seat)}
                      onMouseEnter={() => onSeatHover?.(seat)}
                      onMouseLeave={() => onSeatHover?.(null)}
                      className={`w-[76px] h-8 sm:w-[88px] sm:h-9 rounded-md flex items-center justify-center font-mono text-[11px] sm:text-xs font-semibold transition-colors select-none shrink-0 ${pairClass}`}
                    >
                      {isMaintenance ? '—' : isBooked ? '×' : `${coord1} - ${coord2}`}
                    </button>

                    {showAisleAfterPair && (
                      <span
                        aria-hidden="true"
                        className="w-5 sm:w-8 h-8 flex items-center justify-center shrink-0"
                      >
                        <span className="w-px h-5 bg-white/10" />
                      </span>
                    )}
                  </React.Fragment>,
                );

                idx++;
                continue;
              }

              const isSelected = selectedSeats.some((s) => s.id === seat.id);
              const isBooked = seat.status === 'BOOKED';
              const isPending =
                seat.status === 'PENDING' || seat.status === 'MY_PENDING';
              const isMaintenance =
                seat.status === 'MAINTENANCE' ||
                seat.status === 'DISABLED' ||
                seat.physicalStatus === 'MAINTENANCE' ||
                seat.physicalStatus === 'DISABLED';
              const isVip = seat.seatType === 'VIP';
              const isCouple = seat.seatType === 'COUPLE';
              const isOrphanHighlight = !posMode && orphanSet.has(seat.id);
              const isGroupLocked =
                !posMode &&
                !isSelected &&
                !isBooked &&
                !isPending &&
                !isMaintenance &&
                (isAwaitingPartySize || lockedSet.has(seat.id));
              const isHovered =
                !posMode &&
                !isSelected &&
                !isGroupLocked &&
                !isBooked &&
                !isPending &&
                !isMaintenance &&
                hoveredSet.has(seat.id);
              const coord = `${seat.seatRow}${seat.seatNumber}`;

              let seatClass =
                'bg-[#252A34] hover:bg-[#323947] border border-white/15 text-slate-200 font-medium cursor-pointer';

              if (isVip) {
                seatClass =
                  'bg-[#382C1E] hover:bg-[#493825] border border-amber-500/55 text-amber-200 font-semibold cursor-pointer';
              } else if (isCouple) {
                seatClass =
                  'bg-[#382230] hover:bg-[#4A2B3F] border border-pink-400/55 text-pink-200 font-semibold cursor-pointer';
              }

              if (isSelected) {
                seatClass =
                  'bg-[#E11D48] border border-[#FB7185] text-white font-bold cursor-pointer';
              } else if (isHovered) {
                seatClass =
                  'bg-[#E11D48]/35 border border-[#FB7185] text-white font-semibold cursor-pointer';
              } else if (isMaintenance) {
                seatClass =
                  'bg-[#12151C] border border-white/[0.05] text-slate-600 cursor-not-allowed';
              } else if (isBooked) {
                seatClass =
                  'bg-[#151820] border border-white/[0.06] text-slate-600 cursor-not-allowed';
              } else if (isPending) {
                seatClass =
                  'bg-[#1B2F4A] border border-sky-400/60 text-sky-200 cursor-not-allowed';
              } else if (isGroupLocked) {
                seatClass =
                  'bg-[#161922] border border-white/[0.06] text-slate-600/70 opacity-40 cursor-not-allowed';
              } else if (isOrphanHighlight) {
                seatClass = `${seatClass} ring-2 ring-rose-500`;
              }

              const tierBaseLabel = isCouple
                ? 'Ghế đôi'
                : isVip
                  ? 'Ghế VIP'
                  : 'Ghế thường';
              const tierDesc =
                seat.computedPrice != null
                  ? `${tierBaseLabel} • ${Number(seat.computedPrice).toLocaleString('vi-VN')}đ`
                  : tierBaseLabel;

              const showAisleAfter =
                Boolean(seat.isAisleAfter) || defaultAisles.has(idx);

              renderedItems.push(
                <React.Fragment key={seat.id}>
                  <button
                    type="button"
                    disabled={isBooked || isPending || isMaintenance || isGroupLocked}
                    aria-pressed={isSelected}
                    aria-label={`Ghế ${coord}, ${tierDesc}, ${getStatusDesc(
                      seat,
                      isSelected,
                      isOrphanHighlight,
                      isGroupLocked,
                    )}`}
                    title={`Ghế ${coord} • ${tierDesc} (${getStatusDesc(
                      seat,
                      isSelected,
                      isOrphanHighlight,
                      isGroupLocked,
                    )})`}
                    onClick={() => handleSeatClick(seat)}
                    onMouseEnter={() => onSeatHover?.(seat)}
                    onMouseLeave={() => onSeatHover?.(null)}
                    className={`w-9 h-8 sm:w-10 sm:h-9 rounded-md flex items-center justify-center font-mono text-[11px] sm:text-xs transition-colors select-none shrink-0 ${seatClass}`}
                  >
                    {isMaintenance ? '—' : isBooked ? '×' : coord}
                  </button>

                  {showAisleAfter && (
                    <span
                      aria-hidden="true"
                      className="w-5 sm:w-8 h-8 flex items-center justify-center shrink-0"
                    >
                      <span className="w-px h-5 bg-white/10" />
                    </span>
                  )}
                </React.Fragment>,
              );
            }

            return (
              <div key={rowName} className="flex items-center gap-2 sm:gap-3">
                <span
                  aria-hidden="true"
                  className="w-5 shrink-0 sticky left-0 z-10 bg-[#141821] py-1 text-center font-mono font-semibold text-xs text-slate-400"
                >
                  {rowName}
                </span>

                <div className="flex items-center gap-1.5 sm:gap-2">
                  {renderedItems}
                </div>

                <span
                  aria-hidden="true"
                  className="w-5 shrink-0 text-center font-mono font-semibold text-xs text-slate-400"
                >
                  {rowName}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Flat Legend Row */}
      <div className="pt-2 border-t border-white/[0.08] w-full flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs text-slate-300">
        <div className="flex items-center gap-2">
          <span className="w-5 h-5 rounded bg-[#151820] border border-white/[0.08] inline-flex items-center justify-center text-slate-600 font-mono text-xs">
            ×
          </span>
          <span>Đã đặt</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-5 h-5 rounded bg-[#E11D48] border border-[#FB7185] inline-block" />
          <span>Đang chọn</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-5 h-5 rounded bg-[#252A34] border border-white/15 inline-block" />
          <span>
            Ghế thường
            {standardPrice != null && (
              <span className="font-mono text-slate-400 ml-1">
                ({Number(standardPrice).toLocaleString('vi-VN')}đ)
              </span>
            )}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-5 h-5 rounded bg-[#382C1E] border border-amber-500/55 inline-block" />
          <span>
            Ghế VIP
            {vipPrice != null && (
              <span className="font-mono text-amber-200/90 ml-1">
                ({Number(vipPrice).toLocaleString('vi-VN')}đ)
              </span>
            )}
          </span>
        </div>
        {hasCouple && (
          <div className="flex items-center gap-2">
            <span className="w-8 h-5 rounded bg-[#382230] border border-pink-400/55 inline-block" />
            <span>
              Ghế đôi
              {couplePrice != null && (
                <span className="font-mono text-pink-200/90 ml-1">
                  ({(Number(couplePrice) * 2).toLocaleString('vi-VN')}đ/cặp)
                </span>
              )}
            </span>
          </div>
        )}
        <div className="flex items-center gap-2">
          <span className="w-5 h-5 rounded bg-[#1B2F4A] border border-sky-400/60 inline-block" />
          <span>Đang giữ chỗ</span>
        </div>
        {!posMode && !isAwaitingPartySize && lockedSeatIds.length > 0 && (
          <div className="flex items-center gap-2">
            <span className="w-5 h-5 rounded bg-[#161922] border border-white/[0.06] opacity-40 inline-block" />
            <span>Không khả dụng với nhóm</span>
          </div>
        )}
        {hasMaintenance && (
          <div className="flex items-center gap-2">
            <span className="w-5 h-5 rounded bg-[#12151C] border border-white/[0.06] inline-flex items-center justify-center text-slate-600 font-mono text-xs">
              —
            </span>
            <span>Bảo trì</span>
          </div>
        )}
      </div>
    </div>
  );
};
