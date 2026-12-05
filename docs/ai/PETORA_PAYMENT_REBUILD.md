# Petora payment rebuild

The 2026-12-05 replacement uses PortOne V2 with a KakaoPay test channel. It supersedes the former direct KakaoPay activation instructions. See the [current setup guide](../../../gamenix365-next/docs/KAKAOPAY_SETUP.md).

## Source and compatibility

| Ref | Reused behavior |
| --- | --- |
| `petora-backend/apps/petora-api/src/components/payment/portone.service.ts` | PortOne V2 REST lookup, KRW verification, full cancellation and Petora's payment-method mapping. Adapted to Nest's existing HttpService, strict provider identity and amounts, sanitized errors, and fixed POST idempotency keys. |
| `petora-backend/apps/petora-api/src/components/payment/payment.module.ts` | Single payment module and provider service, extended only to register Gamenix's existing saved-order resolver, model and service. |
| `petora-next/libs/payment/portone.ts` | On-demand V2 browser SDK, public Store ID and Channel Key, Easy Pay request and phone normalization. The API supplies the saved order's payment identity, actual total and binding. |
| `petora-next/pages/checkout/index.tsx` | Desktop return and mobile redirect handling adapted into the Gamenix checkout component and routes. Gamenix reopens the existing order through its URL instead of using Petora's pending-basket local storage or creating an order after payment. |

Retired direct provider files include `direct-kakaopay.service.ts`, `direct-kakao-checkout.service.ts` and their specs, the direct GraphQL contract and its tests, `libs/dto/payment/kakao-checkout.ts`, `libs/schemas/KakaoPayPayment.model.ts`, frontend `libs/payment/kakaopay.ts` and `KakaoPayCheckout.tsx`. The replacement uses `Payment.model.ts` against the same physical `kakaoPayPayments` collection and preserves both unique order/payment indexes. Historical payment and order records are retained. A prior direct or old PortOne attempt blocks a new charge on that order and goes to manual review.

The server reads an authenticated owner's saved order, verifies its item prices and SHOP, persists one stable PortOne payment ID and preregisters the stored KRW total. PortOne's readback must match the store, exact TEST KakaoPay channel, amount, currency and binding before the backend marks it paid. Full cancellation is claimed once. Verification and cancellation are ordered with optimistic version checks. Positive KRW orders can still be confirmed only after verified payment, with payment claim, order state, inventory deduction and buyer points in one MongoDB transaction. Historical USD orders and zero-total orders retain their prior behavior. Token-based authorization, shipping, pickup and checkout visual styling are preserved.

## Verification

Node 20 backend API and batch TypeScript checks/builds and frontend Yarn TypeScript/build passed in isolated source trees. Backend Jest had 332 passes and four opt-in MongoDB skips. All eight frontend scripts passed. Offline Nest dependency injection and all 73 frontend GraphQL documents passed. Developer test credentials remain to be configured. No provider payment or refund request, application database write or deployment was performed.
