export const DAILY_LIMIT_REACHED_CODE = 'DAILY_LIMIT_REACHED';

/** The per-minute limiter also answers 429, so the status alone does not mean "come back tomorrow". */
export async function isDailyLimitResponse(res: Response): Promise<boolean> {
  if (res.status !== 429) return false;
  const body = (await res.json().catch(() => null)) as { code?: string } | null;
  return body?.code === DAILY_LIMIT_REACHED_CODE;
}
