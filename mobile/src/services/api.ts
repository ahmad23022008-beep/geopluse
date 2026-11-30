import { supabase } from '@/lib/supabase';

const configuredApiUrl = process.env.EXPO_PUBLIC_ATTENDANCE_API_URL;

function getApiOrigin(): string {
  if (!configuredApiUrl) {
    throw new Error('EXPO_PUBLIC_ATTENDANCE_API_URL belum dikonfigurasi.');
  }

  let url: URL;
  try {
    url = new URL(configuredApiUrl);
  } catch {
    throw new Error('URL backend mobile tidak valid.');
  }

  if (
    url.protocol !== 'https:' ||
    url.pathname !== '/' ||
    url.search ||
    url.hash ||
    url.username ||
    url.password
  ) {
    throw new Error('URL backend harus berupa origin HTTPS Netlify tanpa path atau query.');
  }

  return url.origin;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export async function requireAccessToken(): Promise<{ accessToken: string; userId: string }> {
  const { data, error } = await supabase.auth.getSession();
  const accessToken = data.session?.access_token;
  const userId = data.session?.user.id;
  if (error || !accessToken || !userId) {
    throw new ApiError('Sesi login tidak valid. Silakan masuk kembali.', 401);
  }
  return { accessToken, userId };
}

export async function requestApi(
  path: string,
  accessToken: string,
  init: RequestInit = {}
): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`${getApiOrigin()}${path}`, {
      ...init,
      headers: {
        ...init.headers,
        Authorization: `Bearer ${accessToken}`,
      },
    });
  } catch {
    throw new Error('Tidak dapat terhubung ke server. Periksa koneksi internet lalu coba lagi.');
  }

  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null);
    const message =
      body && typeof body === 'object' && 'message' in body && typeof body.message === 'string'
        ? body.message
        : `Permintaan ke server gagal (${response.status}).`;
    throw new ApiError(message, response.status);
  }

  return response;
}

export async function signOutForUnauthorized(error: unknown): Promise<void> {
  if (!(error instanceof ApiError) || error.status !== 401) return;
  const { error: signOutError } = await supabase.auth.signOut();
  if (signOutError) {
    throw new Error(`Sesi login tidak valid dan gagal diakhiri: ${signOutError.message}`);
  }
}
