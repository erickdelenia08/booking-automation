import settings from '../config/settings.js';
import { getQuota } from './bromoApi.js';
import * as cheerio from 'cheerio';

async function retryWithBackoff(fn, retries = settings.maxNetworkRetries, delay = settings.retryDelayMs) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      const code = error?.code || error?.response?.status || 'UNKNOWN';
      if (attempt < retries) {
        const waitTime = delay * (attempt + 1);
        console.warn(`Retry ${attempt + 1}/${retries} after error (${code}): ${error.message || error}. Waiting ${waitTime} ms...`);
        await new Promise((resolve) => setTimeout(resolve, waitTime));
      }
    }
  }
  throw lastError;
}

export async function getQuotaHtml(yearMonth) {
  try {
    return await retryWithBackoff(() => getQuota(yearMonth));
  } catch (error) {
    console.warn(`Failed getQuotaHtml for ${yearMonth}: ${error.message || error}. Returning empty result.`);
    return '';
  }
}

export function parseQuotaHtml(html) {
  const availableDates = [];
  const $ = cheerio.load(html);

  $('tbody tr').each((_, el) => {
    const tanggal = $(el).find('td').eq(0).text().trim();
    const kuotaText = $(el).find('.text-green').text().trim();

    if (kuotaText) {
      availableDates.push(tanggal);
    }
  });

  return availableDates;
}

export function randomPoolingDelay() {
  return Math.floor(Math.random() * 2000) + 5000; // Jeda 4-9 detik
}

export async function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function checkQuota(account) {
  // Backward compatible stub, tidak lagi dipakai dari orchestrator utama.
  return {
    accountId: account.id,
    hasQuota: true,
    quotaRemaining: 1,
  };
}
