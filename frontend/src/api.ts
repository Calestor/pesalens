export async function request<T>(
  path: string,
  method = 'GET',
  signal?: AbortSignal,
  extraHeaders: Record<string, string> = {},
): Promise<T> {
  const response = await fetch(path, {
    method,
    signal,
    headers: {
      ...(method === 'POST' ? { 'X-PesaLens-Demo': 'synthetic-only' } : {}),
      ...extraHeaders,
    },
  });
  if (!response.ok) {
    throw new Error(`Request failed (${response.status}): ${await response.text()}`);
  }
  return response.json();
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'An unexpected error occurred. Please retry.';
}
