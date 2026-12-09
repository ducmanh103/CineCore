import React, { useState, useEffect, useCallback } from 'react';
import { api } from '../../api/axios';
import { AuditLogItem, RefundRequestItem } from '../../types';
import { toast, useUiStore } from '../../store/uiStore';
import { Skeleton } from '../../components/ui/Skeleton';
import { ShieldCheck, RotateCcw, Search, CheckCircle2, XCircle } from 'lucide-react';

export const AdminAuditPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<'AUDIT' | 'REFUNDS'>('AUDIT');
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [refunds, setRefunds] = useState<RefundRequestItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionFilter, setActionFilter] = useState('');
  const { confirm } = useUiStore();

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const [auditRes, refundRes] = await Promise.all([
        api.get<any, { items: AuditLogItem[] }>(
          `/admin/audit-logs${actionFilter ? `?action=${encodeURIComponent(actionFilter)}` : ''}`,
        ),
        api.get<any, RefundRequestItem[]>('/admin/refunds'),
      ]);
      setLogs(Array.isArray(auditRes?.items) ? auditRes.items : []);
      setRefunds(Array.isArray(refundRes) ? refundRes : []);
    } catch (err: any) {
      toast.error('Không thể tải dữ liệu kiểm toán', err.message);
    } finally {
      setLoading(false);
    }
  }, [actionFilter]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const handleProcessRefund = async (
    refund: RefundRequestItem,
    status: 'COMPLETED' | 'REJECTED',
  ) => {
    const isApprove = status === 'COMPLETED';
    const ok = await confirm({
      title: isApprove
        ? `Xác nhận hoàn tiền đơn #${refund.bookingCode || refund.orderId}?`
        : `Từ chối yêu cầu hoàn tiền #${refund.id}?`,
      message: isApprove
        ? `Số tiền ${Number(refund.amount).toLocaleString('vi-VN')}đ sẽ được ghi nhận đã hoàn trả cho khách hàng.`
        : 'Yêu cầu hoàn tiền này sẽ bị đánh dấu từ chối.',
      confirmText: isApprove ? 'Hoàn tất hoàn tiền' : 'Từ chối',
      cancelText: 'Hủy',
      variant: isApprove ? 'primary' : 'danger',
    });
    if (!ok) return;

    try {
      await api.patch(`/admin/refunds/${refund.id}`, {
        status,
        note: isApprove ? 'Admin đã xác nhận hoàn tiền' : 'Không đủ điều kiện hoàn tiền',
      });
      toast.success('Đã cập nhật yêu cầu hoàn tiền');
      fetchData();
    } catch (err: any) {
      toast.error('Xử lý hoàn tiền thất bại', err.message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#FF575F]">
            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
            <span>Giám sát & Đối soát vận hành</span>
          </div>
          <h1 className="font-display text-2xl font-extrabold text-white mt-1">
            Nhật ký kiểm toán & Hoàn tiền
          </h1>
        </div>

        <div className="inline-flex p-1 rounded-2xl bg-white/[0.04] border border-white/10 max-w-full w-full sm:w-fit overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => setActiveTab('AUDIT')}
            className={`shrink-0 whitespace-nowrap px-4 py-2 rounded-xl text-xs font-bold cursor-pointer ${
              activeTab === 'AUDIT' ? 'btn-ncc-primary text-white' : 'text-slate-300'
            }`}
          >
            Nhật ký kiểm toán ({logs.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('REFUNDS')}
            className={`shrink-0 whitespace-nowrap px-4 py-2 rounded-xl text-xs font-bold cursor-pointer ${
              activeTab === 'REFUNDS' ? 'btn-ncc-primary text-white' : 'text-slate-300'
            }`}
          >
            Yêu cầu hoàn tiền ({refunds.filter((r) => r.status === 'PENDING').length})
          </button>
        </div>
      </div>

      {activeTab === 'AUDIT' ? (
        <div className="space-y-4">
          <div className="flex items-center gap-3">
            <div className="relative flex-1 max-w-sm">
              <Search
                className="w-4 h-4 text-[#8B9BB4] absolute left-3.5 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                type="text"
                value={actionFilter}
                onChange={(e) => setActionFilter(e.target.value)}
                placeholder="Lọc theo hành động (VD: POS_CREATE_BOOKING, TICKET_CHECK_IN...)"
                className="w-full h-10 pl-10 pr-3 rounded-xl bg-[#141923] border border-white/12 text-xs text-white focus:outline-none focus:border-[#FF575F]"
              />
            </div>
          </div>

          {loading ? (
            <Skeleton className="h-72 rounded-2xl" />
          ) : (
            <div className="rounded-2xl border border-white/10 bg-[#141923] overflow-x-auto">
              <table className="w-full min-w-[680px] text-left text-xs">
                <thead className="bg-white/[0.04] text-[#8B9BB4] uppercase text-[11px]">
                  <tr>
                    <th className="px-4 py-3">Thời gian</th>
                    <th className="px-4 py-3">Tác nhân</th>
                    <th className="px-4 py-3">Hành động</th>
                    <th className="px-4 py-3">Tài nguyên</th>
                    <th className="px-4 py-3">Chi tiết</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {logs.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-10 text-center text-[#8B9BB4]">
                        Chưa có bản ghi nhật ký nào.
                      </td>
                    </tr>
                  ) : (
                    logs.map((log) => (
                      <tr key={log.id} className="hover:bg-white/[0.02]">
                        <td className="px-4 py-3 font-mono text-slate-300 whitespace-nowrap">
                          {new Date(log.createdAt).toLocaleString('vi-VN')}
                        </td>
                        <td className="px-4 py-3 text-white font-semibold">
                          {log.user?.username || (log.userId ? `User #${log.userId}` : 'Hệ thống')}
                        </td>
                        <td className="px-4 py-3">
                          <span className="px-2.5 py-1 rounded-md bg-sky-500/15 border border-sky-400/30 font-mono text-[11px] font-bold text-sky-300">
                            {log.action}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-mono text-slate-300">
                          {log.resource}
                          {log.resourceId ? ` #${log.resourceId}` : ''}
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px] text-[#8B9BB4] max-w-xs truncate">
                          {log.details ? JSON.stringify(log.details) : '—'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-2xl border border-white/10 bg-[#141923] overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-xs">
            <thead className="bg-white/[0.04] text-[#8B9BB4] uppercase text-[11px]">
              <tr>
                <th className="px-4 py-3">Mã đơn</th>
                <th className="px-4 py-3">Khách hàng</th>
                <th className="px-4 py-3">Lý do</th>
                <th className="px-4 py-3">Số tiền</th>
                <th className="px-4 py-3">Trạng thái</th>
                <th className="px-4 py-3 text-right">Xử lý</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {refunds.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-[#8B9BB4]">
                    Chưa có yêu cầu hoàn tiền nào.
                  </td>
                </tr>
              ) : (
                refunds.map((r) => (
                  <tr key={r.id} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-3 font-mono font-bold text-white">
                      #{r.bookingCode || r.orderId}
                    </td>
                    <td className="px-4 py-3 text-slate-200">
                      {r.user?.fullName || r.user?.username || `User #${r.userId}`}
                    </td>
                    <td className="px-4 py-3 text-[#8B9BB4] max-w-xs">{r.reason}</td>
                    <td className="px-4 py-3 font-mono font-bold text-amber-300">
                      {Number(r.amount).toLocaleString('vi-VN')}đ
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase ${
                          r.status === 'COMPLETED'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : r.status === 'REJECTED'
                              ? 'bg-rose-500/15 text-rose-300'
                              : 'bg-amber-500/15 text-amber-300'
                        }`}
                      >
                        {r.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      {r.status === 'PENDING' ? (
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleProcessRefund(r, 'COMPLETED')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[36px] rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 font-bold whitespace-nowrap cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Hoàn tiền</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleProcessRefund(r, 'REJECTED')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[36px] rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 font-bold whitespace-nowrap cursor-pointer"
                          >
                            <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Từ chối</span>
                          </button>
                        </div>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[#8B9BB4]">
                          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Đã xử lý</span>
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
