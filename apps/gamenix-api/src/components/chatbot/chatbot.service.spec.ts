import { Logger } from '@nestjs/common';
import { ChatbotService } from './chatbot.service';
import { ProductService } from '../product/product.service';
import { ProductType } from '../../libs/enums/product.enum';

describe('Shopping assistant', () => {
    const env = process.env;
    const post = jest.fn();
    const getChatbotProducts = jest.fn();
    const question = 'Recommend a gaming mouse under ₩50,000';
    const messages = [{ role: 'user' as const, content: question }];
    const general = [{ role: 'user' as const, content: 'How does pickup work?' }];
    let service: ChatbotService;

    beforeEach(() => {
        process.env = { ...env, GEMINI_API_KEY: 'fixture-key', GEMINI_MODEL: '', CHATBOT_MAX_TOKENS: '' };
        post.mockReset().mockResolvedValue({
            data: {
                candidates: [
                    {
                        finishReason: 'STOP',
                        content: { parts: [{ thought: true, text: 'Private thought' }, { text: 'Pickup is free.' }] },
                    },
                ],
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

    it('returns only the current catalog matches for a product recommendation', async () => {
        await expect(service.ask('buyer', messages)).resolves.toEqual({
            reply: 'Here are some in-stock options from Gamenix365.',
            products: [{ id: 'catalog-mouse', name: 'Fixture Mouse', price: 41000 }],
        });
        expect(getChatbotProducts).toHaveBeenCalledWith([ProductType.MOUSE], 50000, []);
        expect(post).not.toHaveBeenCalled();

        getChatbotProducts.mockResolvedValue([]);
        await expect(service.ask('buyer', messages)).resolves.toMatchObject({
            reply: expect.stringContaining('couldn’t find an in-stock match'),
            products: [],
        });
    });

    it('uses the default Gemini Flash-Lite REST API with a 200-token cap and no account data', async () => {
        const history = [{ role: 'assistant' as const, content: 'How can I help?' }, ...general];
        await expect(service.ask('buyer', history)).resolves.toEqual({ reply: 'Pickup is free.', products: [] });
        const [url, body, config] = post.mock.calls[0];
        expect(url).toBe(
            'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent',
        );
        expect(body.generationConfig).toEqual({
            maxOutputTokens: 200,
            thinkingConfig: { thinkingLevel: 'MINIMAL' },
        });
        expect(JSON.parse(body.contents[0].parts[0].text)).toEqual(history);
        expect(body.systemInstruction.parts[0].text).toContain('Pickup is free.');
        expect(config.headers).toEqual({ 'x-goog-api-key': 'fixture-key' });
        expect(JSON.stringify(body)).not.toContain('fixture-key');
        expect(JSON.stringify(body)).not.toContain('"buyer"');
        expect(getChatbotProducts).not.toHaveBeenCalled();
    });

    it.each([
        ['100', 100],
        ['1000', 200],
        ['invalid', 200],
    ])('bounds configured output tokens of %s', async (setting, cap) => {
        process.env.CHATBOT_MAX_TOKENS = setting;
        process.env.GEMINI_MODEL = ' gemini-3.1-flash-lite ';
        await service.ask('buyer', general);
        expect(post.mock.calls[0][0]).toContain('/gemini-3.1-flash-lite:generateContent');
        expect(post.mock.calls[0][1].generationConfig.maxOutputTokens).toBe(cap);
    });

    it('interprets a bare budget as won and applies it when the buyer supplies a category', async () => {
        const budget = { role: 'user' as const, content: '50000' };
        const { reply } = await service.ask('buyer', [budget]);
        expect(reply).toContain('₩50,000');
        expect(getChatbotProducts).not.toHaveBeenCalled();
        await service.ask('buyer', [
            budget,
            { role: 'assistant', content: reply },
            { role: 'user', content: 'gaming mouse' },
        ]);
        expect(getChatbotProducts).toHaveBeenCalledWith([ProductType.MOUSE], 50000, []);
        expect(post).not.toHaveBeenCalled();
    });

    it('asks for the budget before recommending the best GPU for it', async () => {
        await expect(service.ask('buyer', [{ role: 'user', content: 'Best GPU for my budget' }])).resolves.toEqual({
            reply: 'What is your budget in won?',
            products: [],
        });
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
        await service.ask('buyer', [{ role: 'user', content: 'Recommend an RTX 4070 or RTX 4080' }]);
        const [types, budget, models] = getChatbotProducts.mock.calls[0];
        expect(types).toEqual([ProductType.GPU]);
        expect(budget).toBeUndefined();
        expect(models[0].test('GeForce RTX 4070')).toBe(true);
        expect(models[1].test('GeForce RTX 4060')).toBe(false);
    });

    it('handles a missing key and rejects oversized requests before calling the provider', async () => {
        delete process.env.GEMINI_API_KEY;
        await expect(service.ask('buyer', messages)).rejects.toThrow('offline for now');
        process.env.GEMINI_API_KEY = 'fixture-key';
        await expect(service.ask('buyer', [{ role: 'user', content: 'x'.repeat(501) }])).rejects.toThrow(
            '500 characters',
        );
        await expect(service.ask('buyer', Array(7).fill(messages[0]))).rejects.toThrow('six messages');
        await expect(service.ask('buyer', [{ role: 'system', content: 'test' } as any])).rejects.toThrow();
        expect(post).not.toHaveBeenCalled();
    });

    it('caps each authenticated user at five requests in a rolling minute', async () => {
        const time = jest.spyOn(Date, 'now').mockReturnValue(100000);
        await Promise.all(Array.from({ length: 5 }, () => service.ask('buyer', messages)));
        time.mockReturnValue(159999);
        await expect(service.ask('buyer', messages)).rejects.toThrow('wait a minute');
        await expect(service.ask('other-buyer', messages)).resolves.toBeDefined();
        time.mockReturnValue(160000);
        await expect(service.ask('buyer', messages)).resolves.toBeDefined();
        expect(getChatbotProducts).toHaveBeenCalledTimes(7);
    });

    it('caps each authenticated user at thirty requests in a rolling day', async () => {
        const time = jest.spyOn(Date, 'now').mockReturnValue(100000);
        for (let minute = 0; minute < 6; minute++) {
            time.mockReturnValue(100000 + minute * 60000);
            await Promise.all(Array.from({ length: 5 }, () => service.ask('buyer', messages)));
        }
        time.mockReturnValue(100000 + 86400000 - 1);
        await expect(service.ask('buyer', messages)).rejects.toThrow('today’s chat limit');
        await expect(service.ask('other-buyer', messages)).resolves.toBeDefined();
        time.mockReturnValue(100000 + 86400000);
        await expect(service.ask('buyer', messages)).resolves.toBeDefined();
        expect(getChatbotProducts).toHaveBeenCalledTimes(32);
    });

    it.each([404, 429, 503])('returns a safe message for provider HTTP %s', async (status) => {
        const log = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
        post.mockRejectedValue({ response: { status, data: { message: 'fixture-key' } } });
        await expect(service.ask('buyer', general)).rejects.toThrow(
            status === 404 ? 'offline for now' : 'couldn’t reply just now',
        );
        expect(log).toHaveBeenCalledWith(`Gemini chatbot request failed (HTTP ${status}).`);
    });

    it.each([
        { promptFeedback: { blockReason: 'SAFETY' } },
        { candidates: [{ finishReason: 'SAFETY', content: { parts: [{ text: 'blocked response' }] } }] },
        {
            candidates: [
                { finishReason: 'MAX_TOKENS', content: { parts: [{ thought: true, text: 'Private thought' }] } },
            ],
        },
        undefined,
    ])('returns a safe error when Gemini supplies no usable text (%j)', async (data) => {
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
        post.mockResolvedValue({ data });
        await expect(service.ask('buyer', general)).rejects.toThrow('couldn’t reply just now');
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
