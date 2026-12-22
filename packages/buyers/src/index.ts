/**
 * @solobrand/buyers — an app's buyers, apart from its team (docs/buyers.md): sign-in by e-mail link
 * or Google through SoloBrand, their own session, `requireBuyer` for the app's buyer routes.
 */
export { BUYER_COOKIE, buyersProvider, currentBuyer, forgetLinkedIdentity, requireBuyer, safeNext, type BuyersProviderOptions } from './provider.js';
export { FRAMEWORK_COOKIES, BUYER_NEXT_COOKIE } from '@solobrand/auth';
export { buyersMessages } from './messages.js';
export { BUYER_COLUMNS, buyerMigrations } from './schema.js';
export {
  buyerByEmail,
  buyerById,
  buyerBySession,
  buyerView,
  endBuyerSession,
  findOrCreateBuyer,
  normalizeEmail,
  pruneBuyerSessions,
  setBuyerBlocked,
  startBuyerSession,
  type Buyer,
  type BuyerRow,
} from './service.js';
