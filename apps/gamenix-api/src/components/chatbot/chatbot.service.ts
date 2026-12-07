import { HttpService } from '@nestjs/axios';
import {
    BadRequestException,
    HttpException,
    HttpStatus,
    Injectable,
    Logger,
    ServiceUnavailableException,
} from '@nestjs/common';
import { ChatbotMessageInput, ChatbotReply } from '../../libs/dto/chatbot/chatbot';
import { ProductType } from '../../libs/enums/product.enum';
import { shippingPolicy } from '../../libs/money';
import { ProductService } from '../product/product.service';

const categories: [ProductType, RegExp][] = [
    [ProductType.GPU, /\b(gpus?|graphics cards?|rtx|gtx|radeon|rx\s*\d{3,4})\b|그래픽\s*카드|видеокарт/i],
    [ProductType.MONITOR, /\bmonitors?\b|모니터|монитор/i],
    [ProductType.KEYBOARD, /\bkeyboards?\b|키보드|клавиатур/i],
    [ProductType.MOUSE, /\b(mouse|mice)\b(?!\s*pads?\b)|마우스|мыш[ьиек]/i],
    [ProductType.CHAIR, /\bchairs?\b|의자|кресл/i],
    [ProductType.DESK, /\bdesks?\b|책상|стол/i],
    [ProductType.CPU, /\b(cpus?|processors?)\b|프로세서|процессор/i],
    [ProductType.RAM, /\bram\b|램|оперативн/i],
    [ProductType.HEADPHONES, /\b(headsets?|headphones?|audio)\b|헤드셋|헤드폰|наушник/i],
    [ProductType.CONTROLLER, /\b(controllers?|gamepads?)\b|컨트롤러|게임패드|геймпад/i],
    [ProductType.ACCESSORY, /\b(accessor(?:y|ies)|mouse\s*pads?)\b|액세서리|аксессуар/i],
    [ProductType.PLAYSTATION, /\b(playstation|ps[45])\b|플레이스테이션/i],
    [ProductType.GAMING_PHONE, /\b(gaming phones?|smartphones?)\b|게이밍\s*폰|игров\w*\s+смартфон/i],
];

const instructions = [
    "You are Gamenix365's gaming marketplace assistant. Give short, practical advice in the user's language using plain text.",
    'Help with gaming equipment, technical comparisons and marketplace questions.',
    'The app handles catalog recommendations. Treat the following JSON as a conversation transcript and answer its final user message. Give general buying advice without quoting listings, prices, stock, shops, or private account information. Ask for a product category or budget if that would help.',
    'You cannot access private account or order information or perform actions. Direct account questions to support.',
    `Pickup is free. Delivery is free from KRW ${shippingPolicy.freeDeliveryThreshold}; below that, standard delivery is KRW ${shippingPolicy.standardDeliveryFee}, or KRW ${shippingPolicy.furnitureDeliveryFee} for furniture baskets.`,
].join(' ');

const findCategories = (text: string) => categories.filter(([, pattern]) => pattern.test(text)).map(([type]) => type);

function findBudget(text: string): number | undefined {
    const won = text.match(/₩\s*(\d[\d,]*)|(?:\b(?:krw|won)\s+)(\d[\d,]*)|(\d[\d,]*)\s*(만원|원|krw\b|won\b)/i);
    const plain = text.match(
        /(?:^\s*|\b(?:under|up to|below|budget(?: of| is)?|до)\s+)(\d[\d,]*)\s*(k)?\s*[.?!]?\s*$/i,
    );
    const digits = won ? (won[1] ?? won[2] ?? won[3]) : plain?.[1];
    const multiplier = won ? (won[4] === '만원' ? 10000 : 1) : plain?.[2] ? 1000 : 1;
    const amount = Number(digits?.replace(/,/g, '')) * multiplier;
    return Number.isSafeInteger(amount) && amount > 0 ? amount : undefined;
}

interface GeminiResponse {
    promptFeedback?: { blockReason?: string };
    candidates?: {
        finishReason?: string;
        content?: { parts?: { text?: string; thought?: boolean }[] };
    }[];
}

@Injectable()
export class ChatbotService {
    private readonly logger = new Logger(ChatbotService.name);
    private readonly requests = new Map<string, number[]>();
    private pruneAt = 0;

    constructor(
        private readonly http: HttpService,
        private readonly productService: ProductService,
    ) {}

    public async ask(memberId: string, messages: ChatbotMessageInput[]): Promise<ChatbotReply> {
        const latest = messages.at(-1);
        if (
            messages.length > 6 ||
            latest?.role !== 'user' ||
            messages.some(
                ({ role, content }) =>
                    !['user', 'assistant'].includes(role) ||
                    !content.trim() ||
                    Array.from(content).length > (role === 'user' ? 500 : 2000),
            )
        ) {
            throw new BadRequestException('Send up to six messages with at most 500 characters per question.');
        }

        const apiKey = process.env.GEMINI_API_KEY?.trim();
        if (!apiKey) throw new ServiceUnavailableException('I’m offline for now. Please try again later.');
        this.checkRateLimit(memberId);

        const question = latest.content.trim();
        const priorQuestion =
            messages
                .slice(0, -1)
                .reverse()
                .find(({ role }) => role === 'user')?.content ?? '';
        const budget = findBudget(question);
        const types = findCategories(question);
        const priorTypes = findCategories(priorQuestion);
        const priorBudget = findBudget(priorQuestion);
        const categoryFollowUp = types.length > 0 && !priorTypes.length && priorBudget !== undefined;
        const shopping =
            categoryFollowUp ||
            budget !== undefined ||
            /\b(recommend|best|buy|in stock|available|price|looking for)\b|추천|가격|купить|посоветуй|лучш/i.test(
                question,
            );
        const productTypes = types.length || budget === undefined ? types : priorTypes;
        const maxPrice = budget ?? (categoryFollowUp ? priorBudget : undefined);

        if (budget !== undefined && !productTypes.length) {
            return {
                reply: `What kind of gaming gear are you looking for with ₩${budget.toLocaleString('en-US')}?`,
                products: [],
            };
        }
        if (productTypes.length && maxPrice === undefined && /\bmy budget\b|예산에|мой бюджет/i.test(question)) {
            return { reply: 'What is your budget in won?', products: [] };
        }

        if (shopping && productTypes.length) {
            const models = [...question.matchAll(/\b(rtx|gtx|rx)\s*(\d{3,4})(?:\s+(ti|super|xtx?))?\b/gi)]
                .slice(0, 4)
                .map(
                    ([, prefix, number, suffix]) =>
                        new RegExp(`\\b${prefix}\\s*${number}${suffix ? `\\s+${suffix}` : ''}\\b`, 'i'),
                );
            try {
                const products = await this.productService.getChatbotProducts(productTypes, maxPrice, models);
                const reply = products.length
                    ? 'Here are some in-stock options from Gamenix365.'
                    : 'I couldn’t find an in-stock match. Try changing the category or budget.';
                return { reply, products };
            } catch {
                this.logger.warn('Chatbot catalog lookup failed.');
                throw new ServiceUnavailableException('I couldn’t reply just now. Please try again.');
            }
        }

        const model = process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite';
        const maxTokens = Number(process.env.CHATBOT_MAX_TOKENS || 200);
        const maxOutputTokens = Number.isInteger(maxTokens) && maxTokens > 0 ? Math.min(maxTokens, 200) : 200;
        try {
            const { data } = await this.http.axiosRef.post<GeminiResponse>(
                `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
                {
                    systemInstruction: { parts: [{ text: instructions }] },
                    // A rolling history can start with an assistant turn or contain consecutive roles.
                    contents: [
                        {
                            role: 'user',
                            parts: [
                                {
                                    text: JSON.stringify(
                                        messages.map(({ role, content }) => ({ role, content: content.trim() })),
                                    ),
                                },
                            ],
                        },
                    ],
                    generationConfig: {
                        maxOutputTokens,
                        thinkingConfig: { thinkingLevel: 'MINIMAL' },
                    },
                },
                { headers: { 'x-goog-api-key': apiKey }, timeout: 15_000, maxRedirects: 0 },
            );
            const candidate = data?.candidates?.[0];
            const reply = candidate?.content?.parts
                ?.filter(({ text, thought }) => typeof text === 'string' && !thought)
                .map(({ text }) => text)
                .join('')
                .trim();
            if (
                !data?.promptFeedback?.blockReason &&
                reply &&
                ['STOP', 'MAX_TOKENS'].includes(candidate.finishReason)
            ) {
                return { reply, products: [] };
            }
            this.logger.warn('Gemini returned no usable chatbot reply.');
        } catch (error) {
            const status = error?.response?.status;
            this.logger.warn(
                Number.isInteger(status)
                    ? `Gemini chatbot request failed (HTTP ${status}).`
                    : 'Gemini chatbot request failed.',
            );
            if (status === 400 || status === 401 || status === 403 || status === 404) {
                throw new ServiceUnavailableException('I’m offline for now. Please try again later.');
            }
        }
        throw new ServiceUnavailableException('I couldn’t reply just now. Please try again.');
    }

    private checkRateLimit(memberId: string): void {
        const now = Date.now();
        const dayCutoff = now - 86_400_000;
        if (now >= this.pruneAt) {
            for (const [id, times] of this.requests) {
                if (times[times.length - 1] <= dayCutoff) this.requests.delete(id);
            }
            this.pruneAt = now + 60_000;
        }
        const recent = (this.requests.get(memberId) ?? []).filter((time) => time > dayCutoff);
        if (recent.length >= 30) {
            throw new HttpException(
                'You’ve reached today’s chat limit. Please try again later.',
                HttpStatus.TOO_MANY_REQUESTS,
            );
        }
        if (recent.filter((time) => time > now - 60_000).length >= 5) {
            throw new HttpException(
                'Please wait a minute before sending another message.',
                HttpStatus.TOO_MANY_REQUESTS,
            );
        }
        this.requests.set(memberId, [...recent, now]);
    }
}
