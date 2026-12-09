const assert = require('node:assert/strict');
const { test } = require('node:test');
const { browserOrigins, canAuthenticateOrigin } = require('../apps/gamenix-api/src/libs/browser-origins');
const { getDatabaseUri } = require('../apps/gamenix-api/src/database/database.config');

function withOrigins(mode, origins, check) {
	const saved = { NODE_ENV: process.env.NODE_ENV, BROWSER_ORIGINS: process.env.BROWSER_ORIGINS };
	process.env.NODE_ENV = mode;
	if (origins === undefined) delete process.env.BROWSER_ORIGINS;
	else process.env.BROWSER_ORIGINS = origins;
	try {
		check();
	} finally {
		for (const [key, value] of Object.entries(saved)) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	}
}

test('production allows exact HTTPS and loopback authentication, with public HTTP for the catalog', () => {
	const origins = ['https://shop.example.test', 'http://198.51.100.24:4000', 'http://localhost:4000'];
	withOrigins('production', origins.join(','), () => {
		assert.deepEqual(browserOrigins(), origins);
		assert.equal(canAuthenticateOrigin(origins[0]), true);
		assert.equal(canAuthenticateOrigin(origins[1]), false);
		assert.equal(canAuthenticateOrigin(origins[2]), true);
		assert.equal(canAuthenticateOrigin('https://unlisted.example.test'), false);
	});
});

test('private HTTP authentication requires test or development mode and an exact configured origin', () => {
	const lan = 'http://192.168.1.10:4000';
	const publicHttp = 'http://198.51.100.24:4000';
	const ipv6 = 'http://[fd00::a]:4000';
	for (const mode of ['test', 'development', 'production']) {
		withOrigins(mode, [lan, publicHttp, ipv6].join(','), () => {
			assert.equal(canAuthenticateOrigin(lan), mode !== 'production');
			assert.equal(canAuthenticateOrigin(ipv6), mode !== 'production');
			assert.equal(canAuthenticateOrigin(publicHttp), false);
			assert.equal(canAuthenticateOrigin('http://192.168.1.10:4001'), false);
		});
	}
});

test('invalid and wildcard origins are rejected', () => {
	for (const origin of ['*', 'https://*.example.test', 'https://shop.example.test/path', 'file://shop.example.test']) {
		withOrigins('production', origin, () => assert.throws(browserOrigins, /exact HTTP or HTTPS/));
	}
});

test('test mode selects its own database without a deployment flag', () => {
	const prod = 'mongodb://localhost/gamenix_prod';
	const test = 'mongodb://localhost/gamenix_test';
	assert.equal(getDatabaseUri({ NODE_ENV: 'test', MONGO_TEST: test, MONGO_PROD: prod }), test);
	assert.equal(getDatabaseUri({ NODE_ENV: 'production', MONGO_TEST: test, MONGO_PROD: prod }), prod);
	assert.throws(() => getDatabaseUri({ NODE_ENV: 'test', MONGO_PROD: prod }), /MONGO_TEST is required/);
});
