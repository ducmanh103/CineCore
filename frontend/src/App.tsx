import React, { useEffect } from 'react';
import { BrowserRouter, useLocation, useNavigationType } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AppRoutes } from './routes/AppRoutes';
import { useAuthStore } from './store/authStore';
import { useUiStore } from './store/uiStore';
import { ToastAndConfirmHost } from './components/ui/ToastAndConfirmHost';
import { TrailerModal } from './components/ui/TrailerModal';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

const scrollPositions = new Map<string, number>();

const NavigationEffects: React.FC = () => {
  const location = useLocation();
  const navigationType = useNavigationType();

  useEffect(() => {
    const saveScroll = () => {
      scrollPositions.set(location.key, window.scrollY);
    };
    window.addEventListener('scroll', saveScroll, { passive: true });
    return () => {
      scrollPositions.set(location.key, window.scrollY);
      window.removeEventListener('scroll', saveScroll);
    };
  }, [location.key]);

  useEffect(() => {
    useUiStore.getState().closeTrailer();
  }, [location.pathname, location.search]);

  useEffect(() => {
    if (location.hash) {
      const targetId = location.hash.slice(1);
      requestAnimationFrame(() => {
        document.getElementById(targetId)?.scrollIntoView({ behavior: 'smooth' });
      });
      return;
    }

    if (navigationType === 'POP') {
      const savedY = scrollPositions.get(location.key);
      if (typeof savedY === 'number') {
        requestAnimationFrame(() => {
          window.scrollTo({ top: savedY, left: 0, behavior: 'instant' as ScrollBehavior });
        });
        return;
      }
    }

    window.scrollTo({ top: 0, left: 0, behavior: 'instant' as ScrollBehavior });
  }, [location.key, location.pathname, location.hash, navigationType]);

  return null;
};

export const App: React.FC = () => {
  const { checkAuth } = useAuthStore();

  useEffect(() => {
    checkAuth();
  }, [checkAuth]);

  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <NavigationEffects />
        <AppRoutes />
        <ToastAndConfirmHost />
        <TrailerModal />
      </BrowserRouter>
    </QueryClientProvider>
  );
};

export default App;
