export function resolveAttendanceApiBaseUrl(
  configuredUrl: string | undefined,
  isProduction: boolean,
  currentOrigin: string | undefined
): string | null {
  const trimmedUrl = configuredUrl?.trim();
  if (trimmedUrl) {
    return trimmedUrl.replace(/\/+$/, '');
  }

  if (isProduction && currentOrigin?.startsWith('https://')) {
    return currentOrigin.replace(/\/+$/, '');
  }

  return null;
}

export function getAttendanceApiBaseUrl(): string | null {
  const currentOrigin =
    typeof window !== 'undefined' && window.location.protocol === 'https:'
      ? window.location.origin
      : undefined;
  return resolveAttendanceApiBaseUrl(
    import.meta.env.VITE_ATTENDANCE_API_URL,
    import.meta.env.PROD,
    currentOrigin
  );
}
