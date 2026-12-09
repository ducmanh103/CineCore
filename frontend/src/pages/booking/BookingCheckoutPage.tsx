import React, { useState, useEffect, useMemo } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { api } from '../../api/axios';
import { Skeleton } from '../../components/ui/Skeleton';
import { useBookingStore } from '../../store/bookingStore';
import { useAuthStore } from '../../store/authStore';
import { toast } from '../../store/uiStore';
import { goBackOrFallback } from '../../utils/navigation';
import { validateOrphanSeats } from '../../utils/seatValidation';
import {
  Showtime,
  Seat,
  ConcessionItem,
  PricingQuoteResponse,
} from '../../types';

export const BookingCheckoutPage: React.FC = () => {
  const { showtimeId } = useParams<{ showtimeId: string }>();
  const navigate = useNavigate();

  const {
    showtime: storeShowtime,
    selectedSeats,
    totalPrice,
    concessionQty,
    usePoints,
    syncCustomerShowtime,
    setConcessionQty,
    clearConcessions,
    setUsePoints,
    clearSelection,
  } = useBookingStore();
  const { isAuthenticated, user } = useAuthStore();

  const [showtime, setShowtimeState] = useState<Showtime | null>(storeShowtime);
  const [concessions, setConcessions] = useState<ConcessionItem[]>([]);
  const [holdTtlSeconds, setHoldTtlSeconds] = useState<number>(360);
  const [loading, setLoading] = useState(true);
  const [quote, setQuote] = useState<PricingQuoteResponse | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!showtimeId) return;
    let active = true;
    const prevSelectedCount = useBookingStore.getState().selectedSeats.length;

    setLoading(true);
    api
      .get<any, { showtime: Showtime; seats: Seat[]; holdTtlSeconds?: number }>(
        `/showtimes/${showtimeId}/seats`,
      )
      .then((res) => {
        if (!active) return;

        setShowtimeState(res.showtime);
        if (res.holdTtlSeconds) {
          setHoldTtlSeconds(res.holdTtlSeconds);
        }

        syncCustomerShowtime(res.showtime, res.seats);
        const syncedSeats = useBookingStore.getState().selectedSeats;

        if (syncedSeats.length === 0) {
          if (prevSelectedCount > 0) {
            toast.warning(
              'Ghế bạn chọn đã thay đổi trạng thái',
              'Vui lòng chọn lại vị trí ghế trên sơ đồ.',
            );
          }
          navigate(`/booking/select-seat/${showtimeId}`, { replace: true });
          return;
        }

        if (new Date(res.showtime.startTime) <= new Date()) {
          toast.error('Suất chiếu đã bắt đầu hoặc kết thúc');
          navigate(`/booking/select-seat/${showtimeId}`, { replace: true });
          return;
        }

        const validation = validateOrphanSeats(res.seats, syncedSeats);
        if (!validation.valid) {
          toast.warning(
            'Vị trí chọn ghế chưa hợp lệ',
            validation.message || 'Vui lòng kiểm tra lại vị trí ghế.',
          );
          navigate(`/booking/select-seat/${showtimeId}`, { replace: true });
          return;
        }

        const theaterId = res.showtime?.room?.theater?.id;
        api
          .get<any, ConcessionItem[]>(
            `/concessions${theaterId ? `?theaterId=${theaterId}` : ''}`,
          )
          .then((items) => {
            if (active) setConcessions(Array.isArray(items) ? items : []);
          })
          .catch(() => {});
      })
      .catch((err: any) => {
        if (!active) return;
        toast.error('Không thể tải thông tin đơn vé', err.message || 'Vui lòng thử lại sau.');
        goBackOrFallback(navigate, `/booking/select-seat/${showtimeId}`);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [showtimeId, navigate, syncCustomerShowtime]);

  const selectedConcessionsPayload = useMemo(
    () =>
      Object.entries(concessionQty)
        .filter(([, qty]) => qty > 0)
        .map(([id, quantity]) => ({ itemId: Number(id), quantity })),
    [concessionQty],
  );

  useEffect(() => {
    if (!showtimeId || loading || selectedSeats.length === 0) return;

    let active = true;
    const timer = window.setTimeout(() => {
      api
        .post<any, PricingQuoteResponse>('/pricing/quote', {
          showtimeId: Number(showtimeId),
          seatIds: selectedSeats.map((s) => s.id),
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
      window.clearTimeout(timer);
    };
  }, [showtimeId, loading, selectedSeats, selectedConcessionsPayload, usePoints, isAuthenticated]);

  const sortedSeats = useMemo(
    () =>
      [...selectedSeats].sort((a, b) =>
        a.seatRow === b.seatRow
          ? a.seatNumber - b.seatNumber
          : a.seatRow.localeCompare(b.seatRow),
      ),
    [selectedSeats],
  );

  const selectedConcessionDetails = useMemo(() => {
    const map = new Map(concessions.map((c) => [c.id, c]));
    return selectedConcessionsPayload
      .map((p) => {
        const item = map.get(p.itemId);
        if (!item) return null;
        return {
          ...item,
          quantity: p.quantity,
          lineTotal: Number(item.price) * p.quantity,
        };
      })
      .filter((x): x is ConcessionItem & { quantity: number; lineTotal: number } => Boolean(x));
  }, [concessions, selectedConcessionsPayload]);

  const totalComboCount = useMemo(
    () => selectedConcessionsPayload.reduce((sum, item) => sum + item.quantity, 0),
    [selectedConcessionsPayload],
  );

  const localConcessionsSubtotal = useMemo(
    () => selectedConcessionDetails.reduce((sum, c) => sum + c.lineTotal, 0),
    [selectedConcessionDetails],
  );

  const adjustConcession = (item: ConcessionItem, delta: number) => {
    const current = concessionQty[item.id] || 0;
    const maxStock = item.stockQuantity ?? 100;
    const next = Math.max(0, Math.min(10, maxStock, current + delta));
    setConcessionQty(item.id, next);
  };

  const handlePayment = async () => {
    if (!showtimeId || selectedSeats.length === 0) return;

    if (!isAuthenticated) {
      toast.warning(
        'Vui lòng đăng nhập tài khoản',
        'Quý khách cần đăng nhập để hoàn tất thanh toán và nhận vé điện tử.',
      );
      navigate(
        `/auth/login?redirect=${encodeURIComponent(`/booking/checkout/${showtimeId}`)}`,
        { state: { canGoBackToRedirect: true } },
      );
      return;
    }

    setIsSubmitting(true);
    try {
      const booking = await api.post<any, any>('/bookings', {
        showtimeId: Number(showtimeId),
        seatIds: selectedSeats.map((s) => s.id),
        paymentMethod: 'VNPAY',
        concessions: selectedConcessionsPayload,
        usePoints: usePoints > 0 ? usePoints : 0,
      });

      if (booking.autoCancelledPreviousCount > 0) {
        toast.info(
          'Đã hủy đơn giữ ghế cũ chưa thanh toán',
          'Mỗi tài khoản chỉ giữ 1 đơn chờ thanh toán cùng lúc.',
        );
      }

      const paymentRes = await api.post<any, any>('/payments/create-vnpay-url', {
        bookingCode: booking.bookingCode,
      });

      if (paymentRes.paymentUrl) {
        clearSelection();
        toast.info(
          'Đang chuyển tới cổng thanh toán VNPay',
          `Mã đặt vé: #${booking.bookingCode} • Thời hạn giữ ghế ${Math.round(holdTtlSeconds / 60)} phút`,
        );
        window.location.href = paymentRes.paymentUrl;
        return;
      }

      clearSelection();
      navigate('/booking/my-tickets', { replace: true });
    } catch (err: any) {
      if (err?.status === 409) {
        toast.error(
          'Ghế hoặc combo vừa thay đổi',
          err.message || 'Vui lòng chọn lại ghế trên sơ đồ.',
        );
        navigate(`/booking/select-seat/${showtimeId}`, { replace: true });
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
        <Skeleton className="h-10 rounded-lg" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <Skeleton className="lg:col-span-7 h-96 rounded-xl" />
          <Skeleton className="lg:col-span-5 h-96 rounded-xl" />
        </div>
      </div>
    );
  }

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

  const ticketSubtotal = quote?.ticketSubtotal ?? totalPrice;
  const concessionSubtotal = quote?.concessionSubtotal ?? localConcessionsSubtotal;
  const finalTotal = quote?.totalAmount ?? ticketSubtotal + concessionSubtotal;
  const maxPointsAllowed = quote?.maxRedeemablePoints ?? 0;
  const availablePoints = quote?.availablePoints ?? user?.loyaltyPoints ?? 0;
  const seatLinePriceMap = new Map(
    (quote?.ticketLines || []).map((line) => [line.seatId, line.unitPrice]),
  );
  const seatTypeLabel = (seatType: Seat['seatType']) =>
    seatType === 'VIP' ? 'Ghế VIP' : seatType === 'COUPLE' ? 'Ghế đôi' : 'Ghế thường';

  return (
    <div className="mx-auto max-w-5xl px-4 sm:px-6 pt-5 sm:pt-7 pb-32 lg:pb-12 space-y-6">
      {/* Top Bar & 2-Step Indicator */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() =>
            goBackOrFallback(navigate, `/booking/select-seat/${showtimeId}`)
          }
          className="px-3.5 h-9 rounded-lg border border-white/15 bg-[#141821] hover:bg-white/[0.06] text-xs font-medium text-slate-200 cursor-pointer"
        >
          ← Quay lại chọn ghế
        </button>

        <nav
          aria-label="Tiến trình đặt vé"
          className="flex items-center gap-2 text-xs font-medium"
        >
          <Link
            to={`/booking/select-seat/${showtimeId}`}
            className="text-slate-400 hover:text-white transition-colors"
          >
            1. Chọn ghế
          </Link>
          <span className="text-slate-600" aria-hidden="true">
            /
          </span>
          <span className="text-white font-semibold">2. Bắp nước &amp; Thanh toán</span>
        </nav>
      </div>

      {/* Main 2-Column Responsive Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Concessions + Loyalty + Payment Method */}
        <div className="lg:col-span-7 xl:col-span-8 space-y-5">
          {/* Combo Bắp Nước */}
          <section className="rounded-xl border border-white/10 bg-[#141821] p-4 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <h1 className="font-bold text-base sm:text-lg text-white">
                  Combo Bắp Nước
                </h1>
                <p className="text-xs text-slate-400">
                  Có thể bỏ qua nếu bạn chỉ muốn mua vé xem phim.
                </p>
              </div>

              {totalComboCount > 0 && (
                <button
                  type="button"
                  onClick={clearConcessions}
                  className="text-xs font-medium text-rose-300 hover:text-rose-200 underline underline-offset-2 cursor-pointer"
                >
                  Bỏ chọn combo ({totalComboCount})
                </button>
              )}
            </div>

            {concessions.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {concessions.map((item) => {
                  const qty = concessionQty[item.id] || 0;
                  const outOfStock =
                    item.isAvailable === false || (item.stockQuantity ?? 100) <= 0;

                  return (
                    <div
                      key={item.id}
                      className={`p-3.5 sm:p-4 rounded-xl border flex flex-col justify-between gap-3 ${
                        qty > 0
                          ? 'bg-white/[0.04] border-white/30'
                          : 'bg-[#0D1017] border-white/10'
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        {item.imageUrl && (
                          <img
                            src={item.imageUrl}
                            alt={item.name}
                            className="w-14 h-14 rounded-lg object-cover border border-white/10 shrink-0"
                          />
                        )}

                        <div className="min-w-0 space-y-1">
                          <h2 className="font-semibold text-sm text-white leading-snug">
                            {item.name}
                          </h2>
                          {item.description && (
                            <p className="text-xs text-slate-400 line-clamp-2">
                              {item.description}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.07]">
                        <div>
                          <div className="font-mono font-bold text-sm text-white">
                            {Number(item.price).toLocaleString('vi-VN')}đ
                          </div>
                          {outOfStock ? (
                            <span className="text-[10px] font-semibold text-rose-400">
                              Tạm hết hàng
                            </span>
                          ) : (
                            <span className="text-[10px] text-slate-400">
                              Còn {item.stockQuantity ?? 100} phần
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={qty <= 0}
                            onClick={() => adjustConcession(item, -1)}
                            aria-label={`Giảm ${item.name}`}
                            className="w-9 h-9 rounded-lg border border-white/15 bg-white/[0.06] hover:bg-white/15 disabled:opacity-35 text-sm font-bold text-white cursor-pointer"
                          >
                            −
                          </button>
                          <span className="w-6 text-center font-mono font-bold text-sm text-white">
                            {qty}
                          </span>
                          <button
                            type="button"
                            disabled={outOfStock || qty >= 10}
                            onClick={() => adjustConcession(item, 1)}
                            aria-label={`Thêm ${item.name}`}
                            className="w-9 h-9 rounded-lg bg-[#E11D48] hover:bg-rose-500 disabled:opacity-35 text-sm font-bold text-white cursor-pointer"
                          >
                            +
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="rounded-lg bg-[#0D1017] border border-white/[0.08] p-4 text-xs text-slate-400">
                Hiện tại cụm rạp này chưa mở bán combo bắp nước trực tuyến. Quý khách có thể thanh toán vé ngay.
              </div>
            )}
          </section>

          {/* Đổi điểm thành viên Loyalty */}
          {isAuthenticated && availablePoints > 0 && (
            <section className="rounded-xl border border-white/10 bg-[#141821] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="text-xs font-bold uppercase tracking-wider text-white">
                  Đổi điểm thành viên ({quote?.membershipTier || user?.membershipTier || 'MEMBER'})
                </div>
                <p className="text-xs text-slate-300">
                  Bạn đang có{' '}
                  <strong className="font-mono text-white">{availablePoints} điểm</strong>{' '}
                  (1 điểm = 1.000đ, tối đa {maxPointsAllowed} điểm).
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
                      Math.max(
                        0,
                        Math.min(maxPointsAllowed, Math.floor(Number(e.target.value) || 0)),
                      ),
                    )
                  }
                  aria-label="Số điểm muốn đổi"
                  className="w-24 h-10 px-3 rounded-lg bg-[#0D1017] border border-white/15 font-mono text-sm text-white text-center focus:outline-none focus:border-white/40"
                />
                <button
                  type="button"
                  disabled={maxPointsAllowed <= 0}
                  onClick={() => setUsePoints(usePoints > 0 ? 0 : maxPointsAllowed)}
                  className="h-10 px-3.5 rounded-lg border border-white/15 bg-white/[0.06] hover:bg-white/15 disabled:opacity-40 text-white text-xs font-semibold cursor-pointer"
                >
                  {usePoints > 0 ? 'Bỏ dùng' : 'Dùng tối đa'}
                </button>
              </div>
            </section>
          )}

          {/* Phương thức thanh toán VNPay */}
          <section className="rounded-xl border border-white/10 bg-[#141821] p-4 sm:p-5 space-y-2.5">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-400">
              Phương thức thanh toán
            </h2>

            <div className="p-3.5 rounded-lg border border-white/25 bg-[#0D1017] flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-white">Cổng thanh toán VNPay</div>
                <div className="text-xs text-slate-400">
                  VNPAY-QR, thẻ ATM nội địa &amp; thẻ quốc tế Visa/MasterCard
                </div>
              </div>
              <span className="text-xs font-semibold text-emerald-300 shrink-0">Đã chọn</span>
            </div>

            <p className="text-[11px] text-slate-400">
              Mỗi tài khoản chỉ giữ 1 đơn chờ thanh toán; tạo đơn mới sẽ tự động hủy đơn giữ chỗ cũ.
            </p>
          </section>
        </div>

        {/* Right Column: Order Summary Card */}
        <aside className="lg:col-span-5 xl:col-span-4">
          <div className="lg:sticky lg:top-24 rounded-xl border border-white/12 bg-[#141821] p-5 space-y-4">
            <h2 className="font-bold text-base text-white border-b border-white/10 pb-3">
              Tóm tắt đơn hàng
            </h2>

            {/* Movie Info */}
            <div className="flex items-start gap-3">
              {showtime.movie?.posterUrl && (
                <img
                  src={showtime.movie.posterUrl}
                  alt={showtime.movie.title}
                  className="w-14 h-20 rounded-lg object-cover border border-white/10 shrink-0"
                />
              )}

              <div className="min-w-0 space-y-1.5">
                <h3 className="font-bold text-sm text-white leading-snug">
                  {showtime.movie?.title}
                </h3>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono text-slate-300">
                  {showtime.movie?.ageRating && (
                    <span className="px-1.5 py-0.5 rounded border border-white/15 bg-white/[0.05]">
                      {showtime.movie.ageRating}
                    </span>
                  )}
                  <span className="px-2 py-0.5 rounded border border-white/10 bg-white/[0.04]">
                    {showtime.room?.screenType || '2D Digital'}
                  </span>
                </div>
              </div>
            </div>

            <div className="space-y-1 text-xs text-slate-300 bg-[#0D1017] border border-white/[0.08] rounded-lg p-3">
              <div className="font-medium text-white">
                {showtime.room?.theater?.name || 'CineCore'} • {showtime.room?.name}
              </div>
              <div>
                Suất chiếu:{' '}
                <strong className="font-mono text-white">{startTimeStr}</strong> • {startDateStr}
              </div>
            </div>

            {/* Selected Seats */}
            <div className="space-y-2 pt-1 border-t border-white/10">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-400">Ghế đã chọn ({sortedSeats.length})</span>
                <Link
                  to={`/booking/select-seat/${showtimeId}`}
                  className="text-[11px] font-medium text-slate-300 hover:text-white underline underline-offset-2"
                >
                  Đổi ghế
                </Link>
              </div>
              <div className="space-y-1">
                {sortedSeats.map((s) => {
                  const unitPrice =
                    seatLinePriceMap.get(s.id) ??
                    s.computedPrice ??
                    Number(showtime.effectivePrice ?? showtime.price);
                  return (
                    <div key={s.id} className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-slate-200">
                        {seatTypeLabel(s.seatType)} (
                        <strong className="font-mono text-white">
                          {s.seatRow}
                          {s.seatNumber}
                        </strong>
                        )
                      </span>
                      <span className="font-mono font-semibold text-white shrink-0">
                        {Number(unitPrice).toLocaleString('vi-VN')}đ
                      </span>
                    </div>
                  );
                })}
              </div>
              <div className="flex justify-between text-xs pt-1 border-t border-white/[0.07]">
                <span className="text-slate-400">Tiền vé</span>
                <span className="font-mono font-bold text-white">
                  {ticketSubtotal.toLocaleString('vi-VN')}đ
                </span>
              </div>
            </div>

            {/* Selected Concessions */}
            {selectedConcessionDetails.length > 0 && (
              <div className="space-y-1.5 pt-2 border-t border-white/10 text-xs">
                <div className="font-medium text-slate-400">Bắp nước đã chọn</div>
                {selectedConcessionDetails.map((c) => (
                  <div key={c.id} className="flex justify-between gap-2 text-slate-200">
                    <span className="truncate">
                      {c.name} × {c.quantity}
                    </span>
                    <span className="font-mono font-semibold text-white shrink-0">
                      +{c.lineTotal.toLocaleString('vi-VN')}đ
                    </span>
                  </div>
                ))}
              </div>
            )}

            {/* Loyalty Summary */}
            {(quote?.pointsDiscount ?? 0) > 0 && (
              <div className="flex justify-between text-xs pt-2 border-t border-white/10">
                <span className="text-slate-400">Đổi điểm thành viên</span>
                <span className="font-mono font-semibold text-emerald-300">
                  -{quote!.pointsDiscount.toLocaleString('vi-VN')}đ
                </span>
              </div>
            )}

            {isAuthenticated && (quote?.estimatedPointsEarned ?? 0) > 0 && (
              <div className="text-xs text-slate-300 bg-white/[0.04] border border-white/10 rounded-lg px-3 py-1.5 flex justify-between">
                <span>Dự kiến tích điểm</span>
                <strong className="font-mono text-white">+{quote!.estimatedPointsEarned} điểm</strong>
              </div>
            )}

            {/* Final Total */}
            <div className="pt-3 border-t border-white/15 flex items-baseline justify-between gap-2">
              <span className="text-sm font-semibold text-white/90">Tổng thanh toán</span>
              <span className="font-mono font-bold text-2xl text-white">
                {finalTotal.toLocaleString('vi-VN')}đ
              </span>
            </div>

            {/* Desktop Checkout Button */}
            <div className="hidden lg:block space-y-2 pt-1">
              <button
                type="button"
                onClick={handlePayment}
                disabled={isSubmitting || selectedSeats.length === 0}
                className="w-full h-11 rounded-lg bg-[#E11D48] hover:bg-rose-500 text-white text-sm font-semibold disabled:opacity-40 cursor-pointer"
              >
                {isSubmitting ? 'Đang tạo đơn...' : 'Thanh toán VNPay'}
              </button>
              {!isAuthenticated && (
                <p className="text-[11px] text-center text-slate-400">
                  Đăng nhập tài khoản thành viên ở bước tiếp theo để hoàn tất thanh toán.
                </p>
              )}
            </div>
          </div>
        </aside>
      </div>

      {/* Fixed Mobile/Tablet Bottom Checkout Bar */}
      <div className="lg:hidden fixed bottom-0 inset-x-0 z-50 bg-[#11151E] border-t border-white/15 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[11px] text-slate-400 font-medium">Tổng thanh toán</div>
            <div className="font-mono font-bold text-lg sm:text-xl text-white leading-tight">
              {finalTotal.toLocaleString('vi-VN')}đ
            </div>
            <div className="text-[11px] text-slate-400 truncate">
              {sortedSeats.length} ghế
              {totalComboCount > 0 ? ` • ${totalComboCount} combo` : ''}
            </div>
          </div>

          <button
            type="button"
            onClick={handlePayment}
            disabled={isSubmitting || selectedSeats.length === 0}
            className="h-11 px-6 rounded-lg bg-[#E11D48] hover:bg-rose-500 text-white text-sm font-semibold disabled:opacity-40 cursor-pointer shrink-0"
          >
            {isSubmitting ? 'Đang tạo đơn...' : 'Thanh toán VNPay'}
          </button>
        </div>
      </div>
    </div>
  );
};
