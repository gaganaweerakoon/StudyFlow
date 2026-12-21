export interface Installation {
  packageName: string;
  channel: 'preview' | 'production';
  versionCode: number;
  versionName: string;
  sdk: number;
  origin: string;
}

export type Update =
  | {
      state:
        | 'unavailable'
        | 'offline'
        | 'current'
        | 'invalid'
        | 'error'
        | 'checking';
    }
  | { state: 'available'; version: string; notes: string };

export async function checkAndroid(
  build: Installation | undefined,
  online: boolean,
  request = fetch,
): Promise<Update> {
  if (!build?.origin) return { state: 'unavailable' };
  // A build supplies a dedicated origin only. Never accept paths or a destination from a response.
  const { origin, channel, packageName } = build;
  if (
    !/^https:\/\/[a-z0-9.-]+$/.test(origin) ||
    /(^|[./])(github\.com|githubusercontent\.com)$/.test(origin) ||
    !['production', 'preview'].includes(channel) ||
    !Number.isSafeInteger(build.versionCode) ||
    build.versionCode < 1
  )
    return { state: 'invalid' };
  if (!online) return { state: 'offline' };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await request(origin + '/android/' + channel + '.json', {
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    });
    if (!response.ok) return { state: 'error' };
    const raw = await response.text();
    if (raw.length > 32768) return { state: 'invalid' };
    const m = JSON.parse(raw);
    if (
      m?.platform !== 'android' ||
      m.channel !== channel ||
      m.packageName !== packageName ||
      m.store !==
        'https://play.google.com/store/apps/details?id=' + packageName ||
      !Number.isSafeInteger(m.versionCode) ||
      m.versionCode < 1 ||
      m.versionCode > 2100000000 ||
      !Number.isSafeInteger(m.minSdk) ||
      m.minSdk < 1 ||
      m.minSdk > build.sdk ||
      typeof m.versionName !== 'string' ||
      !m.versionName.trim() ||
      m.versionName.length > 80 ||
      typeof m.notes !== 'string' ||
      !m.notes.trim() ||
      m.notes.length > 8000
    )
      return { state: 'invalid' };
    return m.versionCode > build.versionCode
      ? { state: 'available', version: m.versionName, notes: m.notes }
      : { state: 'current' };
  } catch (e) {
    return { state: e instanceof SyntaxError ? 'invalid' : 'error' };
  } finally {
    clearTimeout(timeout);
  }
}
