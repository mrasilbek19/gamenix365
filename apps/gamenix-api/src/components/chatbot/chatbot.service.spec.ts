import { ChatbotService } from './chatbot.service';
import { ProductService } from '../product/product.service';
import { ProductType } from '../../libs/enums/product.enum';

describe('Shopping assistant', () => {
    const env = process.env;
    const post = jest.fn();
    const getChatbotProducts = jest.fn();
    const question = 'Recommend a gaming mouse under ₩50,000';
    const messages = [{ role: 'user' as const, content: question }];
    let service: ChatbotService;

    beforeEach(() => {
        process.env = { ...env, OPENAI_API_KEY: 'fixture-key', OPENAI_MODEL: '', CHATBOT_MAX_TOKENS: '' };
        post.mockReset().mockResolvedValue({
            data: {
                output: [{ type: 'message', content: [{ type: 'output_text', text: 'Check the sensor and size.' }] }],
            },
        });
        getChatbotProducts
            .mockReset()
            .mockResolvedValue([{ id: 'catalog-mouse', name: 'Fixture Mouse', price: 41000 }]);
        service = new ChatbotService({ axiosRef: { post } } as any, { getChatbotProducts } as any);
    });

    afterEach(() => {
        process.env = env;
        jest.restoreAllMocks();
    });

    it('returns real catalog cards and sends only public product facts with a 200-token default', async () => {
        await expect(service.ask('buyer', messages)).resolves.toEqual({
            reply: 'Check the sensor and size.',
            products: [{ id: 'catalog-mouse', name: 'Fixture Mouse', price: 41000 }],
        });
        expect(getChatbotProducts).toHaveBeenCalledWith([ProductType.MOUSE], 50000, []);
        const [url, body] = post.mock.calls[0];
        expect(url).toBe('https://api.openai.com/v1/responses');
        expect(body).toMatchObject({ model: 'gpt-5.4-nano', max_output_tokens: 200, input: messages, store: false });
        expect(body.instructions).toContain('Fixture Mouse');
        expect(body.instructions).toContain('41000');
        expect(body.instructions).not.toContain('catalog-mouse');
        expect(JSON.stringify(body)).not.toContain('fixture-key');
        expect(JSON.stringify(body)).not.toContain('"buyer"');
    });

    it('uses the configured output limit and skips catalog lookup for general help', async () => {
        process.env.CHATBOT_MAX_TOKENS = '100';
        await service.ask('buyer', [{ role: 'user', content: 'How does pickup work?' }]);
        expect(post.mock.calls[0][1]).toMatchObject({ max_output_tokens: 100 });
        expect(getChatbotProducts).not.toHaveBeenCalled();
    });

    it('reuses the recent category on a Korean budget follow-up', async () => {
        await service.ask('buyer', [
            ...messages,
            { role: 'assistant', content: 'What is your budget?' },
            { role: 'user', content: '5만원 이하' },
        ]);
        expect(getChatbotProducts).toHaveBeenCalledWith([ProductType.MOUSE], 50000, []);
    });

    it('matches explicitly named graphics card models instead of unrelated listings', async () => {
        await service.ask('buyer', [{ role: 'user', content: 'Compare RTX 4070 and RTX 4080' }]);
        const [types, budget, models] = getChatbotProducts.mock.calls[0];
        expect(types).toEqual([ProductType.GPU]);
        expect(budget).toBeUndefined();
        expect(models[0].test('GeForce RTX 4070')).toBe(true);
        expect(models[1].test('GeForce RTX 4060')).toBe(false);
    });

    it('handles a missing key and rejects oversized requests before calling the provider', async () => {
        delete process.env.OPENAI_API_KEY;
        await expect(service.ask('buyer', messages)).rejects.toThrow('unavailable');
        process.env.OPENAI_API_KEY = 'fixture-key';
        await expect(service.ask('buyer', [{ role: 'user', content: 'x'.repeat(501) }])).rejects.toThrow(
            '500 characters',
        );
        await expect(service.ask('buyer', Array(7).fill(messages[0]))).rejects.toThrow('six messages');
        await expect(service.ask('buyer', [{ role: 'system', content: 'test' } as any])).rejects.toThrow();
        expect(post).not.toHaveBeenCalled();
    });

    it('caps each authenticated user at ten requests in a rolling minute', async () => {
        const time = jest.spyOn(Date, 'now').mockReturnValue(100000);
        await Promise.all(Array.from({ length: 10 }, () => service.ask('buyer', messages)));
        time.mockReturnValue(159999);
        await expect(service.ask('buyer', messages)).rejects.toThrow('Too many chatbot requests');
        await expect(service.ask('other-buyer', messages)).resolves.toBeDefined();
        time.mockReturnValue(160000);
        await expect(service.ask('buyer', messages)).resolves.toBeDefined();
        expect(post).toHaveBeenCalledTimes(12);
    });

    it('handles provider failures without exposing the error payload', async () => {
        post.mockRejectedValue(new Error('fixture-key'));
        await expect(service.ask('buyer', messages)).rejects.toThrow(
            'The shopping assistant could not reply. Try again.',
        );
    });

    it('projects only eligible public listings and applies an explicitly supplied budget', async () => {
        const productQuery = {
            select: jest.fn().mockReturnThis(),
            sort: jest.fn().mockReturnThis(),
            limit: jest.fn().mockReturnThis(),
            lean: jest.fn().mockReturnThis(),
            exec: jest.fn().mockResolvedValue([{ _id: 'fixture', productName: 'Mouse', productPrice: 41000 }]),
        };
        const model = { find: jest.fn().mockReturnValue(productQuery) };
        const products = new ProductService(model as any, null, null, null);
        await expect(products.getChatbotProducts([ProductType.MOUSE], 50000)).resolves.toEqual([
            { id: 'fixture', name: 'Mouse', price: 41000 },
        ]);
        expect(model.find).toHaveBeenCalledWith({
            currency: 'KRW',
            productStatus: 'PROCESS',
            deletedAt: null,
            productLeftCount: { $gt: 0 },
            productType: { $in: ['MOUSE'] },
            productPrice: { $lte: 50000 },
        });
        expect(productQuery.select).toHaveBeenCalledWith('productName productPrice');
        expect(productQuery.limit).toHaveBeenCalledWith(4);
    });
});
