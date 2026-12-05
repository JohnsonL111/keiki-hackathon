import { get, id, now, run } from "./db.ts";

export type User = { id: string; name: string; phone: string; timezone: string; onboarded: boolean };

const toUser = (r: Record<string, unknown>): User => ({
  id: r.id as string,
  name: r.name as string,
  phone: r.phone as string,
  timezone: r.timezone as string,
  onboarded: Boolean(r.onboarded),
});

/**
 * The MVP is single-account: one user owns every persona on this deployment.
 * Multi-user support needs real sign-in plus phone verification, so that one
 * person can't point personas at someone else's number.
 */
export function getOrCreateUser(): User {
  const r = get("SELECT * FROM users ORDER BY created_at LIMIT 1");
  if (r) return toUser(r);
  const uid = id();
  run("INSERT INTO users (id, created_at) VALUES (?, ?)", uid, now());
  return toUser(get("SELECT * FROM users WHERE id = ?", uid)!);
}

export function getUser(userId: string): User | undefined {
  const r = get("SELECT * FROM users WHERE id = ?", userId);
  return r ? toUser(r) : undefined;
}

export function updateUser(userId: string, patch: Partial<Omit<User, "id">>) {
  const u = getUser(userId)!;
  const next = { ...u, ...patch };
  run(
    "UPDATE users SET name=?, phone=?, timezone=?, onboarded=? WHERE id=?",
    next.name, next.phone, next.timezone, next.onboarded ? 1 : 0, userId,
  );
  return getUser(userId)!;
}
