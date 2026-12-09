import React, { useState, useEffect, useCallback } from 'react';
import { api } from '../../api/axios';
import { useAuthStore } from '../../store/authStore';
import { toast } from '../../store/uiStore';
import { Skeleton } from '../../components/ui/Skeleton';
import { Popcorn, Plus, CheckCircle2, Clock, Package } from 'lucide-react';

export const AdminConcessionsPage: React.FC = () => {
  const { user } = useAuthStore();
  const isAdmin = user?.role === 'ADMIN';

  const [tab, setTab] = useState<'QUEUE' | 'CATALOG'>('QUEUE');
  const [queue, setQueue] = useState<any[]>([]);
  const [catalog, setCatalog] = useState<any[]>([]);
  const [theaters, setTheaters] = useState<Array<{ id: number; name: string }>>([]);
  const [selectedTheaterId, setSelectedTheaterId] = useState<number>(1);
  const [loading, setLoading] = useState(true);

  const [newItem, setNewItem] = useState({
    name: '',
    description: '',
    category: 'COMBO',
    price: 89000,
  });

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const [qRes, cRes] = await Promise.all([
        api.get<any, any[]>('/concessions/pickup-queue'),
        api.get<any, any>('/concessions/admin'),
      ]);
      setQueue(Array.isArray(qRes) ? qRes : []);
      setCatalog(Array.isArray(cRes?.items) ? cRes.items : []);
      const ths = Array.isArray(cRes?.theaters) ? cRes.theaters : [];
      setTheaters(ths);
      if (ths.length > 0 && !ths.some((t: any) => t.id === selectedTheaterId)) {
        setSelectedTheaterId(ths[0].id);
      }
    } catch (err: any) {
      toast.error('Không thể tải dữ liệu bắp nước', err.message);
    } finally {
      setLoading(false);
    }
  }, [selectedTheaterId]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const handleUpdatePickup = async (
    bookingCode: string,
    status: 'PREPARING' | 'PICKED_UP',
  ) => {
    try {
      await api.patch(`/concessions/orders/${bookingCode}/pickup-status`, { status });
      toast.success(
        status === 'PICKED_UP' ? 'Đã giao bắp nước cho khách' : 'Đang chuẩn bị combo',
        `Đơn #${bookingCode}`,
      );
      fetchData();
    } catch (err: any) {
      toast.error('Cập nhật trạng thái thất bại', err.message);
    }
  };

  const handleUpdateStock = async (itemId: number, stockQuantity: number, isAvailable: boolean) => {
    try {
      await api.put('/concessions/stock', {
        theaterId: selectedTheaterId,
        itemId,
        stockQuantity,
        isAvailable,
      });
      toast.success('Đã cập nhật tồn kho rạp');
      fetchData();
    } catch (err: any) {
      toast.error('Lỗi cập nhật tồn kho', err.message);
    }
  };

  const handleCreateItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newItem.name.trim()) return;
    try {
      await api.post('/concessions', newItem);
      toast.success('Đã thêm combo bắp nước mới');
      setNewItem({ name: '', description: '', category: 'COMBO', price: 89000 });
      fetchData();
    } catch (err: any) {
      toast.error('Không thể tạo sản phẩm', err.message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-300">
            <Popcorn className="w-4 h-4" aria-hidden="true" />
            <span>Quầy Bắp Nước &amp; Combo F&amp;B</span>
          </div>
          <h1 className="font-display text-2xl font-extrabold text-white mt-1">
            Giao nhận Bắp nước &amp; Tồn kho rạp
          </h1>
        </div>

        <div className="inline-flex p-1 rounded-2xl bg-white/[0.04] border border-white/10 max-w-full w-full sm:w-fit overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => setTab('QUEUE')}
            className={`shrink-0 whitespace-nowrap px-4 py-2 rounded-xl text-xs font-bold cursor-pointer ${
              tab === 'QUEUE' ? 'btn-ncc-primary text-white' : 'text-slate-300'
            }`}
          >
            Hàng đợi giao quầy ({queue.filter((q) => q.concessionPickupStatus !== 'PICKED_UP').length})
          </button>
          <button
            type="button"
            onClick={() => setTab('CATALOG')}
            className={`shrink-0 whitespace-nowrap px-4 py-2 rounded-xl text-xs font-bold cursor-pointer ${
              tab === 'CATALOG' ? 'btn-ncc-primary text-white' : 'text-slate-300'
            }`}
          >
            Danh mục &amp; Tồn kho ({catalog.length})
          </button>
        </div>
      </div>

      {loading ? (
        <Skeleton className="h-72 rounded-2xl" />
      ) : tab === 'QUEUE' ? (
        <div className="rounded-2xl border border-white/10 bg-[#141923] overflow-x-auto">
          <table className="w-full min-w-[660px] text-left text-xs">
            <thead className="bg-white/[0.04] text-[#8B9BB4] uppercase text-[11px]">
              <tr>
                <th className="px-4 py-3">Mã đơn</th>
                <th className="px-4 py-3">Khách / Suất chiếu</th>
                <th className="px-4 py-3">Combo đã đặt</th>
                <th className="px-4 py-3">Trạng thái</th>
                <th className="px-4 py-3 text-right">Thao tác quầy</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {queue.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-[#8B9BB4]">
                    Chưa có đơn hàng bắp nước nào cần giao.
                  </td>
                </tr>
              ) : (
                queue.map((ord) => (
                  <tr key={ord.bookingCode}>
                    <td className="px-4 py-3 font-mono font-bold text-white">
                      #{ord.bookingCode}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-bold text-white">{ord.customerName}</div>
                      <div className="text-[#8B9BB4]">
                        {ord.movieTitle} • {ord.theaterName}
                      </div>
                    </td>
                    <td className="px-4 py-3 space-y-0.5 text-amber-200">
                      {(ord.items || []).map((it: any, idx: number) => (
                        <div key={idx}>
                          {it.itemName} × <strong>{it.quantity}</strong>
                        </div>
                      ))}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`px-2.5 py-1 rounded-full text-[10px] font-bold ${
                          ord.concessionPickupStatus === 'PICKED_UP'
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : ord.concessionPickupStatus === 'PREPARING'
                              ? 'bg-sky-500/20 text-sky-300'
                              : 'bg-amber-500/20 text-amber-300'
                        }`}
                      >
                        {ord.concessionPickupStatus}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      {ord.concessionPickupStatus !== 'PICKED_UP' ? (
                        <div className="inline-flex gap-2">
                          {ord.concessionPickupStatus === 'PENDING' && (
                            <button
                              type="button"
                              onClick={() => handleUpdatePickup(ord.bookingCode, 'PREPARING')}
                              className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[36px] rounded-lg bg-sky-500/20 hover:bg-sky-500/30 text-sky-300 font-bold whitespace-nowrap cursor-pointer"
                            >
                              <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Chuẩn bị</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleUpdatePickup(ord.bookingCode, 'PICKED_UP')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[36px] rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 font-bold whitespace-nowrap cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Đã giao</span>
                          </button>
                        </div>
                      ) : (
                        <span className="text-[#8B9BB4]">Hoàn tất</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="space-y-6">
          {isAdmin && (
            <form
              onSubmit={handleCreateItem}
              className="rounded-2xl border border-white/10 bg-[#141923] p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3"
            >
              <input
                type="text"
                placeholder="Tên Combo / Bắp / Nước"
                value={newItem.name}
                onChange={(e) => setNewItem((p) => ({ ...p, name: e.target.value }))}
                className="h-10 px-3 rounded-xl bg-[#0B0D13] border border-white/15 text-xs text-white"
              />
              <input
                type="text"
                placeholder="Mô tả chi tiết"
                value={newItem.description}
                onChange={(e) => setNewItem((p) => ({ ...p, description: e.target.value }))}
                className="lg:col-span-2 h-10 px-3 rounded-xl bg-[#0B0D13] border border-white/15 text-xs text-white"
              />
              <input
                type="number"
                value={newItem.price}
                onChange={(e) => setNewItem((p) => ({ ...p, price: Number(e.target.value) }))}
                placeholder="Giá bán (VNĐ)"
                className="h-10 px-3 rounded-xl bg-[#0B0D13] border border-white/15 font-mono text-xs text-white"
              />
              <button
                type="submit"
                className="btn-ncc-primary h-10 px-4 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                <span>Thêm món mới</span>
              </button>
            </form>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3">
            <div className="flex items-center gap-2">
              <Package className="w-4 h-4 text-sky-400 shrink-0" aria-hidden="true" />
              <span className="text-xs font-bold text-[#8B9BB4]">Xem &amp; chỉnh tồn kho tại rạp:</span>
            </div>
            <select
              value={selectedTheaterId}
              onChange={(e) => setSelectedTheaterId(Number(e.target.value))}
              className="w-full sm:w-auto max-w-full h-9 px-3 rounded-xl bg-[#141923] border border-white/15 text-xs text-white"
            >
              {theaters.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>

          <div className="rounded-2xl border border-white/10 bg-[#141923] overflow-x-auto">
            <table className="w-full min-w-[660px] text-left text-xs">
              <thead className="bg-white/[0.04] text-[#8B9BB4] uppercase text-[11px]">
                <tr>
                  <th className="px-4 py-3">Sản phẩm</th>
                  <th className="px-4 py-3">Nhóm</th>
                  <th className="px-4 py-3 text-right">Giá bán</th>
                  <th className="px-4 py-3 text-center">Tồn kho tại rạp</th>
                  <th className="px-4 py-3 text-right">Cập nhật nhanh</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {catalog.map((item) => {
                  const stockRow = (item.stocks || []).find(
                    (s: any) => s.theaterId === selectedTheaterId,
                  );
                  const qty = stockRow ? stockRow.stockQuantity : 100;
                  const avail = stockRow ? stockRow.isAvailable : true;

                  return (
                    <tr key={item.id}>
                      <td className="px-4 py-3">
                        <div className="font-bold text-white">{item.name}</div>
                        <div className="text-[11px] text-[#8B9BB4]">{item.description}</div>
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-300">{item.category}</td>
                      <td className="px-4 py-3 text-right font-mono font-bold text-amber-300">
                        {Number(item.price).toLocaleString('vi-VN')}đ
                      </td>
                      <td className="px-4 py-3 text-center font-mono font-bold text-white">
                        {qty} ({avail ? 'Còn bán' : 'Tạm ngưng'})
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex gap-2">
                          <button
                            type="button"
                            onClick={() => handleUpdateStock(item.id, qty + 20, true)}
                            className="min-h-[36px] px-3 py-1.5 rounded-lg bg-emerald-500/20 text-emerald-300 font-bold whitespace-nowrap cursor-pointer"
                          >
                            +20 phần
                          </button>
                          <button
                            type="button"
                            onClick={() => handleUpdateStock(item.id, qty, !avail)}
                            className="min-h-[36px] px-3 py-1.5 rounded-lg bg-white/10 text-slate-200 font-bold whitespace-nowrap cursor-pointer"
                          >
                            {avail ? 'Tạm hết' : 'Mở bán'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
