# Order System 2.0

## Release behavior

- New orders use `PLACED`, `CONFIRMED`, `COMPLETED` and `CANCELLED`. Payment state comes from the existing PortOne ledger. SHOP and ADMIN fulfillment writes follow explicit shipping and pickup transitions and record the actor and timestamp.
- The order and item snapshots are written in one MongoDB transaction. Each checkout key is bound to the buyer and the checkout payload. It replays the saved order for the same request. The buyer receives an order number derived from the unique internal ID.
- The server combines quantities for repeated items, checks active SHOP ownership and available stock, and snapshots product names, images, prices and quantities. The pricing calculation uses integer KRW. `getShippingPolicy` returns the authoritative quote for the selected products and fulfillment type.
- Below ₩50,000, delivery is ₩30,000 standard or ₩50,000 for a basket containing a chair or desk. The furniture fee applies once. Pickup and orders from ₩50,000 have free delivery. Saved orders keep the original fee and total.
- A verified capture confirms the order and deducts stock and awards one point in the same transaction as the payment-processing claim. A zero-total new order confirms at placement without a payment event. If the provider captures funds and confirmation cannot complete, stored capture evidence can be rechecked and the unshipped order can be refunded.
- An unpaid order is eligible for ordinary cancellation before checkout has been opened. Once a provider checkout has been issued, an unresolved payment stays available for verification or support. Paid orders can be cancelled before shipping when the provider supports a full refund. An order-level cancellation request blocks fulfillment while the provider outcome is unresolved. A verified refund finalizes cancellation and reverses the stock and point effects recorded by the new confirmation workflow. Shipped and delivered orders use support or returns.
- The buyer order history, details and tracking use server data. The SHOP queue is scoped to its owner. The ADMIN dashboard supports customer, SHOP, order number, status and date filters. Tracking is entered manually by a SHOP or ADMIN. Buyer and seller notifications link to authorized order details. Order placement still uses the existing invoice email.

## Historical orders

Original `PAUSE`, `PROCESS` and `FINISHED` values are retained for compatibility. Their known meanings are awaiting buyer confirmation, buyer-confirmed processing, and buyer-marked complete. The views present the corresponding order lifecycle status without inferring a provider payment or shipment. A prior captured or refunded payment is shown when verified ledger data exists. Other payment evidence is reserved for review. Existing USD amounts, references, item snapshots and stock/points effects remain on their source records. When a historical item lacks a snapshot, the UI can display available product data. Tracking events and delivery estimates are never fabricated.

The existing development URI was unavailable for a fresh record inspection. The compatibility mapping uses documented historical behavior and tests against historical record fixtures. This release performs no database record migration.

## Acceptance audit

| Feature | Backend status | Frontend status | Integration status | Verification status | Remaining work |
|---|---|---|---|---|---|
| Order, payment and fulfillment responsibilities | Completed | Completed | Completed | State transitions, GraphQL contracts and provider evidence exercised with fixtures | Run the staging lifecycle end to end |
| Order tracking and pickup | Completed | Completed | Completed | Recorded history, roles, timestamps and status constraints exercised with fixtures | Exercise with real SHOP-entered tracking in staging |
| Order placement, pricing, inventory and points | Completed | Completed | Completed | Duplicate line and checkout validation, shipping quote, transaction wiring, repeat protection and refund reversal fixtures | Exercise rollback and concurrency against transaction-capable MongoDB |
| Customer order management | Completed | Completed | Completed | Buyer ownership, checkout and payment actions, order details and filters | End-to-end browser validation with a staging account |
| SHOP management | Completed | Completed | Completed | SHOP scoping, shipment and pickup transitions, management routes | Staging check with two SHOP accounts |
| ADMIN management | Completed | Completed | Completed | ADMIN access, filters, history, payment metadata and cancellation authorization | Staging check with live order data |
| Cancellation and refunds | Completed for supported order states | Completed | Completed for supported order states | Unpaid cancellation, refund confirmation, deferred reversal and shipment restrictions exercised with fixtures | Live PortOne refund and uncertain-outcome recovery in sandbox |
| Notifications | Completed | Completed | Completed | State-change notifications use existing recipient rules. Browser fixture checks the seller order link. | Verify end-to-end delivery with configured notification and SMTP services |
| Multilingual tracking and controls | Completed | Completed | Completed | English, Korean and Russian order displays and date/currency fixtures | Staging accessibility and device regression |
| Live KakaoPay sandbox | Blocked by external configuration | Blocked by external configuration | Blocked by external configuration | Verification uses provider and browser SDK fixtures | Configure and exercise a real KakaoPay payment and refund |
| Shipped-order returns and automated provider reconciliation | Out of implementation scope | Out of implementation scope | Out of implementation scope | The current flow rejects ordinary cancellation after shipping and exposes manual verification for pending refunds | Route through support. Carrier integrations and return automation would require a separate task. |

## Completion estimate

The original 53 checks still carry equal weight. Each completed, exercised capability earns one point. Partial coverage earns half a point. A blocked live check earns zero.

| Area | Previous audit | Current estimate |
|---|---:|---:|
| Backend | 58% | 92% (11/12) |
| Frontend | 60% | 100% (10/10) |
| Payment integration | 75% | 81% (6.5/8) |
| Order tracking | 21% | 100% (7/7) |
| SHOP management | 0% | 100% (8/8) |
| ADMIN management | 0% | 100% (8/8) |
| Overall | 39% | 95% (50.5/53) |

Backend live MongoDB verification and live sandbox payment verification remain open. Recovery after an ambiguous provider response receives partial credit because the current flow supports a status recheck and support escalation.

## Sandbox setup and verification limits

Configure `PORTONE_V2_API_SECRET`, `PORTONE_STORE_ID` and `PORTONE_CHANNEL_KEY` privately on the backend. Set `NEXT_PUBLIC_PORTONE_STORE_ID` and `NEXT_PUBLIC_PORTONE_CHANNEL_KEY` for the frontend build. Use a transaction-capable staging database, the merchant's KakaoPay TEST channel, and the existing unique payment indexes. Run a real payment and a real refund against an unshipped order. Current backend provider guard allows nonproduction configurations. The user manages merchant credentials. The fee threshold remains ₩50,000 pending any future policy change.

Verification includes the API, batch and frontend TypeScript checks and builds, 342 backend Jest passes with four opt-in MongoDB tests skipped, eight frontend fixture scripts and validation of 76 frontend GraphQL operations with the current NestJS schema. Chrome fixtures passed for English at 1380px, Korean at 768px and Russian at 375px. Chrome also exercised the seller notification link and the SHOP and ADMIN order screens. The frontend build reports a shared locale payload above the 128 kB page-data advisory threshold. Live database transactions, SMTP delivery and a real provider payment or refund were outside the verified test scope.

## Changed files

Paths grouped by repository and directory. The shipping fee commit changes `apps/gamenix-api/src/libs/money.ts` and `apps/gamenix-api/src/components/order/order-email.spec.ts`.

| Repository | Directory | Files |
|---|---|---|
| Backend | `apps/gamenix-api/src/components/order` | `order.module.ts`, `order.resolver.ts`, `order.service.ts`, `order-email.spec.ts` |
| Backend | `apps/gamenix-api/src/components/payment` | `payment.module.ts`, `payment.resolver.ts`, `payment.service.ts`, `payment.service.spec.ts` |
| Backend | `apps/gamenix-api/src/components/mail` | `mail.templates.ts` |
| Backend | `apps/gamenix-api/src/libs/dto` | `order/order.ts`, `order/order.input.ts`, `order/shipping-policy.ts`, `order-item/order-item.ts`, `payment/payment.ts` |
| Backend | `apps/gamenix-api/src/libs/enums` | `order.enum.ts`, `payment.enum.ts`, `notification.enum.ts` |
| Backend | `apps/gamenix-api/src/schemas` | `Order.model.ts`, `OrderItem.model.ts` |
| Backend | `docs/ai` | `COMPLETED_TASKS.md`, `ORDER_SYSTEM_2.md` |
| Frontend | `apollo/user` | `order.ts`, `query.ts` |
| Frontend | `libs` | `order.ts`, `enums/order.enum.ts`, `types/order/order.ts` |
| Frontend | `libs/components/order` | `ManagedOrders.tsx`, `OrderActions.tsx`, `OrderItems.tsx` |
| Frontend | `libs/components` | `admin/AdminMenuList.tsx`, `layout/LayoutBasic.tsx`, `mypage/MyMenu.tsx`, `notifications/NotificationBell.tsx`, `payment/PortOneCheckout.tsx` |
| Frontend | `pages` | `orders/index.tsx`, `orders/process.tsx`, `orders/[orderId].tsx`, `_admin/orders/index.tsx`, `_admin/orders/[orderId].tsx`, `mypage/index.tsx`, `product/detail.tsx` |
| Frontend | `public/locales` | `en/common.json`, `kr/common.json`, `ru/common.json` |
| Frontend | `scripts` | `test-basket.cjs`, `test-payments.cjs` |
| Frontend | `scss/pc/order` | `order.scss` |

## Feature commits

- Backend `59c33e2` updated KRW delivery fees.
- Backend `925de68` completed lifecycle, tracking and order management.
- Frontend `2536458` connected buyer checkout, order history and tracking.
- Frontend `3a558f0` added SHOP and ADMIN order dashboards.
