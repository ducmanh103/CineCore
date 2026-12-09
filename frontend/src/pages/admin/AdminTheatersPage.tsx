import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Building2,
  DoorOpen,
  Edit3,
  Grid3X3,
  MapPin,
  Phone,
  Plus,
  Save,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { api } from '../../api/axios';
import { Room, SeatType, Theater } from '../../types';
import { useAuthStore } from '../../store/authStore';
import { useUiStore, toast } from '../../store/uiStore';
import { Skeleton } from '../../components/ui/Skeleton';

type PaintTool =
  | 'STANDARD'
  | 'VIP'
  | 'COUPLE'
  | 'MAINTENANCE'
  | 'DISABLED'
  | 'TOGGLE_AISLE';

interface DesignerSeat {
  id?: number;
  seatRow: string;
  seatNumber: number;
  seatType: SeatType;
  status: 'ACTIVE' | 'MAINTENANCE' | 'DISABLED';
  isAisleAfter: boolean;
  coupleGroupId?: string | null;
}

export const AdminTheatersPage: React.FC = () => {
  const { user } = useAuthStore();
  const { confirm } = useUiStore();
  const isAdmin = user?.role === 'ADMIN';

  const [theaters, setTheaters] = useState<Theater[]>([]);
  const [selectedTheaterId, setSelectedTheaterId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);

  // Theater modal
  const [showTheaterModal, setShowTheaterModal] = useState(false);
  const [editingTheater, setEditingTheater] = useState<Theater | null>(null);
  const [theaterForm, setTheaterForm] = useState({
    name: '',
    address: '',
    city: 'TP. Hồ Chí Minh',
    phone: '',
    openTime: '08:00',
    closeTime: '23:30',
    isActive: true,
  });
  const [savingTheater, setSavingTheater] = useState(false);

  // Room modal
  const [showRoomModal, setShowRoomModal] = useState(false);
  const [roomForm, setRoomForm] = useState({
    name: '',
    screenType: '2D Digital',
    rowsCount: 6,
    colsCount: 10,
    cleaningBufferMinutes: 20,
    coupleLastRow: false,
  });
  const [savingRoom, setSavingRoom] = useState(false);

  // Visual Seat Map Designer state
  const [designerRoom, setDesignerRoom] = useState<Room | null>(null);
  const [designerSeats, setDesignerSeats] = useState<DesignerSeat[]>([]);
  const [lockedSeatIds, setLockedSeatIds] = useState<number[]>([]);
  const [designerLoading, setDesignerLoading] = useState(false);
  const [savingSeatMap, setSavingSeatMap] = useState(false);
  const [activeTool, setActiveTool] = useState<PaintTool>('VIP');

  const fetchTheaters = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get<any, Theater[]>('/theaters?includeInactive=true');
      let rows: Theater[] = Array.isArray(res) ? res : [];
      if (user?.role === 'THEATER_MANAGER' && user.theaterId) {
        rows = rows.filter((t) => t.id === user.theaterId);
      }
      setTheaters(rows);
      setSelectedTheaterId((prev) => {
        if (prev && rows.some((r) => r.id === prev)) return prev;
        return rows[0]?.id ?? null;
      });
    } catch (err: any) {
      toast.error('Không thể tải danh sách cụm rạp', err.message);
    } finally {
      setLoading(false);
    }
  }, [user?.role, user?.theaterId]);

  useEffect(() => {
    fetchTheaters();
  }, [fetchTheaters]);

  const selectedTheater = useMemo(
    () => theaters.find((t) => t.id === selectedTheaterId) || null,
    [theaters, selectedTheaterId],
  );

  const openCreateTheater = () => {
    setEditingTheater(null);
    setTheaterForm({
      name: '',
      address: '',
      city: 'TP. Hồ Chí Minh',
      phone: '',
      openTime: '08:00',
      closeTime: '23:30',
      isActive: true,
    });
    setShowTheaterModal(true);
  };

  const openEditTheater = (th: Theater) => {
    setEditingTheater(th);
    setTheaterForm({
      name: th.name,
      address: th.address,
      city: th.city,
      phone: th.phone || '',
      openTime: th.openTime || '08:00',
      closeTime: th.closeTime || '23:30',
      isActive: th.isActive !== false,
    });
    setShowTheaterModal(true);
  };

  const handleSaveTheater = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingTheater(true);
    try {
      if (editingTheater) {
        await api.patch(`/theaters/${editingTheater.id}`, theaterForm);
        toast.success('Đã cập nhật thông tin cụm rạp');
      } else {
        const created = await api.post<any, Theater>('/theaters', theaterForm);
        toast.success('Đã tạo cụm rạp mới');
        if (created?.id) setSelectedTheaterId(created.id);
      }
      setShowTheaterModal(false);
      fetchTheaters();
    } catch (err: any) {
      toast.error('Lỗi lưu cụm rạp', err.message);
    } finally {
      setSavingTheater(false);
    }
  };

  const handleDeleteTheater = async (th: Theater) => {
    const ok = await confirm({
      title: 'Xóa hoặc tạm ngưng cụm rạp?',
      message: `Nếu "${th.name}" đã có lịch chiếu, hệ thống sẽ chuyển rạp sang trạng thái tạm ngưng để bảo toàn dữ liệu vé.`,
      confirmText: 'Xác nhận',
      cancelText: 'Hủy',
      variant: 'danger',
    });
    if (!ok) return;
    try {
      const res = await api.delete<any, { message?: string }>(`/theaters/${th.id}`);
      toast.success(res?.message || 'Đã xử lý cụm rạp');
      fetchTheaters();
    } catch (err: any) {
      toast.error('Không thể xóa cụm rạp', err.message);
    }
  };

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTheater) return;
    setSavingRoom(true);
    try {
      await api.post(`/theaters/${selectedTheater.id}/rooms`, roomForm);
      toast.success(
        `Đã tạo phòng "${roomForm.name}" (${roomForm.rowsCount * roomForm.colsCount} ghế)`,
      );
      setShowRoomModal(false);
      setRoomForm({
        name: '',
        screenType: '2D Digital',
        rowsCount: 6,
        colsCount: 10,
        cleaningBufferMinutes: 20,
        coupleLastRow: false,
      });
      fetchTheaters();
    } catch (err: any) {
      toast.error('Lỗi tạo phòng chiếu', err.message);
    } finally {
      setSavingRoom(false);
    }
  };

  const handleUpdateRoomStatus = async (
    room: Room,
    status: 'ACTIVE' | 'MAINTENANCE' | 'INACTIVE',
  ) => {
    try {
      await api.patch(`/theaters/rooms/${room.id}`, { status });
      toast.success(`Đã chuyển ${room.name} sang ${status}`);
      fetchTheaters();
    } catch (err: any) {
      toast.error('Không thể cập nhật phòng chiếu', err.message);
    }
  };

  const openSeatDesigner = async (room: Room) => {
    setDesignerRoom(room);
    setDesignerLoading(true);
    try {
      const res = await api.get<
        any,
        { room: Room; seats: any[]; lockedSeatIds?: number[] }
      >(`/theaters/rooms/${room.id}/seat-map`);
      setDesignerRoom(res.room);
      setDesignerSeats(
        (res.seats || []).map((s: any) => ({
          id: s.id,
          seatRow: s.seatRow,
          seatNumber: s.seatNumber,
          seatType: s.seatType,
          status: s.status || 'ACTIVE',
          isAisleAfter: Boolean(s.isAisleAfter),
          coupleGroupId: s.coupleGroupId ?? null,
        })),
      );
      setLockedSeatIds(res.lockedSeatIds || []);
    } catch (err: any) {
      toast.error('Không thể tải sơ đồ ghế phòng chiếu', err.message);
      setDesignerRoom(null);
    } finally {
      setDesignerLoading(false);
    }
  };

  const applyToolToSeat = (seat: DesignerSeat) => {
    const isLocked = seat.id !== undefined && lockedSeatIds.includes(seat.id);
    if (activeTool === 'DISABLED' && isLocked) {
      toast.warning(
        `Ghế ${seat.seatRow}${seat.seatNumber} đã có lịch sử vé`,
        'Chỉ có thể chuyển sang MAINTENANCE, không thể ẩn DISABLED.',
      );
      return;
    }

    setDesignerSeats((prev) =>
      prev.map((s) => {
        if (s.seatRow !== seat.seatRow || s.seatNumber !== seat.seatNumber) return s;
        if (activeTool === 'TOGGLE_AISLE') {
          return { ...s, isAisleAfter: !s.isAisleAfter };
        }
        if (activeTool === 'MAINTENANCE' || activeTool === 'DISABLED') {
          return { ...s, status: activeTool };
        }
        return {
          ...s,
          seatType: activeTool,
          status: 'ACTIVE',
          coupleGroupId:
            activeTool === 'COUPLE'
              ? s.coupleGroupId || `${s.seatRow}-${s.seatNumber}`
              : null,
        };
      }),
    );
  };

  const handleSaveSeatMap = async () => {
    if (!designerRoom) return;
    setSavingSeatMap(true);
    try {
      await api.put(`/theaters/rooms/${designerRoom.id}/seat-map`, {
        rowsCount: designerRoom.rowsCount,
        colsCount: designerRoom.colsCount,
        seats: designerSeats,
      });
      toast.success('Đã lưu thiết kế sơ đồ ghế thành công');
      setDesignerRoom(null);
      fetchTheaters();
    } catch (err: any) {
      toast.error('Không thể lưu sơ đồ ghế', err.message);
    } finally {
      setSavingSeatMap(false);
    }
  };

  const groupedDesignerRows = useMemo(() => {
    const map = new Map<string, DesignerSeat[]>();
    for (const s of designerSeats) {
      const list = map.get(s.seatRow) || [];
      list.push(s);
      map.set(s.seatRow, list);
    }
    return Array.from(map.entries()).map(([row, seats]) => ({
      row,
      seats: [...seats].sort((a, b) => a.seatNumber - b.seatNumber),
    }));
  }, [designerSeats]);

  const designerStats = useMemo(() => {
    let active = 0;
    let vip = 0;
    let couple = 0;
    let maintenance = 0;
    let disabled = 0;
    for (const s of designerSeats) {
      if (s.status === 'DISABLED') disabled++;
      else if (s.status === 'MAINTENANCE') maintenance++;
      else {
        active++;
        if (s.seatType === 'VIP') vip++;
        if (s.seatType === 'COUPLE') couple++;
      }
    }
    return { active, vip, couple, maintenance, disabled };
  }, [designerSeats]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-black text-slate-50 tracking-tight">
            Quản Lý Cụm Rạp & Thiết Kế Sơ Đồ Ghế
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-1">
            Điều hành phòng chiếu, thời gian dọn phòng, lối đi và bảo trì ghế theo cụm rạp
          </p>
        </div>

        {isAdmin && (
          <button
            type="button"
            onClick={openCreateTheater}
            className="px-4 py-2.5 rounded-2xl bg-brand-gradient text-white text-xs font-bold shadow-luminous hover:opacity-95 transition-opacity flex items-center gap-1.5 w-fit cursor-pointer"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Thêm Cụm Rạp</span>
          </button>
        )}
      </div>

      {loading ? (
        <Skeleton className="h-96 rounded-3xl" />
      ) : theaters.length === 0 ? (
        <div className="cinema-card rounded-3xl p-10 text-center text-slate-400 text-sm">
          Chưa có cụm rạp nào thuộc phạm vi phụ trách của bạn.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Theater list */}
          <div className="lg:col-span-4 space-y-3">
            {theaters.map((th) => {
              const selected = th.id === selectedTheaterId;
              return (
                <div
                  key={th.id}
                  onClick={() => setSelectedTheaterId(th.id)}
                  className={`cinema-card rounded-2xl p-4 cursor-pointer transition-all border ${
                    selected
                      ? 'border-rose-500/60 bg-rose-500/10 shadow-luminous'
                      : 'border-white/10 hover:border-white/25'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-white/[0.08] flex items-center justify-center shrink-0">
                        <Building2 className="w-4 h-4 text-rose-400" />
                      </div>
                      <div className="min-w-0">
                        <h3 className="font-display font-bold text-sm text-slate-50 truncate">
                          {th.name}
                        </h3>
                        <p className="text-[11px] text-indigo-300 font-semibold">{th.city}</p>
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                        th.isActive !== false
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30'
                          : 'bg-slate-500/15 text-slate-400 border-slate-500/30'
                      }`}
                    >
                      {th.isActive !== false ? 'Hoạt động' : 'Tạm ngưng'}
                    </span>
                  </div>

                  <p className="text-[11px] text-slate-400 mt-2.5 flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 shrink-0 text-slate-500" />
                    <span className="truncate">{th.address}</span>
                  </p>
                  <div className="flex items-center justify-between mt-3 pt-2.5 border-t border-white/[0.08] text-[11px] text-slate-400">
                    <span>
                      {(th.rooms || []).length} phòng chiếu • {th.openTime || '08:00'}–{th.closeTime || '23:30'}
                    </span>
                    <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => openEditTheater(th)}
                        title="Sửa thông tin rạp"
                        className="w-9 h-9 flex items-center justify-center rounded-lg hover:bg-white/10 text-slate-300 hover:text-white cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => handleDeleteTheater(th)}
                          title="Xóa / tạm ngưng rạp"
                          className="w-9 h-9 flex items-center justify-center rounded-lg hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Selected theater rooms */}
          <div className="lg:col-span-8">
            {selectedTheater && (
              <div className="cinema-card rounded-3xl p-5 sm:p-6 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/10 pb-4">
                  <div>
                    <h2 className="font-display font-extrabold text-xl text-slate-50">
                      {selectedTheater.name}
                    </h2>
                    <p className="text-xs text-slate-400 mt-1 flex flex-wrap items-center gap-3">
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="w-3.5 h-3.5" /> {selectedTheater.address}, {selectedTheater.city}
                      </span>
                      {selectedTheater.phone && (
                        <span className="inline-flex items-center gap-1 font-mono">
                          <Phone className="w-3.5 h-3.5" /> {selectedTheater.phone}
                        </span>
                      )}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowRoomModal(true)}
                    className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-bold text-slate-100 flex items-center gap-1.5 w-fit cursor-pointer"
                  >
                    <Plus className="w-4 h-4 text-rose-400" />
                    <span>Thêm Phòng Chiếu</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {(selectedTheater.rooms || []).map((room) => (
                    <div
                      key={room.id}
                      className="rounded-2xl bg-[#0D1322] border border-white/10 p-4 flex flex-col justify-between gap-4"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <DoorOpen className="w-4 h-4 text-indigo-400" />
                            <h3 className="font-display font-bold text-sm text-slate-50">
                              {room.name}
                            </h3>
                          </div>
                          <select
                            value={room.status || 'ACTIVE'}
                            onChange={(e) =>
                              handleUpdateRoomStatus(
                                room,
                                e.target.value as 'ACTIVE' | 'MAINTENANCE' | 'INACTIVE',
                              )
                            }
                            aria-label={`Trạng thái ${room.name}`}
                            className="px-2 py-1 rounded-lg bg-white/[0.06] border border-white/10 text-[10px] font-bold text-slate-200 cursor-pointer"
                          >
                            <option value="ACTIVE" className="bg-[#0D1322]">ACTIVE</option>
                            <option value="MAINTENANCE" className="bg-[#0D1322]">MAINTENANCE</option>
                            <option value="INACTIVE" className="bg-[#0D1322]">INACTIVE</option>
                          </select>
                        </div>

                        <div className="mt-2.5 flex flex-wrap gap-2 text-[11px] text-slate-400">
                          <span className="px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-300 font-semibold">
                            {room.screenType}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-white/[0.06] font-mono text-slate-200">
                            {room.totalSeats} ghế
                          </span>
                          <span className="px-2 py-0.5 rounded bg-white/[0.06] font-mono text-amber-300">
                            Dọn rạp: {room.cleaningBufferMinutes ?? 20}p
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => openSeatDesigner(room)}
                        className="w-full py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-rose-200 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <Grid3X3 className="w-4 h-4" />
                        <span>Thiết Kế Sơ Đồ Ghế</span>
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Theater Modal */}
      {showTheaterModal && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4"
          onClick={() => setShowTheaterModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="animate-scale-in action-panel rounded-[24px] sm:rounded-[28px] w-full max-w-md max-h-[90dvh] overflow-y-auto p-5 sm:p-6 space-y-4"
          >
            <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-3">
              <h2 className="font-display font-extrabold text-lg text-slate-50">
                {editingTheater ? 'Cập Nhật Cụm Rạp' : 'Thêm Cụm Rạp Mới'}
              </h2>
              <button
                type="button"
                onClick={() => setShowTheaterModal(false)}
                className="w-9 h-9 shrink-0 flex items-center justify-center rounded-xl text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveTheater} className="space-y-3 text-xs">
              <div>
                <label className="block font-bold text-slate-200 mb-1">Tên cụm rạp</label>
                <input
                  required
                  value={theaterForm.name}
                  onChange={(e) => setTheaterForm({ ...theaterForm, name: e.target.value })}
                  placeholder="CineCore Thủ Đức"
                  className="w-full px-3.5 py-2.5 rounded-xl cinema-input"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-200 mb-1">Địa chỉ</label>
                <input
                  required
                  value={theaterForm.address}
                  onChange={(e) => setTheaterForm({ ...theaterForm, address: e.target.value })}
                  placeholder="216 Võ Văn Ngân, Thủ Đức"
                  className="w-full px-3.5 py-2.5 rounded-xl cinema-input"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-200 mb-1">Thành phố</label>
                  <input
                    required
                    value={theaterForm.city}
                    onChange={(e) => setTheaterForm({ ...theaterForm, city: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl cinema-input"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-200 mb-1">Số điện thoại</label>
                  <input
                    value={theaterForm.phone}
                    onChange={(e) => setTheaterForm({ ...theaterForm, phone: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl cinema-input font-mono"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-200 mb-1">Giờ mở cửa</label>
                  <input
                    value={theaterForm.openTime}
                    onChange={(e) => setTheaterForm({ ...theaterForm, openTime: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl cinema-input font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-200 mb-1">Giờ đóng cửa</label>
                  <input
                    value={theaterForm.closeTime}
                    onChange={(e) => setTheaterForm({ ...theaterForm, closeTime: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl cinema-input font-mono"
                  />
                </div>
              </div>
              <label className="flex items-center gap-2 text-slate-200 font-semibold pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={theaterForm.isActive}
                  onChange={(e) => setTheaterForm({ ...theaterForm, isActive: e.target.checked })}
                />
                <span>Cụm rạp đang hoạt động nhận lịch chiếu</span>
              </label>
              <div className="flex justify-end gap-2 pt-3 border-t border-white/10">
                <button
                  type="button"
                  onClick={() => setShowTheaterModal(false)}
                  className="px-4 py-2 rounded-xl bg-white/[0.06] text-slate-200 font-bold cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={savingTheater}
                  className="px-5 py-2 rounded-xl bg-brand-gradient text-white font-bold shadow-luminous cursor-pointer"
                >
                  {savingTheater ? 'Đang lưu...' : 'Lưu Cụm Rạp'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Room Modal */}
      {showRoomModal && selectedTheater && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4"
          onClick={() => setShowRoomModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="animate-scale-in action-panel rounded-[24px] sm:rounded-[28px] w-full max-w-md max-h-[90dvh] overflow-y-auto p-5 sm:p-6 space-y-4"
          >
            <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-3">
              <h2 className="font-display font-extrabold text-lg text-slate-50">
                Thêm Phòng Chiếu — {selectedTheater.name}
              </h2>
              <button
                type="button"
                onClick={() => setShowRoomModal(false)}
                className="w-9 h-9 shrink-0 flex items-center justify-center rounded-xl text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreateRoom} className="space-y-3 text-xs">
              <div>
                <label className="block font-bold text-slate-200 mb-1">Tên phòng chiếu</label>
                <input
                  required
                  value={roomForm.name}
                  onChange={(e) => setRoomForm({ ...roomForm, name: e.target.value })}
                  placeholder="Phòng 4 (IMAX Laser)"
                  className="w-full px-3.5 py-2.5 rounded-xl cinema-input"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-200 mb-1">Định dạng màn hình</label>
                  <select
                    value={roomForm.screenType}
                    onChange={(e) => setRoomForm({ ...roomForm, screenType: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl cinema-input"
                  >
                    <option value="2D Digital" className="bg-[#0E1320]">2D Digital</option>
                    <option value="3D Digital" className="bg-[#0E1320]">3D Digital</option>
                    <option value="IMAX Laser 4K" className="bg-[#0E1320]">IMAX Laser 4K</option>
                    <option value="4DX Laser" className="bg-[#0E1320]">4DX Laser</option>
                    <option value="Gold Class 3D" className="bg-[#0E1320]">Gold Class 3D</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-200 mb-1">Phút dọn vệ sinh</label>
                  <input
                    type="number"
                    min={0}
                    max={90}
                    value={roomForm.cleaningBufferMinutes}
                    onChange={(e) =>
                      setRoomForm({ ...roomForm, cleaningBufferMinutes: Number(e.target.value) })
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl cinema-input font-mono"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-200 mb-1">Số hàng ghế (1–20)</label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={roomForm.rowsCount}
                    onChange={(e) =>
                      setRoomForm({ ...roomForm, rowsCount: Number(e.target.value) })
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl cinema-input font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-200 mb-1">Số cột ghế (4–24)</label>
                  <input
                    type="number"
                    min={4}
                    max={24}
                    value={roomForm.colsCount}
                    onChange={(e) =>
                      setRoomForm({ ...roomForm, colsCount: Number(e.target.value) })
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl cinema-input font-mono"
                  />
                </div>
              </div>
              <label className="flex items-center gap-2 text-slate-200 font-semibold pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={roomForm.coupleLastRow}
                  onChange={(e) =>
                    setRoomForm({ ...roomForm, coupleLastRow: e.target.checked })
                  }
                />
                <span>Tự động cấu hình hàng cuối thành Ghế Đôi (Sweetbox)</span>
              </label>
              <div className="flex justify-end gap-2 pt-3 border-t border-white/10">
                <button
                  type="button"
                  onClick={() => setShowRoomModal(false)}
                  className="px-4 py-2 rounded-xl bg-white/[0.06] text-slate-200 font-bold cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={savingRoom}
                  className="px-5 py-2 rounded-xl bg-brand-gradient text-white font-bold shadow-luminous cursor-pointer"
                >
                  {savingRoom ? 'Đang khởi tạo...' : `Tạo ${roomForm.rowsCount * roomForm.colsCount} Ghế`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Visual Seat Map Designer Modal */}
      {designerRoom && (
        <div
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-4"
          onClick={() => setDesignerRoom(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="animate-scale-in action-panel rounded-[24px] sm:rounded-[28px] w-full max-w-4xl max-h-[92dvh] overflow-y-auto p-4 sm:p-6 space-y-5"
          >
            <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-3.5">
              <div className="min-w-0">
                <h2 className="font-display font-extrabold text-base sm:text-lg text-slate-50 flex items-center gap-2">
                  <Wrench className="w-5 h-5 text-rose-400 shrink-0" />
                  <span className="truncate">Thiết Kế Sơ Đồ Ghế — {designerRoom.name}</span>
                </h2>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Chọn công cụ bên dưới rồi nhấp vào từng ô ghế để cập nhật loại ghế, bảo trì hoặc lối đi
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDesignerRoom(null)}
                className="w-9 h-9 shrink-0 flex items-center justify-center rounded-xl text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {designerLoading ? (
              <Skeleton className="h-72 rounded-2xl" />
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2 bg-[#0B0F1A] p-3 rounded-2xl border border-white/10">
                  {(
                    [
                      { id: 'STANDARD', label: 'Ghế Thường', cls: 'bg-slate-700 text-slate-100' },
                      { id: 'VIP', label: 'Ghế VIP', cls: 'bg-amber-500/25 text-amber-200 border-amber-400/50' },
                      { id: 'COUPLE', label: 'Ghế Đôi', cls: 'bg-pink-500/25 text-pink-200 border-pink-400/50' },
                      { id: 'MAINTENANCE', label: 'Bảo Trì (Hỏng)', cls: 'bg-orange-500/25 text-orange-200 border-orange-400/50' },
                      { id: 'DISABLED', label: 'Lối Đi / Ẩn Ghế', cls: 'bg-slate-900 text-slate-400 border-dashed border-slate-600' },
                      { id: 'TOGGLE_AISLE', label: 'Vạch Lối Đi Sau Ghế', cls: 'bg-indigo-500/25 text-indigo-200 border-indigo-400/50' },
                    ] as Array<{ id: PaintTool; label: string; cls: string }>
                  ).map((tool) => (
                    <button
                      key={tool.id}
                      type="button"
                      onClick={() => setActiveTool(tool.id)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${tool.cls} ${
                        activeTool === tool.id
                          ? 'ring-2 ring-rose-400 scale-[1.03]'
                          : 'opacity-75 hover:opacity-100'
                      }`}
                    >
                      {tool.label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap gap-3 text-[11px] font-semibold text-slate-300">
                  <span className="px-2.5 py-1 rounded-lg bg-white/5">Khả dụng: <strong className="text-emerald-300">{designerStats.active}</strong></span>
                  <span className="px-2.5 py-1 rounded-lg bg-amber-500/10 text-amber-300">VIP: <strong>{designerStats.vip}</strong></span>
                  <span className="px-2.5 py-1 rounded-lg bg-pink-500/10 text-pink-300">Couple: <strong>{designerStats.couple}</strong></span>
                  <span className="px-2.5 py-1 rounded-lg bg-orange-500/10 text-orange-300">Bảo trì: <strong>{designerStats.maintenance}</strong></span>
                  <span className="px-2.5 py-1 rounded-lg bg-slate-800 text-slate-400">Lối đi ẩn: <strong>{designerStats.disabled}</strong></span>
                </div>

                <p className="sm:hidden text-[11px] text-slate-400 text-center">
                  Kéo ngang bên dưới để xem và chỉnh sửa toàn bộ sơ đồ ghế →
                </p>

                <div className="bg-[#080B13] border border-white/10 rounded-2xl p-3 sm:p-5 overflow-x-auto">
                  <div className="w-3/4 mx-auto mb-6 text-center">
                    <div className="h-2 rounded-full bg-gradient-to-r from-transparent via-indigo-400/70 to-transparent" />
                    <span className="text-[10px] tracking-[0.3em] uppercase text-slate-500 font-bold">
                      Màn Hình Chiếu
                    </span>
                  </div>

                  <div className="space-y-2 min-w-max mx-auto flex flex-col items-center">
                    {groupedDesignerRows.map(({ row, seats }) => (
                      <div key={row} className="flex items-center gap-1.5">
                        <span className="w-6 shrink-0 sticky left-0 z-10 bg-[#080B13]/95 py-1 rounded text-center font-mono text-xs font-bold text-slate-400">
                          {row}
                        </span>
                        {seats.map((seat) => {
                          const isLocked = seat.id !== undefined && lockedSeatIds.includes(seat.id);
                          let cellCls =
                            'bg-slate-700/80 text-slate-100 border-slate-500/50 hover:border-white';
                          if (seat.status === 'DISABLED') {
                            cellCls =
                              'bg-transparent text-slate-600 border-dashed border-slate-700 hover:border-slate-500';
                          } else if (seat.status === 'MAINTENANCE') {
                            cellCls =
                              'bg-orange-500/30 text-orange-200 border-orange-400/60';
                          } else if (seat.seatType === 'VIP') {
                            cellCls = 'bg-amber-500/30 text-amber-100 border-amber-400/70';
                          } else if (seat.seatType === 'COUPLE') {
                            cellCls = 'bg-pink-500/30 text-pink-100 border-pink-400/70';
                          }

                          return (
                            <React.Fragment key={`${seat.seatRow}-${seat.seatNumber}`}>
                              <button
                                type="button"
                                onClick={() => applyToolToSeat(seat)}
                                title={`Ghế ${seat.seatRow}${seat.seatNumber} (${seat.seatType} - ${seat.status})${isLocked ? ' [Đã có vé]' : ''}`}
                                className={`w-9 h-9 sm:w-8 sm:h-8 shrink-0 rounded-lg border text-[10px] font-mono font-bold transition-transform hover:scale-105 cursor-pointer ${cellCls} ${
                                  isLocked ? 'ring-1 ring-emerald-400/50' : ''
                                }`}
                              >
                                {seat.status === 'DISABLED' ? '—' : `${seat.seatRow}${seat.seatNumber}`}
                              </button>
                              {seat.isAisleAfter && (
                                <div className="w-4 h-8 shrink-0 flex items-center justify-center">
                                  <div className="w-0.5 h-5 bg-indigo-500/40 rounded-full" />
                                </div>
                              )}
                            </React.Fragment>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                </div>

                <div className="flex justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setDesignerRoom(null)}
                    className="px-4 py-2.5 rounded-xl bg-white/[0.06] text-slate-200 text-xs font-bold cursor-pointer"
                  >
                    Đóng
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveSeatMap}
                    disabled={savingSeatMap}
                    className="px-5 py-2.5 rounded-xl bg-brand-gradient text-white text-xs font-bold shadow-luminous flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Save className="w-4 h-4" />
                    <span>{savingSeatMap ? 'Đang lưu sơ đồ...' : 'Lưu Sơ Đồ Ghế'}</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
