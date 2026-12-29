export interface User {
  id: string;
  email: string;
  passwordHash: string;
  createdAt: Date;
}

/** Emails are stored in one canonical form so that uniqueness does not depend on the casing. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}
