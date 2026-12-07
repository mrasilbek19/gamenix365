const assert = require('node:assert/strict');
const { createHmac, randomBytes, randomUUID } = require('node:crypto');
const { Test } = require('@nestjs/testing');
const { ValidationPipe } = require('@nestjs/common');
const { getConnectionToken, getModelToken } = require('@nestjs/mongoose');
const { WsAdapter } = require('@nestjs/platform-ws');
const { HttpService } = require('@nestjs/axios');
const { graphqlUploadExpress } = require('graphql-upload');
const { mongo, Types } = require('mongoose');

const target = new URL(process.env.ACCEPTANCE_MONGO_URI ?? 'mongodb://127.0.0.1:27018/?replicaSet=gamenixDev');
if (
	target.protocol !== 'mongodb:' ||
	!['127.0.0.1', 'localhost'].includes(target.hostname) ||
	target.username ||
	target.password ||
	target.pathname !== '/' ||
	!target.searchParams.get('replicaSet')
) {
	throw new Error('Use a disposable unauthenticated loopback replica set with no database in ACCEPTANCE_MONGO_URI.');
}
const dbName = 'gamenix_acceptance_' + randomBytes(8).toString('hex');
target.pathname = '/' + dbName;
const dbUri = target.toString();
let base;
const storeId = 'fixture-store';
const channelKey = 'fixture-channel';
const secret = randomBytes(32);
Object.assign(process.env, {
	NODE_ENV: 'test',
	MONGO_TEST: dbUri,
	SECRET_TOKEN: randomBytes(32).toString('hex'),
	PORTONE_STORE_ID: storeId,
	PORTONE_CHANNEL_KEY: channelKey,
	PORTONE_V2_API_SECRET: 'fixture-api-secret',
	PORTONE_WEBHOOK_SECRET: 'whsec_' + secret.toString('base64'),
	PORTONE_TEST_PROOF_PAYMENT_ID: 'acceptance-proof',
});
delete process.env.MONGO_DEV;
delete process.env.MONGO_STAGING;
delete process.env.MONGO_PROD;
const { AppModule } = require('../apps/gamenix-api/src/app.module');

let interruptPreparation = false;
let interruptRefund = false;
const registered = new Map(),
	provider = new Map(),
	refunds = new Set();
const pathId = (url) => decodeURIComponent(new URL(url).pathname.split('/')[2]);
const httpService = {
	axiosRef: {
		async get(url) {
			const paymentId = pathId(url);
			if (paymentId === 'acceptance-proof') {
				return { data: { id: paymentId, storeId, channel: { key: channelKey, type: 'TEST', pgProvider: 'KAKAOPAY' } } };
			}
			const item = provider.get(paymentId);
			if (!item) throw { response: { status: 404, data: { type: 'PAYMENT_NOT_FOUND' } } };
			return { data: item };
		},
		async post(url, body, options) {
			const id = pathId(url),
				key = options.headers['Idempotency-Key'];
			if (url.endsWith('/pre-register')) {
				assert.equal(key, JSON.stringify('ready-' + id));
				if (interruptPreparation) {
					interruptPreparation = false;
					throw new Error('Fixture preregistration interrupted');
				}
				if (registered.has(id)) assert.equal(registered.get(id), body.totalAmount);
				registered.set(id, body.totalAmount);
			} else if (url.endsWith('/cancel')) {
				assert.equal(key, JSON.stringify('cancel-' + id));
				if (interruptRefund) {
					interruptRefund = false;
					throw new Error('Fixture refund interrupted');
				}
				assert.equal(body.currentCancellableAmount, body.amount);
				assert(!refunds.has(id), 'only one provider cancel request');
				refunds.add(id);
				const row = provider.get(id);
				provider.set(id, {
					...row,
					status: 'CANCELLED',
					amount: { ...row.amount, cancelled: body.amount },
					cancelledAt: new Date().toISOString(),
				});
			} else throw Error('Unexpected payment transport call');
		},
	},
};
function caseNote(message) {
	console.log('ACCEPTANCE ' + message);
}

async function query(document, variables, account, deny = false) {
	const result = await fetch(base + '/graphql', {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
			...(account ? { Authorization: 'Bearer ' + account.accessToken } : {}),
		},
		body: JSON.stringify({ query: document, variables }),
	});
	const body = await result.json();
	if (deny) {
		assert(body.errors?.length, 'Expected operation to be rejected');
		return body.errors[0];
	}
	assert(!body.errors, JSON.stringify(body.errors));
	return Object.values(body.data)[0];
}
const signup = (nick, phone, memberType) =>
	query('mutation($input:MemberInput!){signup(input:$input){_id accessToken memberStatus}}', {
		input: {
			memberType,
			memberNick: nick,
			memberPhone: phone,
			memberPassword: 'Testpass123',
			...(memberType === 'SHOP' ? { shopName: nick + ' store' } : {}),
		},
	});
const updateMember = (admin, _id, changes, deny = false) =>
	query(
		'mutation($input:MemberUpdate!){updateMemberByAdmin(input:$input){_id memberType memberStatus}}',
		{ input: { _id, ...changes } },
		admin,
		deny,
	);
const newProduct = (shop, name, stock, price = 55000, deny = false) =>
	query(
		'mutation($input:ProductInput!){createProduct(input:$input){_id productLeftCount}}',
		{
			input: {
				productType: 'KEYBOARD',
				productName: name,
				productPrice: price,
				productLeftCount: stock,
				productImages: ['/img/homepage/keyboard.jpg'],
			},
		},
		shop,
		deny,
	);
const details = (actor, id, manage = false, deny = false) =>
	query(
		'query($id:String!,$manage:Boolean!){getOrderDetails(orderId:$id,manage:$manage){_id orderNumber orderTotal orderDelivery orderStatus lifecycleStatus paymentStatus fulfillmentStatus carrierName trackingNumber history{type at} orderItems{itemName itemImage itemQuantity}}}',
		{ id, manage },
		actor,
		deny,
	);
const createOrder = (buyer, product, checkoutKey = randomUUID(), pickup = false) =>
	query(
		'mutation($input:OrderInput!){createOrder(input:$input){_id orderStatus orderTotal orderDelivery}}',
		{
			input: {
				checkoutKey,
				orderDeliveryType: pickup ? 'PICKUP' : 'DELIVERY',
				...(!pickup ? { orderAddress: 'Fixture street, Seoul' } : {}),
				orderItems: [{ productId: product._id, itemQuantity: 1 }],
			},
		},
		buyer,
	);
const prepare = (actor, id, deny = false) =>
	query(
		'mutation($id:String!){prepareOrderPayment(orderId:$id){paymentId totalAmount checkoutToken}}',
		{ id },
		actor,
		deny,
	);
const verify = (actor, id, deny = false) =>
	query(
		'mutation($id:String!){verifyOrderPayment(orderId:$id){verifiedSuccess status order{_id orderStatus}}}',
		{ id },
		actor,
		deny,
	);
const cancel = (actor, id, deny = false) =>
	query('mutation($id:String!){cancelOrder(orderId:$id){_id orderStatus}}', { id }, actor, deny);
const fulfill = (actor, id, status, options = {}, deny = false) =>
	query(
		'mutation($input:FulfillmentUpdate!){updateFulfillment(input:$input){_id fulfillmentStatus}}',
		{ input: { orderId: id, status, ...options } },
		actor,
		deny,
	);
const setPaid = (attempt, { bad = false, currency = 'KRW' } = {}) =>
	provider.set(attempt.paymentId, {
		id: attempt.paymentId,
		storeId,
		channel: { key: channelKey, type: 'TEST', pgProvider: 'KAKAOPAY' },
		customData: JSON.stringify({ checkoutToken: attempt.checkoutToken }),
		currency,
		transactionId: 'fixture-capture-' + attempt.paymentId,
		paidAt: new Date().toISOString(),
		amount: { total: attempt.totalAmount, paid: bad ? attempt.totalAmount - 1 : attempt.totalAmount, cancelled: 0 },
		method: { type: 'PaymentMethodEasyPay' },
		status: 'PAID',
	});
async function webhook(attempt, options = {}) {
	const payload = JSON.stringify({ type: 'Transaction.Paid', data: { paymentId: attempt.paymentId, storeId } });
	const id = options.id ?? randomUUID(),
		timestamp = Math.floor(Date.now() / 1000) - (options.stale ? 360 : 0);
	const sig = createHmac('sha256', secret).update(`${id}.${timestamp}.${payload}`).digest('base64');
	return (
		await fetch(base + '/webhooks/portone', {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				'webhook-id': id,
				'webhook-timestamp': String(timestamp),
				'webhook-signature': 'v1,' + sig,
			},
			body: options.tampered ? payload + ' ' : payload,
		})
	).status;
}

async function run(app) {
	const members = app.get(getModelToken('Member'));
	const products = app.get(getModelToken('Product'));
	const payments = app.get(getModelToken('Payment'));
	const db = app.get(getConnectionToken());
	const hello = await db.db.admin().command({ hello: 1 });
	assert.equal(hello.setName, target.searchParams.get('replicaSet'));
	await payments.createCollection();
	await payments.createIndexes();

	const suffix = Date.now().toString().slice(-4);
	const buyer = await signup('buyer' + suffix, '010001' + suffix, 'USER');
	const shop = await signup('shop' + suffix, '010002' + suffix, 'SHOP');
	const rival = await signup('rival' + suffix, '010003' + suffix, 'SHOP');
	const admin = await signup('admin' + suffix, '010004' + suffix, 'USER');
	await members.updateOne({ _id: admin._id }, { $set: { memberType: 'ADMIN' } });
	assert.equal(shop.memberStatus, 'PENDING');
	await newProduct(shop, 'Premature keyboard', 3, 55000, true);
	await updateMember(buyer, shop._id, { memberStatus: 'ACTIVE' }, true);
	await updateMember(admin, shop._id, { memberStatus: 'ACTIVE' });
	await updateMember(admin, rival._id, { memberStatus: 'ACTIVE' });
	await query('{getUnreadNotificationsCount}', {}, shop);
	caseNote('USER and SHOP signup, pending denial and approval with current ADMIN authority');

	const keyboard = await newProduct(shop, 'Fixture keyboard', 4);
	await query(
		'mutation($input:ProductUpdate!){updateProduct(input:$input){_id}}',
		{ input: { _id: keyboard._id, productPrice: 1 } },
		rival,
		true,
	);
	await members.updateOne({ _id: rival._id }, { $set: { memberStatus: 'BLOCK' } });
	await newProduct(rival, 'Blocked keyboard', 3, 55000, true);
	await members.updateOne({ _id: rival._id }, { $set: { memberStatus: 'ACTIVE' } });
	await members.updateOne({ _id: admin._id }, { $set: { memberType: 'USER' } });
	await updateMember(admin, rival._id, { memberStatus: 'BLOCK' }, true);
	await members.updateOne({ _id: admin._id }, { $set: { memberType: 'ADMIN' } });

	const orderKey = randomUUID();
	const order = await createOrder(buyer, keyboard, orderKey);
	assert.equal((await createOrder(buyer, keyboard, orderKey))._id, order._id);
	assert.equal(order.orderDelivery, 0);
	assert.equal((await details(buyer, order._id)).orderItems[0].itemName, 'Fixture keyboard');
	await details(rival, order._id, true, true);
	const remoteQueue = await query('query{getOrderCenter(input:{page:1,limit:10},manage:true){total}}', {}, rival);
	assert.equal(remoteQueue.total, 0);
	await prepare(rival, order._id, true);
	await fulfill(rival, order._id, 'PREPARING', {}, true);
	assert.equal((await details(shop, order._id, true))._id, order._id);
	assert.equal((await details(admin, order._id, true))._id, order._id);
	caseNote('real checkout replay, product snapshot and cross-SHOP product/order protections');

	const abandoned = await createOrder(buyer, keyboard);
	interruptPreparation = true;
	await prepare(buyer, abandoned._id, true);
	assert.equal((await cancel(buyer, abandoned._id)).orderStatus, 'CANCELLED');
	interruptPreparation = true;
	await prepare(buyer, order._id, true);
	const first = await prepare(buyer, order._id);
	const retry = await prepare(buyer, order._id);
	assert.equal(first.paymentId, retry.paymentId);
	assert.equal(await payments.countDocuments({ orderId: order._id }), 1);
	setPaid(first, { bad: true });
	await verify(buyer, order._id, true);
	setPaid(first, { currency: 'USD' });
	await verify(buyer, order._id, true);
	assert.equal((await products.findById(keyboard._id)).productLeftCount, 4);
	setPaid(first);
	assert.equal(await webhook(first, { tampered: true }), 401);
	assert.equal(await webhook(first, { stale: true }), 401);
	const deliveryId = randomUUID();
	assert.equal(await webhook(first, { id: deliveryId }), 204);
	assert.equal(await webhook(first, { id: deliveryId }), 204);
	await verify(buyer, order._id);
	assert.equal((await details(buyer, order._id)).orderStatus, 'CONFIRMED');
	assert.equal((await products.findById(keyboard._id)).productLeftCount, 3);
	assert.equal((await members.findById(buyer._id)).memberPoints, 1);
	caseNote('PortOne transport fixture, signed closed-tab recovery, amount check and once-only MongoDB stock/points');

	await fulfill(shop, order._id, 'PREPARING');
	await fulfill(shop, order._id, 'PACKED');
	await fulfill(shop, order._id, 'SHIPPED', { carrierName: 'Fixture carrier', trackingNumber: 'GAMENIX-TRACK' });
	await fulfill(shop, order._id, 'OUT_FOR_DELIVERY');
	await fulfill(shop, order._id, 'DELIVERED');
	await query('mutation($id:String!){confirmReceipt(orderId:$id){orderStatus}}', { id: order._id }, buyer);
	const shipped = await details(buyer, order._id);
	assert.equal(shipped.orderStatus, 'COMPLETED');
	assert.equal(shipped.trackingNumber, 'GAMENIX-TRACK');
	assert(shipped.history.some((stage) => stage.type === 'DELIVERED' && Date.parse(stage.at)));
	const review = await query(
		'mutation($input:ReviewInput!){createNewReview(input:$input){reviewRating}}',
		{ input: { reviewRefId: keyboard._id, reviewGroup: 'PRODUCT', reviewRating: 5, reviewMessage: 'Fixture review' } },
		buyer,
	);
	assert.equal(review.reviewRating, 5);
	const notifications = await query(
		'query{getNotifications(input:{page:1,limit:30,search:{}}){list{orderId notificationType}}}',
		{},
		buyer,
	);
	assert(
		notifications.list.some((entry) => entry.orderId === order._id && entry.notificationType === 'ORDER_DELIVERED'),
	);
	await cancel(buyer, order._id, true);
	caseNote('SHOP shipment, actual event timestamps, buyer completion and review, private lifecycle inbox');

	const refundOrder = await createOrder(buyer, keyboard, randomUUID(), true);
	const payment = await prepare(buyer, refundOrder._id);
	setPaid(payment);
	await verify(buyer, refundOrder._id);
	interruptRefund = true;
	await cancel(buyer, refundOrder._id, true);
	assert.equal((await cancel(buyer, refundOrder._id)).orderStatus, 'CONFIRMED');
	await payments.updateOne(
		{ paymentId: payment.paymentId },
		{ $set: { cancellationRequestedAt: new Date(Date.now() - 66_000) } },
	);
	assert.equal((await cancel(buyer, refundOrder._id)).orderStatus, 'CANCELLED');
	await cancel(buyer, refundOrder._id);
	assert.equal((await products.findById(keyboard._id)).productLeftCount, 3);
	assert.equal((await members.findById(buyer._id)).memberPoints, 1);
	assert.equal(refunds.size, 1);
	caseNote('separate paid order cancelled, full provider-fixture refund and transactional reversal');

	const last = await newProduct(shop, 'Last fixture keyboard', 1);
	const secondBuyer = await signup('buyer2' + suffix, '010005' + suffix, 'USER');
	const buyers = [buyer, secondBuyer];
	const contenders = await Promise.all(buyers.map((account) => createOrder(account, last)));
	const attempts = await Promise.all(contenders.map((entry, i) => prepare(buyers[i], entry._id)));
	attempts.forEach((entry) => setPaid(entry));
	const outcomes = await Promise.all(contenders.map((entry, i) => verify(buyers[i], entry._id)));
	assert.deepEqual(outcomes.map((result) => result.order.orderStatus).sort(), ['CANCELLED', 'CONFIRMED']);
	assert.equal((await products.findById(last._id)).productLeftCount, 0);
	const finalPoints = await members
		.find({ _id: { $in: buyers.map((account) => account._id) } })
		.lean()
		.exec();
	assert.equal(
		finalPoints.reduce((total, member) => total + member.memberPoints, 0),
		2,
	);
	assert.equal(refunds.size, 2);
	caseNote('one of two competing captures fulfilled, the other automatically refunded; stock and points held');

	const pickup = await createOrder(buyer, keyboard, randomUUID(), true);
	assert.equal(pickup.orderDelivery, 0);
	const pickupPayment = await prepare(buyer, pickup._id);
	setPaid(pickupPayment);
	await verify(buyer, pickup._id);
	await fulfill(shop, pickup._id, 'PREPARING');
	await fulfill(shop, pickup._id, 'READY_FOR_PICKUP');
	await fulfill(shop, pickup._id, 'PICKED_UP');
	assert.equal((await details(buyer, pickup._id)).orderStatus, 'COMPLETED');
	caseNote('pickup with zero shipping and seller-confirmed collection');

	const entry = await query(
		'mutation($input:SupportContentInput!){saveSupportContent(input:$input){_id}}',
		{ input: { kind: 'FAQ', title: 'Fixture FAQ', content: 'Fixture answer', published: true } },
		admin,
	);
	await query(
		'mutation($input:SupportContentInput!){saveSupportContent(input:$input){_id}}',
		{ input: { kind: 'NOTICE', title: 'Fixture notice', content: 'Fixture announcement', published: true } },
		admin,
	);
	const publicFaq = await query('query{getPublicSupport(input:{kind:FAQ,page:1}){list{_id title}}}', {});
	assert(publicFaq.list.some((row) => row._id === entry._id));
	const inquiry = await query(
		'mutation($input:SupportInquiryInput!){createSupportInquiry(input:$input){_id}}',
		{ input: { title: 'Private fixture inquiry', content: 'Buyer only' } },
		buyer,
	);
	await query('query{getPublicSupport(input:{kind:INQUIRY,page:1}){total}}', {}, null, true);
	assert.equal((await query('query{getMySupportInquiries(input:{page:1}){total}}', {}, shop)).total, 0);
	await query('query{getSupportByAdmin(input:{kind:INQUIRY,page:1}){total}}', {}, shop, true);
	await query(
		'mutation($input:SupportReplyInput!){replySupportInquiry(input:$input){_id}}',
		{ input: { _id: inquiry._id, reply: 'Fixture reply' } },
		admin,
	);
	assert.equal(
		(await query('query{getMySupportInquiries(input:{page:1}){list{reply}}}', {}, buyer)).list[0].reply,
		'Fixture reply',
	);
	caseNote('real support persistence, public publishing and owner-only inquiry replies');
	const defaultFaq = await query(
		'query { getPublicSupport(input:{kind:FAQ,page:1,category:"Orders",search:"pickup"}){list{_id title}} }',
		{},
	);
	const builtIn = defaultFaq.list.find((item) => item.title === 'How do delivery and pickup work?');
	assert(builtIn);
	await query(
		'mutation($input:SupportContentInput!){saveSupportContent(input:$input){_id}}',
		{
			input: {
				_id: builtIn._id,
				kind: 'FAQ',
				title: 'Pickup and delivery help',
				content: 'Private draft',
				published: false,
			},
		},
		admin,
	);
	assert.equal(
		(await query('query { getPublicSupport(input:{kind:FAQ,page:1,search:"Pickup and delivery help"}){total} }', {}))
			.total,
		0,
	);
	await query('mutation { revokeSessions }', {}, buyer);
	await query('{checkAuth}', {}, buyer, true);
	const relogin = await query('mutation($input:LoginInput!){login(input:$input){_id accessToken}}', {
		input: { memberNick: 'buyer' + suffix, memberPassword: 'Testpass123' },
	});
	assert.equal(relogin._id, buyer._id);
	await query('{checkAuth}', {}, relogin);
	caseNote('ADMIN can unpublish a built-in FAQ and revoked JWTs fail until login');
}
(async () => {
	const module = await Test.createTestingModule({ imports: [AppModule] })
		.overrideProvider(HttpService)
		.useValue(httpService)
		.compile();
	const app = module.createNestApplication({ rawBody: true, logger: ['error'] });
	app.useGlobalPipes(new ValidationPipe());
	app.use(graphqlUploadExpress({ maxFileSize: 15_000_000, maxFiles: 10 }));
	app.useWebSocketAdapter(new WsAdapter(app));
	try {
		await app.listen(0, '127.0.0.1');
		base = await app.getUrl();
		await run(app);
		caseNote('all real database/API checks passed with fixture PortOne responses');
	} finally {
		try {
			await app.get(getConnectionToken()).dropDatabase();
		} finally {
			await app.close();
		}
	}
})().catch((error) => {
	console.error(error.message);
	process.exitCode = 1;
});
