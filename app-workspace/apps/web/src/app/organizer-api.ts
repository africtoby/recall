export type Profile = { wallet: string; name: string; expires: number };
export type AccountResponse = { profile: Profile | null };

export class OrganizerError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function organizerApi<T>(route: string, body?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch("/api/organizer/" + route, {
    cache: "no-store",
    credentials: "same-origin",
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(12000)]) : AbortSignal.timeout(12000),
    ...(body && {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  });
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    throw new OrganizerError(result.error ?? "Organizer accounts are unavailable.", response.status);
  }
  return response.json();
}

export function campaignTitle(title: string) {
  const safeTitle = Array.from(title.trim()).slice(0, 80).join("");
  return !/[\p{Cc}\p{Cf}@]/u.test(safeTitle) && !/^PASS-/i.test(safeTitle) ? safeTitle : undefined;
}

export async function attachFundedCampaign(code: string, hash: string, title: string) {
  const { profile } = await organizerApi<AccountResponse>("session");
  if (!profile || code.split(".")[0] !== profile.wallet) return false;
  const result = await organizerApi<{ status?: string; campaign?: { status: string } }>("attach-campaign", {
    code, hash, network: "testnet", title: campaignTitle(title),
  });
  if (result.campaign?.status !== "fresh") throw Error("Account sync pending");
  return true;
}
