import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Film, Home } from 'lucide-react';
import { goBackOrFallback } from '../../utils/navigation';

export const NotFoundPage: React.FC = () => {
  const navigate = useNavigate();

  return (
    <div className="min-h-[70vh] flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-md rounded-3xl action-panel p-6 sm:p-10 text-center space-y-6">
        <div className="w-16 h-16 rounded-2xl bg-[#FF385C]/15 border border-[#FF385C]/35 text-[#FF575F] mx-auto flex items-center justify-center">
          <Film className="w-8 h-8" aria-hidden="true" />
        </div>

        <div className="space-y-2">
          <p className="font-mono text-xs font-bold uppercase tracking-widest text-[#FF575F]">
            404 • Không tìm thấy trang
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-black text-white">
            Đường dẫn không tồn tại
          </h1>
          <p className="text-xs sm:text-sm text-[#8B9BB4] leading-relaxed">
            Trang bạn truy cập có thể đã thay đổi địa chỉ hoặc không còn khả dụng trên hệ thống CineCore.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
          <button
            type="button"
            onClick={() => goBackOrFallback(navigate, '/')}
            className="btn-ncc-outline w-full sm:w-auto h-11 px-6 rounded-full text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            <span>Quay lại trang trước</span>
          </button>

          <Link
            to="/"
            replace
            className="btn-ncc-primary w-full sm:w-auto h-11 px-6 rounded-full text-sm font-semibold inline-flex items-center justify-center gap-2"
          >
            <Home className="w-4 h-4" aria-hidden="true" />
            <span>Về trang chủ</span>
          </Link>
        </div>
      </div>
    </div>
  );
};
