import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { io, Socket } from 'socket.io-client';
import { api } from '../../api/axios';
import { CurvedScreen } from '../../components/booking/CurvedScreen';
import { SeatMatrix } from '../../components/booking/SeatMatrix';
import { Skeleton } from '../../components/ui/Skeleton';
import { useBookingStore } from '../../store/bookingStore';
import { useAuthStore } from '../../store/authStore';
import { toast } from '../../store/uiStore';
import { goBackOrFallback } from '../../utils/navigation';
import { validateOrphanSeats } from '../../utils/seatValidation';
import {
  computeLottePlacementMap,
  findDeselectGroupIds,
  getLotteChunkOptions,
  inferSelectedGroups,
} from '../../utils/lotteSeatPicker';
import { Showtime, Seat, PricingQuoteResponse } from '../../types';

interface SeatUpdateMessage {
  showtimeId: number;
  updates: Array<{
    seatId: number;
    status: 'AVAILABLE' | 'PENDING' | 'BOOKED';
    heldByUserId?: number | null;
    heldUntil?: string | null;
  }>;
}

export const SelectSeatPage: React.FC = () => {
  const { showtimeId } = useParams<{ showtimeId: string }>();
  const navigate = useNavigate();

  const [showtime, setShowtimeState] = useState<Showtime | null>(null);
  const [seats, setSeats] = useState<Seat[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [quotedTicketSubtotal, setQuotedTicketSubtotal] = useState<number | null>(null);
  const [partySize, setPartySize] = useState<number | null>(null);
  const [preferredChunkSize, setPreferredChunkSize] = useState<number | null>(null);
  const [selectedGroups, setSelectedGroups] = useState<number[][]>([]);
  const [hoveredSeatId, setHoveredSeatId] = useState<number | null>(null);
  const restoredDraftRef = useRef(false);

  const {
    selectedSeats,
    totalPrice,
    syncCustomerShowtime,
    setSelectedSeats,
    clearSelection,
  } = useBookingStore();
  const { user } = useAuthStore();

  useEffect(() => {
    restoredDraftRef.current = false;
    setPartySize(null);
    setPreferredChunkSize(null);
    setSelectedGroups([]);
    setHoveredSeatId(null);
  }, [showtimeId]);

  useEffect(() => {
    if (loading || seats.length === 0 || restoredDraftRef.current) return;
    restoredDraftRef.current = true;
    if (selectedSeats.length > 0 && partySize === null) {
      setPartySize(Math.min(8, selectedSeats.length));
      setSelectedGroups(inferSelectedGroups(selectedSeats));
    }
  }, [loading, seats.length, selectedSeats, partySize]);

  const loadShowtimeSeats = useCallback(
    async (isSilentRefresh = false) => {
      if (!showtimeId) return;
      if (isSilentRefresh) setRefreshing(true);
      else setLoading(true);

      try {
        const res = await api.get<any, { showtime: Showtime; seats: Seat[] }>(
          `/showtimes/${showtimeId}/seats`,
        );
        setShowtimeState(res.showtime);
        setSeats(res.seats);
        syncCustomerShowtime(res.showtime, res.seats);

        if (isSilentRefresh) {
          toast.info('Đã cập nhật sơ đồ ghế mới nhất');
        }
      } catch (err: any) {
        toast.error('Không thể tải phòng chiếu', err.message || 'Vui lòng thử lại sau.');
        if (!isSilentRefresh) {
          goBackOrFallback(navigate, '/showtimes');
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [showtimeId, navigate, syncCustomerShowtime],
  );

  useEffect(() => {
    loadShowtimeSeats(false);
  }, [loadShowtimeSeats]);

  // Real-time Socket.IO subscription (chạy ngầm)
  useEffect(() => {
    if (!showtimeId) return;
    const numericId = Number(showtimeId);
    let disposed = false;
    let socket: Socket | null = null;

    const connectTimer = window.setTimeout(() => {
      if (disposed) return;
      socket = io('/seats', {
        transports: ['polling', 'websocket'],
        withCredentials: true,
      });

      socket.on('connect', () => {
        socket?.emit('joinShowtime', { showtimeId: numericId });
      });

      socket.on('seatsUpdated', (payload: SeatUpdateMessage) => {
        if (Number(payload?.showtimeId) !== numericId || !Array.isArray(payload.updates)) {
          return;
        }

        const updateMap = new Map(payload.updates.map((u) => [u.seatId, u]));
        setSeats((prev) =>
          prev.map((seat) => {
            const upd = updateMap.get(seat.id);
            if (!upd) return seat;
            let mappedStatus: Seat['status'] = upd.status;
            if (upd.status === 'PENDING' && user?.id && upd.heldByUserId === user.id) {
              mappedStatus = 'MY_PENDING';
            }
            return {
              ...seat,
              status: mappedStatus,
              heldUntil: upd.heldUntil ?? null,
            };
          }),
        );

        const currentSelected = useBookingStore.getState().selectedSeats;
        const conflictingIds = new Set<number>();
        const conflictingLabels: string[] = [];

        for (const sel of currentSelected) {
          const upd = updateMap.get(sel.id);
          if (!upd) continue;
          const takenByOther =
            upd.status === 'BOOKED' ||
            (upd.status === 'PENDING' && (!user?.id || upd.heldByUserId !== user.id));
          if (takenByOther) {
            conflictingIds.add(sel.id);
            conflictingLabels.push(`${sel.seatRow}${sel.seatNumber}`);
          }
        }

        if (conflictingIds.size > 0) {
          setSelectedSeats(currentSelected.filter((s) => !conflictingIds.has(s.id)));
          setSelectedGroups((prevGroups) =>
            prevGroups
              .map((g) => g.filter((id) => !conflictingIds.has(id)))
              .filter((g) => g.length > 0),
          );
          toast.warning(
            'Ghế bạn chọn vừa có khách hàng khác đặt',
            `Đã tự động bỏ chọn ghế ${conflictingLabels.join(', ')}.`,
          );
        }
      });
    }, 50);

    return () => {
      disposed = true;
      window.clearTimeout(connectTimer);
      if (socket) {
        if (socket.connected) {
          socket.emit('leaveShowtime', { showtimeId: numericId });
        }
        socket.removeAllListeners();
        socket.disconnect();
      }
    };
  }, [showtimeId, user?.id, setSelectedSeats]);

  // Tính tạm tính tiền vé từ backend khi đã chọn ghế
  useEffect(() => {
    if (!showtimeId || loading || selectedSeats.length === 0) {
      setQuotedTicketSubtotal(null);
      return;
    }

    let active = true;
    const timer = window.setTimeout(() => {
      api
        .post<any, PricingQuoteResponse>('/pricing/quote', {
          showtimeId: Number(showtimeId),
          seatIds: selectedSeats.map((s) => s.id),
          concessions: [],
          usePoints: 0,
        })
        .then((res) => {
          if (active) {
            setQuotedTicketSubtotal(res.ticketSubtotal);
          }
        })
        .catch(() => {
          if (active) setQuotedTicketSubtotal(null);
        });
    }, 80);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [showtimeId, loading, selectedSeats]);

  const maxAvailableSeats = useMemo(
    () => Math.min(8, seats.filter((s) => s.status === 'AVAILABLE').length),
    [seats],
  );

  const isSingleBlockFullMode =
    partySize !== null &&
    selectedSeats.length === partySize &&
    selectedGroups.length === 1 &&
    (preferredChunkSize === null || preferredChunkSize === partySize);

  const chunkOptions = useMemo(() => {
    if (partySize === null) {
      return { options: [], defaultChunkSize: null, usedFallback: false };
    }
    const baseForOptions = isSingleBlockFullMode ? [] : selectedSeats;
    return getLotteChunkOptions(seats, baseForOptions, partySize);
  }, [seats, selectedSeats, partySize, isSingleBlockFullMode]);

  const activeChunkSize = useMemo(() => {
    if (partySize === null) return null;
    if (isSingleBlockFullMode) return partySize;
    if (
      preferredChunkSize !== null &&
      chunkOptions.options.some((o) => o.size === preferredChunkSize && o.enabled)
    ) {
      return preferredChunkSize;
    }
    return chunkOptions.defaultChunkSize;
  }, [partySize, isSingleBlockFullMode, preferredChunkSize, chunkOptions]);

  const placementAnalysis = useMemo(() => {
    if (partySize === null || activeChunkSize === null) {
      return { placementBySeatId: new Map<number, Seat[]>(), validPlacements: [], validCount: 0 };
    }
    const baseForPlacement = isSingleBlockFullMode ? [] : selectedSeats;
    return computeLottePlacementMap(seats, baseForPlacement, activeChunkSize);
  }, [seats, selectedSeats, partySize, activeChunkSize, isSingleBlockFullMode]);

  const lockedSeatIds = useMemo(() => {
    if (partySize === null) return [];
    const selectedIdSet = new Set(selectedSeats.map((s) => s.id));
    return seats
      .filter(
        (s) =>
          s.status === 'AVAILABLE' &&
          !selectedIdSet.has(s.id) &&
          !placementAnalysis.placementBySeatId.has(s.id),
      )
      .map((s) => s.id);
  }, [seats, selectedSeats, partySize, placementAnalysis]);

  const hoveredSeatIds = useMemo(() => {
    if (hoveredSeatId === null) return [];
    if (selectedSeats.some((s) => s.id === hoveredSeatId)) return [];
    const group = placementAnalysis.placementBySeatId.get(hoveredSeatId);
    return group ? group.map((s) => s.id) : [];
  }, [hoveredSeatId, selectedSeats, placementAnalysis]);

  const handleSelectPartySize = (nextSize: number) => {
    if (nextSize > maxAvailableSeats) return;
    setPartySize(nextSize);
    setPreferredChunkSize(null);
    setSelectedGroups([]);
    setHoveredSeatId(null);
    if (selectedSeats.length > 0) {
      clearSelection();
    }
  };

  const handleSelectChunkSize = (size: number) => {
    setPreferredChunkSize(size);
    setSelectedGroups([]);
    setHoveredSeatId(null);
    if (selectedSeats.length > 0) {
      clearSelection();
    }
  };

  const handleClearSeatsOnly = () => {
    clearSelection();
    setSelectedGroups([]);
    setHoveredSeatId(null);
  };

  const handleLotteSeatClick = (seat: Seat) => {
    if (partySize === null) {
      toast.warning(
        'Vui lòng chọn số người',
        'Chọn số lượng người (1 – 8) trước khi chọn ghế trên sơ đồ.',
      );
      return;
    }

    if (selectedSeats.some((s) => s.id === seat.id)) {
      const removeIds = findDeselectGroupIds(seat.id, selectedGroups, selectedSeats);
      const remainingSeats = selectedSeats.filter((s) => !removeIds.has(s.id));
      setSelectedSeats(remainingSeats);
      setSelectedGroups((prev) =>
        prev
          .map((g) => g.filter((id) => !removeIds.has(id)))
          .filter((g) => g.length > 0),
      );
      setHoveredSeatId(null);
      return;
    }

    const placement = placementAnalysis.placementBySeatId.get(seat.id);
    if (!placement || placement.length === 0) return;

    const newGroupIds = placement.map((s) => s.id);
    if (isSingleBlockFullMode) {
      setSelectedSeats(placement);
      setSelectedGroups([newGroupIds]);
    } else {
      const existingIds = new Set(selectedSeats.map((s) => s.id));
      const merged = [...selectedSeats, ...placement.filter((s) => !existingIds.has(s.id))];
      setSelectedSeats(merged);
      setSelectedGroups((prev) => [...prev, newGroupIds]);
    }
    setHoveredSeatId(null);
  };

  const seatValidation = useMemo(
    () => validateOrphanSeats(seats, selectedSeats),
    [seats, selectedSeats],
  );

  const autoFixSeats = useMemo(() => {
    if (seatValidation.valid || seatValidation.orphanSeatIds.length === 0) return [];
    const selectedIds = new Set(selectedSeats.map((s) => s.id));
    const orphanAvailable = seats.filter(
      (s) =>
        seatValidation.orphanSeatIds.includes(s.id) &&
        !selectedIds.has(s.id) &&
        s.status === 'AVAILABLE',
    );
    if (orphanAvailable.length === 0) return [];

    if (selectedSeats.length + orphanAvailable.length <= 8) {
      const mergedAll = [...selectedSeats, ...orphanAvailable];
      if (validateOrphanSeats(seats, mergedAll).valid) {
        return orphanAvailable;
      }
    }

    for (const candidate of orphanAvailable) {
      if (selectedSeats.length + 1 <= 8) {
        const mergedOne = [...selectedSeats, candidate];
        if (validateOrphanSeats(seats, mergedOne).valid) {
          return [candidate];
        }
      }
    }
    return [];
  }, [seats, selectedSeats, seatValidation]);

  const sortedSelectedLabels = useMemo(
    () =>
      [...selectedSeats]
        .sort((a, b) =>
          a.seatRow === b.seatRow
            ? a.seatNumber - b.seatNumber
            : a.seatRow.localeCompare(b.seatRow),
        )
        .map((s) => `${s.seatRow}${s.seatNumber}`),
    [selectedSeats],
  );

  const selectedSeatBreakdown = useMemo(() => {
    let stdCount = 0;
    let vipCount = 0;
    let coupleCount = 0;
    for (const s of selectedSeats) {
      if (s.seatType === 'VIP') vipCount++;
      else if (s.seatType === 'COUPLE') coupleCount++;
      else stdCount++;
    }
    const parts: string[] = [];
    if (stdCount > 0) parts.push(`${stdCount} Thường`);
    if (vipCount > 0) parts.push(`${vipCount} VIP`);
    if (coupleCount > 0) parts.push(`${coupleCount} Đôi`);
    return parts.join(', ');
  }, [selectedSeats]);

  const minSeatPrice = useMemo(() => {
    const priced = seats
      .map((s) => s.computedPrice)
      .filter((p): p is number => typeof p === 'number' && p > 0);
    if (priced.length > 0) return Math.min(...priced);
    if (showtime) return Number(showtime.effectivePrice ?? showtime.price);
    return 0;
  }, [seats, showtime]);

  if (loading || !showtime) {
    return (
      <div className="max-w-5xl mx-auto px-4 py-10 space-y-5">
        <Skeleton className="h-10 rounded-lg" />
        <Skeleton className="h-20 rounded-xl" />
        <Skeleton className="h-[420px] rounded-xl" />
      </div>
    );
  }

  const isShowtimeExpired = new Date(showtime.startTime) <= new Date();
  const isStaffOrAdmin = user?.role === 'ADMIN' || user?.role === 'STAFF';
  const startDate = new Date(showtime.startTime);
  const startTimeStr = startDate.toLocaleTimeString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
  });
  const startDateStr = startDate.toLocaleDateString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });

  const displaySubtotal = quotedTicketSubtotal ?? totalPrice;
  const hasSelection = selectedSeats.length > 0;
  const screenTypeLabel = showtime.room?.screenType || '2D Digital';

  const handleContinue = () => {
    if (!hasSelection || isShowtimeExpired) return;
    if (partySize === null || selectedSeats.length !== partySize) {
      toast.warning(
        'Chưa chọn đủ số ghế',
        partySize !== null
          ? `Vui lòng chọn đủ ${partySize} ghế trước khi tiếp tục.`
          : 'Vui lòng chọn số người trước khi tiếp tục.',
      );
      return;
    }
    if (!seatValidation.valid) {
      toast.warning(
        'Vị trí chọn ghế chưa hợp lệ',
        seatValidation.message || 'Vui lòng chọn ghế liền kề hợp lệ theo quy định của rạp.',
      );
      return;
    }
    navigate(`/booking/checkout/${showtimeId}`);
  };

  return (
    <div
      className={`mx-auto max-w-5xl px-4 sm:px-6 pt-5 sm:pt-7 space-y-4 ${
        hasSelection ? 'pb-52 sm:pb-36' : 'pb-12'
      }`}
    >
      {/* Top Bar tối giản */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() =>
            goBackOrFallback(
              navigate,
              showtime?.movie?.id ? `/movies/${showtime.movie.id}` : '/showtimes',
            )
          }
          className="order-1 px-3.5 h-9 rounded-lg border border-white/15 bg-[#141821] hover:bg-white/[0.06] text-xs font-medium text-slate-200 cursor-pointer shrink-0"
        >
          ← Quay lại
        </button>

        <nav
          aria-label="Tiến trình đặt vé"
          className="order-3 sm:order-2 w-full sm:w-auto flex items-center justify-center gap-2 text-xs font-medium"
        >
          <span className="text-white font-semibold">1. Chọn ghế</span>
          <span className="text-slate-600" aria-hidden="true">
            /
          </span>
          <span className="text-slate-400">2. Bắp nước &amp; Thanh toán</span>
        </nav>

        <button
          type="button"
          onClick={() => loadShowtimeSeats(true)}
          disabled={refreshing}
          className="order-2 sm:order-3 px-3.5 h-9 rounded-lg border border-white/15 bg-[#141821] hover:bg-white/[0.06] text-xs font-medium text-slate-200 disabled:opacity-50 cursor-pointer shrink-0"
        >
          {refreshing ? 'Đang tải...' : 'Làm mới'}
        </button>
      </div>

      {/* Showtime Info Header phẳng */}
      <div className="rounded-xl border border-white/10 bg-[#141821] px-4 py-3.5 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-bold text-base sm:text-lg text-white truncate">
              {showtime.movie?.title}
            </h1>
            {showtime.movie?.ageRating && (
              <span className="px-2 py-0.5 rounded border border-white/15 bg-white/[0.05] font-mono text-[11px] font-bold text-slate-200">
                {showtime.movie.ageRating}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-400">
            {showtime.room?.theater?.name || 'CineCore'} • {showtime.room?.name || 'Phòng chiếu'} •{' '}
            <span className="text-slate-200">{screenTypeLabel}</span> •{' '}
            <strong className="font-mono text-white">{startTimeStr}</strong> ({startDateStr})
          </p>
        </div>

        {minSeatPrice > 0 && (
          <div className="text-xs text-slate-300 shrink-0">
            Giá từ{' '}
            <strong className="font-mono text-sm text-white">
              {minSeatPrice.toLocaleString('vi-VN')}đ
            </strong>
          </div>
        )}
      </div>

      {/* Staff/Admin POS Shortcut (1 dòng gọn) */}
      {isStaffOrAdmin && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-3 px-4 py-2 rounded-lg border border-white/10 bg-[#141821] text-xs text-slate-300">
          <span>Chế độ nhân viên: quầy POS được phép bán vét ghế đơn lẻ.</span>
          <Link
            to={`/admin/pos?showtimeId=${showtimeId}`}
            className="font-semibold text-white hover:underline shrink-0"
          >
            Mở quầy POS →
          </Link>
        </div>
      )}

      {/* Expired Showtime Notice */}
      {isShowtimeExpired && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs sm:text-sm text-rose-200">
          <span>
            Suất chiếu này đã bắt đầu hoặc đã kết thúc. Vui lòng chọn suất chiếu khác.
          </span>
          <button
            type="button"
            onClick={() => navigate('/showtimes', { replace: true })}
            className="px-4 h-8 rounded-lg bg-[#E11D48] text-white text-xs font-semibold shrink-0 cursor-pointer"
          >
            Chọn suất khác
          </button>
        </div>
      )}

      {/* Auditorium Stage + Lotte Party & Chunk Selector */}
      <div className="rounded-xl border border-white/10 bg-[#141821] p-4 sm:p-7 space-y-5">
        {/* Lotte Cinema Style Control Bar */}
        <div className="rounded-xl border border-white/10 bg-[#0E121B] p-3.5 sm:p-4 space-y-3">
          {/* Hàng 1: Chọn số người (bắt buộc 1 - 8) */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 w-full sm:w-auto">
              <span className="text-xs font-semibold text-white shrink-0">
                Số người
              </span>
              <div
                className="grid grid-cols-4 sm:flex sm:flex-wrap items-center gap-1.5 w-full sm:w-auto"
                role="group"
                aria-label="Chọn số người"
              >
                {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => {
                  const active = partySize === n;
                  const disabled = n > maxAvailableSeats || isShowtimeExpired;
                  return (
                    <button
                      key={n}
                      type="button"
                      disabled={disabled}
                      onClick={() => handleSelectPartySize(n)}
                      aria-pressed={active}
                      className={`w-full sm:w-9 h-9 rounded-md border font-mono text-xs font-semibold transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                        active
                          ? 'bg-[#E11D48] border-[#FB7185] text-white'
                          : 'bg-[#141821] border-white/15 text-slate-300 hover:bg-white/[0.06] hover:text-white'
                      }`}
                    >
                      {n}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="text-xs font-medium text-slate-300 shrink-0">
              {partySize === null ? (
                <span className="text-amber-300">Chưa chọn số người</span>
              ) : (
                <span>
                  Đã chọn{' '}
                  <strong className="font-mono text-white">
                    {selectedSeats.length}/{partySize}
                  </strong>{' '}
                  ghế
                </span>
              )}
            </div>
          </div>

          {/* Hàng 2: Chọn ghế liền nhau (hiện khi số người >= 2) */}
          {partySize !== null && partySize >= 2 && (
            <div className="pt-2.5 border-t border-white/[0.08] flex flex-wrap items-center gap-2 sm:gap-3">
              <span className="text-xs font-semibold text-slate-300 shrink-0">
                Chọn ghế liền nhau
              </span>
              <div
                className="flex flex-wrap items-center gap-2"
                role="radiogroup"
                aria-label="Chọn số ghế liền nhau"
              >
                {chunkOptions.options.map((opt) => {
                  const isActive = opt.enabled && activeChunkSize === opt.size;
                  return (
                    <button
                      key={opt.size}
                      type="button"
                      role="radio"
                      aria-checked={isActive}
                      disabled={!opt.enabled || isShowtimeExpired}
                      onClick={() => handleSelectChunkSize(opt.size)}
                      title={
                        opt.enabled
                          ? `Chọn theo cụm ${opt.label}`
                          : 'Không khả dụng hoặc sẽ tạo ghế đơn lẻ'
                      }
                      className={`h-8 px-2.5 rounded-md border inline-flex items-center gap-2 text-xs font-medium transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                        isActive
                          ? 'bg-[#E11D48]/15 border-[#FB7185] text-white'
                          : 'bg-[#141821] border-white/15 text-slate-300 hover:bg-white/[0.06]'
                      }`}
                    >
                      <span
                        className={`w-3.5 h-3.5 rounded-full border flex items-center justify-center ${
                          isActive ? 'border-[#FB7185]' : 'border-slate-500'
                        }`}
                      >
                        {isActive && <span className="w-1.5 h-1.5 rounded-full bg-[#FB7185]" />}
                      </span>
                      {opt.squareCount > 0 ? (
                        <span className="inline-flex items-center gap-0.5" aria-label={`${opt.size} ghế liền nhau`}>
                          {Array.from({ length: opt.squareCount }).map((_, idx) => (
                            <span
                              key={idx}
                              className={`w-2.5 h-2.5 rounded-[2px] ${
                                isActive ? 'bg-white' : opt.enabled ? 'bg-slate-300' : 'bg-slate-500'
                              }`}
                            />
                          ))}
                        </span>
                      ) : (
                        <span className="font-mono text-[11px] font-semibold">{opt.label}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Dòng hướng dẫn 1 dòng */}
          <p className="text-[11px] text-slate-400">
            {partySize === null
              ? 'Chọn số người (1 – 8) để hiển thị các vị trí ghế có thể đặt trên sơ đồ.'
              : selectedSeats.length < partySize && activeChunkSize === null
                ? 'Không còn đủ vị trí hợp lệ cho số lượng người đã chọn. Vui lòng đổi số người hoặc chọn suất chiếu khác.'
                : chunkOptions.usedFallback
                  ? 'Phòng chiếu không còn cụm ghế liền nhau đủ lớn, bạn có thể chọn các vị trí rời còn trống.'
                  : 'Di chuột lên ghế để xem trước cụm ghế hợp lệ; các vị trí không phù hợp đã được tự động làm mờ.'}
          </p>
        </div>

        <CurvedScreen
          roomName={`${showtime.room?.theater?.name || 'CineCore'} — ${showtime.room?.name || 'Phòng chiếu'}`}
          screenType={screenTypeLabel}
        />
        <SeatMatrix
          seats={seats}
          orphanSeatIds={seatValidation.orphanSeatIds}
          lockedSeatIds={lockedSeatIds}
          hoveredSeatIds={hoveredSeatIds}
          isAwaitingPartySize={partySize === null}
          onSeatClickOverride={handleLotteSeatClick}
          onSeatHover={(seat) => setHoveredSeatId(seat ? seat.id : null)}
        />
      </div>

      {/* Fixed Bottom Action Bar — Chỉ hiển thị khi đã chọn >= 1 ghế */}
      <div
        aria-hidden={!hasSelection}
        className={`fixed bottom-0 inset-x-0 z-50 transition-all duration-200 ${
          hasSelection
            ? 'translate-y-0 opacity-100 pointer-events-auto'
            : 'translate-y-full opacity-0 pointer-events-none'
        }`}
      >
        <div className="bg-[#11151E] border-t border-white/15 pb-[env(safe-area-inset-bottom)]">
          {/* Orphan Seat / Anti-Scatter Inline Alert */}
          {!seatValidation.valid && hasSelection && (
            <div
              role="alert"
              className="bg-rose-500/15 border-b border-rose-500/35 px-4 py-2 text-rose-200 text-xs"
            >
              <div className="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-2">
                <span>{seatValidation.message}</span>
                {autoFixSeats.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedSeats([...selectedSeats, ...autoFixSeats])}
                    className="px-3 py-1 rounded bg-[#E11D48] hover:bg-rose-500 text-white text-[11px] font-semibold shrink-0 cursor-pointer"
                  >
                    Chọn thêm {autoFixSeats.map((s) => `${s.seatRow}${s.seatNumber}`).join(', ')}
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Main Bar Content */}
          <div className="max-w-5xl mx-auto px-4 sm:px-6 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            {/* Thông tin */}
            <div className="min-w-0 space-y-0.5">
              <p className="text-xs sm:text-sm font-semibold text-white truncate">
                {showtime.movie?.title}{' '}
                <span className="font-normal text-slate-400">
                  • {startTimeStr} • {showtime.room?.name}
                </span>
              </p>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
                <span>
                  Đã chọn {selectedSeats.length}/{partySize ?? selectedSeats.length} ghế
                  {selectedSeatBreakdown ? ` (${selectedSeatBreakdown})` : ''}:
                </span>
                <strong className="font-mono text-white">
                  {sortedSelectedLabels.join(', ')}
                </strong>
                <button
                  type="button"
                  onClick={handleClearSeatsOnly}
                  className="text-[11px] text-slate-400 hover:text-rose-400 underline underline-offset-2 cursor-pointer"
                >
                  Bỏ chọn
                </button>
              </div>
              {partySize !== null && selectedSeats.length > 0 && selectedSeats.length < partySize && (
                <p className="text-[11px] text-amber-300">
                  Chọn thêm {partySize - selectedSeats.length} ghế nữa để tiếp tục.
                </p>
              )}
            </div>

            {/* Tạm tính + Nút Tiếp tục */}
            <div className="flex items-center justify-between sm:justify-end gap-4 pt-2 sm:pt-0 border-t sm:border-t-0 border-white/10 shrink-0">
              <div className="text-left sm:text-right">
                <div className="text-[11px] text-slate-400 font-medium">Tạm tính</div>
                <div className="font-mono font-bold text-lg sm:text-xl text-white leading-tight">
                  {displaySubtotal.toLocaleString('vi-VN')}đ
                </div>
              </div>

              <button
                type="button"
                onClick={handleContinue}
                disabled={
                  !hasSelection ||
                  partySize === null ||
                  selectedSeats.length !== partySize ||
                  !seatValidation.valid ||
                  isShowtimeExpired
                }
                className="h-10 sm:h-11 px-6 sm:px-7 rounded-lg bg-[#E11D48] hover:bg-rose-500 text-white text-sm font-semibold disabled:opacity-40 cursor-pointer shrink-0"
              >
                Tiếp tục →
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
