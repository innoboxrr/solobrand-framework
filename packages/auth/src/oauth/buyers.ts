/**
 * The app's buyers, as its OAuth server needs them (P26-22-F2, piece 2). `@solobrand/buyers`'
 * provider binds it; this package does not import that one (no cycle). Unbound, only the app's users
 * can connect.
 */
import { token, type Token } from '@solobrand/core';
import type { HttpContext } from '@solobrand/http';

export interface OAuthBuyer {
  readonly id: number;
  readonly email: string;
}

export interface OAuthBuyers {
  /** The buyer signed in on this browser, or null. */
  current(ctx: HttpContext): Promise<OAuthBuyer | null>;
  /** The buyer as they are now; null when gone or blocked. */
  find(ctx: HttpContext, id: number): Promise<OAuthBuyer | null>;
  /**
   * From here on, this request is that buyer's (`currentBuyer` answers them), or nobody's with null:
   * a buyer cookie that travels with a connection's token never counts.
   */
  assume(ctx: HttpContext, id: number | null): Promise<OAuthBuyer | null>;
  /** A token only a page of this buyer's own session knows; null when signed out. */
  csrf(ctx: HttpContext): Promise<string | null>;
  /** Which ways of signing in work in this app right now. */
  ways(ctx: HttpContext): Promise<{ readonly google: boolean; readonly email: boolean }>;
  /** Where signing in with Google starts; it comes back to `next`. */
  googleUrl(next: string): string;
  /** Mails the sign-in link that comes back to `next`: the cookies to set, or null when it cannot. Never says whether the address may enter. */
  sendLink(ctx: HttpContext, email: string, next: string): Promise<readonly string[] | null>;
  /** Ends this browser's buyer session: the cookie to set. */
  signOut(ctx: HttpContext): Promise<string>;
}

export const oauthBuyersToken: Token<OAuthBuyers> = token<OAuthBuyers>('auth.oauth.buyers');
