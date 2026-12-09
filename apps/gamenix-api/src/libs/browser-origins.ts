function isLoopbackHttpOrigin(origin: string): boolean {
  const url = new URL(origin);
  return url.origin === origin && url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
}

export function browserOrigins({ includePublicHttp = true } = {}): string[] {
  const mode = process.env.NODE_ENV ?? 'development';
  const local = mode === 'development' || mode === 'test';
  const publicHttpEnabled = process.env.GAMENIX_ALLOW_HTTP_ORIGINS === 'true';
  const configured = process.env.BROWSER_ORIGINS;
  const dockerOrigin = process.env.LOCAL_DOCKER_ORIGIN?.trim();
  if (process.env.GAMENIX_AUTH_TEST_MODE === 'true') {
    const testOrigin = configured?.trim();
    if (mode !== 'production' || publicHttpEnabled || dockerOrigin || !testOrigin || !isLoopbackHttpOrigin(testOrigin)) {
      throw new Error('Auth testing requires production mode and a single exact loopback HTTP origin.');
    }
    return [testOrigin];
  }
  const configuredOrigins = (configured ?? (local ? 'http://localhost:3000,http://127.0.0.1:3000' : ''))
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  if (!configuredOrigins.length) throw new Error('BROWSER_ORIGINS is required.');
  const origins = configuredOrigins.filter((origin) => {
    const url = new URL(origin);
    const http = url.protocol === 'http:';
    const supportedProtocol = url.protocol === 'https:' || (http && (local || publicHttpEnabled));
    if (url.origin !== origin || url.hostname.includes('*') || !supportedProtocol) {
      throw new Error('BROWSER_ORIGINS must contain exact storefront origins.');
    }
    return !http || local || includePublicHttp;
  });

  if (dockerOrigin) {
    if (!isLoopbackHttpOrigin(dockerOrigin)) {
      throw new Error('LOCAL_DOCKER_ORIGIN must be an exact loopback HTTP origin.');
    }
    if (!origins.includes(dockerOrigin)) origins.push(dockerOrigin);
  }

  return origins;
}
