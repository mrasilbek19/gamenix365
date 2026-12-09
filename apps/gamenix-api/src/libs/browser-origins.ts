export function browserOrigins(): string[] {
  const mode = process.env.NODE_ENV ?? 'development';
  const local = mode === 'development' || mode === 'test';
  const configured = process.env.BROWSER_ORIGINS;
  const origins = (configured ?? (local ? 'http://localhost:3000,http://127.0.0.1:3000' : ''))
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  if (!origins.length) throw new Error('BROWSER_ORIGINS is required.');
  for (const origin of origins) {
    const url = new URL(origin);
    if (url.origin !== origin || (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))) {
      throw new Error('BROWSER_ORIGINS must contain exact storefront origins.');
    }
  }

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
