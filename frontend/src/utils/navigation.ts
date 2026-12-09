import { NavigateFunction } from 'react-router-dom';

export const STAFF_ROLES = ['ADMIN', 'THEATER_MANAGER', 'STAFF'] as const;

export function isStaffRole(role?: string | null): boolean {
  return Boolean(role && STAFF_ROLES.includes(role as (typeof STAFF_ROLES)[number]));
}

export function isSafeInternalRedirect(path?: string | null): path is string {
  return (
    typeof path === 'string' &&
    path.startsWith('/') &&
    !path.startsWith('//') &&
    !path.startsWith('/auth/')
  );
}

export function getPostAuthDestination(
  role?: string | null,
  redirectTo?: string | null,
): string {
  if (isSafeInternalRedirect(redirectTo)) {
    return redirectTo;
  }
  return isStaffRole(role) ? '/admin' : '/';
}

export function goBackOrFallback(
  navigate: NavigateFunction,
  fallbackPath: string,
): void {
  const idx = (window.history.state as { idx?: number } | null)?.idx;
  if (typeof idx === 'number' && idx > 0) {
    navigate(-1);
    return;
  }
  navigate(fallbackPath, { replace: true });
}

export function buildAuthLink(
  authPath: '/auth/login' | '/auth/register',
  pathname: string,
  search: string,
): string {
  if (pathname !== '/' && !pathname.startsWith('/auth/')) {
    return `${authPath}?redirect=${encodeURIComponent(pathname + search)}`;
  }
  return authPath;
}
