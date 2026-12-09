import React, { useState, useEffect, useCallback } from 'react';
import { api } from '../../api/axios';
import { Theater } from '../../types';
import { useAuthStore } from '../../store/authStore';
import { toast } from '../../store/uiStore';
import { Skeleton } from '../../components/ui/Skeleton';
import {
  TrendingUp,
  Calendar,
  Ticket,
  Popcorn,
  Users,
  Wallet,
  Building2,
  Download,
  FileSpreadsheet,
  Film,
  Clock,
  Store,
} from 'lucide-react';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarElement,
  ArcElement,
  Tooltip,
  Legend,
} from 'chart.js';
import { Bar, Doughnut } from 'react-chartjs-2';

ChartJS.register(
  CategoryScale,
  LinearScale,
  BarElement,
  ArcElement,
  Tooltip,
  Legend,
);

type AnalyticsTab = 'movies' | 'theaters' | 'occupancy' | 'shifts';

export const AdminRevenuePage: React.FC = () => {
  const { user } = useAuthStore();
  const isAdmin = user?.role === 'ADMIN';
  const canExport = user?.role === 'ADMIN' || user?.role === 'THEATER_MANAGER';

  const currentYear = new Date().getFullYear();
  const [selectedYear, setSelectedYear] = useState<number>(currentYear);
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');
  const [selectedTheaterId, setSelectedTheaterId] = useState<string>('');
  const [theaters, setTheaters] = useState<Theater[]>([]);

  const [data, setData] = useState<any | null>(null);
  const [occupancyData, setOccupancyData] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<AnalyticsTab>('movies');

  useEffect(() => {
    if (isAdmin) {
      api
        .get<any, Theater[]>('/theaters?includeInactive=true')
        .then((res) => setTheaters(Array.isArray(res) ? res : []))
        .catch(() => {});
    }
  }, [isAdmin]);

  const fetchAnalytics = useCallback(async () => {
    setLoading(true);
    try {
      const revParams = new URLSearchParams();
      revParams.set('year', String(selectedYear));
      if (fromDate) revParams.set('from', fromDate);
      if (toDate) revParams.set('to', toDate);
      if (isAdmin && selectedTheaterId) revParams.set('theaterId', selectedTheaterId);

      const occParams = new URLSearchParams();
      if (fromDate) occParams.set('from', fromDate);
      if (toDate) occParams.set('to', toDate);
      if (isAdmin && selectedTheaterId) occParams.set('theaterId', selectedTheaterId);

      const [revRes, occRes] = await Promise.all([
        api.get<any, any>(`/admin/revenue?${revParams.toString()}`),
        api.get<any, any>(`/admin/occupancy?${occParams.toString()}`),
      ]);
      setData(revRes);
      setOccupancyData(occRes);
    } catch (err: any) {
      toast.error('Không thể tải báo cáo phân tích doanh thu', err.message);
    } finally {
      setLoading(false);
    }
  }, [selectedYear, fromDate, toDate, isAdmin, selectedTheaterId]);

  useEffect(() => {
    fetchAnalytics();
  }, [fetchAnalytics]);

  const handleDownloadExport = async (format: 'csv' | 'excel') => {
    setExporting(format);
    try {
      const section = activeTab;
      const params = new URLSearchParams();
      params.set('format', format);
      params.set('section', format === 'excel' ? 'overview' : section);
      params.set('year', String(selectedYear));
      if (fromDate) params.set('from', fromDate);
      if (toDate) params.set('to', toDate);
      if (isAdmin && selectedTheaterId) params.set('theaterId', selectedTheaterId);

      const blob = await api.get<any, Blob>(`/admin/reports/export?${params.toString()}`, {
        responseType: 'blob',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download =
        format === 'excel'
          ? `cinecore-bao-cao-${selectedYear}.xls`
          : `cinecore-${section}-${selectedYear}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success(
        format === 'excel' ? 'Đã xuất sổ tay Excel (.xls)' : 'Đã xuất tệp CSV thành công',
      );
    } catch (err: any) {
      toast.error('Xuất báo cáo thất bại', err.message);
    } finally {
      setExporting(null);
    }
  };

  if (loading || !data) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-14 w-full rounded-2xl" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-28 rounded-3xl" />
          ))}
        </div>
        <Skeleton className="h-96 rounded-3xl" />
      </div>
    );
  }

  const summary = data.summary || {};
  const monthlyBreakdown: any[] = data.monthlyBreakdown || [];
  const paymentDist = data.paymentDistribution || {};
  const occSummary = occupancyData?.summary || {};
  const shiftSummary = data.shiftSummary || {};

  const barData = {
    labels: ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8', 'T9', 'T10', 'T11', 'T12'],
    datasets: [
      {
        label: 'Doanh Thu Vé (VNĐ)',
        data:
          monthlyBreakdown.length === 12
            ? monthlyBreakdown.map((m) => m.ticketRevenue)
            : data.monthlyRevenue,
        backgroundColor: 'rgba(225, 29, 72, 0.85)',
        borderRadius: 6,
        maxBarThickness: 32,
      },
      {
        label: 'Bắp Nước F&B (VNĐ)',
        data:
          monthlyBreakdown.length === 12
            ? monthlyBreakdown.map((m) => m.concessionRevenue)
            : new Array(12).fill(0),
        backgroundColor: 'rgba(245, 158, 11, 0.85)',
        borderRadius: 6,
        maxBarThickness: 32,
      },
    ],
  };

  const barOptions: any = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        labels: { color: '#CBD5E1', usePointStyle: true, font: { size: 11 } },
      },
      tooltip: {
        backgroundColor: '#151C2F',
        borderColor: 'rgba(255, 255, 255, 0.15)',
        borderWidth: 1,
        callbacks: {
          label: (ctx: any) =>
            ` ${ctx.dataset.label}: ${Number(ctx.raw || 0).toLocaleString('vi-VN')} đ`,
        },
      },
    },
    scales: {
      x: {
        stacked: true,
        grid: { display: false },
        ticks: { color: '#94A3B8', font: { family: 'JetBrains Mono', size: 11 } },
      },
      y: {
        stacked: true,
        border: { display: false },
        grid: { color: 'rgba(255, 255, 255, 0.06)' },
        ticks: {
          color: '#94A3B8',
          font: { family: 'JetBrains Mono', size: 11 },
          callback: (val: any) => {
            const num = Number(val);
            if (num === 0) return '0';
            if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(num % 1_000_000 === 0 ? 0 : 1)}M`;
            if (num >= 1_000) return `${Math.round(num / 1_000)}k`;
            return `${num}`;
          },
        },
      },
    },
  };

  const doughnutData = {
    labels: ['VNPay Online', 'VietQR', 'Tiền mặt POS', 'Thẻ POS'],
    datasets: [
      {
        data: [
          Number(paymentDist.vnpay || 0),
          Number(paymentDist.vietqr || 0),
          Number(paymentDist.cash || 0),
          Number(paymentDist.posCard || 0),
        ],
        backgroundColor: ['#6366F1', '#06B6D4', '#F59E0B', '#EC4899'],
        borderColor: '#0E1320',
        borderWidth: 3,
        hoverOffset: 6,
      },
    ],
  };

  const getOccupancyBadge = (rate: number) => {
    if (rate >= 75) {
      return (
        <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 font-mono text-[11px] font-bold">
          {rate.toFixed(1)}% (Nóng)
        </span>
      );
    }
    if (rate >= 25) {
      return (
        <span className="px-2 py-0.5 rounded-full bg-sky-500/20 text-sky-300 border border-sky-400/30 font-mono text-[11px] font-bold">
          {rate.toFixed(1)}% (Ổn định)
        </span>
      );
    }
    return (
      <span className="px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-400/30 font-mono text-[11px] font-bold">
        {rate.toFixed(1)}% (Thấp)
      </span>
    );
  };

  return (
    <div className="space-y-8">
      {/* Header + Filters + Export */}
      <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-black text-slate-50 tracking-tight">
            Phân Tích Doanh Thu &amp; Hiệu Suất Rạp ({data.year})
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-1">
            Doanh thu vé &amp; bắp nước F&B, tỷ lệ lấp đầy phòng chiếu, đối soát ca thu ngân POS và xuất báo cáo
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center gap-2 cinema-input rounded-xl px-3 py-2">
            <Calendar className="w-3.5 h-3.5 text-rose-400" aria-hidden="true" />
            <select
              value={selectedYear}
              aria-label="Chọn năm tài chính"
              onChange={(e) => setSelectedYear(Number(e.target.value))}
              className="bg-transparent text-xs font-mono font-bold text-slate-100 focus:outline-none cursor-pointer"
            >
              {[currentYear, currentYear - 1, currentYear - 2].map((yr) => (
                <option key={yr} value={yr} className="bg-[#0E1320]">
                  Năm {yr}
                </option>
              ))}
            </select>
          </div>

          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            aria-label="Từ ngày"
            className="cinema-input rounded-xl px-3 py-2 text-xs font-mono text-slate-200"
          />
          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            aria-label="Đến ngày"
            className="cinema-input rounded-xl px-3 py-2 text-xs font-mono text-slate-200"
          />
          {(fromDate || toDate) && (
            <button
              type="button"
              onClick={() => {
                setFromDate('');
                setToDate('');
              }}
              className="px-2.5 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-xs font-semibold text-slate-300 cursor-pointer"
            >
              Xóa ngày
            </button>
          )}

          {isAdmin ? (
            <div className="inline-flex items-center gap-2 cinema-input rounded-xl px-3 py-2 max-w-full w-full sm:w-auto">
              <Building2 className="w-3.5 h-3.5 text-cyan-300 shrink-0" aria-hidden="true" />
              <select
                value={selectedTheaterId}
                aria-label="Lọc theo cụm rạp"
                onChange={(e) => setSelectedTheaterId(e.target.value)}
                className="bg-transparent text-xs font-semibold text-slate-100 focus:outline-none cursor-pointer flex-1 min-w-0"
              >
                <option value="" className="bg-[#0E1320]">
                  Tất cả cụm rạp
                </option>
                {theaters.map((t) => (
                  <option key={t.id} value={t.id} className="bg-[#0E1320]">
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <span className="px-3 py-2 rounded-xl bg-cyan-500/15 border border-cyan-400/30 text-xs font-bold text-cyan-200">
              Cụm rạp #{user?.theaterId || 1}
            </span>
          )}

          {canExport && (
            <>
              <button
                type="button"
                disabled={exporting !== null}
                onClick={() => handleDownloadExport('csv')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/15 text-xs font-bold text-slate-100 cursor-pointer disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5 text-sky-300" aria-hidden="true" />
                <span>{exporting === 'csv' ? 'Đang xuất...' : 'Xuất CSV'}</span>
              </button>
              <button
                type="button"
                disabled={exporting !== null}
                onClick={() => handleDownloadExport('excel')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white cursor-pointer disabled:opacity-50"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{exporting === 'excel' ? 'Đang xuất...' : 'Xuất Excel (.xls)'}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* 6 KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4 sm:gap-5">
        <div className="cinema-card p-5 rounded-3xl flex items-center justify-between">
          <div>
            <span className="text-xs text-slate-400 font-semibold">Tổng Doanh Thu Thực Thu</span>
            <div className="font-mono text-2xl font-black text-emerald-300 mt-1">
              {Number(summary.totalRevenue || 0).toLocaleString('vi-VN')} đ
            </div>
            <span className="text-[11px] text-slate-400 mt-1 block">
              {Number(summary.paidOrdersCount || 0).toLocaleString('vi-VN')} đơn • Giảm đổi điểm: -
              {Number(summary.pointsDiscount || 0).toLocaleString('vi-VN')}đ
            </span>
          </div>
          <div className="w-11 h-11 rounded-2xl bg-emerald-500/15 text-emerald-300 border border-emerald-400/30 flex items-center justify-center shrink-0">
            <TrendingUp className="w-5 h-5" />
          </div>
        </div>

        <div className="cinema-card p-5 rounded-3xl flex items-center justify-between">
          <div>
            <span className="text-xs text-slate-400 font-semibold">Doanh Thu Vé &amp; ATP</span>
            <div className="font-mono text-2xl font-black text-slate-50 mt-1">
              {Number(summary.ticketRevenue || 0).toLocaleString('vi-VN')} đ
            </div>
            <span className="text-[11px] text-rose-300 font-mono mt-1 block">
              {Number(summary.ticketsSold || 0).toLocaleString('vi-VN')} vé • ATP:{' '}
              {Number(summary.averageTicketPrice || 0).toLocaleString('vi-VN')}đ/vé
            </span>
          </div>
          <div className="w-11 h-11 rounded-2xl bg-rose-500/15 text-rose-300 border border-rose-400/30 flex items-center justify-center shrink-0">
            <Ticket className="w-5 h-5" />
          </div>
        </div>

        <div className="cinema-card p-5 rounded-3xl flex items-center justify-between">
          <div>
            <span className="text-xs text-slate-400 font-semibold">Bắp Nước F&amp;B &amp; SPH</span>
            <div className="font-mono text-2xl font-black text-amber-300 mt-1">
              {Number(summary.concessionRevenue || 0).toLocaleString('vi-VN')} đ
            </div>
            <span className="text-[11px] text-slate-400 font-mono mt-1 block">
              SPH: {Number(summary.concessionSpendPerHead || 0).toLocaleString('vi-VN')}đ/khách • Kèm combo:{' '}
              {Number(summary.concessionAttachRate || 0).toFixed(1)}%
            </span>
          </div>
          <div className="w-11 h-11 rounded-2xl bg-amber-500/15 text-amber-300 border border-amber-400/30 flex items-center justify-center shrink-0">
            <Popcorn className="w-5 h-5" />
          </div>
        </div>

        <div className="cinema-card p-5 rounded-3xl flex items-center justify-between">
          <div>
            <span className="text-xs text-slate-400 font-semibold">Lấp Đầy TB &amp; RevPAS</span>
            <div className="font-mono text-2xl font-black text-cyan-300 mt-1">
              {Number(occSummary.averageOccupancyRate || 0).toFixed(1)}%
            </div>
            <span className="text-[11px] text-slate-400 font-mono mt-1 block">
              {occSummary.totalSoldSeats || 0}/{occSummary.totalCapacity || 0} ghế • RevPAS:{' '}
              {Number(occSummary.revenuePerAvailableSeat || 0).toLocaleString('vi-VN')}đ
            </span>
          </div>
          <div className="w-11 h-11 rounded-2xl bg-cyan-500/15 text-cyan-300 border border-cyan-400/30 flex items-center justify-center shrink-0">
            <Users className="w-5 h-5" />
          </div>
        </div>

        <div className="cinema-card p-5 rounded-3xl flex items-center justify-between">
          <div>
            <span className="text-xs text-slate-400 font-semibold">Kênh Online vs POS Quầy</span>
            <div className="font-mono text-lg font-black text-indigo-300 mt-1">
              {Number(summary.onlineRevenue || 0).toLocaleString('vi-VN')} đ
            </div>
            <span className="text-[11px] text-slate-400 font-mono mt-1 block">
              POS: {Number(summary.posRevenue || 0).toLocaleString('vi-VN')}đ ({summary.posOrders || 0} đơn)
            </span>
          </div>
          <div className="w-11 h-11 rounded-2xl bg-indigo-500/15 text-indigo-300 border border-indigo-400/30 flex items-center justify-center shrink-0">
            <Store className="w-5 h-5" />
          </div>
        </div>

        <div className="cinema-card p-5 rounded-3xl flex items-center justify-between">
          <div>
            <span className="text-xs text-slate-400 font-semibold">Đối Soát Ca Thu Ngân POS</span>
            <div
              className={`font-mono text-2xl font-black mt-1 ${
                Number(shiftSummary.totalCashVariance || 0) === 0
                  ? 'text-emerald-300'
                  : 'text-amber-300'
              }`}
            >
              {Number(shiftSummary.totalCashVariance || 0) > 0 ? '+' : ''}
              {Number(shiftSummary.totalCashVariance || 0).toLocaleString('vi-VN')} đ
            </div>
            <span className="text-[11px] text-slate-400 mt-1 block">
              {shiftSummary.openShifts || 0} ca đang mở / {shiftSummary.totalShifts || 0} ca ghi nhận
            </span>
          </div>
          <div className="w-11 h-11 rounded-2xl bg-pink-500/15 text-pink-300 border border-pink-400/30 flex items-center justify-center shrink-0">
            <Wallet className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 cinema-card rounded-3xl p-4 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display font-extrabold text-base text-slate-50">
              Biểu Đồ Doanh Thu 12 Tháng (Vé vs Bắp Nước)
            </h2>
            <span className="text-[11px] font-mono text-slate-400">Đơn vị: VNĐ</span>
          </div>
          <div className="h-72">
            <Bar data={barData} options={barOptions} />
          </div>
        </div>

        <div className="lg:col-span-4 cinema-card rounded-3xl p-4 sm:p-6 flex flex-col justify-between space-y-4">
          <div>
            <h2 className="font-display font-extrabold text-base text-slate-50">
              Tỷ Trọng Phương Thức Thanh Toán
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              VNPay, VietQR, Tiền mặt và Thẻ POS
            </p>
          </div>
          <div className="h-56 flex items-center justify-center">
            <Doughnut
              data={doughnutData}
              options={{
                responsive: true,
                maintainAspectRatio: false,
                cutout: '66%',
                plugins: {
                  legend: {
                    position: 'bottom',
                    labels: {
                      color: '#CBD5E1',
                      usePointStyle: true,
                      padding: 12,
                      font: { size: 11 },
                    },
                  },
                },
              }}
            />
          </div>
        </div>
      </div>

      {/* Multi-Dimensional Analytics Tabs */}
      <div className="cinema-card rounded-3xl overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-white/[0.08] flex flex-wrap items-center gap-2">
          {(
            [
              { id: 'movies', label: 'Theo Bộ Phim', icon: Film },
              { id: 'theaters', label: 'Theo Cụm Rạp', icon: Building2 },
              { id: 'occupancy', label: 'Lấp Đầy & Khung Giờ', icon: Clock },
              { id: 'shifts', label: 'Đối Soát Ca Thu Ngân', icon: Wallet },
            ] as Array<{ id: AnalyticsTab; label: string; icon: any }>
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                  active
                    ? 'btn-ncc-primary text-white'
                    : 'bg-white/[0.05] text-slate-300 hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Tab 1: By Movie */}
        {activeTab === 'movies' && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[740px] text-left text-xs text-slate-300">
              <thead className="bg-[#0B0F1A] text-slate-400 uppercase text-[11px] font-bold border-b border-white/[0.08]">
                <tr>
                  <th className="py-3.5 px-5">Bộ Phim</th>
                  <th className="py-3.5 px-5 text-right">Số Đơn</th>
                  <th className="py-3.5 px-5 text-right">Số Vé</th>
                  <th className="py-3.5 px-5 text-right">Giá Vé TB</th>
                  <th className="py-3.5 px-5 text-right">Doanh Thu Vé</th>
                  <th className="py-3.5 px-5 text-right">Bắp Nước</th>
                  <th className="py-3.5 px-5 text-right">Tổng Doanh Thu</th>
                  <th className="py-3.5 px-5">Tỷ Trọng</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {(data.byMovie || []).map((m: any) => (
                  <tr key={m.movieId} className="hover:bg-white/[0.03]">
                    <td className="py-3.5 px-5 font-bold text-slate-100">{m.title}</td>
                    <td className="py-3.5 px-5 text-right font-mono">{m.ordersCount}</td>
                    <td className="py-3.5 px-5 text-right font-mono">{m.ticketsSold}</td>
                    <td className="py-3.5 px-5 text-right font-mono">
                      {Number(m.avgTicketPrice).toLocaleString('vi-VN')}đ
                    </td>
                    <td className="py-3.5 px-5 text-right font-mono">
                      {Number(m.ticketRevenue).toLocaleString('vi-VN')}đ
                    </td>
                    <td className="py-3.5 px-5 text-right font-mono text-amber-300">
                      {Number(m.concessionRevenue).toLocaleString('vi-VN')}đ
                    </td>
                    <td className="py-3.5 px-5 text-right font-mono font-bold text-emerald-300">
                      {Number(m.totalRevenue).toLocaleString('vi-VN')}đ
                    </td>
                    <td className="py-3.5 px-5 w-36">
                      <div className="flex items-center gap-2">
                        <div className="flex-1 h-1.5 rounded-full bg-white/10 overflow-hidden">
                          <div
                            className="h-full bg-brand-gradient"
                            style={{ width: `${Math.min(100, m.sharePct)}%` }}
                          />
                        </div>
                        <span className="font-mono text-[11px] text-slate-300">{m.sharePct}%</span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Tab 2: By Theater */}
        {activeTab === 'theaters' && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px] text-left text-xs text-slate-300">
              <thead className="bg-[#0B0F1A] text-slate-400 uppercase text-[11px] font-bold border-b border-white/[0.08]">
                <tr>
                  <th className="py-3.5 px-5">Cụm Rạp</th>
                  <th className="py-3.5 px-5">Thành Phố</th>
                  <th className="py-3.5 px-5 text-right">Suất Chiếu</th>
                  <th className="py-3.5 px-5 text-right">Lấp Đầy TB</th>
                  <th className="py-3.5 px-5 text-right">Số Vé</th>
                  <th className="py-3.5 px-5 text-right">Doanh Thu Vé</th>
                  <th className="py-3.5 px-5 text-right">Bắp Nước</th>
                  <th className="py-3.5 px-5 text-right">Tổng Doanh Thu</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {(data.byTheater || []).map((t: any) => (
                  <tr key={t.theaterId} className="hover:bg-white/[0.03]">
                    <td className="py-3.5 px-5 font-bold text-slate-100">{t.theaterName}</td>
                    <td className="py-3.5 px-5 text-indigo-300">{t.city}</td>
                    <td className="py-3.5 px-5 text-right font-mono">{t.showtimesCount}</td>
                    <td className="py-3.5 px-5 text-right">{getOccupancyBadge(Number(t.occupancyRate || 0))}</td>
                    <td className="py-3.5 px-5 text-right font-mono">{t.ticketsSold}</td>
                    <td className="py-3.5 px-5 text-right font-mono">
                      {Number(t.ticketRevenue).toLocaleString('vi-VN')}đ
                    </td>
                    <td className="py-3.5 px-5 text-right font-mono text-amber-300">
                      {Number(t.concessionRevenue).toLocaleString('vi-VN')}đ
                    </td>
                    <td className="py-3.5 px-5 text-right font-mono font-bold text-emerald-300">
                      {Number(t.totalRevenue).toLocaleString('vi-VN')}đ
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Tab 3: Occupancy & Hour Slots */}
        {activeTab === 'occupancy' && (
          <div className="p-5 space-y-6">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-3">
                Hiệu Suất Theo Khung Giờ Chiếu (Giờ Việt Nam)
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {(data.byHourSlot || []).map((slot: any) => (
                  <div
                    key={slot.slot}
                    className="p-4 rounded-2xl bg-[#0B0F1A] border border-white/[0.08] space-y-1.5"
                  >
                    <div className="text-xs font-bold text-indigo-300">{slot.label}</div>
                    <div className="font-mono text-lg font-black text-white">
                      {Number(slot.revenue || 0).toLocaleString('vi-VN')}đ
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-slate-400">
                      <span>{slot.showtimesCount} suất • {slot.ticketsSold} vé</span>
                      <span className="font-mono font-bold text-cyan-300">{slot.avgOccupancyRate}%</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto rounded-2xl border border-white/[0.08]">
              <table className="w-full min-w-[660px] text-left text-xs text-slate-300">
                <thead className="bg-[#0B0F1A] text-slate-400 uppercase text-[11px] font-bold border-b border-white/[0.08]">
                  <tr>
                    <th className="py-3 px-4">Suất Chiếu</th>
                    <th className="py-3 px-4">Cụm Rạp &amp; Phòng</th>
                    <th className="py-3 px-4">Giờ Chiếu</th>
                    <th className="py-3 px-4 text-right">Đã Bán / Ghế</th>
                    <th className="py-3 px-4 text-right">Tỷ Lệ Lấp Đầy</th>
                    <th className="py-3 px-4 text-right">RevPAS</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {(occupancyData?.showtimes || []).map((st: any) => (
                    <tr key={st.showtimeId} className="hover:bg-white/[0.03]">
                      <td className="py-3 px-4 font-bold text-slate-100">{st.movieTitle}</td>
                      <td className="py-3 px-4">
                        <span className="text-indigo-300">{st.theaterName}</span> — {st.roomName}
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-400">
                        {new Date(st.startTime).toLocaleString('vi-VN')}
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-bold text-white">
                        {st.soldSeats} / {st.capacity}
                      </td>
                      <td className="py-3 px-4 text-right">{getOccupancyBadge(st.occupancyRate)}</td>
                      <td className="py-3 px-4 text-right font-mono text-emerald-300">
                        {Number(st.revenuePerAvailableSeat).toLocaleString('vi-VN')}đ
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Tab 4: POS Shifts Reconciliation */}
        {activeTab === 'shifts' && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-xs text-slate-300">
              <thead className="bg-[#0B0F1A] text-slate-400 uppercase text-[11px] font-bold border-b border-white/[0.08]">
                <tr>
                  <th className="py-3.5 px-5">Ca #</th>
                  <th className="py-3.5 px-5">Thu Ngân</th>
                  <th className="py-3.5 px-5">Cụm Rạp</th>
                  <th className="py-3.5 px-5">Trạng Thái</th>
                  <th className="py-3.5 px-5 text-right">Đầu Ca</th>
                  <th className="py-3.5 px-5 text-right">Thu TM / Thẻ / QR</th>
                  <th className="py-3.5 px-5 text-right">Két Dự Kiến</th>
                  <th className="py-3.5 px-5 text-right">Thực Đếm</th>
                  <th className="py-3.5 px-5 text-right">Chênh Lệch</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {(shiftSummary.recentShifts || []).length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-12 text-center text-slate-400">
                      Chưa có dữ liệu ca thu ngân POS trong khoảng thời gian đã chọn.
                    </td>
                  </tr>
                ) : (
                  (shiftSummary.recentShifts || []).map((s: any) => (
                    <tr key={s.id} className="hover:bg-white/[0.03]">
                      <td className="py-3.5 px-5 font-mono font-bold text-slate-200">#{s.id}</td>
                      <td className="py-3.5 px-5 font-semibold text-white">{s.staffUsername}</td>
                      <td className="py-3.5 px-5 text-indigo-300">{s.theaterName}</td>
                      <td className="py-3.5 px-5">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                            s.status === 'OPEN'
                              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30'
                              : 'bg-slate-500/15 text-slate-300 border-slate-400/30'
                          }`}
                        >
                          {s.status}
                        </span>
                      </td>
                      <td className="py-3.5 px-5 text-right font-mono">
                        {Number(s.openingCash).toLocaleString('vi-VN')}đ
                      </td>
                      <td className="py-3.5 px-5 text-right font-mono text-[11px]">
                        {Number(s.cashSales).toLocaleString('vi-VN')} /{' '}
                        {Number(s.cardSales).toLocaleString('vi-VN')} /{' '}
                        {Number(s.qrSales).toLocaleString('vi-VN')}
                      </td>
                      <td className="py-3.5 px-5 text-right font-mono">
                        {s.expectedCash !== null ? `${Number(s.expectedCash).toLocaleString('vi-VN')}đ` : '—'}
                      </td>
                      <td className="py-3.5 px-5 text-right font-mono">
                        {s.closingCash !== null ? `${Number(s.closingCash).toLocaleString('vi-VN')}đ` : '—'}
                      </td>
                      <td
                        className={`py-3.5 px-5 text-right font-mono font-bold ${
                          s.cashVariance === null
                            ? 'text-slate-400'
                            : s.cashVariance === 0
                            ? 'text-emerald-300'
                            : 'text-rose-300'
                        }`}
                      >
                        {s.cashVariance === null
                          ? '—'
                          : `${s.cashVariance > 0 ? '+' : ''}${Number(s.cashVariance).toLocaleString('vi-VN')}đ`}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
