import { Outlet, createRootRoute } from '@tanstack/react-router';
import { Toaster } from '@/components/ui/toaster';

function RootLayout() {
  return (
    <>
      <Outlet />
      <Toaster />
    </>
  );
}

export const rootRoute = createRootRoute({ component: RootLayout });
