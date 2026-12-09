import { isIPv4 } from 'node:net';

export function browserOrigins(): string[] {
	const mode = process.env.NODE_ENV ?? 'development';
	const local = mode === 'development' || mode === 'test';
	const origins = (process.env.BROWSER_ORIGINS ?? (local ? 'http://localhost:3000,http://127.0.0.1:3000' : ''))
		.split(',')
		.map((origin) => origin.trim())
		.filter(Boolean);
	if (!origins.length) throw new Error('BROWSER_ORIGINS is required.');
	for (const origin of origins) {
		const url = URL.canParse(origin) ? new URL(origin) : null;
		if (url?.origin !== origin || !['http:', 'https:'].includes(url.protocol) || url.hostname.includes('*')) {
			throw new Error('BROWSER_ORIGINS must contain exact HTTP or HTTPS storefront origins.');
		}
	}
	return origins;
}

export function canAuthenticateOrigin(origin: string): boolean {
	if (!browserOrigins().includes(origin)) return false;
	const { protocol, hostname } = new URL(origin);
	if (protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(hostname)) return true;

	// Public HTTP can serve the catalog. Only isolated development and test APIs allow LAN HTTP sessions.
	const mode = process.env.NODE_ENV ?? 'development';
	if (mode !== 'development' && mode !== 'test') return false;
	if (/^\[f[cd][\da-f]{2}:/.test(hostname)) return true;
	if (!isIPv4(hostname)) return false;
	const [first, second] = hostname.split('.').map(Number);
	return first === 10 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168);
}
