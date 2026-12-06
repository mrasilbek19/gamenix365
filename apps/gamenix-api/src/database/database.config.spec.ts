import { getDatabaseUri } from './database.config';

describe('MongoDB environment isolation', () => {
    const env = {
        MONGO_DEV: 'mongodb://127.0.0.1:27017/gamenix_dev?replicaSet=rs0',
        MONGO_STAGING: 'mongodb+srv://example.test/gamenix_staging',
        MONGO_PROD: 'mongodb+srv://example.test/gamenix_prod',
        MONGO_TEST: 'mongodb://127.0.0.1:27017/gamenix_test',
    };

    it.each([
        ['development', env.MONGO_DEV],
        ['staging', env.MONGO_STAGING],
        ['production', env.MONGO_PROD],
        ['test', env.MONGO_TEST],
    ])('chooses only the %s URI', (NODE_ENV, uri) => {
        expect(getDatabaseUri({ ...env, NODE_ENV })).toBe(uri);
    });

    it('defaults to development but refuses an unconfigured staging or test database', () => {
        expect(getDatabaseUri(env)).toBe(env.MONGO_DEV);
        expect(() => getDatabaseUri({ NODE_ENV: 'staging', MONGO_DEV: env.MONGO_DEV })).toThrow('MONGO_STAGING');
        expect(() => getDatabaseUri({ NODE_ENV: 'test', MONGO_PROD: env.MONGO_PROD })).toThrow('MONGO_TEST');
    });

    it('rejects a reused database even when credentials, hosts or options differ', () => {
        const duplicate = {
            ...env,
            MONGO_STAGING: 'mongodb://tester:example@localhost:27018/gamenix%5Fprod?authSource=admin',
        };
        expect(() => getDatabaseUri({ ...duplicate, NODE_ENV: 'staging' })).toThrow('database names must differ');
    });

    it('requires an explicit database name and rejects unknown environments', () => {
        expect(() => getDatabaseUri({ MONGO_DEV: 'mongodb://example.test/?authSource=admin' })).toThrow(
            'database name',
        );
        expect(() => getDatabaseUri({ NODE_ENV: 'prod', MONGO_PROD: env.MONGO_PROD })).toThrow('Unsupported NODE_ENV');
    });
});
