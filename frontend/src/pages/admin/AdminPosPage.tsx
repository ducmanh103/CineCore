import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { io } from 'socket.io-client';
import { api } from '../../api/axios';
import { CurvedScreen } from '../../components/booking/CurvedScreen';
import { SeatMatrix } from '../../components/booking/SeatMatrix';
import { QrCodeSvg } from '../../components/ui/QrCodeSvg';
import { useBookingStore } from '../../store/bookingStore';
import { useAuthStore } from '../../store/authStore';
import { toast } from '../../store/uiStore';
import {
  Showtime,
  Seat,
  Theater,
  ConcessionItem,
  PricingQuoteResponse,
} from '../../types';
import {
  Store,
  Banknote,
  CreditCard,
  QrCode,
  Printer,
  CheckCircle2,
  Mail,
  ShieldAlert,
  RefreshCw,
  Popcorn,
  Plus,
  Minus,
  Wallet,
  X,
} from 'lucide-react';

export const AdminPosPage: React.FC = () => {
  const { user } = useAuthStore();
  const [searchParams, setSearchParams] = useSearchParams();
  const urlShowtimeId = Number(searchParams.get('showtimeId')) || 0;
  const initialShowtimeIdRef = useRef<number>(urlShowtimeId);

  const [showtimes, setShowtimes] = useState<Showtime[]>([]);
  const [theaters, setTheaters] = useState<Theater[]>([]);
  const [activeShift, setActiveShift] = useState<any | null>(null);
  const [showOpenShiftModal, setShowOpenShiftModal] = useState(false);
  const [showCloseShiftModal, setShowCloseShiftModal] = useState(false);
  const [shiftOpeningCash, setShiftOpeningCash] = useState<number>(1000000);
  const [shiftTheaterId, setShiftTheaterId] = useState<number>(1);
  const [shiftClosingCashInput, setShiftClosingCashInput] = useState<string>('');
  const [closedShiftReport, setClosedShiftReport] = useState<any | null>(null);
  const [shiftNotes, setShiftNotes] = useState('');
  const [shiftSaving, setShiftSaving] = useState(false);
  const [selectedShowtimeId, setSelectedShowtimeId] = useState<number>(initialShowtimeIdRef.current);
  const [showtimeDetail, setShowtimeDetail] = useState<Showtime | null>(null);
  const [seats, setSeats] = useState<Seat[]>([]);
  const [loadingShowtimes, setLoadingShowtimes] = useState(true);
  const [loadingSeats, setLoadingSeats] = useState(false);

  const [concessions, setConcessions] = useState<ConcessionItem[]>([]);
  const [concessionQty, setConcessionQty] = useState<Record<number, number>>({});
  const [quote, setQuote] = useState<PricingQuoteResponse | null>(null);

  const [paymentMethod, setPaymentMethod] = useState<'CASH' | 'POS_CARD' | 'VIETQR'>('CASH');
  const [customerEmail, setCustomerEmail] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [issuedOrder, setIssuedOrder] = useState<any | null>(null);

  const { selectedSeats, totalPrice, setShowtime, clearSelection } = useBookingStore();

  const loadCurrentShift = useCallback(() => {
    api
      .get<any, { shift: any | null }>('/pos-shifts/current')
      .then((res) => setActiveShift(res?.shift ?? null))
      .catch(() => {});
  }, []);

  useEffect(() => {
    setLoadingShowtimes(true);
    loadCurrentShift();
    api
      .get<any, Theater[]>('/theaters')
      .then((list) => {
        const rows = Array.isArray(list) ? list : [];
        setTheaters(rows);
        if (user?.theaterId) {
          setShiftTheaterId(user.theaterId);
        } else if (rows[0]?.id) {
          setShiftTheaterId(rows[0].id);
        }
      })
      .catch(() => {});

    api
      .get<any, Showtime[]>('/showtimes')
      .then((list) => {
        const raw = Array.isArray(list) ? list : [];
        const rows =
          user?.role !== 'ADMIN' && user?.theaterId
            ? raw.filter((s) => s.room?.theater?.id === user.theaterId)
            : raw;
        setShowtimes(rows);
        if (!initialShowtimeIdRef.current && rows.length > 0) {
          setSelectedShowtimeId(rows[0].id);
        }
      })
      .catch((err) => toast.error('Không thể tải lịch chiếu', err.message))
      .finally(() => setLoadingShowtimes(false));

    return () => {
      clearSelection();
    };
  }, [clearSelection, loadCurrentShift, user?.role, user?.theaterId]);

  useEffect(() => {
    if (urlShowtimeId > 0) {
      setSelectedShowtimeId((prev) => (prev === urlShowtimeId ? prev : urlShowtimeId));
    }
  }, [urlShowtimeId]);

  const loadSeats = useCallback(
    async (stId: number, silent = false) => {
      if (!stId) return;
      if (!silent) setLoadingSeats(true);
      try {
        const res = await api.get<any, { showtime: Showtime; seats: Seat[] }>(
          `/showtimes/${stId}/seats`,
        );
        setShowtimeDetail(res.showtime);
        setSeats(res.seats);
        if (!silent) {
          setShowtime(res.showtime);
          setConcessionQty({});
          const theaterId = res.showtime?.room?.theater?.id;
          api
            .get<any, ConcessionItem[]>(
              `/concessions${theaterId ? `?theaterId=${theaterId}` : ''}`,
            )
            .then((items) => setConcessions(Array.isArray(items) ? items : []))
            .catch(() => {});
        }
      } catch (err: any) {
        toast.error('Không thể tải sơ đồ ghế', err.message);
      } finally {
        setLoadingSeats(false);
      }
    },
    [setShowtime],
  );

  useEffect(() => {
    if (!selectedShowtimeId) return;
    loadSeats(selectedShowtimeId, false);
    setSearchParams(
      (prev) => {
        if (prev.get('showtimeId') === String(selectedShowtimeId)) return prev;
        const next = new URLSearchParams(prev);
        next.set('showtimeId', String(selectedShowtimeId));
        return next;
      },
      { replace: true },
    );

    let disposed = false;
    let socket: ReturnType<typeof io> | null = null;
    const connectTimer = window.setTimeout(() => {
      if (disposed) return;
      socket = io('/seats', {
        transports: ['polling', 'websocket'],
        withCredentials: true,
      });
      socket.on('connect', () => {
        socket?.emit('joinShowtime', { showtimeId: selectedShowtimeId });
      });
      socket.on('seatsUpdated', (payload: any) => {
        if (Number(payload?.showtimeId) !== selectedShowtimeId || !Array.isArray(payload.updates)) {
          return;
        }
        const map = new Map<number, any>(payload.updates.map((u: any) => [u.seatId, u]));
        setSeats((prev) =>
          prev.map((s) => {
            const upd = map.get(s.id);
            return upd ? { ...s, status: upd.status, heldUntil: upd.heldUntil ?? null } : s;
          }),
        );
      });
    }, 50);

    return () => {
      disposed = true;
      window.clearTimeout(connectTimer);
      if (socket) {
        if (socket.connected) {
          socket.emit('leaveShowtime', { showtimeId: selectedShowtimeId });
        }
        socket.removeAllListeners();
        socket.disconnect();
      }
    };
  }, [selectedShowtimeId, loadSeats, setSearchParams]);

  const selectedConcessionsPayload = useMemo(
    () =>
      Object.entries(concessionQty)
        .filter(([, q]) => q > 0)
        .map(([id, quantity]) => ({ itemId: Number(id), quantity })),
    [concessionQty],
  );

  useEffect(() => {
    if (!selectedShowtimeId) return;
    let active = true;
    api
      .post<any, PricingQuoteResponse>('/pricing/quote', {
        showtimeId: selectedShowtimeId,
        seatIds: selectedSeats.map((s) => s.id),
        concessions: selectedConcessionsPayload,
      })
      .then((res) => {
        if (active) setQuote(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [selectedShowtimeId, selectedSeats, selectedConcessionsPayload]);

  const visibleShowtimes = useMemo(() => {
    if (!activeShift) return showtimes;
    return showtimes.filter((st) => st.room?.theater?.id === activeShift.theaterId);
  }, [showtimes, activeShift]);

  const isTheaterMismatch = Boolean(
    activeShift &&
      showtimeDetail?.room?.theater?.id &&
      showtimeDetail.room.theater.id !== activeShift.theaterId,
  );

  useEffect(() => {
    if (loadingShowtimes || !activeShift) return;
    if (visibleShowtimes.length === 0) {
      if (selectedShowtimeId !== 0) {
        setSelectedShowtimeId(0);
        setShowtimeDetail(null);
        setSeats([]);
        clearSelection();
      }
      return;
    }
    const stillVisible = visibleShowtimes.some((st) => st.id === selectedShowtimeId);
    if (!stillVisible) {
      const nextSt = visibleShowtimes[0];
      setSelectedShowtimeId(nextSt.id);
      clearSelection();
      toast.info(
        'Đã lọc lịch chiếu theo cụm rạp của ca đang mở',
        activeShift.theater?.name || activeShift.theaterName || '',
      );
    }
  }, [loadingShowtimes, activeShift, visibleShowtimes, selectedShowtimeId, clearSelection]);

  const openShiftModalWithDefault = () => {
    if (user?.role === 'ADMIN') {
      const currentViewingTheaterId = showtimeDetail?.room?.theater?.id;
      if (currentViewingTheaterId) {
        setShiftTheaterId(currentViewingTheaterId);
      } else if (theaters[0]?.id) {
        setShiftTheaterId(theaters[0].id);
      }
    } else if (user?.theaterId) {
      setShiftTheaterId(user.theaterId);
    }
    setShiftNotes('');
    setShowOpenShiftModal(true);
  };

  const handlePosCheckout = async () => {
    if (!activeShift) {
      toast.warning(
        'Chưa mở ca thu ngân POS',
        'Vui lòng mở ca và nhập tiền mặt đầu ca trước khi bán vé tại quầy.',
      );
      openShiftModalWithDefault();
      return;
    }
    if (isTheaterMismatch) {
      toast.warning(
        'Lệch cụm rạp với ca đang mở',
        `Ca #${activeShift.id} đang mở tại ${activeShift.theater?.name || activeShift.theaterName}. Vui lòng chọn suất chiếu đúng rạp hoặc chốt ca hiện tại.`,
      );
      return;
    }
    if (!selectedShowtimeId || selectedSeats.length === 0) {
      toast.warning('Chưa chọn ghế', 'Vui lòng chọn ít nhất 1 ghế trên sơ đồ.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.post<any, any>('/bookings/pos', {
        showtimeId: selectedShowtimeId,
        seatIds: selectedSeats.map((s) => s.id),
        paymentMethod,
        concessions: selectedConcessionsPayload,
        customerEmail: customerEmail.trim() || undefined,
        customerName: customerName.trim() || undefined,
      });
      setIssuedOrder(res);
      clearSelection();
      setConcessionQty({});
      setCustomerEmail('');
      setCustomerName('');
      loadSeats(selectedShowtimeId, true);
      loadCurrentShift();
      toast.success(
        'Xuất vé POS thành công!',
        `Mã đơn #${res.bookingCode} • Tổng thu ${Number(res.totalAmount).toLocaleString('vi-VN')}đ`,
      );
    } catch (err: any) {
      toast.error('Xuất vé POS thất bại', err.message);
      loadSeats(selectedShowtimeId, true);
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenShift = async (e: React.FormEvent) => {
    e.preventDefault();
    setShiftSaving(true);
    try {
      const created = await api.post<any, any>('/pos-shifts/open', {
        theaterId: user?.role === 'ADMIN' ? shiftTheaterId : user?.theaterId,
        openingCash: Number(shiftOpeningCash),
        notes: shiftNotes.trim() || undefined,
      });
      setActiveShift(created);
      setShowOpenShiftModal(false);
      setShiftNotes('');
      toast.success(`Đã mở ca thu ngân #${created.id}`);
    } catch (err: any) {
      toast.error('Không thể mở ca thu ngân', err.message);
    } finally {
      setShiftSaving(false);
    }
  };

  const handleCloseShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeShift) return;
    if (shiftClosingCashInput.trim() === '' || Number(shiftClosingCashInput) < 0) {
      toast.warning('Chưa nhập tiền thực đếm', 'Vui lòng đếm tiền mặt trong két và nhập số tiền thực tế.');
      return;
    }
    setShiftSaving(true);
    try {
      const closed = await api.post<any, any>(`/pos-shifts/${activeShift.id}/close`, {
        closingCash: Number(shiftClosingCashInput),
        notes: shiftNotes.trim() || undefined,
      });
      const variance = Number(closed.cashVariance || 0);
      toast.success(
        `Đã chốt ca #${closed.id}`,
        variance === 0
          ? 'Két tiền mặt khớp 100%'
          : `Chênh lệch két: ${variance > 0 ? '+' : ''}${variance.toLocaleString('vi-VN')}đ`,
      );
      setActiveShift(null);
      setClosedShiftReport(closed);
      setShowCloseShiftModal(false);
      setShiftClosingCashInput('');
      setShiftNotes('');
    } catch (err: any) {
      toast.error('Không thể chốt ca thu ngân', err.message);
    } finally {
      setShiftSaving(false);
    }
  };

  const finalDisplayTotal = quote ? quote.totalAmount : totalPrice;

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-sky-400">
            <Store className="w-4 h-4" aria-hidden="true" />
            <span>Quầy bán vé trực tiếp (Box Office POS)</span>
          </div>
          <h1 className="font-display text-2xl font-extrabold text-white mt-1">
            Bán vé tại quầy &amp; Bán vét ghế đơn
          </h1>
        </div>

        <span className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-amber-500/15 border border-amber-400/35 text-xs font-bold text-amber-200">
          <ShieldAlert className="w-4 h-4 text-amber-300 shrink-0" aria-hidden="true" />
          <span>Chế độ POS: Cho phép bỏ qua 3 luật ghế lẻ</span>
        </span>
      </div>

      {/* POS Shift Bar */}
      <div className="rounded-2xl border border-white/10 bg-[#141923] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        {activeShift ? (
          <>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-400/30 font-bold">
                <Wallet className="w-3.5 h-3.5" />
                <span>Ca #{activeShift.id} Đang Mở</span>
              </span>
              <span className="text-slate-200 font-semibold">
                {activeShift.theater?.name || activeShift.theaterName || `Rạp #${activeShift.theaterId}`}
              </span>
              {activeShift.openedAt && (
                <span className="text-slate-400 font-mono">
                  Mở lúc{' '}
                  {new Date(activeShift.openedAt).toLocaleString('vi-VN', {
                    hour: '2-digit',
                    minute: '2-digit',
                    day: '2-digit',
                    month: '2-digit',
                  })}
                </span>
              )}
              <span className="text-slate-300">
                Tiền đầu ca:{' '}
                <strong className="font-mono text-white">
                  {Number(activeShift.openingCash).toLocaleString('vi-VN')}đ
                </strong>
              </span>
              <span className="text-slate-400">({activeShift.ordersCount} đơn)</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setShiftClosingCashInput('');
                setShiftNotes('');
                setShowCloseShiftModal(true);
              }}
              className="px-4 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/40 text-rose-200 text-xs font-bold cursor-pointer w-full sm:w-auto text-center shrink-0"
            >
              Chốt Ca &amp; Kiểm Két
            </button>
          </>
        ) : (
          <>
            <div className="flex items-center gap-2 text-xs text-amber-200">
              <Wallet className="w-4 h-4 text-amber-400 shrink-0" />
              <span>
                Bắt buộc mở ca thu ngân POS và nhập tiền đầu ca trước khi bán vé tại quầy.
              </span>
            </div>
            <button
              type="button"
              onClick={openShiftModalWithDefault}
              className="px-4 py-2 rounded-xl btn-ncc-primary text-xs font-bold cursor-pointer w-full sm:w-auto text-center shrink-0"
            >
              Mở Ca Thu Ngân
            </button>
          </>
        )}
      </div>

      {/* Showtime Picker */}
      <div className="rounded-2xl border border-white/10 bg-[#141923] p-4 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
            <label htmlFor="pos-showtime" className="text-xs font-bold text-[#8B9BB4]">
              Chọn suất chiếu đang mở bán
            </label>
            {activeShift && (
              <span className="text-[11px] font-semibold text-emerald-300">
                Khóa theo ca #{activeShift.id} •{' '}
                {activeShift.theater?.name || activeShift.theaterName}
              </span>
            )}
          </div>
          <select
            id="pos-showtime"
            disabled={loadingShowtimes || (Boolean(activeShift) && visibleShowtimes.length === 0)}
            value={selectedShowtimeId || ''}
            onChange={(e) => setSelectedShowtimeId(Number(e.target.value))}
            className="w-full h-11 px-3.5 rounded-xl bg-[#0B0D13] border border-white/15 text-sm text-white focus:outline-none focus:border-[#FF575F] disabled:opacity-60"
          >
            {activeShift && visibleShowtimes.length === 0 ? (
              <option value="">Cụm rạp của ca đang mở hiện chưa có suất chiếu nào</option>
            ) : (
              visibleShowtimes.map((st) => (
                <option key={st.id} value={st.id}>
                  {st.movie?.title} — {st.room?.theater?.name} ({st.room?.name} •{' '}
                  {st.room?.screenType || '2D Digital'}) •{' '}
                  {new Date(st.startTime).toLocaleString('vi-VN', {
                    hour: '2-digit',
                    minute: '2-digit',
                    day: '2-digit',
                    month: '2-digit',
                  })}{' '}
                  • {Number(st.effectivePrice ?? st.price).toLocaleString('vi-VN')}đ
                </option>
              ))
            )}
          </select>
        </div>

        <button
          type="button"
          onClick={() => loadSeats(selectedShowtimeId, true)}
          className="btn-ncc-outline h-11 px-4 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-2 sm:mt-5 cursor-pointer"
        >
          <RefreshCw className="w-4 h-4" aria-hidden="true" />
          <span>Làm mới sơ đồ</span>
        </button>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        {/* Seat Map + Concessions */}
        <div className="xl:col-span-2 space-y-5">
          <div className="rounded-2xl border border-white/10 bg-[#141923] p-3.5 sm:p-6">
            {loadingSeats || !showtimeDetail ? (
              <div className="h-80 flex items-center justify-center text-sm text-[#8B9BB4]">
                Đang tải sơ đồ phòng chiếu...
              </div>
            ) : (
              <>
                <CurvedScreen
                  roomName={`${showtimeDetail.room?.theater?.name || 'CineCore'} — ${showtimeDetail.room?.name || ''}`}
                  screenType={showtimeDetail.room?.screenType || '2D Digital'}
                />
                <SeatMatrix seats={seats} posMode />
              </>
            )}
          </div>

          {concessions.length > 0 && (
            <div className="rounded-2xl border border-white/10 bg-[#141923] p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold text-white">
                <Popcorn className="w-4 h-4 text-amber-400" aria-hidden="true" />
                <span>Bán kèm Combo Bắp Nước tại quầy</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {concessions.map((item) => {
                  const qty = concessionQty[item.id] || 0;
                  const out = item.isAvailable === false || (item.stockQuantity ?? 100) <= 0;
                  return (
                    <div
                      key={item.id}
                      className="p-3 rounded-xl bg-[#0B0D13] border border-white/10 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-white truncate">{item.name}</div>
                        <div className="text-[11px] font-mono text-amber-300">
                          {Number(item.price).toLocaleString('vi-VN')}đ • Còn {item.stockQuantity ?? 100}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={qty <= 0}
                          onClick={() =>
                            setConcessionQty((p) => ({ ...p, [item.id]: Math.max(0, qty - 1) }))
                          }
                          className="w-9 h-9 rounded-lg bg-white/10 disabled:opacity-35 flex items-center justify-center text-white cursor-pointer"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <span className="w-5 text-center font-mono text-xs font-bold text-white">
                          {qty}
                        </span>
                        <button
                          type="button"
                          disabled={out || qty >= 10}
                          onClick={() =>
                            setConcessionQty((p) => ({ ...p, [item.id]: Math.min(10, qty + 1) }))
                          }
                          className="w-9 h-9 rounded-lg bg-amber-500 disabled:opacity-35 flex items-center justify-center text-slate-950 font-bold cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* POS Checkout Panel */}
        <div className="rounded-2xl border border-white/12 bg-[#1A1D23] p-5 space-y-5 h-fit">
          <div>
            <h2 className="font-bold text-base text-white">Thông tin xuất vé tại quầy</h2>
            <p className="text-xs text-[#8B9BB4] mt-0.5">
              Vé POS được xác nhận BOOKED ngay và tự động ghi Audit Log.
            </p>
          </div>

          <div className="p-3.5 rounded-xl bg-[#0E121A] border border-white/10 space-y-1.5 text-xs">
            <div className="flex justify-between">
              <span className="text-[#8B9BB4]">Ghế đã chọn:</span>
              <span className="font-mono font-bold text-sky-400">
                {selectedSeats.length > 0
                  ? selectedSeats.map((s) => `${s.seatRow}${s.seatNumber}`).join(', ')
                  : 'Chưa chọn'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#8B9BB4]">Tiền vé ({selectedSeats.length} ghế):</span>
              <span className="font-mono font-bold text-white">
                {(quote?.ticketSubtotal ?? totalPrice).toLocaleString('vi-VN')}đ
              </span>
            </div>
            {(quote?.concessionSubtotal ?? 0) > 0 && (
              <div className="flex justify-between">
                <span className="text-[#8B9BB4]">Bắp nước:</span>
                <span className="font-mono font-bold text-amber-300">
                  +{quote?.concessionSubtotal.toLocaleString('vi-VN')}đ
                </span>
              </div>
            )}
            <div className="flex justify-between pt-1.5 border-t border-white/10">
              <span className="text-white/80 font-semibold">Tổng thu:</span>
              <span className="font-mono text-lg font-extrabold text-[#FF575F]">
                {finalDisplayTotal.toLocaleString('vi-VN')}đ
              </span>
            </div>
          </div>

          <div className="space-y-2">
            <span className="text-xs font-bold text-[#8B9BB4] block">Phương thức thanh toán</span>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'CASH', label: 'Tiền mặt', icon: Banknote },
                  { id: 'POS_CARD', label: 'Thẻ POS', icon: CreditCard },
                  { id: 'VIETQR', label: 'VietQR', icon: QrCode },
                ] as const
              ).map((m) => {
                const Icon = m.icon;
                const active = paymentMethod === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setPaymentMethod(m.id)}
                    className={`py-2.5 px-2 rounded-xl border text-xs font-bold flex flex-col items-center gap-1 cursor-pointer ${
                      active
                        ? 'bg-[#FF385C]/20 border-[#FF385C] text-white'
                        : 'bg-[#0E121A] border-white/10 text-[#8B9BB4] hover:text-white'
                    }`}
                  >
                    <Icon className="w-4 h-4" aria-hidden="true" />
                    <span>{m.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {paymentMethod === 'VIETQR' && selectedSeats.length > 0 && (
            <div className="p-3.5 rounded-xl bg-[#0E121A] border border-white/12 flex flex-col sm:flex-row items-center sm:items-start gap-3.5 text-center sm:text-left">
              <div className="p-1.5 rounded-lg bg-white shrink-0">
                <QrCodeSvg
                  value={`VIETQR|CINECORE|ST${selectedShowtimeId}|${selectedSeats
                    .map((s) => `${s.seatRow}${s.seatNumber}`)
                    .join('-')}|${finalDisplayTotal}VND`}
                  size={116}
                />
              </div>
              <div className="min-w-0 space-y-1 text-xs">
                <div className="font-semibold text-white">Mã VietQR thanh toán tại quầy</div>
                <div className="font-mono font-bold text-sm text-[#FF575F]">
                  {finalDisplayTotal.toLocaleString('vi-VN')}đ
                </div>
                <div className="text-[11px] text-[#8B9BB4] break-words">
                  Nội dung:{' '}
                  <span className="font-mono text-slate-200">
                    CINECORE ST{selectedShowtimeId}{' '}
                    {selectedSeats.map((s) => `${s.seatRow}${s.seatNumber}`).join(' ')}
                  </span>
                </div>
              </div>
            </div>
          )}

          <div className="space-y-3">
            <div>
              <label htmlFor="pos-name" className="text-xs font-bold text-[#8B9BB4] block mb-1">
                Tên khách hàng (tùy chọn)
              </label>
              <input
                id="pos-name"
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="VD: Nguyễn Văn A"
                className="w-full h-10 px-3 rounded-xl bg-[#0B0D13] border border-white/15 text-xs text-white focus:outline-none focus:border-[#FF575F]"
              />
            </div>

            <div>
              <label
                htmlFor="pos-email"
                className="text-xs font-bold text-[#8B9BB4] flex items-center gap-1.5 mb-1"
              >
                <Mail className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
                <span>Gmail nhận vé điện tử (tùy chọn)</span>
              </label>
              <input
                id="pos-email"
                type="email"
                value={customerEmail}
                onChange={(e) => setCustomerEmail(e.target.value)}
                placeholder="khachhang@gmail.com"
                className="w-full h-10 px-3 rounded-xl bg-[#0B0D13] border border-white/15 text-xs text-white focus:outline-none focus:border-[#FF575F]"
              />
            </div>
          </div>

          {!activeShift && (
            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-400/35 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-amber-200">
              <span>Chưa mở ca thu ngân — hãy mở ca để kích hoạt bán vé.</span>
              <button
                type="button"
                onClick={openShiftModalWithDefault}
                className="font-bold text-white underline underline-offset-2 shrink-0 cursor-pointer"
              >
                Mở ca ngay
              </button>
            </div>
          )}

          <button
            type="button"
            disabled={submitting || !activeShift || isTheaterMismatch || selectedSeats.length === 0}
            onClick={handlePosCheckout}
            className="btn-ncc-primary w-full h-11 rounded-full text-sm font-bold disabled:opacity-45 cursor-pointer"
          >
            {submitting
              ? 'Đang xuất vé...'
              : !activeShift
                ? 'Vui lòng mở ca trước khi bán'
                : paymentMethod === 'VIETQR'
                  ? 'Xác nhận đã nhận VietQR & Xuất vé'
                  : 'Thu tiền & Xuất vé POS'}
          </button>
        </div>
      </div>

      {/* Issued Ticket Receipt Modal */}
      {issuedOrder && (
        <div
          className="fixed inset-0 z-[110] bg-black/80 backdrop-blur-md flex items-center justify-center p-4"
          onClick={() => setIssuedOrder(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-3xl bg-[#121722] border border-white/15 p-5 sm:p-6 space-y-5 shadow-float"
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-emerald-500/20 text-emerald-300 flex items-center justify-center">
                <CheckCircle2 className="w-6 h-6" aria-hidden="true" />
              </div>
              <div>
                <h3 className="font-bold text-base text-white">Đã xuất vé thành công</h3>
                <p className="text-xs font-mono text-[#8B9BB4]">#{issuedOrder.bookingCode}</p>
              </div>
            </div>

            <div className="space-y-3 max-h-72 overflow-y-auto pr-1">
              {(issuedOrder.tickets || []).map((t: any) => (
                <div
                  key={t.id}
                  className="p-3 rounded-2xl bg-[#0B0D13] border border-white/10 flex items-center justify-between gap-3"
                >
                  <div className="space-y-1 text-xs">
                    <div className="font-bold text-white">{issuedOrder.movieTitle}</div>
                    <div className="text-[#8B9BB4]">
                      {issuedOrder.theaterName} • {issuedOrder.roomName}
                    </div>
                    <div className="font-mono font-bold text-[#FF575F]">
                      Ghế {t.seat?.seatRow}
                      {t.seat?.seatNumber} • {Number(t.price).toLocaleString('vi-VN')}đ
                    </div>
                  </div>
                  <div className="p-1.5 rounded-xl bg-white shrink-0">
                    <QrCodeSvg value={t.qrToken || `${issuedOrder.bookingCode}-${t.id}`} size={58} />
                  </div>
                </div>
              ))}

              {issuedOrder.concessions?.length > 0 && (
                <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-400/30 space-y-1 text-xs">
                  <div className="font-bold text-amber-300">Combo Bắp Nước kèm theo:</div>
                  {issuedOrder.concessions.map((c: any, idx: number) => (
                    <div key={idx} className="flex justify-between text-slate-200">
                      <span>
                        {c.itemName} × {c.quantity}
                      </span>
                      <span className="font-mono">
                        {Number(c.totalPrice).toLocaleString('vi-VN')}đ
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-white/10">
              <button
                type="button"
                onClick={() => window.print()}
                className="btn-ncc-outline h-10 px-4 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-4 h-4" aria-hidden="true" />
                <span>In vé nhiệt</span>
              </button>
              <button
                type="button"
                onClick={() => setIssuedOrder(null)}
                className="btn-ncc-primary h-10 px-6 rounded-full text-xs font-semibold cursor-pointer"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Open Shift Modal */}
      {showOpenShiftModal && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4"
          onClick={() => setShowOpenShiftModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="animate-scale-in action-panel rounded-[24px] sm:rounded-[28px] w-full max-w-md max-h-[90dvh] overflow-y-auto p-5 sm:p-6 space-y-4"
          >
            <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-3">
              <h2 className="font-display font-extrabold text-lg text-white">Mở Ca Thu Ngân POS</h2>
              <button
                type="button"
                onClick={() => setShowOpenShiftModal(false)}
                className="w-9 h-9 shrink-0 flex items-center justify-center rounded-xl text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleOpenShift} className="space-y-3.5 text-xs">
              {user?.role === 'ADMIN' && (
                <div>
                  <label className="block font-bold text-slate-200 mb-1">Cụm rạp mở ca</label>
                  <select
                    value={shiftTheaterId}
                    onChange={(e) => setShiftTheaterId(Number(e.target.value))}
                    className="w-full px-3.5 py-2.5 rounded-xl cinema-input font-semibold"
                  >
                    {theaters.map((t) => (
                      <option key={t.id} value={t.id} className="bg-[#0E1320]">
                        {t.name} ({t.city})
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div>
                <label className="block font-bold text-slate-200 mb-1">Tiền mặt đầu ca trong két (VNĐ)</label>
                <input
                  type="number"
                  min={0}
                  step={10000}
                  required
                  value={shiftOpeningCash}
                  onChange={(e) => setShiftOpeningCash(Number(e.target.value))}
                  className="w-full px-3.5 py-2.5 rounded-xl cinema-input font-mono font-bold"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-200 mb-1">Ghi chú nhận ca</label>
                <input
                  value={shiftNotes}
                  onChange={(e) => setShiftNotes(e.target.value)}
                  placeholder="Ca sáng quầy #1..."
                  className="w-full px-3.5 py-2.5 rounded-xl cinema-input"
                />
              </div>
              <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowOpenShiftModal(false)}
                  className="px-4 py-2 rounded-xl bg-white/[0.06] text-slate-200 font-bold cursor-pointer w-full sm:w-auto text-center"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={shiftSaving}
                  className="px-5 py-2 rounded-xl bg-brand-gradient text-white font-bold cursor-pointer w-full sm:w-auto text-center"
                >
                  {shiftSaving ? 'Đang mở...' : 'Xác Nhận Mở Ca'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Close Shift Modal (Blind Cash Count / Kiểm két mù) */}
      {showCloseShiftModal && activeShift && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4"
          onClick={() => setShowCloseShiftModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="animate-scale-in action-panel rounded-[24px] sm:rounded-[28px] w-full max-w-md max-h-[90dvh] overflow-y-auto p-5 sm:p-6 space-y-4"
          >
            <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-3">
              <h2 className="font-display font-extrabold text-lg text-white">
                Chốt Ca &amp; Kiểm Két #{activeShift.id}
              </h2>
              <button
                type="button"
                onClick={() => setShowCloseShiftModal(false)}
                className="w-9 h-9 shrink-0 flex items-center justify-center rounded-xl text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-3.5 rounded-2xl bg-[#0B0D13] border border-white/10 space-y-1.5 text-xs">
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Cụm rạp:</span>
                <span className="font-semibold text-white text-right">
                  {activeShift.theater?.name || activeShift.theaterName || `Rạp #${activeShift.theaterId}`}
                </span>
              </div>
              {activeShift.openedAt && (
                <div className="flex justify-between gap-2">
                  <span className="text-slate-400">Giờ mở ca:</span>
                  <span className="font-mono text-slate-200">
                    {new Date(activeShift.openedAt).toLocaleString('vi-VN')}
                  </span>
                </div>
              )}
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Tiền mặt đầu ca:</span>
                <span className="font-mono text-white">
                  {Number(activeShift.openingCash).toLocaleString('vi-VN')}đ
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Số đơn đã xuất trong ca:</span>
                <span className="font-mono text-slate-200">{activeShift.ordersCount} đơn</span>
              </div>
            </div>
            <p className="text-[11px] text-amber-200 bg-amber-500/10 border border-amber-400/30 rounded-xl px-3 py-2">
              Chế độ kiểm két mù: tự đếm toàn bộ tiền mặt thực tế trong ngăn kéo và nhập vào ô bên dưới. Hệ thống sẽ đối soát chênh lệch sau khi xác nhận chốt ca.
            </p>
            <form onSubmit={handleCloseShift} className="space-y-3.5 text-xs">
              <div>
                <label className="block font-bold text-slate-200 mb-1">
                  Tiền mặt thực tế kiểm đếm (VNĐ)
                </label>
                <input
                  type="number"
                  min={0}
                  step={1000}
                  required
                  placeholder="Nhập số tiền mặt thực đếm..."
                  value={shiftClosingCashInput}
                  onChange={(e) => setShiftClosingCashInput(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl cinema-input font-mono font-bold"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-200 mb-1">Ghi chú bàn giao</label>
                <input
                  value={shiftNotes}
                  onChange={(e) => setShiftNotes(e.target.value)}
                  placeholder="Kiểm đếm đủ tiền cuối ca..."
                  className="w-full px-3.5 py-2.5 rounded-xl cinema-input"
                />
              </div>
              <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCloseShiftModal(false)}
                  className="px-4 py-2 rounded-xl bg-white/[0.06] text-slate-200 font-bold cursor-pointer w-full sm:w-auto text-center"
                >
                  Đóng
                </button>
                <button
                  type="submit"
                  disabled={
                    shiftSaving ||
                    shiftClosingCashInput.trim() === '' ||
                    Number(shiftClosingCashInput) < 0
                  }
                  className="px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-45 text-white font-bold cursor-pointer w-full sm:w-auto text-center"
                >
                  {shiftSaving ? 'Đang chốt ca...' : 'Xác Nhận Chốt Ca'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Post-Close Z-Report Reconciliation Modal */}
      {closedShiftReport && (
        <div
          className="fixed inset-0 z-[110] bg-black/80 backdrop-blur-md flex items-center justify-center p-4"
          onClick={() => setClosedShiftReport(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="animate-scale-in w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-3xl bg-[#121722] border border-white/15 p-5 sm:p-6 space-y-4 shadow-float"
          >
            <div className="flex items-start justify-between gap-3 border-b border-white/10 pb-3">
              <div className="min-w-0">
                <h2 className="font-display font-extrabold text-lg text-white">
                  Biên bản chốt ca #{closedShiftReport.id}
                </h2>
                <p className="text-xs text-[#8B9BB4] mt-0.5">
                  {closedShiftReport.theater?.name ||
                    closedShiftReport.theaterName ||
                    `Rạp #${closedShiftReport.theaterId}`}
                </p>
                {closedShiftReport.openedAt && (
                  <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                    {new Date(closedShiftReport.openedAt).toLocaleString('vi-VN')} →{' '}
                    {closedShiftReport.closedAt
                      ? new Date(closedShiftReport.closedAt).toLocaleString('vi-VN')
                      : 'Hiện tại'}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setClosedShiftReport(null)}
                aria-label="Đóng biên bản chốt ca"
                className="w-9 h-9 shrink-0 flex items-center justify-center rounded-xl text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3.5 rounded-2xl bg-[#0B0D13] border border-white/10 space-y-1.5 text-xs">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 pb-1">
                Doanh thu ca ({closedShiftReport.ordersCount} đơn)
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Tiền mặt (CASH):</span>
                <span className="font-mono font-semibold text-emerald-300">
                  {Number(closedShiftReport.cashSales).toLocaleString('vi-VN')}đ
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Thẻ POS (POS_CARD):</span>
                <span className="font-mono font-semibold text-sky-300">
                  {Number(closedShiftReport.cardSales).toLocaleString('vi-VN')}đ
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Chuyển khoản (VIETQR):</span>
                <span className="font-mono font-semibold text-sky-300">
                  {Number(closedShiftReport.qrSales).toLocaleString('vi-VN')}đ
                </span>
              </div>
              <div className="flex justify-between pt-1.5 border-t border-white/10 font-bold">
                <span className="text-white">Tổng doanh thu ca:</span>
                <span className="font-mono text-white">
                  {(
                    Number(closedShiftReport.cashSales) +
                    Number(closedShiftReport.cardSales) +
                    Number(closedShiftReport.qrSales)
                  ).toLocaleString('vi-VN')}
                  đ
                </span>
              </div>
            </div>

            <div className="p-3.5 rounded-2xl bg-[#0B0D13] border border-white/10 space-y-1.5 text-xs">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 pb-1">
                Đối soát két tiền mặt
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Tiền mặt đầu ca:</span>
                <span className="font-mono text-white">
                  {Number(closedShiftReport.openingCash).toLocaleString('vi-VN')}đ
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Thu tiền mặt trong ca:</span>
                <span className="font-mono text-emerald-300">
                  +{Number(closedShiftReport.cashSales).toLocaleString('vi-VN')}đ
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Tiền mặt dự kiến:</span>
                <span className="font-mono font-semibold text-white">
                  {Number(closedShiftReport.expectedCash).toLocaleString('vi-VN')}đ
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Tiền mặt thực đếm:</span>
                <span className="font-mono font-semibold text-white">
                  {Number(closedShiftReport.closingCash).toLocaleString('vi-VN')}đ
                </span>
              </div>
              {(() => {
                const variance = Number(closedShiftReport.cashVariance || 0);
                const badgeClass =
                  variance === 0
                    ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                    : variance > 0
                      ? 'bg-amber-500/15 border-amber-400/35 text-amber-200'
                      : 'bg-rose-500/15 border-rose-400/35 text-rose-200';
                const label =
                  variance === 0
                    ? 'Khớp két 100% (0đ)'
                    : variance > 0
                      ? `Thừa +${variance.toLocaleString('vi-VN')}đ`
                      : `Thiếu ${variance.toLocaleString('vi-VN')}đ`;
                return (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/10">
                    <span className="font-bold text-white">Chênh lệch két:</span>
                    <span className={`px-2.5 py-1 rounded-lg border font-mono font-bold ${badgeClass}`}>
                      {label}
                    </span>
                  </div>
                );
              })()}
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 sm:gap-3 pt-2 border-t border-white/10">
              <button
                type="button"
                onClick={() => window.print()}
                className="btn-ncc-outline h-10 px-4 rounded-full text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer w-full sm:w-auto"
              >
                <Printer className="w-4 h-4" aria-hidden="true" />
                <span>In biên bản</span>
              </button>
              <button
                type="button"
                onClick={() => setClosedShiftReport(null)}
                className="btn-ncc-primary h-10 px-6 rounded-full text-xs font-semibold cursor-pointer w-full sm:w-auto justify-center"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
