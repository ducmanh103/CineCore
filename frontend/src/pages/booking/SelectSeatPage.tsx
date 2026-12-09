import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { io } from 'socket.io-client';
import { api } from '../../api/axios';
import { CurvedScreen } from '../../components/booking/CurvedScreen';
import { SeatMatrix } from '../../components/booking/SeatMatrix';
import { useBookingStore } from '../../store/bookingStore';
import { useAuthStore } from '../../store/authStore';
import { toast } from '../../store/uiStore';
import { goBackOrFallback } from '../../utils/navigation';
import { Skeleton } from '../../components/ui/Skeleton';
import { validateOrphanSeats } from '../../utils/seatValidation';
import {
  Showtime,
  Seat,
  TicketCategory,
  ConcessionItem,
  PricingQuoteResponse,
} from '../../types';
import {
  CreditCard,
  RefreshCw,
  ArrowLeft,
  AlertTriangle,
  ShieldCheck,
  Clock,
  Store,
  Wifi,
  Popcorn,
  Plus,
  Minus,
  Award,
  Tag,
} from 'lucide-react';

interface SeatUpdateMessage {
  showtimeId: number;
  updates: Array<{
    seatId: number;
    status: 'AVAILABLE' | 'PENDING' | 'BOOKED';
    heldByUserId?: number | null;
    heldUntil?: string | null;
  }>;
}

const TICKET_CATEGORY_OPTIONS: Array<{ id: TicketCategory; label: string; hint: string }> = [
  { id: 'ADULT', label: 'Người lớn', hint: 'Giá chuẩn' },
  { id: 'U22', label: 'HSSV / U22', hint: '55k 2D T2-T6' },
  { id: 'CHILD', label: 'Trẻ em', hint: '-20.000đ' },
  { id: 'SENIOR', label: 'Cao tuổi', hint: '-20.000đ' },
];

export const SelectSeatPage: React.FC = () => {
  const { showtimeId } = useParams<{ showtimeId: string }>();
  const [showtime, setShowtimeState] = useState<Showtime | null>(null);
  const [seats, setSeats] = useState<Seat[]>([]);
  const [holdTtlSeconds, setHoldTtlSeconds] = useState<number>(360);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [socketConnected, setSocketConnected] = useState(false);

  // Phase 2: Ticket Category, Concessions & Loyalty Points
  const { selectedSeats, totalPrice, setShowtime, toggleSeat, clearSelection } =
    useBookingStore();
  const { isAuthenticated, user } = useAuthStore();
  const navigate = useNavigate();

  const [ticketCategory, setTicketCategory] = useState<TicketCategory>(
    user?.membershipTier === 'U22' ? 'U22' : 'ADULT',
  );
  const [concessions, setConcessions] = useState<ConcessionItem[]>([]);
  const [concessionQty, setConcessionQty] = useState<Record<number, number>>({});
  const [usePoints, setUsePoints] = useState<number>(0);
  const [quote, setQuote] = useState<PricingQuoteResponse | null>(null);

  const loadShowtimeSeats = useCallback(
    async (isSilentRefresh = false) => {
      if (!showtimeId) return;
      if (isSilentRefresh) setRefreshing(true);
      else setLoading(true);

      try {
        const res = await api.get<
          any,
          { showtime: Showtime; seats: Seat[]; holdTtlSeconds?: number }
        >(`/showtimes/${showtimeId}/seats`);
        setShowtimeState(res.showtime);
        setSeats(res.seats);
        if (res.holdTtlSeconds) {
          setHoldTtlSeconds(res.holdTtlSeconds);
        }
        if (!isSilentRefresh) {
          setShowtime(res.showtime);
          const theaterId = res.showtime?.room?.theater?.id;
          api
            .get<any, ConcessionItem[]>(
              `/concessions${theaterId ? `?theaterId=${theaterId}` : ''}`,
            )
            .then((items) => setConcessions(Array.isArray(items) ? items : []))
            .catch(() => {});
        }
        if (isSilentRefresh) {
          toast.info('Đã đồng bộ sơ đồ ghế', 'Cập nhật trạng thái ghế trống mới nhất.');
        }
      } catch (err: any) {
        toast.error('Không thể tải phòng chiếu', err.message || 'Vui lòng thử lại sau.');
        if (!isSilentRefresh) goBackOrFallback(navigate, '/showtimes');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [showtimeId, navigate, setShowtime],
  );

  useEffect(() => {
    loadShowtimeSeats(false);
    return () => {
      clearSelection();
    };
  }, [loadShowtimeSeats, clearSelection]);

  // Real-time Socket.IO subscription
  useEffect(() => {
    if (!showtimeId) return;
    const numericId = Number(showtimeId);
    const socket = io('/seats', {
      transports: ['websocket', 'polling'],
      withCredentials: true,
    });

    socket.on('connect', () => {
      setSocketConnected(true);
      socket.emit('joinShowtime', { showtimeId: numericId });
    });

    socket.on('disconnect', () => {
      setSocketConnected(false);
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
      const conflicting = currentSelected.filter((sel) => {
        const upd = updateMap.get(sel.id);
        if (!upd) return false;
        if (upd.status === 'BOOKED') return true;
        if (upd.status === 'PENDING' && (!user?.id || upd.heldByUserId !== user.id)) {
          return true;
        }
        return false;
      });
      if (conflicting.length > 0) {
        conflicting.forEach((s) => toggleSeat(s));
        toast.warning(
          'Ghế bạn chọn vừa có khách hàng khác đặt',
          `Đã tự động bỏ chọn ghế ${conflicting.map((s) => `${s.seatRow}${s.seatNumber}`).join(', ')}.`,
        );
      }
    });

    return () => {
      socket.emit('leaveShowtime', { showtimeId: numericId });
      socket.disconnect();
    };
  }, [showtimeId, user?.id, toggleSeat]);

  const selectedConcessionsPayload = useMemo(
    () =>
      Object.entries(concessionQty)
        .filter(([, qty]) => qty > 0)
        .map(([id, quantity]) => ({ itemId: Number(id), quantity })),
    [concessionQty],
  );

  // Live Pricing Quote from backend Dynamic Pricing Engine
  useEffect(() => {
    if (!showtimeId || loading) return;
    let active = true;
    const timer = setTimeout(() => {
      api
        .post<any, PricingQuoteResponse>('/pricing/quote', {
          showtimeId: Number(showtimeId),
          seatIds: selectedSeats.map((s) => s.id),
          ticketCategory,
          concessions: selectedConcessionsPayload,
          usePoints: isAuthenticated ? usePoints : 0,
        })
        .then((res) => {
          if (active) setQuote(res);
        })
        .catch(() => {});
    }, 80);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [
    showtimeId,
    loading,
    selectedSeats,
    ticketCategory,
    selectedConcessionsPayload,
    usePoints,
    isAuthenticated,
  ]);

  const seatValidation = useMemo(
    () => validateOrphanSeats(seats, selectedSeats),
    [seats, selectedSeats],
  );

  const adjustConcession = (item: ConcessionItem, delta: number) => {
    setConcessionQty((prev) => {
      const current = prev[item.id] || 0;
      const maxStock = item.stockQuantity ?? 100;
      const next = Math.max(0, Math.min(10, maxStock, current + delta));
      return { ...prev, [item.id]: next };
    });
  };

  const handleCheckout = async () => {
    if (!isAuthenticated) {
      toast.warning(
        'Vui lòng đăng nhập tài khoản',
        'Quý khách cần đăng nhập tài khoản thành viên để tiếp tục đặt vé.',
      );
      navigate(
        `/auth/login?redirect=${encodeURIComponent(`/booking/select-seat/${showtimeId}`)}`,
        { state: { canGoBackToRedirect: true } },
      );
      return;
    }

    if (selectedSeats.length === 0) {
      toast.warning('Chưa chọn ghế ngồi', 'Vui lòng chọn ít nhất 1 ghế trống trên sơ đồ.');
      return;
    }

    if (!seatValidation.valid) {
      toast.warning(
        'Vui lòng điều chỉnh vị trí ghế ngồi',
        seatValidation.message || 'Không thể bỏ trống 1 ghế lẻ theo quy định của rạp.',
      );
      return;
    }

    setIsSubmitting(true);
    try {
      const booking = await api.post<any, any>('/bookings', {
        showtimeId: Number(showtimeId),
        seatIds: selectedSeats.map((s) => s.id),
        paymentMethod: 'VNPAY',
        ticketCategory,
        concessions: selectedConcessionsPayload,
        usePoints: usePoints > 0 ? usePoints : 0,
      });

      if (booking.autoCancelledPreviousCount > 0) {
        toast.info(
          'Đã hủy đơn giữ ghế cũ chưa thanh toán',
          'Hệ thống áp dụng quy tắc mỗi tài khoản chỉ giữ 1 đơn chờ thanh toán cùng lúc.',
        );
      }

      const paymentRes = await api.post<any, any>('/payments/create-vnpay-url', {
        bookingCode: booking.bookingCode,
      });

      if (paymentRes.paymentUrl) {
        toast.info(
          'Đang chuyển tới cổng thanh toán VNPay',
          `Mã đặt vé: #${booking.bookingCode} • Thời hạn giữ ghế ${Math.round(holdTtlSeconds / 60)} phút`,
        );
        window.location.href = paymentRes.paymentUrl;
        return;
      }

      navigate('/booking/my-tickets', { replace: true });
    } catch (err: any) {
      if (err?.status === 409) {
        toast.error(
          'Ghế hoặc combo vừa thay đổi',
          err.message || 'Vui lòng kiểm tra lại giỏ vé của bạn.',
        );
        loadShowtimeSeats(true);
      } else {
        toast.error('Không thể tạo đơn thanh toán', err.message || 'Vui lòng thử lại sau.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  if (loading || !showtime) {
    return (
      <div className="max-w-5xl mx-auto px-4 py-10 space-y-6">
        <Skeleton className="h-12 rounded-xl" />
        <Skeleton className="h-[460px] rounded-2xl" />
        <Skeleton className="h-24 rounded-2xl" />
      </div>
    );
  }

  const isShowtimeExpired = new Date(showtime.startTime) <= new Date();
  const isStaffOrAdmin = user?.role === 'ADMIN' || user?.role === 'STAFF';
  const holdMinutes = Math.round(holdTtlSeconds / 60);
  const startTimeStr = new Date(showtime.startTime).toLocaleTimeString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
  });

  const finalDisplayTotal = quote ? quote.totalAmount : totalPrice;
  const maxPointsAllowed = quote?.maxRedeemablePoints ?? 0;

  return (
    <div className="mx-auto max-w-5xl px-4 sm:px-6 py-6 sm:py-8 space-y-6 pb-16">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() =>
              goBackOrFallback(
                navigate,
                showtime?.movie?.id ? `/movies/${showtime.movie.id}` : '/showtimes',
              )
            }
            className="btn-ncc-outline h-9 px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Đổi suất</span>
          </button>
          <span className="text-xs sm:text-sm font-bold text-white">
            Giờ chiếu: <strong className="font-mono text-[#FF7A63]">{startTimeStr}</strong>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <span
            className={`px-3 py-1.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1.5 ${
              socketConnected
                ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                : 'border-white/10 bg-white/[0.04] text-[#8B9BB4]'
            }`}
          >
            <Wifi className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{socketConnected ? 'Đồng bộ ghế trực tiếp' : 'Đang kết nối real-time...'}</span>
          </span>

          <div className="px-3.5 py-1.5 rounded-lg border border-amber-400/35 bg-amber-500/10 text-xs font-semibold text-amber-200 inline-flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-amber-300" aria-hidden="true" />
            <span>Khóa ghế {holdMinutes} phút tại bước Thanh toán</span>
          </div>

          <button
            type="button"
            onClick={() => loadShowtimeSeats(true)}
            disabled={refreshing}
            title="Cập nhật lại sơ đồ ghế"
            aria-label="Cập nhật lại sơ đồ ghế"
            className="btn-ncc-outline h-9 w-9 rounded-lg inline-flex items-center justify-center cursor-pointer"
          >
            <RefreshCw
              className={`w-4 h-4 ${refreshing ? 'animate-spin text-[#FF575F]' : ''}`}
              aria-hidden="true"
            />
          </button>
        </div>
      </div>

      {/* Staff/Admin POS Shortcut */}
      {isStaffOrAdmin && (
        <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs sm:text-sm text-sky-200">
            <Store className="w-4 h-4 text-sky-400 shrink-0" aria-hidden="true" />
            <span>
              Tài khoản nhân viên/quản trị có thể dùng quầy <strong>POS</strong> để thu tiền mặt và bán vét ghế đơn lẻ không bị giới hạn luật ghế lẻ.
            </span>
          </div>
          <Link
            to={`/admin/pos?showtimeId=${showtimeId}`}
            className="px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-bold shrink-0 text-center"
          >
            Mở quầy POS
          </Link>
        </div>
      )}

      {/* Expired Showtime Notice */}
      {isShowtimeExpired && (
        <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-red-200 text-xs sm:text-sm">
            <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" aria-hidden="true" />
            <span>
              Suất chiếu này đã bắt đầu hoặc đã kết thúc. Vui lòng chọn suất chiếu khác để đặt vé.
            </span>
          </div>
          <button
            type="button"
            onClick={() => navigate('/showtimes', { replace: true })}
            className="btn-ncc-primary h-8 px-4 rounded-lg text-xs font-semibold shrink-0 cursor-pointer"
          >
            Chọn suất khác
          </button>
        </div>
      )}

      {/* Ticket Category & Dynamic Price Context */}
      <div className="rounded-2xl border border-white/10 bg-[#141923] p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-300">
            <Tag className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Chọn đối tượng vé & Bảng giá động</span>
          </div>
          {quote?.appliedRulesSample && quote.appliedRulesSample.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {quote.appliedRulesSample.map((r) => (
                <span
                  key={r.ruleId}
                  className="px-2 py-0.5 rounded-md bg-white/[0.06] border border-white/10 text-[11px] text-slate-300"
                >
                  {r.name} (
                  {r.adjustmentType === 'FIXED_PRICE'
                    ? `${r.amount.toLocaleString('vi-VN')}đ`
                    : `${r.amount > 0 ? '+' : ''}${r.amount.toLocaleString('vi-VN')}đ`}
                  )
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {TICKET_CATEGORY_OPTIONS.map((opt) => {
            const active = ticketCategory === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setTicketCategory(opt.id)}
                className={`px-3 py-2 rounded-xl border text-left transition-all cursor-pointer ${
                  active
                    ? 'bg-[#FF385C]/20 border-[#FF385C] text-white'
                    : 'bg-[#0B0D13] border-white/10 text-slate-300 hover:border-white/25'
                }`}
              >
                <div className="text-xs font-bold">{opt.label}</div>
                <div className="text-[10px] text-[#8B9BB4]">{opt.hint}</div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Centered Auditorium Stage */}
      <div className="rounded-2xl border border-white/10 bg-[#141923] p-4 sm:p-8 shadow-card">
        <CurvedScreen
          roomName={`${showtime.room?.theater?.name || 'CineCore'} — ${showtime.room?.name || 'Phòng chiếu'}`}
          screenType={showtime.room?.screenType || '2D Digital'}
        />
        <SeatMatrix seats={seats} orphanSeatIds={seatValidation.orphanSeatIds} />
      </div>

      {/* Orphan Seat Rule Violation Banner */}
      {!seatValidation.valid && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/45 bg-rose-500/12 px-4 py-3 flex items-start gap-2.5 text-rose-200 text-xs sm:text-sm"
        >
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-0.5">
            <p className="font-bold text-rose-100">Vị trí chọn ghế chưa hợp lệ</p>
            <p>{seatValidation.message}</p>
          </div>
        </div>
      )}

      {/* Concessions (Popcorn & Drinks Combo Picker) */}
      {concessions.length > 0 && (
        <div className="rounded-2xl border border-white/10 bg-[#141923] p-4 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Popcorn className="w-5 h-5 text-amber-400" aria-hidden="true" />
              <h2 className="font-bold text-base text-white">Chọn Combo Bắp Nước tại rạp</h2>
            </div>
            <span className="text-xs text-[#8B9BB4]">Nhận nhanh tại quầy F&amp;B trước giờ chiếu</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {concessions.map((item) => {
              const qty = concessionQty[item.id] || 0;
              const outOfStock = item.isAvailable === false || (item.stockQuantity ?? 100) <= 0;

              return (
                <div
                  key={item.id}
                  className={`p-4 rounded-xl border flex items-center justify-between gap-3 ${
                    qty > 0
                      ? 'bg-amber-500/10 border-amber-400/40'
                      : 'bg-[#0B0D13]/80 border-white/10'
                  }`}
                >
                  <div className="space-y-1 min-w-0">
                    <div className="font-bold text-sm text-white truncate">{item.name}</div>
                    {item.description && (
                      <p className="text-xs text-[#8B9BB4] line-clamp-2">{item.description}</p>
                    )}
                    <div className="flex items-center gap-2.5 pt-0.5">
                      <span className="font-mono font-bold text-xs text-amber-300">
                        {Number(item.price).toLocaleString('vi-VN')}đ
                      </span>
                      {outOfStock ? (
                        <span className="text-[10px] font-bold text-rose-400">Tạm hết hàng</span>
                      ) : (
                        <span className="text-[10px] text-slate-400">
                          Còn {item.stockQuantity ?? 100} phần
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={qty <= 0}
                      onClick={() => adjustConcession(item, -1)}
                      aria-label={`Giảm ${item.name}`}
                      className="w-9 h-9 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-35 flex items-center justify-center text-white cursor-pointer"
                    >
                      <Minus className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                    <span className="w-6 text-center font-mono font-bold text-sm text-white">
                      {qty}
                    </span>
                    <button
                      type="button"
                      disabled={outOfStock || qty >= 10}
                      onClick={() => adjustConcession(item, 1)}
                      aria-label={`Thêm ${item.name}`}
                      className="w-9 h-9 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-35 flex items-center justify-center text-slate-950 font-bold cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Loyalty Points Redemption */}
      {isAuthenticated && (quote?.availablePoints ?? user?.loyaltyPoints ?? 0) > 0 && (
        <div className="rounded-2xl border border-sky-400/25 bg-sky-500/10 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-sky-300">
              <Award className="w-4 h-4" aria-hidden="true" />
              <span>
                Đổi điểm thành viên ({quote?.membershipTier || user?.membershipTier || 'MEMBER'})
              </span>
            </div>
            <p className="text-xs text-slate-200">
              Bạn đang có{' '}
              <strong className="font-mono text-white">
                {quote?.availablePoints ?? user?.loyaltyPoints ?? 0} điểm
              </strong>{' '}
              (1 điểm = 1.000đ, áp dụng tối đa 50% giá trị đơn hàng: {maxPointsAllowed} điểm).
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <input
              type="number"
              min={0}
              max={maxPointsAllowed}
              value={usePoints}
              onChange={(e) =>
                setUsePoints(
                  Math.max(0, Math.min(maxPointsAllowed, Math.floor(Number(e.target.value) || 0))),
                )
              }
              aria-label="Số điểm muốn đổi"
              className="w-24 h-10 px-3 rounded-xl bg-[#0B0D13] border border-white/15 font-mono text-sm text-white text-center focus:outline-none focus:border-sky-400"
            />
            <button
              type="button"
              disabled={maxPointsAllowed <= 0}
              onClick={() => setUsePoints(maxPointsAllowed)}
              className="h-10 px-3.5 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-slate-950 text-xs font-bold cursor-pointer"
            >
              Dùng tối đa
            </button>
          </div>
        </div>
      )}

      {/* Bottom Summary & Online Checkout Bar */}
      <div className="rounded-2xl border border-white/12 bg-[#1A1D23] p-5 sm:p-6 shadow-float space-y-5">
        <div className="flex flex-col md:flex-row md:items-start justify-between gap-4 pb-4 border-b border-white/10">
          <div className="space-y-1.5">
            <p className="text-xs uppercase tracking-wider text-[#8B9BB4] font-semibold">
              Phim đang đặt vé
            </p>
            <h1 className="font-bold text-base sm:text-lg uppercase text-white">
              {showtime.movie?.title} ({showtime.movie?.ageRating || 'P'})
            </h1>
            <p className="text-xs sm:text-sm text-white/80">
              Ghế đã chọn:{' '}
              {selectedSeats.length > 0 ? (
                <strong className="font-mono text-sky-400">
                  {selectedSeats.map((s) => `${s.seatRow}${s.seatNumber}`).join(', ')}
                </strong>
              ) : (
                <span className="text-[#8B9BB4]">Chưa chọn ghế</span>
              )}
            </p>
            {quote && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-300 pt-1">
                <span>
                  Tiền vé:{' '}
                  <strong className="font-mono text-white">
                    {quote.ticketSubtotal.toLocaleString('vi-VN')}đ
                  </strong>
                </span>
                {quote.concessionSubtotal > 0 && (
                  <span>
                    Bắp nước:{' '}
                    <strong className="font-mono text-amber-300">
                      +{quote.concessionSubtotal.toLocaleString('vi-VN')}đ
                    </strong>
                  </span>
                )}
                {quote.pointsDiscount > 0 && (
                  <span>
                    Đổi điểm:{' '}
                    <strong className="font-mono text-sky-300">
                      -{quote.pointsDiscount.toLocaleString('vi-VN')}đ
                    </strong>
                  </span>
                )}
                {isAuthenticated && quote.estimatedPointsEarned > 0 && (
                  <span className="text-emerald-300">
                    Dự kiến tích: <strong>+{quote.estimatedPointsEarned} điểm</strong>
                  </span>
                )}
              </div>
            )}
            <p className="text-[11px] text-[#8B9BB4] flex items-center gap-1.5 pt-0.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
              <span>
                Mỗi tài khoản chỉ giữ 1 đơn chờ thanh toán; tạo đơn mới sẽ tự động hủy đơn giữ chỗ cũ.
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <div className="h-10 px-4 rounded-xl text-xs font-semibold inline-flex items-center gap-2 border bg-blue-600/20 border-blue-400 text-blue-200">
              <CreditCard className="w-4 h-4 text-sky-400" aria-hidden="true" />
              <span>Thanh toán trực tuyến VNPay</span>
            </div>
          </div>
        </div>

        {/* Bottom Price + Back / Checkout Row */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-baseline gap-3">
            <span className="text-sm text-white/80">Tổng thanh toán:</span>
            <span className="font-mono font-extrabold text-xl sm:text-2xl text-[#FF575F]">
              {finalDisplayTotal.toLocaleString('vi-VN')}đ
            </span>
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:items-center gap-2.5 sm:gap-3 w-full sm:w-auto sm:justify-end">
            <button
              type="button"
              onClick={() =>
                goBackOrFallback(
                  navigate,
                  showtime?.movie?.id ? `/movies/${showtime.movie.id}` : '/showtimes',
                )
              }
              className="btn-ncc-outline h-11 px-5 sm:px-7 rounded-full text-sm font-medium cursor-pointer w-full sm:w-auto"
            >
              Quay lại
            </button>

            <button
              type="button"
              onClick={handleCheckout}
              disabled={
                isSubmitting ||
                selectedSeats.length === 0 ||
                isShowtimeExpired ||
                !seatValidation.valid
              }
              className="btn-ncc-primary h-11 px-6 sm:px-9 rounded-full text-sm font-semibold disabled:opacity-45 cursor-pointer w-full sm:w-auto"
            >
              {isSubmitting ? 'Đang tạo đơn...' : 'Thanh toán VNPay'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
