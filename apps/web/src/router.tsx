import { createRouter } from '@tanstack/react-router';
import { rootRoute } from './routes/__root';
import { indexRoute } from './routes/index';
import { loginRoute } from './routes/login';
import { authCallbackRoute } from './routes/auth.callback';
import { documentViewRoute } from './routes/documents.$id';

const routeTree = rootRoute.addChildren([indexRoute, loginRoute, authCallbackRoute, documentViewRoute]);

export const router = createRouter({ routeTree });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
