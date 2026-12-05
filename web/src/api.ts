const tokenKey = "backup.adminToken";

export const getToken = () => localStorage.getItem(tokenKey) ?? "";
export const setToken = (t: string) => (t ? localStorage.setItem(tokenKey, t) : localStorage.removeItem(tokenKey));

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (init.body !== undefined) headers["content-type"] = "application/json";
  const token = getToken();
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`/api${path}`, {
    method: init.method ?? (init.body !== undefined ? "POST" : "GET"),
    headers,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const issues = (json as { issues?: { path: string[]; message: string }[] }).issues;
    const msg = issues?.length
      ? issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ")
      : ((json as { error?: string }).error ?? `Request failed (${res.status})`);
    throw new ApiError(msg, res.status);
  }
  return json as T;
}

/** Download a persona's contact card, sending the auth header if one is set. */
export async function downloadVCard(personaId: string, name: string) {
  const token = getToken();
  const res = await fetch(`/api/personas/${personaId}/contact.vcf`, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) throw new ApiError("Couldn't create the contact card", res.status);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${name || "contact"}.vcf`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
