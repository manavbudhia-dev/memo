import { HttpError } from './api';

/** Plain-language error messages for people who aren't technical. */
export function friendly(e: unknown): string {
  if (e instanceof HttpError) {
    if (e.status === 401) return 'Aapka login khatam ho gaya. Settings mein dobara login karo.';
    if (e.status === 403) return 'Aapko iski permission nahi hai. Memo set up karne wale se poochho.';
    if (e.status === 404) return 'Ye cheez ab nahi mili. Shayad hata di gayi hai.';
    if (e.status >= 500) return 'Server mein thodi dikkat hai. Ek minute baad dobara try karo.';
    return e.message.replace(/^Server error \d+: /, '');
  }
  const msg = String((e as any)?.message ?? e ?? '');
  if (/network request failed|failed to fetch|timeout|aborted/i.test(msg)) return 'Internet nahi mil raha. Internet check karke dobara try karo.';
  return msg || 'Kuch gadbad ho gayi. Dobara try karo.';
}
