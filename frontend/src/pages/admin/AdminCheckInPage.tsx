import React, { useState, useRef } from 'react';
import { api } from '../../api/axios';
import { QrVerifyResult } from '../../types';
import { toast } from '../../store/uiStore';
import {
  QrCode,
  Search,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  ShieldAlert,
  Camera,
} from 'lucide-react';

export const AdminCheckInPage: React.FC = () => {
  const [qrInput, setQrInput] = useState('');
  const [bookingCodeInput, setBookingCodeInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [checkingIn, setCheckingIn] = useState(false);
  const [result, setResult] = useState<QrVerifyResult | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const handleVerify = async (overrideQr?: string) => {
    const token = (overrideQr ?? qrInput).trim();
    const code = bookingCodeInput.trim();
    if (!token && !code) {
      toast.warning('Thiếu thông tin', 'Vui lòng quét mã QR hoặc nhập mã đặt vé.');
      return;
    }

    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (token) params.set('qrToken', token);
      else if (code) params.set('bookingCode', code);

      const res = await api.get<any, QrVerifyResult>(`/bookings/verify-qr?${params.toString()}`);
      setResult(res);
    } catch (err: any) {
      toast.error('Lỗi kiểm tra vé', err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmCheckIn = async (forceOverride = false) => {
    if (!result?.ticket) return;
    setCheckingIn(true);
    try {
      const res = await api.post<any, QrVerifyResult>('/bookings/check-in', {
        qrToken: result.ticket.qrToken || undefined,
        bookingCode: result.ticket.bookingCode,
        ticketId: result.ticket.id,
        forceOverride,
      });
      setResult(res);
      toast.success(
        'Soát vé thành công!',
        `Ghế ${res.ticket?.seatLabel} đã xác nhận vào phòng chiếu.`,
      );
      setQrInput('');
    } catch (err: any) {
      toast.error('Không thể xác nhận soát vé', err.message);
    } finally {
      setCheckingIn(false);
    }
  };

  const startCameraScan = async () => {
    const BarcodeDetectorCtor = (window as any).BarcodeDetector;
    if (!BarcodeDetectorCtor || !navigator.mediaDevices?.getUserMedia) {
      toast.info(
        'Trình duyệt chưa hỗ trợ Camera QR trực tiếp',
        'Vui lòng dùng máy quét cầm tay hoặc nhập/dán mã QR vào ô bên dưới.',
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      setCameraActive(true);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      const detector = new BarcodeDetectorCtor({ formats: ['qr_code'] });

      const scanFrame = async () => {
        if (!videoRef.current || !videoRef.current.srcObject) return;
        try {
          const codes = await detector.detect(videoRef.current);
          if (codes.length > 0 && codes[0].rawValue) {
            const val = codes[0].rawValue;
            setQrInput(val);
            stream.getTracks().forEach((tr) => tr.stop());
            setCameraActive(false);
            handleVerify(val);
            return;
          }
        } catch {}
        requestAnimationFrame(scanFrame);
      };
      requestAnimationFrame(scanFrame);
    } catch {
      toast.error('Không thể mở camera', 'Vui lòng cấp quyền truy cập camera.');
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#FF575F]">
          <QrCode className="w-4 h-4" aria-hidden="true" />
          <span>Kiểm soát cửa phòng chiếu (Gate Check-in)</span>
        </div>
        <h1 className="font-display text-2xl font-extrabold text-white mt-1">
          Soát vé QR & Xác thực khách vào rạp
        </h1>
      </div>

      {/* Scanner Input Card */}
      <div className="rounded-2xl border border-white/10 bg-[#141923] p-4 sm:p-6 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label htmlFor="qr-token-input" className="text-xs font-bold text-[#8B9BB4] block mb-1.5">
              Quét mã QR chữ ký HMAC (CC1.ticketId.bookingCode...)
            </label>
            <input
              id="qr-token-input"
              autoFocus
              type="text"
              value={qrInput}
              onChange={(e) => setQrInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleVerify();
              }}
              placeholder="Quét QR hoặc dán mã CC1..."
              className="w-full h-11 px-3.5 rounded-xl bg-[#0B0D13] border border-white/15 font-mono text-xs text-white focus:outline-none focus:border-[#FF575F]"
            />
          </div>

          <div>
            <label htmlFor="booking-code-input" className="text-xs font-bold text-[#8B9BB4] block mb-1.5">
              Hoặc tra cứu nhanh theo Mã đặt vé (#BK... / #POS...)
            </label>
            <input
              id="booking-code-input"
              type="text"
              value={bookingCodeInput}
              onChange={(e) => setBookingCodeInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleVerify();
              }}
              placeholder="VD: BK173..."
              className="w-full h-11 px-3.5 rounded-xl bg-[#0B0D13] border border-white/15 font-mono text-xs text-white focus:outline-none focus:border-[#FF575F]"
            />
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 sm:gap-3">
          <button
            type="button"
            disabled={loading}
            onClick={() => handleVerify()}
            className="btn-ncc-primary h-10 px-6 rounded-full text-xs font-bold inline-flex items-center justify-center gap-2 w-full sm:w-auto cursor-pointer"
          >
            <Search className="w-4 h-4" aria-hidden="true" />
            <span>{loading ? 'Đang kiểm tra...' : 'Kiểm tra vé'}</span>
          </button>

          <button
            type="button"
            onClick={startCameraScan}
            className="btn-ncc-outline h-10 px-5 rounded-full text-xs font-semibold inline-flex items-center justify-center gap-2 w-full sm:w-auto cursor-pointer"
          >
            <Camera className="w-4 h-4 text-sky-400" aria-hidden="true" />
            <span>Quét bằng Camera</span>
          </button>
        </div>

        {cameraActive && (
          <div className="pt-2">
            <video
              ref={videoRef}
              className="w-full max-w-sm aspect-[4/3] max-h-[50vh] object-cover mx-auto rounded-2xl border border-white/15 bg-black"
              muted
              playsInline
            />
          </div>
        )}
      </div>

      {/* Verification Result Card */}
      {result && (
        <div
          className={`rounded-2xl border p-4 sm:p-6 space-y-4 ${
            result.checkInState === 'VALID' || result.checkInState === 'CHECKED_IN'
              ? 'border-emerald-500/40 bg-emerald-500/10'
              : result.checkInState === 'TOO_EARLY'
                ? 'border-amber-500/40 bg-amber-500/10'
                : 'border-rose-500/40 bg-rose-500/10'
          }`}
        >
          <div className="flex items-start gap-3">
            {result.checkInState === 'VALID' || result.checkInState === 'CHECKED_IN' ? (
              <CheckCircle2 className="w-7 h-7 text-emerald-400 shrink-0" aria-hidden="true" />
            ) : result.checkInState === 'TOO_EARLY' ? (
              <AlertTriangle className="w-7 h-7 text-amber-400 shrink-0" aria-hidden="true" />
            ) : (
              <XCircle className="w-7 h-7 text-rose-400 shrink-0" aria-hidden="true" />
            )}

            <div className="space-y-1 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-mono font-bold px-2.5 py-0.5 rounded-full bg-black/30 text-white">
                  {result.checkInState}
                </span>
                {result.requiresIdCheck && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-500 text-slate-950 text-[11px] font-extrabold">
                    <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Kiểm tra CCCD ({result.ticket?.ageRating})</span>
                  </span>
                )}
              </div>
              <h2 className="font-bold text-lg text-white">{result.message}</h2>
            </div>
          </div>

          {result.ticket && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 p-4 rounded-xl bg-[#0B0D13]/80 border border-white/10 text-xs">
              <div>
                <span className="text-[#8B9BB4] block">Phim</span>
                <strong className="text-white">{result.ticket.movieTitle}</strong>
              </div>
              <div>
                <span className="text-[#8B9BB4] block">Rạp & Phòng</span>
                <strong className="text-white">
                  {result.ticket.theaterName} • {result.ticket.roomName}
                </strong>
              </div>
              <div>
                <span className="text-[#8B9BB4] block">Ghế</span>
                <strong className="font-mono text-[#FF575F] text-sm">
                  {result.ticket.seatLabel} ({result.ticket.seatType})
                </strong>
              </div>
              <div>
                <span className="text-[#8B9BB4] block">Giờ chiếu</span>
                <strong className="font-mono text-white">
                  {new Date(result.ticket.startTime).toLocaleString('vi-VN', {
                    hour: '2-digit',
                    minute: '2-digit',
                    day: '2-digit',
                    month: '2-digit',
                  })}
                </strong>
              </div>
            </div>
          )}

          {result.checkInState === 'VALID' && (
            <button
              type="button"
              disabled={checkingIn}
              onClick={() => handleConfirmCheckIn(false)}
              className="btn-ncc-primary h-11 px-7 rounded-full text-sm font-bold w-full sm:w-auto cursor-pointer"
            >
              {checkingIn ? 'Đang xác nhận...' : 'Xác nhận vào phòng chiếu'}
            </button>
          )}

          {result.checkInState === 'TOO_EARLY' && (
            <button
              type="button"
              disabled={checkingIn}
              onClick={() => handleConfirmCheckIn(true)}
              className="h-10 px-6 rounded-full bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold w-full sm:w-auto cursor-pointer"
            >
              Cho phép vào sớm (Staff Override)
            </button>
          )}
        </div>
      )}
    </div>
  );
};
