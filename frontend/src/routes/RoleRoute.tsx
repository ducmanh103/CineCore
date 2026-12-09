import React from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useAuthStore } from '../store/authStore';
import { isStaffRole } from '../utils/navigation';

interface RoleRouteProps {
  allowedRoles: string[];
}

export const RoleRoute: React.FC<RoleRouteProps> = ({ allowedRoles }) => {
  const { user, isAuthenticated, isLoading } = useAuthStore();
  const location = useLocation();

  if (isLoading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-2.5 text-slate-300 text-xs font-semibold bg-[#10141B]">
        <Loader2 className="w-6 h-6 text-[#FF414D] animate-spin" aria-hidden="true" />
        <span>Đang tải trang quản lý...</span>
      </div>
    );
  }

  if (!isAuthenticated || !user) {
    const redirect = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/auth/login?redirect=${redirect}`} replace />;
  }

  if (!allowedRoles.includes(user.role)) {
    return <Navigate to={isStaffRole(user.role) ? '/admin' : '/'} replace />;
  }

  return <Outlet />;
};
