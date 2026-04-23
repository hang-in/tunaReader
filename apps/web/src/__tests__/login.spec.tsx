import { describe, it, expect } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { act } from 'react';
import { QueryClientProvider, QueryClient } from '@tanstack/react-query';
import { RouterProvider, createRouter, createMemoryHistory } from '@tanstack/react-router';
import { rootRoute } from '../routes/__root';
import { loginRoute } from '../routes/login';

describe('LoginPage', () => {
  it('renders magic link button', async () => {
    const routeTree = rootRoute.addChildren([loginRoute]);
    const router = createRouter({
      routeTree,
      history: createMemoryHistory({ initialEntries: ['/login'] }),
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    await act(async () => {
      render(
        <QueryClientProvider client={client}>
          <RouterProvider router={router} />
        </QueryClientProvider>,
      );
    });

    await waitFor(() => {
      expect(screen.getByText('매직링크 받기')).toBeTruthy();
    });
  });
});
