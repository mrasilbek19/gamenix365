const uriKeys = {
	development: 'MONGO_DEV',
	staging: 'MONGO_STAGING',
	production: 'MONGO_PROD',
	test: 'MONGO_TEST',
} as const;

export function getDatabaseUri(env = process.env): string {
	const mode = env.NODE_ENV ?? 'development';
	const authTest = env.GAMENIX_AUTH_TEST_MODE === 'true';
	const key = authTest ? 'MONGO_TEST' : uriKeys[mode as keyof typeof uriKeys];
	if (!Object.prototype.hasOwnProperty.call(uriKeys, mode)) throw new Error('Unsupported NODE_ENV for MongoDB.');
	const uri = env[key]?.trim();
	if (!uri) throw new Error(`${key} is required.`);

	const names = Object.values(uriKeys).flatMap((name) => {
		const value = env[name]?.trim();
		if (!value) return [];
		const database = /^mongodb(?:\+srv)?:\/\/[^/?#]+\/([^/?#]+)(?:[?#]|$)/.exec(value)?.[1];
		if (!database) throw new Error(`${name} must include an explicit MongoDB database name.`);
		try {
			return [decodeURIComponent(database).toLowerCase()];
		} catch {
			throw new Error(`${name} contains an invalid MongoDB database name.`);
		}
	});
	if (new Set(names).size !== names.length) {
		throw new Error('MongoDB database names must differ across development, staging, production and test.');
	}
	if (authTest && (mode !== 'production' || names.length !== 1 || names[0] !== 'gamenix_auth_test')) {
		throw new Error('Auth testing requires only MONGO_TEST with the disposable gamenix_auth_test database.');
	}
	return uri;
}
