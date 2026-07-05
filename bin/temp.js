import { loadData } from "../utils/loadData.js";
import settings from "../config/settings.js";
import {
  createAccountClient,
  getSecretAndFormHash,
  validateForm,
  getAllMember,
  memberDelete,
  memberAdd,
  submitBooking,
  updateHash,
} from "../services/bromoApi.js";
import { solveCaptcha } from "../services/captcha.js";
import {
  getQuotaHtml,
  parseQuotaHtml,
  randomPoolingDelay,
  wait,
} from "../services/checker.js";

function normalizeDate(dateString) {
  return dateString.trim();
}

function getUniqueMonths(accounts) {
  return [
    ...new Set(accounts.map((account) => account.date_depart.slice(0, 7))),
  ];
}

function chunkArray(array, chunkSize) {
  const chunks = [];
  for (let i = 0; i < array.length; i += chunkSize) {
    chunks.push(array.slice(i, i + chunkSize));
  }
  return chunks;
}

function parseQuotaDateToIso(dateString) {
  const normalized = dateString
    .replace(/\s+/g, ' ')
    .replace(/^.*?,\s*/, '')
    .trim();

  const match = normalized.match(/^(\d{1,2})\s+([A-Za-zÀ-ÖØ-öø-ÿ]+)\s+(\d{4})$/);
  if (!match) {
    return null;
  }

  const [, day, monthName, year] = match;
  const monthMap = {
    Januari: '01', Februari: '02', Maret: '03', April: '04', Mei: '05', Juni: '06',
    Juli: '07', Agustus: '08', September: '09', Oktober: '10', November: '11', Desember: '12',
  };
  const month = monthMap[monthName];
  if (!month) {
    return null;
  }

  return `${year}-${month}-${String(day).padStart(2, '0')}`;
}

async function deleteExistingMembers(client, secret, formHash) {
  const resGrid = await getAllMember(client, secret);
  const existingMembers = resGrid?.data ?? [];

  if (!existingMembers.length) {
    return [];
  }

  const deleted = [];
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  for (const member of existingMembers) {
    const res = await memberDelete(client, secret, formHash, member.id);
    deleted.push(member.id);
    await sleep(Math.floor(Math.random() * 300) + 500);
  }

  return deleted;
}

async function addMembers(client, accountData, secret, formHash) {
  const data = await loadData(accountData.dataPath);
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const added = [];

  for (const member of data.members) {
    await memberAdd(client, member, secret, formHash);
    added.push(member.nama || member.name || JSON.stringify(member));
    await sleep(Math.floor(Math.random() * 300) + 500);
  }

  return { added, leader: data.leader };
}

export async function processAccount(account) {
  const client = createAccountClient(account.cookie, account.date_depart);

  const keys = await getSecretAndFormHash(client, account.date_depart);

  const resUpdate = await updateHash(client, keys.secret, keys.formHash);

  //   await deleteExistingMembers(client, secret, formHash);
  //   const { leader } = await addMembers(client, account, secret, formHash);
  const { leader } = await loadData(account.dataPath);

  // const websiteURL = `https://bromotenggersemeru.id/peraturan/semeru?date_depart=${account.date_depart}`;
  // const websiteKey = settings.recaptchaSiteKey;
  // const captchaToken = await solveCaptcha({
  //   websiteURL,
  //   websiteKey,
  //   isInvisible: false,
  //   pollingInterval: settings.captchaPoolingMs || 100,
  //   timeoutMs: settings.captchaTimeoutMs || 120000,
  // });

    const captchaToken=''

  console.log("ini token captchaa");
  console.log(captchaToken);

  const result = await submitBooking(
    client,
    keys.secret,
    keys.formHash,
    account.date_depart,
    account.date_arrival,
    captchaToken,
    leader,
  );

  return result;
}

export async function runBot() {
  const masterConfig = await loadData("../data/master_config.json");
  const pending = new Map(
    masterConfig.map((account) => [account.account_id, account]),
  );
  const months = getUniqueMonths(masterConfig);

  while (pending.size > 0) {
    for (const month of months) {
      if (pending.size === 0) break;

      console.log(`⏳ Cek kuota bulan ${month}...`);
      let html = "";

      try {
        html = await getQuotaHtml(month);
      } catch (error) {
        console.warn(
          `⚠️ Quota check failed for ${month}: ${error?.message || error}. Continuing pooling.`,
        );
      }

      const availableDates = parseQuotaHtml(html);

      if (!availableDates.length) {
        console.log("❌ Tidak ada kuota tersedia, lanjut pooling.");
      } else {
        console.log(
          "✅ Kuota tersedia pada tanggal:",
          availableDates.join(", "),
        );
      }

      // Jika ada kuota di bulan ini, langsung eksekusi semua akun pending
      if (availableDates.length > 0) {
        const availableDateSet = new Set(
          availableDates
            .map((dateText) => parseQuotaDateToIso(dateText))
            .filter(Boolean),
        );

        const entries = [...pending.entries()].map(([accountId, account]) => ({
          accountId,
          account,
        }));

        const matchingEntries = entries.filter(({ account }) =>
          availableDateSet.has(account.date_depart),
        );

        if (!matchingEntries.length) {
          console.log(
            `⚠️ Kuota tersedia tetapi tidak ada akun dengan date_depart cocok: ${availableDates.join(', ')}`,
          );
          continue;
        }

        console.log(
          `🔔 Kuota tersedia — mengeksekusi ${matchingEntries.length} akun (paralel dengan batch size ${settings.maxParallelAccounts})`,
        );

        const batches = chunkArray(matchingEntries, settings.maxParallelAccounts);
        const TEN_MINUTES = 10 * 60 * 1000;
        const RETRY_DELAY_MS = 2000;

        for (const batch of batches) {
          const workers = batch.map(({ accountId, account }) =>
            (async () => {
              const deadline = Date.now() + TEN_MINUTES;
              let lastError = null;
              while (Date.now() < deadline) {
                console.log(`🔄 [${accountId}] Mencoba eksekusi...`);
                try {
                  const result = await processAccount(account);
                  console.log(`✅ [${accountId}] Selesai:`, result);
                  pending.delete(accountId);
                  return { accountId, success: true, result };
                } catch (err) {
                  lastError = err;
                  console.warn(
                    `⚠️ [${accountId}] Gagal eksekusi (akan retry):`,
                    err.message || err,
                  );
                  // Jika masih ada waktu, tunggu lalu retry
                  await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
                }
              }
              console.error(
                `⏱ [${accountId}] Batas 10 menit tercapai tanpa progres — lanjutkan pooling.`,
              );
              return {
                accountId,
                success: false,
                error: lastError?.message || lastError,
              };
            })(),
          );

          await Promise.all(workers);
        }
      }

      if (pending.size === 0) {
        break;
      }

      const delay = randomPoolingDelay();
      console.log(`⏱ Menunggu ${delay} ms sebelum pooling ulang...`);
      await wait(delay);
    }
  }

  console.log("🎯 Semua akun sudah diproses.");
}
