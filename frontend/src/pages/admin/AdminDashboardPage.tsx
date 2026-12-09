import React, { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api/axios';
import { Theater } from '../../types';
import { useAuthStore } from '../../store/authStore';
import { Skeleton } from '../../components/ui/Skeleton';
import {
  Film,
  Calendar,
  Ticket,
  DollarSign,
  Plus,
  BarChart3,
  Search,
  ArrowUpRight,
  Popcorn,
  Users,
  Wallet,
  RotateCcw,
  Building2,
} from 'lucide-react';

export const AdminDashboardPage: React.FC = () => {
  const { user } = useAuthStore();
  const isAdmin = user?.role === 'ADMIN';

  const [theaters, setTheaters] = useState<Theater[]>([]);
  const [selectedTheaterId, setSelectedTheaterId] = useState<string>('');
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [ticketQuery, setTicketQuery] = useState('');

  useEffect(() => {
    if (isAdmin) {
      api
        .get<any, Theater[]>('/theaters?includeInactive=true')
        .then((res) => setTheaters(Array.isArray(res) ? res : []))
        .catch(() => {});
    }
  }, [isAdmin]);

  useEffect(() => {
    setLoading(true);
    const params = new URLSearchParams();
    if (isAdmin && selectedTheaterId) {
      params.set('theaterId', selectedTheaterId);
    }
    const qs = params.toString();
    api
      .get<any, any>(`/admin/dashboard${qs ? `?${qs}` : ''}`)
      .then((res) => setData(res))
      .catch((err) => console.error(err))
      .finally(() => setLoading(false));
  }, [isAdmin, selectedTheaterId]);

  const filteredRecent = useMemo(() => {
    if (!data?.recentTickets) return [];
    const q = ticketQuery.trim().toLowerCase();
    if (!q) return data.recentTickets;
    return data.recentTickets.filter(
      (t: any) =>
        t.bookingCode?.toLowerCase().includes(q) ||
        t.user?.fullName?.toLowerCase().includes(q) ||
        t.user?.username?.toLowerCase().includes(q) ||
        t.showtime?.movie?.title?.toLowerCase().includes(q),
    );
  }, [data?.recentTickets, ticketQuery]);

  if (loading || !data) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-12 w-72 rounded-2xl" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-28 rounded-3xl" />
          ))}
        </div>
        <Skeleton className="h-80 rounded-3xl" />
      </div>
    );
  }

  const kpis = [
    {
      label: 'Tổng Phim Hệ Thống',
      value: Number(data.totalMovies || 0).toLocaleString('vi-VN'),
      sub: 'Danh mục đang khai thác',
      icon: Film,
      accent: 'bg-indigo-500/15 text-indigo-300 border-indigo-400/30',
      link: '/admin/movies',
    },
    {
      label: 'Suất Chiếu Hôm Nay',
      value: Number(data.todayShowtimes || 0).toLocaleString('vi-VN'),
      sub: data.scopedTheaterId ? `Thuộc cụm rạp #${data.scopedTheaterId}` : 'Trên toàn chuỗi rạp',
      icon: Calendar,
      accent: 'bg-amber-500/15 text-amber-300 border-amber-400/30',
      link: '/admin/showtimes',
    },
    {
      label: 'Tổng Vé Đã Xuất',
      value: Number(data.totalTickets || 0).toLocaleString('vi-VN'),
      sub: `${Number(data.paidOrdersCount || 0).toLocaleString('vi-VN')} đơn hàng hoàn tất`,
      icon: Ticket,
      accent: 'bg-rose-500/15 text-rose-300 border-rose-400/30',
      link: '/admin/showtimes',
    },
    {
      label: 'Tổng Doanh Thu',
      value: `${Number(data.totalRevenue || 0).toLocaleString('vi-VN')} đ`,
      sub: `Vé: ${Number(data.ticketRevenue || 0).toLocaleString('vi-VN')} đ`,
      icon: DollarSign,
      accent: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30',
      link: '/admin/revenue',
    },
    {
      label: 'Doanh Thu Bắp Nước F&B',
      value: `${Number(data.concessionRevenue || 0).toLocaleString('vi-VN')} đ`,
      sub: 'Combo & Đồ uống quầy rạp',
      icon: Popcorn,
      accent: 'bg-orange-500/15 text-orange-300 border-orange-400/30',
      link: '/admin/concessions',
    },
    {
      label: 'Tỷ Lệ Lấp Đầy TB',
      value: `${Number(data.averageOccupancyRate || 0).toFixed(1)}%`,
      sub: 'Hiệu suất ghế hôm nay',
      icon: Users,
      accent: 'bg-cyan-500/15 text-cyan-300 border-cyan-400/30',
      link: '/admin/revenue',
    },
    {
      label: 'Ca Thu Ngân POS Mở',
      value: Number(data.openShiftsCount || 0).toLocaleString('vi-VN'),
      sub: 'Két đang giao dịch tại quầy',
      icon: Wallet,
      accent: 'bg-sky-500/15 text-sky-300 border-sky-400/30',
      link: '/admin/pos',
    },
    {
      label: 'Hoàn Tiền Chờ Duyệt',
      value: Number(data.pendingRefundsCount || 0).toLocaleString('vi-VN'),
      sub: 'Yêu cầu cần rà soát',
      icon: RotateCcw,
      accent: 'bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-400/30',
      link: isAdmin ? '/admin/audit-logs' : '/admin/showtimes',
    },
  ];

  const onlineRev = Number(data.channelBreakdown?.onlineRevenue || 0);
  const posRev = Number(data.channelBreakdown?.posRevenue || 0);
  const channelTotal = onlineRev + posRev || 1;
  const onlinePct = Math.round((onlineRev / channelTotal) * 100);
  const posPct = 100 - onlinePct;

  return (
    <div className="space-y-8">
      {/* Header + Scope Filter + Quick Shortcuts */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-black text-slate-50 tracking-tight">
            Tổng Quan Hoạt Động Cụm Rạp
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-1">
            Theo dõi vé phát hành, bắp nước F&B, tỷ lệ lấp đầy ghế, ca thu ngân POS và doanh thu thời gian thực
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {isAdmin ? (
            <div className="inline-flex items-center gap-2 cinema-input rounded-xl px-3 py-2">
              <Building2 className="w-3.5 h-3.5 text-cyan-300" aria-hidden="true" />
              <select
                value={selectedTheaterId}
                onChange={(e) => setSelectedTheaterId(e.target.value)}
                aria-label="Lọc dashboard theo cụm rạp"
                className="bg-transparent text-xs font-semibold text-slate-100 focus:outline-none cursor-pointer"
              >
                <option value="" className="bg-[#0E1320]">
                  Toàn bộ chuỗi rạp
                </option>
                {theaters.map((t) => (
                  <option key={t.id} value={t.id} className="bg-[#0E1320]">
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-cyan-500/15 border border-cyan-400/30 text-xs font-bold text-cyan-200">
              <Building2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Phạm vi: Cụm rạp #{user?.theaterId || data.scopedTheaterId || 1}</span>
            </span>
          )}

          <Link
            to="/admin/movies"
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-slate-100 border border-white/10 text-xs font-bold transition-colors"
          >
            <Plus className="w-3.5 h-3.5 text-rose-400" aria-hidden="true" />
            <span>Quản lý phim</span>
          </Link>
          <Link
            to="/admin/revenue"
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-brand-gradient text-white text-xs font-bold shadow-luminous hover:opacity-95 transition-opacity"
          >
            <BarChart3 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Phân tích doanh thu &amp; Xuất báo cáo</span>
          </Link>
        </div>
      </div>

      {/* KPI Bento Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 sm:gap-5">
        {kpis.map((k) => {
          const Icon = k.icon;
          return (
            <Link
              key={k.label}
              to={k.link}
              className="group cinema-card rounded-3xl p-5 flex flex-col justify-between gap-4 hover:-translate-y-0.5"
            >
              <div className="flex items-center justify-between">
                <div
                  className={`w-10 h-10 rounded-2xl border flex items-center justify-center ${k.accent}`}
                >
                  <Icon className="w-5 h-5" aria-hidden="true" />
                </div>
                <ArrowUpRight
                  className="w-4 h-4 text-slate-500 group-hover:text-rose-400 transition-colors"
                  aria-hidden="true"
                />
              </div>
              <div>
                <span className="text-xs font-semibold text-slate-400 block">
                  {k.label}
                </span>
                <div className="font-mono text-2xl font-black text-slate-50 mt-1 tracking-tight">
                  {k.value}
                </div>
                <span className="text-[11px] text-slate-500 font-medium mt-1 block">
                  {k.sub}
                </span>
              </div>
            </Link>
          );
        })}
      </div>

      {/* Channel Split + Top Movies */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 cinema-card rounded-3xl p-4 sm:p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display font-extrabold text-base text-slate-50">
              Cơ Cấu Kênh Bán Vé
            </h2>
            <span className="text-[11px] font-mono text-slate-400">Online vs POS Quầy</span>
          </div>

          <div className="h-3.5 w-full rounded-full bg-white/10 overflow-hidden flex">
            <div
              className="h-full bg-indigo-500 transition-all"
              style={{ width: `${onlinePct}%` }}
              title={`Online ${onlinePct}%`}
            />
            <div
              className="h-full bg-amber-500 transition-all"
              style={{ width: `${posPct}%` }}
              title={`POS ${posPct}%`}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs pt-1">
            <div className="p-3.5 rounded-2xl bg-[#0B0F1A] border border-white/[0.08]">
              <span className="text-indigo-300 font-bold block">Online (Web/QR) • {onlinePct}%</span>
              <div className="font-mono text-base font-black text-white mt-1">
                {onlineRev.toLocaleString('vi-VN')} đ
              </div>
              <span className="text-[11px] text-slate-400">
                {Number(data.channelBreakdown?.onlineOrders || 0).toLocaleString('vi-VN')} đơn hàng
              </span>
            </div>
            <div className="p-3.5 rounded-2xl bg-[#0B0F1A] border border-white/[0.08]">
              <span className="text-amber-300 font-bold block">Tại quầy POS • {posPct}%</span>
              <div className="font-mono text-base font-black text-white mt-1">
                {posRev.toLocaleString('vi-VN')} đ
              </div>
              <span className="text-[11px] text-slate-400">
                {Number(data.channelBreakdown?.posOrders || 0).toLocaleString('vi-VN')} đơn hàng
              </span>
            </div>
          </div>
        </div>

        <div className="lg:col-span-7 cinema-card rounded-3xl p-4 sm:p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display font-extrabold text-base text-slate-50">
              Top 5 Phim Doanh Thu Cao Nhất
            </h2>
            <Link to="/admin/revenue" className="text-xs font-bold text-rose-400 hover:text-rose-300">
              Xem chi tiết →
            </Link>
          </div>
          <div className="space-y-2.5">
            {(data.topMovies || []).length === 0 ? (
              <p className="text-xs text-slate-400 py-6 text-center">Chưa có dữ liệu doanh thu theo phim.</p>
            ) : (
              (data.topMovies || []).map((m: any, idx: number) => (
                <div
                  key={m.movieId || idx}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-2xl bg-[#0B0F1A] border border-white/[0.06] text-xs"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-6 h-6 rounded-lg bg-rose-500/20 text-rose-300 font-mono font-bold flex items-center justify-center shrink-0">
                      #{idx + 1}
                    </span>
                    <div className="min-w-0">
                      <div className="font-bold text-slate-100 truncate">{m.title}</div>
                      <div className="text-[11px] text-slate-400">{m.ordersCount} đơn hàng</div>
                    </div>
                  </div>
                  <div className="font-mono font-black text-emerald-300 shrink-0">
                    {Number(m.revenue || 0).toLocaleString('vi-VN')} đ
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Recent Bookings Data Table */}
      <div className="cinema-card rounded-3xl overflow-hidden">
        <div className="p-5 sm:p-6 border-b border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="font-display font-extrabold text-base text-slate-50">
              Giao Dịch Đặt Vé Gần Nhất
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              10 giao dịch đặt vé thành công mới nhất {data.scopedTheaterId ? `tại cụm rạp #${data.scopedTheaterId}` : 'trên toàn hệ thống'}
            </p>
          </div>

          <div className="relative w-full sm:w-64">
            <Search
              className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={ticketQuery}
              onChange={(e) => setTicketQuery(e.target.value)}
              placeholder="Lọc mã vé, tên khách, phim..."
              aria-label="Lọc giao dịch gần nhất"
              className="w-full pl-9 pr-3 py-2 rounded-xl cinema-input text-xs font-medium"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] text-left text-xs text-slate-300">
            <thead className="bg-[#0B0F1A] text-slate-400 uppercase text-[11px] font-bold border-b border-white/[0.08]">
              <tr>
                <th className="py-3.5 px-5">Mã Vé</th>
                <th className="py-3.5 px-5">Khách Hàng</th>
                <th className="py-3.5 px-5">Bộ Phim</th>
                <th className="py-3.5 px-5">Phòng &amp; Ghế</th>
                <th className="py-3.5 px-5">Giá Vé</th>
                <th className="py-3.5 px-5">Thời Gian</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {filteredRecent.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-slate-400">
                    Chưa có giao dịch đặt vé nào khớp điều kiện hiển thị.
                  </td>
                </tr>
              ) : (
                filteredRecent.map((t: any) => (
                  <tr key={t.id} className="hover:bg-white/[0.03] transition-colors">
                    <td className="py-3.5 px-5 font-mono font-bold text-rose-400">
                      #{t.bookingCode}
                    </td>
                    <td className="py-3.5 px-5 font-semibold text-slate-100">
                      {t.user?.fullName || t.user?.username || 'Khách tại quầy'}
                    </td>
                    <td className="py-3.5 px-5 font-semibold text-slate-200">
                      {t.showtime?.movie?.title}
                    </td>
                    <td className="py-3.5 px-5">
                      <span>{t.showtime?.room?.name}</span>{' '}
                      <span className="ml-1 px-2 py-0.5 rounded bg-white/10 font-mono font-bold text-slate-100">
                        {t.seat?.seatRow}
                        {t.seat?.seatNumber}
                      </span>
                    </td>
                    <td className="py-3.5 px-5 font-mono font-bold text-emerald-300">
                      {Number(t.price).toLocaleString('vi-VN')} đ
                    </td>
                    <td className="py-3.5 px-5 font-mono text-slate-400">
                      {new Date(t.createdAt).toLocaleString('vi-VN')}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
