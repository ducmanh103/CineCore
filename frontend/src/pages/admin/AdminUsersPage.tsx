import React, { useState, useEffect, useMemo } from 'react';
import { api } from '../../api/axios';
import { Theater } from '../../types';
import { Skeleton } from '../../components/ui/Skeleton';
import { useUiStore, toast } from '../../store/uiStore';
import { Lock, Unlock, Search, UserCog, X } from 'lucide-react';

export const AdminUsersPage: React.FC = () => {
  const [users, setUsers] = useState<any[]>([]);
  const [theaters, setTheaters] = useState<Theater[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<string>('ALL');

  const [assignTarget, setAssignTarget] = useState<any | null>(null);
  const [assignRole, setAssignRole] = useState<string>('STAFF');
  const [assignTheaterId, setAssignTheaterId] = useState<string>('');
  const [savingAssign, setSavingAssign] = useState(false);

  const { confirm } = useUiStore();

  const fetchUsers = () => {
    setLoading(true);
    api
      .get<any, any[]>('/admin/users')
      .then((res) => setUsers(Array.isArray(res) ? res : []))
      .catch((err) => toast.error('Không thể tải danh sách tài khoản', err.message))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchUsers();
    api
      .get<any, Theater[]>('/theaters?includeInactive=true')
      .then((res) => setTheaters(Array.isArray(res) ? res : []))
      .catch(() => {});
  }, []);

  const filteredUsers = useMemo(() => {
    return users.filter((u) => {
      if (roleFilter !== 'ALL' && u.role !== roleFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          u.username?.toLowerCase().includes(q) ||
          u.fullName?.toLowerCase().includes(q) ||
          u.email?.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [users, roleFilter, search]);

  const handleToggleStatus = async (user: any) => {
    const isLocking = user.status === 'ACTIVE';
    const newStatus = isLocking ? 'LOCKED' : 'ACTIVE';

    const ok = await confirm({
      title: isLocking ? `Khóa tài khoản ${user.username}?` : `Mở khóa tài khoản ${user.username}?`,
      message: isLocking
        ? `Tài khoản "${user.fullName}" sẽ tạm ngừng quyền đăng nhập và giao dịch đặt vé trên hệ thống.`
        : `Khôi phục quyền đăng nhập và đặt vé bình thường cho tài khoản "${user.fullName}"?`,
      confirmText: isLocking ? 'Khóa tài khoản' : 'Mở khóa',
      cancelText: 'Hủy bỏ',
      variant: isLocking ? 'danger' : 'primary',
    });

    if (!ok) return;

    try {
      await api.patch(`/admin/users/${user.id}/status`, { status: newStatus });
      toast.success(
        isLocking ? 'Đã khóa tài khoản thành viên' : 'Đã mở khóa tài khoản',
        user.fullName || user.username,
      );
      fetchUsers();
    } catch (err: any) {
      toast.error('Cập nhật trạng thái thất bại', err.message);
    }
  };

  const openAssignModal = (user: any) => {
    setAssignTarget(user);
    setAssignRole(user.role || 'CUSTOMER');
    setAssignTheaterId(user.theaterId ? String(user.theaterId) : (theaters[0]?.id ? String(theaters[0].id) : ''));
  };

  const handleSaveAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignTarget) return;
    const needsTheater = assignRole === 'THEATER_MANAGER' || assignRole === 'STAFF';
    if (needsTheater && !assignTheaterId) {
      toast.warning('Vui lòng chọn cụm rạp phụ trách');
      return;
    }
    setSavingAssign(true);
    try {
      await api.patch(`/admin/users/${assignTarget.id}/assignment`, {
        role: assignRole,
        theaterId: needsTheater ? Number(assignTheaterId) : null,
      });
      toast.success(`Đã phân quyền ${assignTarget.username} (${assignRole})`);
      setAssignTarget(null);
      fetchUsers();
    } catch (err: any) {
      toast.error('Không thể cập nhật phân quyền', err.message);
    } finally {
      setSavingAssign(false);
    }
  };

  const roleLabels: Record<string, string> = {
    ALL: `Tất cả (${users.length})`,
    ADMIN: 'Ban quản trị',
    THEATER_MANAGER: 'Quản lý rạp',
    STAFF: 'Nhân viên rạp',
    CUSTOMER: 'Hội viên',
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-black text-slate-50 tracking-tight">
          Quản Lý Tài Khoản Hội Viên & Nhân Sự
        </h1>
        <p className="text-xs sm:text-sm text-slate-400 mt-1">
          Tra cứu thông tin hội viên, nhân viên quầy vé và quản lý trạng thái hoạt động tài khoản
        </p>
      </div>

      {/* Filter & Search */}
      <div className="cinema-card rounded-3xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 p-1 rounded-2xl bg-white/[0.04] border border-white/10 max-w-full w-full sm:w-fit overflow-x-auto no-scrollbar">
          {(['ALL', 'ADMIN', 'THEATER_MANAGER', 'STAFF', 'CUSTOMER'] as const).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setRoleFilter(r)}
              className={`shrink-0 px-3.5 py-2 min-h-[36px] rounded-xl text-xs font-bold transition-colors whitespace-nowrap cursor-pointer ${
                roleFilter === r
                  ? 'btn-ncc-primary text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              {roleLabels[r]}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search
            className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm theo tên tài khoản, họ tên, email..."
            aria-label="Tìm người dùng"
            className="w-full pl-9 pr-3 py-2 rounded-xl cinema-input text-xs font-medium"
          />
        </div>
      </div>

      {loading ? (
        <Skeleton className="h-80 rounded-3xl" />
      ) : (
        <div className="cinema-card rounded-3xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] text-left text-xs text-slate-300">
              <thead className="bg-[#0B0D13] text-slate-400 uppercase text-[11px] font-bold border-b border-white/[0.08]">
                <tr>
                  <th className="py-3.5 px-5">Tên đăng nhập</th>
                  <th className="py-3.5 px-5">Họ và tên</th>
                  <th className="py-3.5 px-5">Email liên hệ</th>
                  <th className="py-3.5 px-5">Nhóm tài khoản</th>
                  <th className="py-3.5 px-5">Cụm rạp phụ trách</th>
                  <th className="py-3.5 px-5">Trạng thái</th>
                  <th className="py-3.5 px-5 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {filteredUsers.map((u) => (
                  <tr key={u.id} className="hover:bg-white/[0.03] transition-colors">
                    <td className="py-3.5 px-5 font-mono font-bold text-slate-100">
                      {u.username}
                    </td>
                    <td className="py-3.5 px-5 font-semibold text-slate-100">
                      {u.fullName}
                    </td>
                    <td className="py-3.5 px-5 text-slate-400">{u.email}</td>
                    <td className="py-3.5 px-5">
                      <span
                        className={`px-2.5 py-0.5 rounded-md text-[11px] font-bold border ${
                          u.role === 'ADMIN'
                            ? 'bg-indigo-500/15 text-indigo-300 border-indigo-400/30'
                            : u.role === 'THEATER_MANAGER'
                            ? 'bg-cyan-500/15 text-cyan-300 border-cyan-400/30'
                            : u.role === 'STAFF'
                            ? 'bg-amber-500/15 text-amber-300 border-amber-400/30'
                            : 'bg-white/[0.06] text-slate-300 border-white/10'
                        }`}
                      >
                        {u.role === 'ADMIN'
                          ? 'Ban quản trị'
                          : u.role === 'THEATER_MANAGER'
                          ? 'Quản lý rạp'
                          : u.role === 'STAFF'
                          ? 'Nhân viên'
                          : 'Hội viên'}
                      </span>
                    </td>
                    <td className="py-3.5 px-5 text-xs text-slate-300">
                      {u.theaterName ? (
                        <span className="px-2 py-0.5 rounded bg-white/[0.06] text-cyan-200 font-medium">
                          {u.theaterName}
                        </span>
                      ) : u.role === 'ADMIN' ? (
                        <span className="text-indigo-300/80 text-[11px]">Toàn hệ thống</span>
                      ) : (
                        <span className="text-slate-500">—</span>
                      )}
                    </td>
                    <td className="py-3.5 px-5">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                          u.status === 'ACTIVE'
                            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30'
                            : 'bg-rose-500/15 text-rose-300 border-rose-400/30'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            u.status === 'ACTIVE' ? 'bg-emerald-400' : 'bg-rose-400'
                          }`}
                        />
                        {u.status === 'ACTIVE' ? 'Đang hoạt động' : 'Tạm khóa'}
                      </span>
                    </td>
                    <td className="py-3.5 px-5 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openAssignModal(u)}
                          className="px-2.5 py-1.5 min-h-[36px] rounded-xl text-xs font-bold bg-indigo-500/15 text-indigo-300 hover:bg-indigo-500/25 border border-indigo-400/30 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                        >
                          <UserCog className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Phân quyền</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleStatus(u)}
                          className={`px-3 py-1.5 min-h-[36px] rounded-xl text-xs font-bold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                            u.status === 'ACTIVE'
                              ? 'bg-rose-500/15 text-rose-300 hover:bg-rose-500/25 border border-rose-400/30'
                              : 'bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 border border-emerald-400/30'
                          }`}
                        >
                          {u.status === 'ACTIVE' ? (
                            <>
                              <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Khóa</span>
                            </>
                          ) : (
                            <>
                              <Unlock className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Mở khóa</span>
                            </>
                          )}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {assignTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4"
          onClick={() => setAssignTarget(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="animate-scale-in action-panel rounded-[24px] sm:rounded-[28px] w-full max-w-md max-h-[90dvh] overflow-y-auto p-5 sm:p-6 space-y-4"
          >
            <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-3">
              <h2 className="font-display font-extrabold text-base sm:text-lg text-slate-50 min-w-0">
                Phân Quyền & Gán Cụm Rạp — {assignTarget.username}
              </h2>
              <button
                type="button"
                onClick={() => setAssignTarget(null)}
                className="w-9 h-9 shrink-0 flex items-center justify-center rounded-xl text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveAssignment} className="space-y-4 text-xs">
              <div>
                <label className="block font-bold text-slate-200 mb-1.5">Vai trò hệ thống</label>
                <select
                  value={assignRole}
                  onChange={(e) => setAssignRole(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl cinema-input font-semibold"
                >
                  <option value="ADMIN" className="bg-[#0E1320]">ADMIN — Quản trị toàn chuỗi</option>
                  <option value="THEATER_MANAGER" className="bg-[#0E1320]">THEATER_MANAGER — Quản lý cụm rạp</option>
                  <option value="STAFF" className="bg-[#0E1320]">STAFF — Nhân viên POS / Soát vé</option>
                  <option value="CUSTOMER" className="bg-[#0E1320]">CUSTOMER — Khách hàng thành viên</option>
                </select>
              </div>

              {(assignRole === 'THEATER_MANAGER' || assignRole === 'STAFF') && (
                <div>
                  <label className="block font-bold text-slate-200 mb-1.5">Cụm rạp phụ trách</label>
                  <select
                    required
                    value={assignTheaterId}
                    onChange={(e) => setAssignTheaterId(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl cinema-input font-semibold"
                  >
                    <option value="" className="bg-[#0E1320]">-- Chọn cụm rạp --</option>
                    {theaters.map((t) => (
                      <option key={t.id} value={t.id} className="bg-[#0E1320]">
                        {t.name} ({t.city})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-3 border-t border-white/10">
                <button
                  type="button"
                  onClick={() => setAssignTarget(null)}
                  className="px-4 py-2 rounded-xl bg-white/[0.06] text-slate-200 font-bold cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={savingAssign}
                  className="px-5 py-2 rounded-xl bg-brand-gradient text-white font-bold shadow-luminous cursor-pointer"
                >
                  {savingAssign ? 'Đang lưu...' : 'Lưu Phân Quyền'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
