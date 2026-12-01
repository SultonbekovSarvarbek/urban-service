// Лёгкая шина событий: сервисный слой ничего не знает о Telegram,
// бот подписывается на изменения после коммита транзакции.
export interface RequestChange {
  requestId: number;
  from: string | null;
  to: string;
  actor: string;
}
type RequestHook = (e: RequestChange) => Promise<void> | void;
type SubscriptionHook = (e: { subscriptionId: number }) => Promise<void> | void;

const requestHooks: RequestHook[] = [];
const subscriptionHooks: SubscriptionHook[] = [];

export const onRequestChange = (h: RequestHook) => { requestHooks.push(h); };
export const onSubscriptionActivated = (h: SubscriptionHook) => { subscriptionHooks.push(h); };

export async function emitRequestChange(e: RequestChange): Promise<void> {
  for (const h of requestHooks) {
    try { await h(e); } catch (err) { console.error('[hook:request]', err); }
  }
}
export async function emitSubscriptionActivated(e: { subscriptionId: number }): Promise<void> {
  for (const h of subscriptionHooks) {
    try { await h(e); } catch (err) { console.error('[hook:subscription]', err); }
  }
}
