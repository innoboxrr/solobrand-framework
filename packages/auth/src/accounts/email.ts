/** E-mail is the account key: trimmed and lowercased everywhere, once. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isEmail(email: string): boolean {
  return email.length <= 255 && EMAIL.test(email);
}
