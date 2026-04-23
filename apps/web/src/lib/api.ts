export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
  ) {
    super(message);
  }
}

export async function apiFetch<T>(
  path: string,
  init?: RequestInit,
): Promise<T> {
  const res = await fetch(path, { credentials: 'include', ...init });
  if (!res.ok) {
    let code: string | undefined;
    try {
      const body = await res.json() as { error?: string };
      code = body.error;
    } catch {
      // ignore parse error
    }
    throw new ApiError(code ?? 'request_failed', res.status, code);
  }
  return res.json() as Promise<T>;
}
