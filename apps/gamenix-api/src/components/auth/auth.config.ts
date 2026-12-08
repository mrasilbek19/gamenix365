export function jwtSettings() {
	const accessSecret = process.env.SECRET_TOKEN;
	const refreshSecret = process.env.REFRESH_SECRET_TOKEN;
	const secure = !['development', 'test'].includes(process.env.NODE_ENV ?? 'development');
	const accessTtl = Number(process.env.ACCESS_TOKEN_TTL_SECONDS ?? 900);
	const refreshTtl = Number(process.env.REFRESH_TOKEN_TTL_SECONDS ?? 86400);
	if (
		!accessSecret ||
		!refreshSecret ||
		accessSecret === refreshSecret ||
		(secure && (accessSecret.trim().length < 32 || refreshSecret.trim().length < 32))
	) {
		throw new Error(
			'Set distinct SECRET_TOKEN and REFRESH_SECRET_TOKEN values (at least 32 characters in deployment).',
		);
	}
	if (
		!Number.isSafeInteger(accessTtl) ||
		!Number.isSafeInteger(refreshTtl) ||
		accessTtl <= 0 ||
		refreshTtl <= accessTtl ||
		refreshTtl > 86400 ||
		(secure && (accessTtl !== 900 || refreshTtl !== 86400))
	) {
		throw new Error('Set access and refresh token lifetimes to 900 and 86400 seconds in deployment.');
	}
	return { accessSecret, refreshSecret, accessTtl, refreshTtl, secure };
}
