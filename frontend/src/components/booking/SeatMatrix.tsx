import React, { useState } from 'react';
import { Seat } from '../../types';
import { useBookingStore } from '../../store/bookingStore';
import { toast } from '../../store/uiStore';
import { ZoomIn, ZoomOut, X, Wrench } from 'lucide-react';

interface SeatMatrixProps {
  seats: Seat[];
  orphanSeatIds?: number[];
  posMode?: boolean;
}

export const SeatMatrix: React.FC<SeatMatrixProps> = ({
  seats,
  orphanSeatIds = [],
  posMode = false,
}) => {
  const { selectedSeats, toggleSeat, clearSelection } = useBookingStore();
  const [compact, setCompact] = useState(false);

  const orphanSet = new Set(orphanSeatIds);
  const hasMaintenance = seats.some(
    (s) =>
      s.status === 'MAINTENANCE' ||
      s.status === 'DISABLED' ||
      s.physicalStatus === 'MAINTENANCE' ||
      s.physicalStatus === 'DISABLED',
  );

  // Group seats by Row
  const rowsMap: Record<string, Seat[]> = {};
  seats.forEach((seat) => {
    if (!rowsMap[seat.seatRow]) {
      rowsMap[seat.seatRow] = [];
    }
    rowsMap[seat.seatRow].push(seat);
  });

  const sortedRows = Object.keys(rowsMap).sort();

  const handlePickSweetSpotPair = () => {
    if (sortedRows.length === 0) return;
    const midRowIdx = Math.floor(sortedRows.length / 2);
    const orderedRows = [...sortedRows].sort(
      (a, b) =>
        Math.abs(sortedRows.indexOf(a) - midRowIdx) -
        Math.abs(sortedRows.indexOf(b) - midRowIdx),
    );

    for (const rName of orderedRows) {
      const rSeats = [...rowsMap[rName]].sort((a, b) => a.seatNumber - b.seatNumber);
      const midCol = (rSeats.length + 1) / 2;
      const candidates: [Seat, Seat, number][] = [];

      for (let i = 0; i < rSeats.length - 1; i++) {
        const s1 = rSeats[i];
        const s2 = rSeats[i + 1];
        if (
          s1.status === 'AVAILABLE' &&
          s2.status === 'AVAILABLE' &&
          s2.seatNumber - s1.seatNumber === 1
        ) {
          const dist = Math.abs((s1.seatNumber + s2.seatNumber) / 2 - midCol);
          candidates.push([s1, s2, dist]);
        }
      }

      if (candidates.length > 0) {
        candidates.sort((a, b) => a[2] - b[2]);
        const [best1, best2] = candidates[0];
        clearSelection();
        toggleSeat(best1);
        toggleSeat(best2);
        toast.success(
          'Đã gợi ý 2 ghế trung tâm đẹp nhất',
          `Ghế ${best1.seatRow}${best1.seatNumber}, ${best2.seatRow}${best2.seatNumber}`,
        );
        return;
      }
    }

    toast.warning(
      'Chưa tìm thấy cặp ghế liền kề trống',
      'Vui lòng chọn trực tiếp ghế trống trên sơ đồ.',
    );
  };

  const sizeClass = compact
    ? 'w-7 h-7 sm:w-8 sm:h-8 text-[10px]'
    : 'w-9 h-9 sm:w-10 sm:h-9 text-[11px]';

  return (
    <div className="flex flex-col items-center w-full space-y-5 sm:space-y-6">
      {/* Quick Helper Bar */}
      <div className="flex flex-wrap items-center justify-center gap-2.5">
        <button
          type="button"
          onClick={handlePickSweetSpotPair}
          className="btn-ncc-outline h-9 px-3.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <span>Gợi ý 2 ghế trung tâm</span>
        </button>

        <button
          type="button"
          onClick={() => setCompact((c) => !c)}
          aria-label={compact ? 'Phóng to sơ đồ ghế' : 'Thu nhỏ sơ đồ ghế'}
          className="btn-ncc-outline h-9 px-3 rounded-full text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
        >
          {compact ? (
            <>
              <ZoomIn className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Phóng to</span>
            </>
          ) : (
            <>
              <ZoomOut className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Thu gọn</span>
            </>
          )}
        </button>
      </div>

      {/* Auditorium Seat Matrix */}
      <p className="sm:hidden text-[11px] text-[#8B9BB4] text-center">
        Vuốt ngang để xem toàn bộ sơ đồ ghế
      </p>
      <div className="w-full overflow-x-auto pb-2">
        <div className="min-w-fit mx-auto flex flex-col items-center gap-2 py-2 px-2">
          {sortedRows.map((rowName) => {
            const rowSeats = [...rowsMap[rowName]].sort(
              (a, b) => a.seatNumber - b.seatNumber,
            );
            const hasExplicitAisle = rowSeats.some((s) => Boolean(s.isAisleAfter));
            const defaultAisleAfterIndex =
              !hasExplicitAisle && rowSeats.length >= 6
                ? Math.floor(rowSeats.length / 2) - 1
                : -1;

            return (
              <div key={rowName} className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="w-5 shrink-0 sticky left-0 z-10 bg-[#141923]/95 py-1 rounded text-center font-mono font-bold text-xs text-[#8B9BB4]"
                >
                  {rowName}
                </span>

                <div className="flex items-center gap-1.5">
                  {rowSeats.map((seat, idx) => {
                    const isSelected = selectedSeats.some((s) => s.id === seat.id);
                    const isBooked = seat.status === 'BOOKED';
                    const isMyPending = seat.status === 'MY_PENDING';
                    const isPending = seat.status === 'PENDING' || isMyPending;
                    const isMaintenance =
                      seat.status === 'MAINTENANCE' ||
                      seat.status === 'DISABLED' ||
                      seat.physicalStatus === 'MAINTENANCE' ||
                      seat.physicalStatus === 'DISABLED';
                    const isVip = seat.seatType === 'VIP';
                    const isCouple = seat.seatType === 'COUPLE';
                    const isOrphanHighlight = !posMode && orphanSet.has(seat.id);
                    const coord = `${seat.seatRow}${seat.seatNumber}`;

                    let seatClass =
                      'bg-[#2D3442] hover:bg-[#3B4456] border border-white/10 text-white font-semibold cursor-pointer';

                    if (isVip) {
                      seatClass =
                        'bg-[#F97316] hover:bg-[#FB923C] border border-orange-300/40 text-white font-bold cursor-pointer';
                    } else if (isCouple) {
                      seatClass =
                        'bg-[#EF4444] hover:bg-[#F87171] border border-red-300/40 text-white font-bold cursor-pointer';
                    }

                    if (isSelected) {
                      seatClass =
                        'bg-[#2563EB] border-2 border-sky-300 text-white font-extrabold shadow-[0_0_16px_rgba(37,99,235,0.65)] scale-105 cursor-pointer';
                    } else if (isMaintenance) {
                      seatClass =
                        'bg-[#161922] border border-white/[0.06] text-slate-600 cursor-not-allowed';
                    } else if (isBooked) {
                      seatClass =
                        'bg-[#1E222B] border border-white/[0.06] text-gray-500 cursor-not-allowed';
                    } else if (isPending) {
                      seatClass =
                        'bg-yellow-500 text-slate-950 border border-yellow-300 cursor-not-allowed animate-pulse font-bold';
                    } else if (isOrphanHighlight) {
                      seatClass = `${seatClass} ring-2 ring-rose-500 ring-offset-1 ring-offset-[#141923]`;
                    }

                    const statusDesc = isMaintenance
                      ? 'Đang bảo trì'
                      : isBooked
                        ? 'Đã đặt'
                        : isMyPending
                          ? 'Đơn giữ chỗ cũ của bạn (sẽ tự hủy nếu đặt mới)'
                          : isPending
                            ? 'Đang giữ chỗ'
                            : isSelected
                              ? 'Bạn đang chọn'
                              : isOrphanHighlight
                                ? 'Cảnh báo bỏ trống ghế lẻ'
                                : 'Còn trống';

                    const tierDesc = isCouple
                      ? 'Ghế đôi (+30.000đ)'
                      : isVip
                        ? 'Ghế VIP (+15.000đ)'
                        : 'Ghế thường';

                    const showAisleAfter =
                      Boolean(seat.isAisleAfter) || idx === defaultAisleAfterIndex;

                    return (
                      <React.Fragment key={seat.id}>
                        <button
                          type="button"
                          disabled={isBooked || isPending || isMaintenance}
                          aria-pressed={isSelected}
                          aria-label={`Ghế ${coord}, ${tierDesc}, ${statusDesc}`}
                          title={`Ghế ${coord} • ${tierDesc} (${statusDesc})`}
                          onClick={() => toggleSeat(seat)}
                          className={`rounded-md flex items-center justify-center font-mono transition-all duration-150 select-none shrink-0 ${sizeClass} ${seatClass}`}
                        >
                          {isMaintenance ? (
                            <Wrench className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
                          ) : isBooked ? (
                            <X className="w-4 h-4 text-gray-500 stroke-[2.5]" aria-hidden="true" />
                          ) : (
                            <span>{coord}</span>
                          )}
                        </button>

                        {showAisleAfter && (
                          <span
                            aria-hidden="true"
                            className="w-2.5 sm:w-4 inline-block shrink-0"
                          />
                        )}
                      </React.Fragment>
                    );
                  })}
                </div>

                <span
                  aria-hidden="true"
                  className="w-5 shrink-0 text-center font-mono font-bold text-xs text-[#8B9BB4]"
                >
                  {rowName}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Centered Seat Legend Row */}
      <div className="pt-2 flex flex-wrap items-center justify-center gap-x-6 gap-y-3 text-xs sm:text-sm text-white/90">
        <div className="flex items-center gap-2">
          <span className="w-6 h-6 rounded-md bg-[#1E222B] border border-white/10 inline-flex items-center justify-center text-gray-400 font-bold">
            X
          </span>
          <span>Đã đặt</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-6 h-6 rounded-md bg-[#2563EB] border border-sky-300 inline-block shadow-[0_0_10px_rgba(37,99,235,0.5)]" />
          <span>Ghế bạn chọn</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-6 h-6 rounded-md bg-[#2D3442] border border-white/10 inline-block" />
          <span>Ghế thường</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-6 h-6 rounded-md bg-[#F97316] inline-block" />
          <span>Ghế VIP</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-6 h-6 rounded-md bg-[#EF4444] inline-block" />
          <span>Ghế đôi</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-6 h-6 rounded-md bg-yellow-500 inline-block" />
          <span>Đang giữ chỗ</span>
        </div>
        {hasMaintenance && (
          <div className="flex items-center gap-2">
            <span className="w-6 h-6 rounded-md bg-[#161922] border border-white/10 inline-flex items-center justify-center text-slate-500">
              <Wrench className="w-3.5 h-3.5" aria-hidden="true" />
            </span>
            <span>Bảo trì</span>
          </div>
        )}
      </div>
    </div>
  );
};
