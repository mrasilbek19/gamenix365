import { Types } from 'mongoose';

export const builtInFaq = [
	{
		id: '000000000000000000000001',
		category: 'Products',
		title: 'How do I find gaming equipment?',
		content:
			'Search by product name, choose a category and set a price range. On mobile, open Filters to narrow your results.',
		kr: {
			title: '게임 장비를 어떻게 찾나요?',
			content:
				'상품명으로 검색하고 카테고리와 가격 범위를 선택하세요. 모바일에서는 필터를 열어 결과를 좁힐 수 있습니다.',
		},
		ru: {
			title: 'Как найти игровое оборудование?',
			content: 'Ищите по названию, выберите категорию и диапазон цен. На телефоне откройте фильтры.',
		},
	},
	{
		id: '000000000000000000000002',
		category: 'Products',
		title: 'How do I save a product?',
		content: 'Log in and select the heart on a product. Your saved products appear in My Favorites.',
		kr: {
			title: '상품을 어떻게 저장하나요?',
			content: '로그인한 후 상품의 하트를 누르세요. 저장한 상품은 찜한 상품에 표시됩니다.',
		},
		ru: {
			title: 'Как сохранить товар?',
			content: 'Войдите и нажмите сердечко на товаре. Он появится в избранном.',
		},
	},
	{
		id: '000000000000000000000003',
		category: 'Orders',
		title: 'Can I buy from different shops in one order?',
		content:
			'Each basket contains products from one shop. Complete or clear that basket before choosing products from another shop.',
		kr: {
			title: '한 주문으로 여러 상점에서 구매할 수 있나요?',
			content:
				'장바구니에는 한 상점의 상품만 담을 수 있습니다. 다른 상점의 상품을 담으려면 주문을 완료하거나 장바구니를 비우세요.',
		},
		ru: {
			title: 'Можно ли купить товары разных магазинов одним заказом?',
			content:
				'В корзине могут быть товары только одного магазина. Завершите заказ или очистите корзину перед покупкой у другого продавца.',
		},
	},
	{
		id: '000000000000000000000004',
		category: 'Orders',
		title: 'How do delivery and pickup work?',
		content:
			'Choose delivery or pickup during order processing. Delivery needs an address, and the estimated delivery fee is shown before confirmation.',
		kr: {
			title: '배송과 직접 수령은 어떻게 이용하나요?',
			content:
				'주문 처리 중 배송 또는 직접 수령을 선택하세요. 배송에는 주소가 필요하며 확인 전에 예상 배송비가 표시됩니다.',
		},
		ru: {
			title: 'Как работают доставка и самовывоз?',
			content:
				'При оформлении выберите доставку или самовывоз. Для доставки нужен адрес; расчётная стоимость показывается до подтверждения.',
		},
	},
	{
		id: '000000000000000000000005',
		category: 'Orders',
		title: 'Does confirming an order take an online payment?',
		content:
			'Saving an order does not collect payment. Verified KakaoPay payment confirms an eligible order automatically.',
		kr: {
			title: '주문 확인 시 온라인 결제가 되나요?',
			content: '주문 저장 시 결제되지 않습니다. 카카오페이 결제가 확인되면 해당 주문이 자동으로 확정됩니다.',
		},
		ru: {
			title: 'Списывается ли оплата при подтверждении заказа?',
			content:
				'Сохранение заказа не списывает деньги. Подтверждённая оплата KakaoPay автоматически подтверждает заказ.',
		},
	},
	{
		id: '000000000000000000000006',
		category: 'Orders',
		title: 'Where can I see my orders?',
		content: 'Log in and open Orders to see orders awaiting confirmation, in progress or completed.',
		kr: {
			title: '주문 내역은 어디서 보나요?',
			content: '로그인 후 주문 메뉴에서 확인 대기, 진행 중 또는 완료된 주문을 확인하세요.',
		},
		ru: {
			title: 'Где посмотреть свои заказы?',
			content: 'Войдите и откройте «Заказы», чтобы увидеть ожидающие подтверждения, текущие и завершённые заказы.',
		},
	},
	{
		id: '000000000000000000000007',
		category: 'Account',
		title: 'What is the difference between Username and Shop Name?',
		content:
			'Username is used to log in. Shop Name is the public business name shown to customers and can be edited separately after shop approval.',
		kr: {
			title: '사용자명과 상점명은 어떻게 다른가요?',
			content:
				'사용자명은 로그인에 사용됩니다. 상점명은 고객에게 표시되는 이름이며 상점 승인 후 별도로 수정할 수 있습니다.',
		},
		ru: {
			title: 'Чем имя пользователя отличается от названия магазина?',
			content:
				'Имя пользователя используется для входа. Название магазина видно покупателям; после одобрения магазина его можно изменить отдельно.',
		},
	},
	{
		id: '000000000000000000000008',
		category: 'Account',
		title: 'How can I update my profile?',
		content: 'Open My Page, choose My Profile and update your information or profile photo.',
		kr: {
			title: '프로필은 어떻게 수정하나요?',
			content: '마이 페이지에서 내 프로필을 선택해 정보나 프로필 사진을 수정하세요.',
		},
		ru: {
			title: 'Как изменить профиль?',
			content: 'Откройте личную страницу, выберите профиль и измените данные или фотографию.',
		},
	},
	{
		id: '000000000000000000000009',
		category: 'Events',
		title: 'How do I join a gaming event?',
		content:
			'Log in with an active user account, open a public event and apply for approval. Check My registrations for your application status.',
		kr: {
			title: '게임 이벤트에는 어떻게 참여하나요?',
			content:
				'활성 사용자 계정으로 로그인한 후 공개 이벤트에서 참가 승인을 신청하세요. 내 참가 신청에서 상태를 확인할 수 있습니다.',
		},
		ru: {
			title: 'Как принять участие в игровом событии?',
			content:
				'Войдите в активный пользовательский аккаунт, откройте публичное событие и подайте заявку. Статус доступен в ваших регистрациях.',
		},
	},
	{
		id: '00000000000000000000000a',
		category: 'Events',
		title: 'How do shops create events?',
		content:
			'An active approved SHOP account can open My Events to create and manage events. Events become public after approval.',
		kr: {
			title: '상점은 어떻게 이벤트를 만드나요?',
			content:
				'승인된 활성 SHOP 계정은 내 이벤트에서 이벤트를 생성하고 관리할 수 있습니다. 이벤트는 승인 후 공개됩니다.',
		},
		ru: {
			title: 'Как магазину создать событие?',
			content:
				'Активный одобренный SHOP-аккаунт может создавать события в разделе «Мои события». После одобрения события становятся публичными.',
		},
	},
	{
		id: '00000000000000000000000b',
		category: 'Support',
		title: 'How can I contact a seller about a product?',
		content:
			'Open the product detail page and use the phone number listed in the seller information. Keep the product name and order reference ready.',
		kr: {
			title: '상품에 대해 판매자에게 어떻게 연락하나요?',
			content: '상품 상세 페이지의 판매자 정보에 표시된 전화번호를 이용하세요. 상품명과 주문 번호를 준비해 주세요.',
		},
		ru: {
			title: 'Как связаться с продавцом по поводу товара?',
			content:
				'Откройте страницу товара и используйте номер телефона в информации о продавце. Подготовьте название товара и номер заказа.',
		},
	},
	{
		id: '00000000000000000000000c',
		category: 'Support',
		title: 'Can I request a refund through this website?',
		content:
			'Eligible orders can be cancelled and refunded before shipping from My Orders. Contact the shop for help with shipped orders.',
		kr: {
			title: '웹사이트에서 환불을 요청할 수 있나요?',
			content:
				'배송 전에는 내 주문에서 취소 및 환불 가능한 주문을 처리할 수 있습니다. 이미 발송된 주문은 상점에 문의하세요.',
		},
		ru: {
			title: 'Можно ли запросить возврат денег на сайте?',
			content:
				'Подходящие заказы можно отменить и вернуть оплату до отправки в разделе «Мои заказы». По отправленным заказам обращайтесь в магазин.',
		},
	},
].map(({ id, ...faq }) => ({
	...faq,
	_id: new Types.ObjectId(id),
	published: true,
	createdAt: null,
}));
