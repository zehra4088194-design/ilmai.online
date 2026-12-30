// A Turnstile token belongs to one outbound auth request. Validation errors
// before sending do not consume it; successful auth must not launch a fresh
// challenge while navigation or the confirmation screen is taking over.
export function finishCaptchaAttempt({
  sent, succeeded, clear, reset,
}: { sent: boolean; succeeded: boolean; clear: () => void; reset: () => void }) {
  if (!sent) return;
  clear();
  if (!succeeded) reset();
}
