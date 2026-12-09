import React, { useState, useEffect } from 'react';
import { api } from '../../api/axios';
import { LoyaltyProfile } from '../../types';
import { Skeleton } from '../../components/ui/Skeleton';
import { toast } from '../../store/uiStore';
import { Award, Sparkles, ArrowUpRight, History } from 'lucide-react';
import { Link } from 'react-router-dom';

const TIER_STYLES: Record<
  string,
  { label: string; gradient: string; badge: string }
> = {
  MEMBER: {
    label: 'Hội viên Thành viên',
    gradient: 'from-slate-800 via-slate-900 to-[#0B0D13]',
    badge: 'bg-slate-500/20 text-slate-200 border-slate-400/30',
  },
  U22: {
    label: 'Thành viên U22 (HSSV)',
    gradient: 'from-sky-900 via-blue-950 to-[#0B0D13]',
    badge: 'bg-sky-500/20 text-sky-200 border-sky-400/35',
  },
  VIP: {
    label: 'Thành viên VIP',
    gradient: 'from-amber-800/80 via-orange-950 to-[#0B0D13]',
    badge: 'bg-amber-500/20 text-amber-200 border-amber-400/40',
  },
  VVIP: {
    label: 'Thành viên VVIP Kim Cương',
    gradient: 'from-rose-800/80 via-purple-950 to-[#0B0D13]',
    badge: 'bg-rose-500/20 text-rose-200 border-rose-400/40',
  },
};

export const LoyaltyPage: React.FC = () => {
  const [profile, setProfile] = useState<LoyaltyProfile | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api
      .get<any, LoyaltyProfile>('/loyalty/me')
      .then((res) => setProfile(res))
      .catch((err) => toast.error('Không thể tải thông tin thành viên', err.message))
      .finally(() => setLoading(false));
  }, []);

  if (loading || !profile) {
    return (
      <div className="max-w-5xl mx-auto px-4 py-10 space-y-6">
        <Skeleton className="h-48 rounded-3xl" />
        <Skeleton className="h-72 rounded-3xl" />
      </div>
    );
  }

  const tierStyle = TIER_STYLES[profile.membershipTier] || TIER_STYLES.MEMBER;
  const progressPercent =
    profile.nextThresholdVnd && profile.nextThresholdVnd > 0
      ? Math.min(100, Math.round((profile.totalSpentYear / profile.nextThresholdVnd) * 100))
      : 100;

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-8">
      {/* Membership Card */}
      <div
        className={`rounded-3xl border border-white/15 bg-gradient-to-br ${tierStyle.gradient} p-5 sm:p-8 shadow-float space-y-6`}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <span
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-extrabold border ${tierStyle.badge}`}
            >
              <Award className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{tierStyle.label}</span>
            </span>
            <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-white">
              {profile.fullName}
            </h1>
            <p className="text-xs text-slate-300">
              Tỷ lệ tích điểm hiện tại: <strong>{profile.earnRatePercent}%</strong> giá trị đơn hàng (1 điểm = 1.000đ)
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-black/35 border border-white/15 text-left sm:text-right shrink-0">
            <div className="text-xs text-[#8B9BB4]">Điểm khả dụng</div>
            <div className="font-mono text-3xl font-black text-amber-300">
              {profile.loyaltyPoints.toLocaleString('vi-VN')}
            </div>
            <div className="text-xs text-slate-300">
              ≈ {profile.pointsValueVnd.toLocaleString('vi-VN')}đ giảm giá vé &amp; bắp nước
            </div>
          </div>
        </div>

        {/* Tier Progress */}
        <div className="space-y-2 pt-2 border-t border-white/10">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-slate-300">
              Chi tiêu tích lũy trong năm:{' '}
              <strong className="font-mono text-white">
                {profile.totalSpentYear.toLocaleString('vi-VN')}đ
              </strong>
            </span>
            {profile.nextTier ? (
              <span className="text-amber-300 font-semibold">
                Còn {profile.amountToNextTier.toLocaleString('vi-VN')}đ để lên hạng {profile.nextTier}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-emerald-300 font-bold">
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Đã đạt hạng cao nhất</span>
              </span>
            )}
          </div>
          <div className="h-2.5 rounded-full bg-black/40 overflow-hidden">
            <div
              style={{ width: `${progressPercent}%` }}
              className="h-full rounded-full bg-gradient-to-r from-[#FF385C] via-amber-400 to-emerald-400 transition-all duration-500"
            />
          </div>
        </div>

        <div className="flex justify-end">
          <Link
            to="/showtimes"
            className="btn-ncc-primary h-10 px-5 rounded-full text-xs font-bold inline-flex items-center gap-1.5"
          >
            <span>Đặt vé &amp; dùng điểm ngay</span>
            <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
          </Link>
        </div>
      </div>

      {/* Point Ledger */}
      <div className="rounded-3xl border border-white/10 bg-[#141923] p-4 sm:p-6 space-y-4">
        <div className="flex items-center gap-2">
          <History className="w-5 h-5 text-[#FF575F]" aria-hidden="true" />
          <h2 className="font-bold text-lg text-white">Sổ cái lịch sử điểm thưởng</h2>
        </div>

        {profile.transactions.length === 0 ? (
          <p className="text-sm text-[#8B9BB4] py-6 text-center">
            Chưa có giao dịch điểm thưởng nào. Đặt vé hoặc nhận bắp nước để bắt đầu tích điểm!
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[540px] text-left text-xs">
              <thead className="bg-white/[0.04] text-[#8B9BB4] uppercase text-[11px]">
                <tr>
                  <th className="px-4 py-3">Thời gian</th>
                  <th className="px-4 py-3">Loại</th>
                  <th className="px-4 py-3">Mô tả</th>
                  <th className="px-4 py-3 text-right">Điểm</th>
                  <th className="px-4 py-3 text-right">Số dư sau</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {profile.transactions.map((tx) => (
                  <tr key={tx.id}>
                    <td className="px-4 py-3 font-mono text-slate-300 whitespace-nowrap">
                      {new Date(tx.createdAt).toLocaleString('vi-VN')}
                    </td>
                    <td className="px-4 py-3">
                      <span className="px-2 py-0.5 rounded-md bg-white/[0.06] font-mono text-[11px] font-bold text-white">
                        {tx.type}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-200">{tx.description}</td>
                    <td
                      className={`px-4 py-3 text-right font-mono font-bold ${
                        tx.points >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {tx.points >= 0 ? `+${tx.points}` : tx.points}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-white font-bold">
                      {tx.balanceAfter}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
