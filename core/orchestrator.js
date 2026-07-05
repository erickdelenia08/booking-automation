import { loadData } from "../utils/loadData.js";
import settings from "../config/settings.js";
import { solveCaptcha } from "../services/captcha.js";
import {
  createAccountClient,
  getAllMember,
  getSecretAndFormHash,
  memberAdd,
  memberDelete,
  submitBooking,
  updateHash,
} from "../services/bromoApi.js";
import {
  getQuotaHtml,
  parseQuotaHtml,
  randomPoolingDelay,
  wait,
} from "../services/checker.js";

// OPTIMASI: Pindahkan map ke luar fungsi agar tidak dialokasikan ulang di memori setiap kali fungsi dipanggil
const MONTH_MAP = {
  Januari: "01",
  Februari: "02",
  Maret: "03",
  April: "04",
  Mei: "05",
  Juni: "06",
  Juli: "07",
  Agustus: "08",
  September: "09",
  Oktober: "10",
  November: "11",
  Desember: "12",
};

function normalizeDate(dateString) {
  return dateString.trim();
}

function getUniqueMonths(accounts) {
  return [
    ...new Set(accounts.map((account) => account.date_depart.slice(0, 7))),
  ];
}

function parseQuotaDateToIso(dateString) {
  const normalized = dateString
    .replace(/\s+/g, " ")
    .replace(/^.*?,\s*/, "")
    .trim();

  const match = normalized.match(
    /^(\d{1,2})\s+([A-Za-zÀ-ÖØ-öø-ÿ]+)\s+(\d{4})$/,
  );
  if (!match) return null;

  const [, day, monthName, year] = match;
  const month = MONTH_MAP[monthName];
  if (!month) return null;

  return `${year}-${month}-${String(day).padStart(2, "0")}`;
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
    await memberDelete(client, secret, formHash, member.id);
    deleted.push(member.id);
    // Jeda aman anti-banned saat pre-fetch warm-up
    await sleep(Math.floor(Math.random() * 300) + 500);
  }

  return deleted;
}

async function addMembers(client, fileData, secret, formHash) {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const added = [];

  for (const member of fileData.members) {
    await memberAdd(client, member, secret, formHash);
    added.push(member.nama || member.name || JSON.stringify(member));
    // Jeda aman anti-banned saat pre-fetch warm-up
    await sleep(Math.floor(Math.random() * 300) + 500);
  }

  return { added, leader: fileData.leader };
}

// Proses Warm-up sebelum war tiket dimulai
async function prepareAccountSession(account) {
  try {
    console.log(
      `⚙️ [Warm-up] Memulai inisialisasi akun: ${account.account_id}`,
    );
    const client = createAccountClient(account.cookie, account.date_depart);

    // 1. Ambil hash network dan data file secara paralel
    const [keys, fileData] = await Promise.all([
      getSecretAndFormHash(client, account.date_depart),
      loadData(account.dataPath),
    ]);

    // 2. Registrasi hash ke sistem server
    await updateHash(client, keys.secret, keys.formHash);

    // 3. Bersihkan manifes lama yang tertinggal di server
    console.log(`🧹 [${account.account_id}] Membersihkan member lama...`);
    await deleteExistingMembers(client, keys.secret, keys.formHash);

    // 4. Input ulang semua member baru mendahului war tiket
    console.log(
      `➕ [${account.account_id}] Mendaftarkan semua member dari file JSON...`,
    );
    const { leader } = await addMembers(
      client,
      fileData,
      keys.secret,
      keys.formHash,
    );

    console.log(
      `✨ [${account.account_id}] Setup Selesai! Anggota & Leader siap tempur.`,
    );

    // Mengembalikan state penting ke RAM untuk langsung ditembak saat kuota jebol
    return {
      success: true,
      client,
      secret: keys.secret,
      formHash: keys.formHash,
      leader: leader,
      account,
    };
  } catch (error) {
    console.error(
      `❌ [Warm-up Gagal] Akun ${account.account_id}: ${error.message || error}`,
    );
    return { success: false, account, error: error.message || error };
  }
}

export async function runBot() {
  console.log("🚀 Memulai inisialisasi & warm-up akun...");
  const masterConfig = await loadData("../data/master_config.json");

  // --- PHASE 1: WARM-UP (PRE-FETCHING) - OPTIMIZED ANTI-403 ---
  const warmUpResults = [];

  // Mengubah Promise.all menjadi sequential loop dengan jeda acak agar lolos proteksi firewall (WAF)
  for (const account of masterConfig) {
    const res = await prepareAccountSession(account);
    warmUpResults.push(res);

    // Beri jeda aman 1 sampai 2 detik antar akun, kecuali untuk akun terakhir
    if (masterConfig.indexOf(account) !== masterConfig.length - 1) {
      const staggerDelay = Math.floor(Math.random() * 1000) + 1000;
      console.log(
        `⏳ Menunggu jeda aman WAF ${staggerDelay}ms sebelum lanjut akun berikutnya...`,
      );
      await wait(staggerDelay);
    }
  }

  // Filter akun yang sukses melewati jabat tangan awal
  const readyAccounts = warmUpResults.filter((res) => res.success);
  console.log(
    `✅ Warm-up selesai. ${readyAccounts.length}/${masterConfig.length} akun siap perang.`,
  );

  if (readyAccounts.length === 0) {
    console.error("🛑 Tidak ada akun yang siap dieksekusi. Bot berhenti.");
    return;
  }

  // Bungkus akun siap tempur ke dalam Map Memory Pending
  const pending = new Map(
    readyAccounts.map((item) => [item.account.account_id, item]),
  );

  const months = getUniqueMonths(masterConfig);
  const RETRY_DELAY_MS = 200; // Agresivitas retry submit jika gagal (200ms)
  const TEN_MINUTES = 10 * 60 * 1000;

  // --- PHASE 2: POLLING & WAR ---
  while (pending.size > 0) {
    for (const month of months) {
      if (pending.size === 0) break;

      console.log(`⏳ Cek kuota bulan ${month}...`);
      let html = "";

      try {
        html = await getQuotaHtml(month);
      } catch (error) {
        console.warn(
          `⚠️ Gagal cek kuota ${month}: ${error?.message || error}. Mengulang...`,
        );
        continue; // Gagal network langsung skip/mengulang sekuensial bulan berikutnya
      }

      const availableDates = parseQuotaHtml(html);

      if (!availableDates.length) {
        console.log(`❌ Tidak ada kuota tersedia untuk bulan ${month}.`);
      } else {
        console.log(
          `✅ Kuota TERSEDIA pada tanggal:`,
          availableDates.join(", "),
        );
      }

      if (availableDates.length > 0) {
        const availableDateSet = new Set(
          availableDates
            .map((dateText) => parseQuotaDateToIso(dateText))
            .filter(Boolean),
        );

        // Cari seluruh akun yang tanggal keberangkatannya cocok dengan tanggal yang jebol
        const matchingEntries = [...pending.entries()]
          .filter(([_, session]) =>
            availableDateSet.has(session.account.date_depart),
          )
          .map(([accountId, session]) => ({ accountId, session }));

        if (!matchingEntries.length) {
          console.log(
            `⚠️ Kuota ada di bulan ${month}, tapi tidak ada akun yang cocok untuk tanggal tersebut.`,
          );
          continue;
        }

        console.log(
          `🔔 MENGEKSEKUSI ${matchingEntries.length} AKUN SEKALIGUS SECARA PARALEL!`,
        );

        // OPTIMASI SEJATI: Tembak semua akun yang cocok secara bersamaan menggunakan Promise.all tanpa antrean batching
        await Promise.all(
          matchingEntries.map(async ({ accountId, session }) => {
            const deadline = Date.now() + TEN_MINUTES;

            // FIX 1: Perbaikan scope dari 'account' menjadi 'session.account'
            const websiteURL = `https://bromotenggersemeru.id/peraturan/semeru?date_depart=${session.account.date_depart}`;
            const websiteKey = settings.recaptchaSiteKey;

            while (Date.now() < deadline) {
              try {
                console.log(
                  `🧩 [${accountId}] Sedang memecahkan CAPTCHA via 2Captcha...`,
                );

                // FIX 2: Pindahkan solveCaptcha ke dalam loop agar jika booking gagal/retry,
                // bot akan mengambil token baru yang segar, bukan token hangus.
                const captchaToken = await solveCaptcha({
                  websiteURL,
                  websiteKey,
                  isInvisible: false,
                  pollingInterval: settings.captchaPoolingMs || 5, // Catatan: Library @2captcha biasanya menerima hitungan DETIK (default 5)
                  timeoutMs: settings.captchaTimeoutMs || 120000,
                });

                console.log(
                  `🔑 [${accountId}] Token CAPTCHA didapat, langsung submit booking...`,
                );

                const result = await submitBooking(
                  session.client,
                  session.secret,
                  session.formHash,
                  session.account.date_depart,
                  session.account.date_arrival,
                  captchaToken,
                  session.leader,
                );

                if (result?.status === false) {
                  const message = result.message || "Unknown booking error";
                  console.warn(`⚠️ [${accountId}] Booking gagal:`, message);

                  if (/habis|full|quota tidak mencukupi/i.test(message)) {
                    console.error(
                      `❌ [${accountId}] Tiket habis / kuota grup tidak cukup. Drop akun.`,
                    );
                    pending.delete(accountId);
                    return;
                  }

                  // Jika gagal karena hal lain (misal server timeout), loop akan berputar dan solve captcha baru
                  await wait(RETRY_DELAY_MS);
                  continue;
                }

                console.log(`🎯 [${accountId}] SUKSES BOOKING AMAN!`, result);
                pending.delete(accountId);
                return;
              } catch (err) {
                const message = err.message || String(err);
                console.warn(
                  `⚠️ [${accountId}] Gagal submit/solve captcha (retry otomatis):`,
                  message,
                );

                if (/habis|full|quota tidak mencukupi/i.test(message)) {
                  console.error(
                    `❌ [${accountId}] Tiket habis / kuota grup tidak cukup. Drop akun.`,
                  );
                  pending.delete(accountId);
                  return;
                }

                await wait(RETRY_DELAY_MS);
              }
            }

            console.error(`⏱️ [${accountId}] Batas waktu habis / gagal total.`);
          }),
        );
      }

      if (pending.size === 0) break;

      // Jeda delay pooling berkala antar bulan
      const delay = randomPoolingDelay();
      console.log(`⏱ Menunggu ${delay} ms sebelum lanjut...`);
      await wait(delay);
    }
  }

  console.log(
    "🎯 Proses selesai. Semua akun yang memungkinkan telah diproses.",
  );
}
