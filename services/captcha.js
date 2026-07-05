import settings from '../config/settings.js';
import { Solver } from '@2captcha/captcha-solver';

export async function solveCaptcha({ websiteURL, websiteKey, isInvisible = false, pollingInterval = 10, timeoutMs = 120000 }) {
  const apiKey = settings.captchaSolverApiKey;
  if (!apiKey) throw new Error('CAPTCHA_SOLVER_API_KEY not set in environment');

  const solver = new Solver(apiKey, pollingInterval);

  try {
    const res = await solver.recaptcha({ pageurl: websiteURL, googlekey: websiteKey });

    // Log task id when available
    if (res?.id) console.log('🔎 2Captcha task id:', res.id);

    // Normalize and return token when possible
    if (!res) throw new Error('Empty response from 2Captcha solver');
    if (typeof res === 'string') return res;
    if (res.request) return res.request;
    if (res.data) return res.data;
    if (res.solution?.gRecaptchaResponse) return res.solution.gRecaptchaResponse;

    return res;
  } catch (err) {
    throw new Error(`2Captcha solver error: ${err?.message || err}`);
  }
}
