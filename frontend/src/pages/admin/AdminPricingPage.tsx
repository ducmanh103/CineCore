import React, { useState, useEffect, useCallback } from 'react';
import { api } from '../../api/axios';
import {
  PricingRuleItem,
  HolidayItem,
  Showtime,
  Theater,
  PricingQuoteResponse,
  DayType,
  TimeSlot,
} from '../../types';
import { toast, useUiStore } from '../../store/uiStore';
import { Skeleton } from '../../components/ui/Skeleton';
import { BadgeDollarSign, Calendar, Plus, Trash2, Calculator } from 'lucide-react';

export const AdminPricingPage: React.FC = () => {
  const [tab, setTab] = useState<'RULES' | 'HOLIDAYS'>('RULES');
  const [rules, setRules] = useState<PricingRuleItem[]>([]);
  const [holidays, setHolidays] = useState<HolidayItem[]>([]);
  const [showtimes, setShowtimes] = useState<Showtime[]>([]);
  const [theaters, setTheaters] = useState<Theater[]>([]);
  const [loading, setLoading] = useState(true);
  const { confirm } = useUiStore();

  const [newRule, setNewRule] = useState({
    name: '',
    theaterId: '',
    screenType: '',
    seatType: '' as '' | 'STANDARD' | 'VIP' | 'COUPLE',
    dayType: 'ALL' as DayType,
    timeSlot: 'ALL' as TimeSlot,
    adjustmentType: 'SURCHARGE' as 'FIXED_PRICE' | 'SURCHARGE',
    amount: 15000,
    priority: 20,
  });

  const [newHoliday, setNewHoliday] = useState({
    date: `${new Date().getFullYear()}-12-25`,
    name: 'Lễ Giáng Sinh',
  });

  const [simShowtimeId, setSimShowtimeId] = useState<number>(1);
  const [simQuote, setSimQuote] = useState<PricingQuoteResponse | null>(null);

  const fetchAll = useCallback(async () => {
    setLoading(true);
    try {
      const [r, h, st, th] = await Promise.all([
        api.get<any, PricingRuleItem[]>('/pricing/rules'),
        api.get<any, HolidayItem[]>('/pricing/holidays'),
        api.get<any, Showtime[]>('/showtimes'),
        api.get<any, Theater[]>('/theaters'),
      ]);
      setRules(Array.isArray(r) ? r : []);
      setHolidays(Array.isArray(h) ? h : []);
      const stList = Array.isArray(st) ? st : [];
      setShowtimes(stList);
      setTheaters(Array.isArray(th) ? th : []);
      if (stList.length > 0) setSimShowtimeId(stList[0].id);
    } catch (err: any) {
      toast.error('Không thể tải bảng giá động', err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  const handleToggleRule = async (rule: PricingRuleItem) => {
    try {
      await api.patch(`/pricing/rules/${rule.id}`, { isActive: !rule.isActive });
      toast.success(rule.isActive ? 'Đã tạm tắt quy tắc giá' : 'Đã kích hoạt quy tắc giá');
      fetchAll();
    } catch (err: any) {
      toast.error('Cập nhật thất bại', err.message);
    }
  };

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRule.name.trim()) {
      toast.warning('Thiếu tên quy tắc');
      return;
    }
    try {
      await api.post('/pricing/rules', {
        ...newRule,
        theaterId: newRule.theaterId ? Number(newRule.theaterId) : null,
        screenType: newRule.screenType.trim() || null,
        seatType: newRule.seatType || null,
      });
      toast.success('Đã thêm quy tắc giá mới');
      setNewRule((p) => ({ ...p, name: '', theaterId: '' }));
      fetchAll();
    } catch (err: any) {
      toast.error('Không thể tạo quy tắc', err.message);
    }
  };

  const handleDeleteRule = async (rule: PricingRuleItem) => {
    const ok = await confirm({
      title: `Xóa quy tắc "${rule.name}"?`,
      message: 'Quy tắc này sẽ bị xóa vĩnh viễn khỏi công thức tính giá vé.',
      confirmText: 'Xóa',
      cancelText: 'Hủy',
      variant: 'danger',
    });
    if (!ok) return;
    try {
      await api.delete(`/pricing/rules/${rule.id}`);
      toast.success('Đã xóa quy tắc giá');
      fetchAll();
    } catch (err: any) {
      toast.error('Xóa thất bại', err.message);
    }
  };

  const handleCreateHoliday = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post('/pricing/holidays', newHoliday);
      toast.success('Đã thêm ngày lễ');
      fetchAll();
    } catch (err: any) {
      toast.error('Không thể thêm ngày lễ', err.message);
    }
  };

  const handleDeleteHoliday = async (id: number) => {
    try {
      await api.delete(`/pricing/holidays/${id}`);
      toast.success('Đã xóa ngày lễ');
      fetchAll();
    } catch (err: any) {
      toast.error('Xóa thất bại', err.message);
    }
  };

  const runSimulator = async () => {
    try {
      const res = await api.post<any, PricingQuoteResponse>('/pricing/quote', {
        showtimeId: simShowtimeId,
        seatIds: [1],
      });
      setSimQuote(res);
    } catch (err: any) {
      toast.error('Lỗi giả lập giá', err.message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-300">
            <BadgeDollarSign className="w-4 h-4" aria-hidden="true" />
            <span>Động cơ giá vé (Dynamic Pricing Engine)</span>
          </div>
          <h1 className="font-display text-2xl font-extrabold text-white mt-1">
            Bảng giá động &amp; Lịch ngày lễ
          </h1>
        </div>

        <div className="inline-flex p-1 rounded-2xl bg-white/[0.04] border border-white/10 max-w-full w-full sm:w-fit overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => setTab('RULES')}
            className={`shrink-0 whitespace-nowrap px-4 py-2 rounded-xl text-xs font-bold cursor-pointer ${
              tab === 'RULES' ? 'btn-ncc-primary text-white' : 'text-slate-300'
            }`}
          >
            Quy tắc giá ({rules.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('HOLIDAYS')}
            className={`shrink-0 whitespace-nowrap px-4 py-2 rounded-xl text-xs font-bold cursor-pointer ${
              tab === 'HOLIDAYS' ? 'btn-ncc-primary text-white' : 'text-slate-300'
            }`}
          >
            Ngày lễ ({holidays.length})
          </button>
        </div>
      </div>

      {/* Price Simulator */}
      <div className="rounded-2xl border border-sky-400/30 bg-sky-500/10 p-4 sm:p-5 space-y-3">
        <div className="flex items-center gap-2 text-xs font-bold uppercase text-sky-300">
          <Calculator className="w-4 h-4" aria-hidden="true" />
          <span>Giả lập tính giá vé trực tiếp</span>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <select
            value={simShowtimeId}
            onChange={(e) => setSimShowtimeId(Number(e.target.value))}
            className="h-10 px-3 rounded-xl bg-[#0B0D13] border border-white/15 text-xs text-white w-full sm:w-auto sm:min-w-[240px] max-w-full"
          >
            {showtimes.map((st) => (
              <option key={st.id} value={st.id}>
                {st.movie?.title} • {st.room?.theater?.name || 'CineCore'} •{' '}
                {st.room?.screenType} •{' '}
                {new Date(st.startTime).toLocaleString('vi-VN')} (Gốc:{' '}
                {Number(st.price).toLocaleString('vi-VN')}đ)
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={runSimulator}
            className="btn-ncc-primary w-full sm:w-auto h-10 px-5 rounded-full text-xs font-bold cursor-pointer"
          >
            Tính thử giá ghế chuẩn
          </button>

          {simQuote && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-white font-semibold">
              <span>
                Thường:{' '}
                <strong className="font-mono text-sm text-amber-300">
                  {(simQuote.seatTypePrices?.STANDARD ?? simQuote.standardUnitPrice).toLocaleString(
                    'vi-VN',
                  )}
                  đ
                </strong>
              </span>
              {simQuote.seatTypePrices && (
                <>
                  <span>
                    VIP:{' '}
                    <strong className="font-mono text-sm text-orange-300">
                      {simQuote.seatTypePrices.VIP.toLocaleString('vi-VN')}đ
                    </strong>
                  </span>
                  <span>
                    Đôi:{' '}
                    <strong className="font-mono text-sm text-pink-300">
                      {simQuote.seatTypePrices.COUPLE.toLocaleString('vi-VN')}đ
                    </strong>
                  </span>
                </>
              )}
              <span className="text-slate-300">
                ({simQuote.theaterName ? `${simQuote.theaterName} • ` : ''}
                {simQuote.screenType} • {simQuote.dayType})
              </span>
            </div>
          )}
        </div>
      </div>

      {loading ? (
        <Skeleton className="h-72 rounded-2xl" />
      ) : tab === 'RULES' ? (
        <div className="space-y-6">
          {/* Add Rule Form */}
          <form
            onSubmit={handleCreateRule}
            className="rounded-2xl border border-white/10 bg-[#141923] p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3"
          >
            <input
              type="text"
              placeholder="Tên quy tắc (VD: Phụ thu phòng IMAX)"
              value={newRule.name}
              onChange={(e) => setNewRule((p) => ({ ...p, name: e.target.value }))}
              className="sm:col-span-2 lg:col-span-2 h-10 px-3 rounded-xl bg-[#0B0D13] border border-white/15 text-xs text-white"
            />
            <select
              value={newRule.theaterId}
              onChange={(e) => setNewRule((p) => ({ ...p, theaterId: e.target.value }))}
              aria-label="Cụm rạp áp dụng"
              className="h-10 px-3 rounded-xl bg-[#0B0D13] border border-white/15 text-xs text-white"
            >
              <option value="">Toàn hệ thống</option>
              {theaters.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.city})
                </option>
              ))}
            </select>
            <input
              type="text"
              placeholder="Loại phòng (2D / 3D / IMAX / 4DX / Gold Class / trống=All)"
              value={newRule.screenType}
              onChange={(e) => setNewRule((p) => ({ ...p, screenType: e.target.value }))}
              className="h-10 px-3 rounded-xl bg-[#0B0D13] border border-white/15 text-xs text-white"
            />
            <select
              value={newRule.seatType}
              onChange={(e) => setNewRule((p) => ({ ...p, seatType: e.target.value as any }))}
              className="h-10 px-3 rounded-xl bg-[#0B0D13] border border-white/15 text-xs text-white"
            >
              <option value="">Mọi loại ghế</option>
              <option value="STANDARD">STANDARD</option>
              <option value="VIP">VIP</option>
              <option value="COUPLE">COUPLE</option>
            </select>
            <select
              value={newRule.dayType}
              onChange={(e) => setNewRule((p) => ({ ...p, dayType: e.target.value as DayType }))}
              className="h-10 px-3 rounded-xl bg-[#0B0D13] border border-white/15 text-xs text-white"
            >
              <option value="ALL">Mọi ngày (ALL)</option>
              <option value="WEEKDAY">Ngày thường (WEEKDAY)</option>
              <option value="WEDNESDAY">Thứ Tư (WEDNESDAY)</option>
              <option value="WEEKEND">Cuối tuần (WEEKEND)</option>
              <option value="HOLIDAY">Ngày lễ (HOLIDAY)</option>
            </select>

            <select
              value={newRule.timeSlot}
              onChange={(e) => setNewRule((p) => ({ ...p, timeSlot: e.target.value as TimeSlot }))}
              className="h-10 px-3 rounded-xl bg-[#0B0D13] border border-white/15 text-xs text-white"
            >
              <option value="ALL">Mọi khung giờ</option>
              <option value="MORNING">Sáng (&lt;12h)</option>
              <option value="AFTERNOON">Chiều (12h-17h)</option>
              <option value="EVENING">Tối (17h-22h)</option>
              <option value="LATE_NIGHT">Khuya (&gt;=22h)</option>
            </select>
            <select
              value={newRule.adjustmentType}
              onChange={(e) =>
                setNewRule((p) => ({ ...p, adjustmentType: e.target.value as any }))
              }
              className="h-10 px-3 rounded-xl bg-[#0B0D13] border border-white/15 text-xs text-white"
            >
              <option value="SURCHARGE">Cộng/Trừ phụ thu</option>
              <option value="FIXED_PRICE">Đồng giá cơ sở</option>
            </select>
            <input
              type="number"
              value={newRule.amount}
              onChange={(e) => setNewRule((p) => ({ ...p, amount: Number(e.target.value) }))}
              placeholder="Số tiền (VNĐ)"
              className="h-10 px-3 rounded-xl bg-[#0B0D13] border border-white/15 font-mono text-xs text-white"
            />
            <button
              type="submit"
              className="btn-ncc-primary h-10 px-4 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>Thêm quy tắc</span>
            </button>
          </form>

          {/* Rules Table */}
          <div className="rounded-2xl border border-white/10 bg-[#141923] overflow-x-auto">
            <table className="w-full min-w-[700px] text-left text-xs">
              <thead className="bg-white/[0.04] text-[#8B9BB4] uppercase text-[11px]">
                <tr>
                  <th className="px-4 py-3">Tên quy tắc</th>
                  <th className="px-4 py-3">Điều kiện</th>
                  <th className="px-4 py-3">Loại</th>
                  <th className="px-4 py-3 text-right">Giá trị</th>
                  <th className="px-4 py-3 text-center">Trạng thái</th>
                  <th className="px-4 py-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {rules.map((r) => (
                  <tr key={r.id} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-3 font-bold text-white">{r.name}</td>
                    <td className="px-4 py-3 font-mono text-[11px] text-slate-300">
                      {[
                        r.theater?.name || 'Toàn hệ thống',
                        r.screenType || 'AllScreen',
                        r.seatType || 'AllSeat',
                        r.dayType,
                        r.timeSlot,
                      ].join(' • ')}
                    </td>
                    <td className="px-4 py-3">
                      <span className="px-2 py-0.5 rounded-md bg-white/[0.06] font-mono text-[11px]">
                        {r.adjustmentType} (P{r.priority})
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-bold text-amber-300">
                      {r.adjustmentType === 'FIXED_PRICE'
                        ? `${Number(r.amount).toLocaleString('vi-VN')}đ`
                        : `${Number(r.amount) > 0 ? '+' : ''}${Number(r.amount).toLocaleString('vi-VN')}đ`}
                    </td>
                    <td className="px-4 py-3 text-center">
                      <button
                        type="button"
                        onClick={() => handleToggleRule(r)}
                        className={`px-2.5 py-1 rounded-full text-[10px] font-bold cursor-pointer ${
                          r.isActive
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-white/10 text-slate-400'
                        }`}
                      >
                        {r.isActive ? 'ACTIVE' : 'OFF'}
                      </button>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => handleDeleteRule(r)}
                        className="w-9 h-9 inline-flex items-center justify-center rounded-lg text-rose-400 hover:bg-rose-500/15 cursor-pointer"
                        aria-label={`Xóa ${r.name}`}
                      >
                        <Trash2 className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          <form
            onSubmit={handleCreateHoliday}
            className="rounded-2xl border border-white/10 bg-[#141923] p-4 sm:p-5 flex flex-wrap items-center gap-3"
          >
            <input
              type="date"
              value={newHoliday.date}
              onChange={(e) => setNewHoliday((p) => ({ ...p, date: e.target.value }))}
              className="w-full sm:w-auto h-10 px-3 rounded-xl bg-[#0B0D13] border border-white/15 text-xs text-white"
            />
            <input
              type="text"
              value={newHoliday.name}
              onChange={(e) => setNewHoliday((p) => ({ ...p, name: e.target.value }))}
              placeholder="Tên ngày lễ"
              className="w-full sm:w-auto sm:flex-1 sm:min-w-[200px] h-10 px-3 rounded-xl bg-[#0B0D13] border border-white/15 text-xs text-white"
            />
            <button
              type="submit"
              className="btn-ncc-primary w-full sm:w-auto h-10 px-5 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Calendar className="w-4 h-4" aria-hidden="true" />
              <span>Thêm ngày lễ</span>
            </button>
          </form>

          <div className="rounded-2xl border border-white/10 bg-[#141923] overflow-x-auto">
            <table className="w-full min-w-[440px] text-left text-xs">
              <thead className="bg-white/[0.04] text-[#8B9BB4] uppercase text-[11px]">
                <tr>
                  <th className="px-4 py-3">Ngày (YYYY-MM-DD)</th>
                  <th className="px-4 py-3">Tên ngày lễ</th>
                  <th className="px-4 py-3 text-right">Xóa</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {holidays.map((h) => (
                  <tr key={h.id}>
                    <td className="px-4 py-3 font-mono font-bold text-amber-300">{h.date}</td>
                    <td className="px-4 py-3 text-white font-semibold">{h.name}</td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => handleDeleteHoliday(h.id)}
                        className="w-9 h-9 inline-flex items-center justify-center rounded-lg text-rose-400 hover:bg-rose-500/15 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
