export function agyQuotaReset(text: string, at: number) {
  const match = /^⚠\ufe0f? Individual quota reached\. Please upgrade your subscription to increase your limits\. Resets in (?:(\d{1,3})h)?(?:(\d{1,2})m)?(?:(\d{1,2})s)?\.$/.exec(text.trim());
  if (!match || !match.slice(1).some(Boolean)) return;
  const [, hours, minutes, seconds] = match;
  const reset = at + ((Number(hours || 0) * 60 + Number(minutes || 0)) * 60 + Number(seconds || 0)) * 1000;
  return Number.isSafeInteger(reset) && at >= 0 && reset <= 8.64e15 ? reset : undefined;
}
