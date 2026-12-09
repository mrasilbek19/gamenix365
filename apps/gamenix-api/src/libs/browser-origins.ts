export function browserOrigins({ includePublicHttp = true } = {}): string[] {
  const mode = process.env.NODE_ENV ?? 'development';
  const local = mode === 'development' || mode === 'test';
  const publicHttpEnabled = process.env.GAMENIX_ALLOW_HTTP_ORIGINS === 'true';
  const configured = process.env.BROWSER_ORIGINS;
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

  const dockerOrigin = process.env.LOCAL_DOCKER_ORIGIN?.trim();
  if (dockerOrigin) {
    const url = new URL(dockerOrigin);
    if (url.origin !== dockerOrigin || url.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(url.hostname)) {
      throw new Error('LOCAL_DOCKER_ORIGIN must be an exact loopback HTTP origin.');
    }
    if (!origins.includes(dockerOrigin)) origins.push(dockerOrigin);
  }

  return origins;
}
