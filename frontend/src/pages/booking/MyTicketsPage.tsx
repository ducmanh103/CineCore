import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { api } from '../../api/axios';
import { Ticket as TicketType } from '../../types';
import { QrCodeSvg } from '../../components/ui/QrCodeSvg';
import { Skeleton } from '../../components/ui/Skeleton';
import { toast, useUiStore } from '../../store/uiStore';
import {
  Ticket,
  Calendar,
  Copy,
  CreditCard,
  Maximize2,
  X,
  CheckCircle2,
  Clock,
  Mail,
  Ban,
  QrCode,
  Popcorn,
} from 'lucide-react';
import { Link } from 'react-router-dom';

type PassTab = 'ALL' | 'BOOKED' | 'PENDING' | 'CHECKED_IN' | 'HISTORY';

export const MyTicketsPage: React.FC = () => {
  const [tickets, setTickets] = useState<TicketType[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<PassTab>('ALL');
  const [payingCode, setPayingCode] = useState<string | null>(null);
  const [actionCode, setActionCode] = useState<string | null>(null);
  const [zoomTicket, setZoomTicket] = useState<TicketType | null>(null);
  const [nowMs, setNowMs] = useState<number>(Date.now());
  const { confirm } = useUiStore();

  const fetchTickets = useCallback(() => {
    setLoading(true);
    api
      .get<any, TicketType[]>('/bookings/my-tickets')
      .then((res) => setTickets(Array.isArray(res) ? res : []))
      .catch((err) => toast.error('Không thể tải ví vé', err.message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    fetchTickets();
  }, [fetchTickets]);

  // Real-time 1s tick for heldUntil countdown on PENDING tickets
  useEffect(() => {
    const hasPending = tickets.some((t) => t.status === 'PENDING' && t.heldUntil);
    if (!hasPending) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [tickets]);

  const filteredTickets = useMemo(() => {
    if (activeTab === 'ALL') return tickets;
    if (activeTab === 'HISTORY') {
      return tickets.filter((t) => t.status === 'CANCELLED' || t.status === 'EXPIRED');
    }
    return tickets.filter((t) => t.status === activeTab);
  }, [tickets, activeTab]);

  const handleCopyCode = (code: string) => {
    navigator.clipboard?.writeText(code);
    toast.success('Đã sao chép mã vé', `#${code}`);
  };

  const handleResumeVnpay = async (bookingCode: string) => {
    setPayingCode(bookingCode);
    try {
      const res = await api.post<any, any>('/payments/create-vnpay-url', {
        bookingCode,
      });
      if (res.paymentUrl) {
        window.location.href = res.paymentUrl;
      }
    } catch (err: any) {
      toast.error('Không thể tạo liên kết thanh toán', err.message);
    } finally {
      setPayingCode(null);
    }
  };

  const handleCancelHold = async (bookingCode: string) => {
    const ok = await confirm({
      title: `Hủy giữ chỗ đơn #${bookingCode}?`,
      message: 'Các ghế đang giữ trong đơn này sẽ được trả về trạng thái trống ngay lập tức.',
      confirmText: 'Hủy giữ chỗ',
      cancelText: 'Giữ lại',
      variant: 'danger',
    });
    if (!ok) return;

    setActionCode(`hold:${bookingCode}`);
    try {
      await api.post(`/bookings/${bookingCode}/cancel-hold`);
      toast.success('Đã hủy giữ chỗ', `Đơn #${bookingCode} đã giải phóng ghế.`);
      fetchTickets();
    } catch (err: any) {
      toast.error('Không thể hủy giữ chỗ', err.message);
    } finally {
      setActionCode(null);
    }
  };

  const handleResendEmail = async (bookingCode: string) => {
    setActionCode(`mail:${bookingCode}`);
    try {
      const res = await api.post<any, any>(`/bookings/${bookingCode}/resend-email`);
      if (res?.mode === 'DEV_PREVIEW') {
        toast.info(
          'Chế độ Dev Preview (chưa cấu hình SMTP Gmail)',
          `Hệ thống đã chuẩn bị vé điện tử #${bookingCode} kèm mã QR sẵn sàng.`,
        );
      } else {
        toast.success('Đã gửi lại vé điện tử về Gmail', `Mã đặt vé #${bookingCode}`);
      }
    } catch (err: any) {
      toast.error('Không thể gửi lại email vé', err.message);
    } finally {
      setActionCode(null);
    }
  };

  const handleCancelPaidBooking = async (bookingCode: string) => {
    const ok = await confirm({
      title: `Hủy vé & yêu cầu hoàn tiền #${bookingCode}?`,
      message:
        'Toàn bộ ghế trong đơn này sẽ bị hủy và chuyển sang trạng thái chờ Admin duyệt hoàn tiền. Thao tác không thể hoàn tác.',
      confirmText: 'Xác nhận hủy vé',
      cancelText: 'Quay lại',
      variant: 'danger',
    });
    if (!ok) return;

    setActionCode(`cancel:${bookingCode}`);
    try {
      await api.post(`/bookings/${bookingCode}/cancel`, {
        reason: 'Khách hàng yêu cầu hủy vé trước giờ chiếu',
      });
      toast.success(
        'Đã hủy vé & gửi yêu cầu hoàn tiền',
        `Đơn #${bookingCode} đang chờ bộ phận quản trị xử lý hoàn tiền.`,
      );
      fetchTickets();
    } catch (err: any) {
      toast.error('Không thể hủy vé', err.message);
    } finally {
      setActionCode(null);
    }
  };

  const formatRemainingHold = (heldUntil?: string | null) => {
    if (!heldUntil) return null;
    const diffSec = Math.max(0, Math.floor((new Date(heldUntil).getTime() - nowMs) / 1000));
    const mm = String(Math.floor(diffSec / 60)).padStart(2, '0');
    const ss = String(diffSec % 60).padStart(2, '0');
    return { diffSec, text: `${mm}:${ss}` };
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-8">
      {/* Header & Tabs */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 mb-1.5">
            <span className="h-3.5 w-3.5 rounded-full bg-red-500" />
            <span className="text-xs font-bold uppercase tracking-wider text-[#FF575F]">
              Lịch sử giao dịch & Vé điện tử
            </span>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
            Vé đã đặt của tôi
          </h1>
          <p className="text-xs sm:text-sm text-[#8B9BB4] mt-1">
            Vui lòng đưa mã QR trên vé điện tử cho nhân viên soát vé trước khi vào phòng chiếu
          </p>
        </div>

        {tickets.length > 0 && (
          <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-2xl bg-white/[0.04] border border-white/10 max-w-full w-full sm:w-fit">
            {(
              [
                { id: 'ALL', label: `Tất cả (${tickets.length})` },
                {
                  id: 'BOOKED',
                  label: `Đã xác nhận (${tickets.filter((t) => t.status === 'BOOKED').length})`,
                },
                {
                  id: 'PENDING',
                  label: `Chờ thanh toán (${tickets.filter((t) => t.status === 'PENDING').length})`,
                },
                {
                  id: 'CHECKED_IN',
                  label: `Đã soát vé (${tickets.filter((t) => t.status === 'CHECKED_IN').length})`,
                },
                {
                  id: 'HISTORY',
                  label: `Đã hủy/Hết hạn (${tickets.filter((t) => t.status === 'CANCELLED' || t.status === 'EXPIRED').length})`,
                },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  activeTab === tab.id
                    ? 'bg-brand-gradient text-white shadow-luminous'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Content */}
      {loading ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-64 rounded-3xl" />
          ))}
        </div>
      ) : filteredTickets.length === 0 ? (
        <div className="cinema-card rounded-3xl p-12 text-center space-y-4">
          <div className="w-16 h-16 rounded-2xl bg-rose-500/15 text-rose-400 border border-rose-400/30 mx-auto flex items-center justify-center">
            <Ticket className="w-8 h-8" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <h3 className="font-display font-bold text-white text-base">
              {tickets.length === 0
                ? 'Bạn chưa có vé xem phim nào'
                : 'Không có vé nào ở mục này'}
            </h3>
            <p className="text-xs sm:text-sm text-[#8B9BB4]">
              Khám phá lịch chiếu hôm nay và chọn ngay bộ phim yêu thích của bạn!
            </p>
          </div>
          <Link
            to="/showtimes"
            className="btn-ncc-primary inline-flex items-center gap-2 h-10 px-6 rounded-full text-xs sm:text-sm font-semibold"
          >
            <span>Xem lịch chiếu ngay</span>
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6">
          {filteredTickets.map((t) => {
            const isBooked = t.status === 'BOOKED';
            const isCheckedIn = t.status === 'CHECKED_IN';
            const isPending = t.status === 'PENDING';
            const holdInfo = isPending ? formatRemainingHold(t.heldUntil) : null;
            const isHoldExpired = Boolean(holdInfo && holdInfo.diffSec === 0);
            const canCancelPaid =
              isBooked &&
              t.showtime?.startTime &&
              new Date(t.showtime.startTime).getTime() - nowMs >= 2 * 3600 * 1000;
            const qrValue = t.qrToken || `${t.bookingCode}-${t.id}`;

            return (
              <article
                key={t.id}
                className="relative cinema-card rounded-3xl overflow-hidden flex flex-col justify-between"
              >
                {/* Top Boarding Pass Section */}
                <div className="p-4 sm:p-6 flex items-start gap-3 sm:gap-4">
                  {t.showtime?.movie?.posterUrl && (
                    <img
                      src={t.showtime.movie.posterUrl}
                      alt={t.showtime.movie.title}
                      className="w-16 aspect-[2/3] rounded-xl object-cover border border-white/15 shadow-md shrink-0"
                    />
                  )}

                  <div className="flex-1 min-w-0 space-y-2">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <button
                        type="button"
                        onClick={() => handleCopyCode(t.bookingCode)}
                        title="Sao chép mã đặt vé"
                        className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-rose-300 font-mono font-bold cursor-pointer"
                      >
                        <span>#{t.bookingCode}</span>
                        <Copy className="w-3 h-3" aria-hidden="true" />
                      </button>

                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider border ${
                          isBooked
                            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35'
                            : isCheckedIn
                              ? 'bg-sky-500/15 text-sky-300 border-sky-400/35'
                              : isPending
                                ? 'bg-amber-500/15 text-amber-300 border-amber-400/35 animate-pulse'
                                : 'bg-white/[0.06] text-slate-400 border-white/10'
                        }`}
                      >
                        {isBooked ? (
                          <>
                            <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                            <span>Đã xác nhận</span>
                          </>
                        ) : isCheckedIn ? (
                          <>
                            <QrCode className="w-3 h-3" aria-hidden="true" />
                            <span>Đã soát vé</span>
                          </>
                        ) : isPending ? (
                          <>
                            <Clock className="w-3 h-3" aria-hidden="true" />
                            <span>
                              {holdInfo
                                ? isHoldExpired
                                  ? 'Hết hạn giữ chỗ'
                                  : `Chờ thanh toán (${holdInfo.text})`
                                : 'Chờ thanh toán'}
                            </span>
                          </>
                        ) : (
                          <span>
                            {t.order?.status === 'REFUND_PENDING'
                              ? 'Chờ hoàn tiền'
                              : t.order?.status === 'REFUNDED'
                                ? 'Đã hoàn tiền'
                                : t.status === 'EXPIRED'
                                  ? 'Hết hạn'
                                  : 'Đã hủy'}
                          </span>
                        )}
                      </span>
                    </div>

                    <h2 className="font-display font-extrabold text-lg text-slate-50 leading-snug truncate">
                      {t.showtime?.movie?.title}
                    </h2>

                    <div className="grid grid-cols-2 gap-2 pt-1 text-xs">
                      <div>
                        <span className="text-[10px] font-bold uppercase text-slate-500 block">
                          Cụm rạp
                        </span>
                        <span className="font-bold text-indigo-300 truncate block">
                          {t.showtime?.room?.theater?.name}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] font-bold uppercase text-slate-500 block">
                          Phòng chiếu
                        </span>
                        <span className="font-semibold text-slate-200 truncate block">
                          {t.showtime?.room?.name}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Perforated Cinema Tear Line */}
                <div className="relative flex items-center justify-between px-3 -my-3 z-10 pointer-events-none">
                  <div className="w-6 h-6 -ml-6 rounded-full bg-[#10141B] border-r border-white/10" />
                  <div className="flex-1 border-b border-dashed border-white/15" />
                  <div className="w-6 h-6 -mr-6 rounded-full bg-[#10141B] border-l border-white/10" />
                </div>

                {/* Bottom Stub & QR */}
                <div className="p-4 sm:p-6 pt-4 sm:pt-5 bg-[#0A0E19]/90 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-2.5 flex-1 min-w-0">
                    <div className="flex items-center gap-1.5 text-xs text-slate-300 font-mono font-semibold">
                      <Calendar className="w-3.5 h-3.5 text-rose-400 shrink-0" aria-hidden="true" />
                      <span className="truncate">
                        {t.showtime?.startTime &&
                          new Date(t.showtime.startTime).toLocaleString('vi-VN', {
                            hour: '2-digit',
                            minute: '2-digit',
                            day: '2-digit',
                            month: '2-digit',
                            year: 'numeric',
                          })}
                      </span>
                    </div>

                    <div className="flex items-center gap-2.5 flex-wrap">
                      <span className="px-3 py-1 rounded-xl bg-brand-gradient text-white font-mono text-xs font-bold shadow-luminous">
                        Ghế {t.seat?.seatRow}
                        {t.seat?.seatNumber}
                      </span>
                      <span className="font-mono text-xs font-bold text-amber-300">
                        {Number(t.price).toLocaleString('vi-VN')} đ
                      </span>
                    </div>

                    {t.order?.concessionItems && t.order.concessionItems.length > 0 && (
                      <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-400/25 text-[11px] space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1 font-bold text-amber-300">
                            <Popcorn className="w-3 h-3" aria-hidden="true" />
                            <span>Bắp nước</span>
                          </span>
                          <span className="font-semibold text-amber-200">
                            {t.order.concessionPickupStatus === 'PICKED_UP'
                              ? 'Đã nhận tại quầy'
                              : t.order.concessionPickupStatus === 'PREPARING'
                                ? 'Đang chuẩn bị'
                                : 'Chờ nhận tại quầy'}
                          </span>
                        </div>
                        {t.order.concessionItems.map((ci) => (
                          <div key={ci.id} className="text-slate-300 truncate">
                            • {ci.itemName} × {ci.quantity}
                          </div>
                        ))}
                      </div>
                    )}

                    {((t.order?.pointsDiscount ?? 0) > 0 || (t.order?.pointsEarned ?? 0) > 0) && (
                      <div className="text-[11px] text-sky-300 flex flex-wrap gap-2">
                        {(t.order?.pointsDiscount ?? 0) > 0 && (
                          <span>
                            Đã đổi điểm: -{Number(t.order?.pointsDiscount).toLocaleString('vi-VN')}đ
                          </span>
                        )}
                        {(t.order?.pointsEarned ?? 0) > 0 && (
                          <span className="text-emerald-300">+{t.order?.pointsEarned} điểm</span>
                        )}
                      </div>
                    )}

                    {isPending && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          disabled={payingCode === t.bookingCode || isHoldExpired}
                          onClick={() => handleResumeVnpay(t.bookingCode)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[36px] rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-45 text-slate-950 text-xs font-bold shadow-sm transition-colors cursor-pointer"
                        >
                          <CreditCard className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>
                            {payingCode === t.bookingCode
                              ? 'Đang kết nối...'
                              : 'Thanh toán VNPay'}
                          </span>
                        </button>

                        <button
                          type="button"
                          disabled={actionCode === `hold:${t.bookingCode}`}
                          onClick={() => handleCancelHold(t.bookingCode)}
                          className="inline-flex items-center gap-1 px-3 py-2 min-h-[36px] rounded-xl bg-white/[0.06] hover:bg-rose-500/20 border border-white/10 hover:border-rose-400/40 text-xs font-semibold text-slate-200 hover:text-rose-200 transition-colors cursor-pointer"
                        >
                          <Ban className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Hủy giữ chỗ</span>
                        </button>
                      </div>
                    )}

                    {isBooked && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          disabled={actionCode === `mail:${t.bookingCode}`}
                          onClick={() => handleResendEmail(t.bookingCode)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[36px] rounded-xl bg-white/[0.07] hover:bg-white/[0.14] border border-white/15 text-xs font-semibold text-white transition-colors cursor-pointer"
                        >
                          <Mail className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
                          <span>
                            {actionCode === `mail:${t.bookingCode}` ? 'Đang gửi...' : 'Gửi vé Gmail'}
                          </span>
                        </button>

                        {canCancelPaid && (
                          <button
                            type="button"
                            disabled={actionCode === `cancel:${t.bookingCode}`}
                            onClick={() => handleCancelPaidBooking(t.bookingCode)}
                            className="inline-flex items-center gap-1 px-3 py-2 min-h-[36px] rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-400/30 text-xs font-semibold text-rose-200 transition-colors cursor-pointer"
                          >
                            <Ban className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Hủy vé</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Interactive Vector QR */}
                  {(isBooked || isCheckedIn) && (
                    <button
                      type="button"
                      onClick={() => setZoomTicket(t)}
                      aria-label={`Phóng to mã QR vé ${t.bookingCode}`}
                      className="group relative p-2 rounded-2xl bg-white shadow-md hover:ring-2 hover:ring-rose-500 transition-all shrink-0 self-center sm:self-auto cursor-pointer"
                    >
                      <QrCodeSvg value={qrValue} size={68} />
                      <span className="absolute inset-0 rounded-2xl bg-slate-950/65 text-white opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                        <Maximize2 className="w-4 h-4" aria-hidden="true" />
                      </span>
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* High-Brightness Gate-Scan QR Modal */}
      {zoomTicket && (
        <div
          className="fixed inset-0 z-[108] bg-black/85 backdrop-blur-xl flex items-center justify-center p-4"
          onClick={() => setZoomTicket(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Mã soát vé ${zoomTicket.bookingCode}`}
            onClick={(e) => e.stopPropagation()}
            className="animate-scale-in w-full max-w-sm max-h-[90dvh] overflow-y-auto rounded-3xl action-panel p-5 sm:p-6 text-center space-y-5"
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-[#FF575F]">
                VÉ ĐIỆN TỬ CINECORE
              </span>
              <button
                type="button"
                onClick={() => setZoomTicket(null)}
                aria-label="Đóng cửa sổ QR"
                className="w-9 h-9 flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="p-4 rounded-3xl bg-white shadow-2xl inline-block mx-auto">
              <QrCodeSvg
                value={zoomTicket.qrToken || `${zoomTicket.bookingCode}-${zoomTicket.id}`}
                size={210}
              />
            </div>

            <div className="space-y-1">
              <h3 className="font-display font-extrabold text-lg text-slate-50">
                {zoomTicket.showtime?.movie?.title}
              </h3>
              <p className="text-xs text-slate-400">
                {zoomTicket.showtime?.room?.theater?.name} • {zoomTicket.showtime?.room?.name}
              </p>
              {zoomTicket.qrToken && (
                <p className="text-[10px] font-mono text-slate-500 break-all pt-1">
                  {zoomTicket.qrToken}
                </p>
              )}
              <div className="pt-2 flex items-center justify-center gap-2">
                <span className="px-3 py-1 rounded-xl bg-brand-gradient text-white font-mono text-xs font-bold shadow-luminous">
                  Ghế {zoomTicket.seat?.seatRow}
                  {zoomTicket.seat?.seatNumber}
                </span>
                <span className="px-3 py-1 rounded-xl bg-white/10 border border-white/15 text-slate-100 font-mono text-xs font-bold">
                  #{zoomTicket.bookingCode}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
