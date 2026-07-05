import { loadData } from "../utils/loadData.js";
import settings from "../config/settings.js";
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
    .replace(/\s+/g, ' ')
    .replace(/^.*?,\s*/, '')
    .trim();

  const match = normalized.match(/^(\d{1,2})\s+([A-Za-zÀ-ÖØ-öø-ÿ]+)\s+(\d{4})$/);
  if (!match) return null;

  const [, day, monthName, year] = match;
  const monthMap = {
    Januari: '01', Februari: '02', Maret: '03', April: '04', Mei: '05', Juni: '06',
    Juli: '07', Agustus: '08', September: '09', Oktober: '10', November: '11', Desember: '12',
  };
  const month = monthMap[monthName];
  if (!month) return null;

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
    await memberDelete(client, secret, formHash, member.id);
    deleted.push(member.id);
    // Jeda aman anti-banned saat pre-fetch
    await sleep(Math.floor(Math.random() * 300) + 500); 
  }

  return deleted;
}

// OPTIMASI: Terima langsung object 'fileData' yang sudah di-load di awal, bukan path lagi
async function addMembers(client, fileData, secret, formHash) {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const added = [];

  for (const member of fileData.members) {
    await memberAdd(client, member, secret, formHash);
    added.push(member.nama || member.name || JSON.stringify(member));
    // Jeda aman anti-banned saat pre-fetch
    await sleep(Math.floor(Math.random() * 300) + 500); 
  }

  return { added, leader: fileData.leader };
}

// Gabungan utuh proses Warm-up sebelum war tiket dimulai
async function prepareAccountSession(account) {
  try {
    console.log(`⚙️ [Warm-up] Memulai inisialisasi akun: ${account.account_id}`);
    const client = createAccountClient(account.cookie, account.date_depart);
    
    // 1. Ambil hash network dan data file secara paralel
    const [keys, fileData] = await Promise.all([
      getSecretAndFormHash(client, account.date_depart),
      loadData(account.dataPath)
    ]);

    // 2. Registrasi hash ke sistem server
    await updateHash(client, keys.secret, keys.formHash);

    // 3. Bersihkan manifes lama yang tertinggal di server
    console.log(`🧹 [${account.account_id}] Membersihkan member lama...`);
    await deleteExistingMembers(client, keys.secret, keys.formHash);

    // 4. Input ulang semua member baru (Melemparkan langsung objek fileData)
    console.log(`➕ [${account.account_id}] Mendaftarkan semua member dari file JSON...`);
    const { leader } = await addMembers(client, fileData, keys.secret, keys.formHash);

    console.log(`✨ [${account.account_id}] Setup Selesai! Anggota & Leader siap tempur.`);

    // Return semua state penting ke dalam RAM Memory untuk langsung dipakai saat submitBooking
    return {
      success: true,
      client,
      secret: keys.secret,
      formHash: keys.formHash,
      leader: leader, 
      account
    };
  } catch (error) {
    console.error(`❌ [Warm-up Gagal] Akun ${account.account_id}: ${error.message || error}`);
    return { success: false, account, error: error.message || error };
  }
}

export async function runBot() {
  console.log("🚀 Memulai inisialisasi & warm-up akun...");
  const masterConfig = await loadData("../data/master_config.json");
  
  // --- PHASE 1: WARM-UP (PRE-FETCHING) ---
  // Menyiapkan semua akun di awal sebelum war dimulai.
  const warmUpPromises = masterConfig.map(account => prepareAccountSession(account));
  const warmUpResults = await Promise.all(warmUpPromises);
  
  // Filter hanya akun yang berhasil melewati proses jabat tangan (handshake) awal
  const readyAccounts = warmUpResults.filter(res => res.success);
  console.log(`✅ Warm-up selesai. ${readyAccounts.length}/${masterConfig.length} akun siap perang.`);

  if (readyAccounts.length === 0) {
    console.error("🛑 Tidak ada akun yang siap dieksekusi. Bot berhenti.");
    return;
  }

  // Bungkus akun yang siap ke dalam Map Pending
  const pending = new Map(
    readyAccounts.map((item) => [item.account.account_id, item])
  );
  
  const months = getUniqueMonths(masterConfig);
  const RETRY_DELAY_MS = 200; // Diturunkan dari 2000ms ke 200ms agar super agresif saat gagal submit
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
        console.warn(`⚠️ Gagal cek kuota ${month}: ${error?.message || error}. Mengulang...`);
        continue;
      }

      const availableDates = parseQuotaHtml(html);

      if (!availableDates.length) {
        console.log("❌ Tidak ada kuota tersedia, lanjut pooling.");
      } else {
        console.log("✅ Kuota TERSEDIA pada tanggal:", availableDates.join(", "));
      }

      if (availableDates.length > 0) {
        const availableDateSet = new Set(
          availableDates.map((dateText) => parseQuotaDateToIso(dateText)).filter(Boolean)
        );

        // Ambil akun yang tanggal keberangkatannya cocok dengan kuota yang jebol
        const matchingEntries = [...pending.entries()]
          .filter(([_, session]) => availableDateSet.has(session.account.date_depart))
          .map(([accountId, session]) => ({ accountId, session }));

        if (!matchingEntries.length) {
          console.log(`⚠️ Kuota ada, tapi tidak ada akun yang cocok untuk tanggal tersebut.`);
          continue;
        }

        console.log(`🔔 MENGEKSEKUSI ${matchingEntries.length} AKUN SECARA AGRESIF!`);

        // --- PENGGANTI BATCHING SEKUENSIAL: POOL WORKER DINAMIS ---
        let activeWorkers = 0;
        let index = 0;
        
        const executeWorker = async (accountId, session) => {
          const deadline = Date.now() + TEN_MINUTES;
          let lastError = null;
          const captchaToken = ''; // Bypass token kosong sesuai konfigurasi kamu

          while (Date.now() < deadline) {
            try {
              // HANYA SUBMIT BOOKING YANG DIEKSEKUSI DI SINI (Instant hit!)
              const result = await submitBooking(
                session.client,
                session.secret,
                session.formHash,
                session.account.date_depart,
                session.account.date_arrival,
                captchaToken,
                session.leader
              );

              console.log(`🎯 [${accountId}] SUKSES BOOKING AMAN!`, result);
              pending.delete(accountId);
              return;
            } catch (err) {
              lastError = err;
              console.warn(`⚠️ [${accountId}] Gagal submit (retry otomatis):`, err.message || err);
              
              // Jika server mengembalikan respons tiket habis, langsung hentikan loop akun ini
              if (err.message?.includes("habis") || err.message?.includes("full")) {
                console.error(`❌ [${accountId}] Tiket habis di sistem.`);
                pending.delete(accountId); // Hapus dari antrean karena sudah sia-sia
                break;
              }
              
              // Jeda singkat (200ms) untuk mengantisipasi overload / rate limit sesaat
              await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
            }
          }
          console.error(`⏱️ [${accountId}] Batas waktu habis / gagal total.`);
        };

        // Mengatur Concurrency Limit secara mandiri tanpa library eksternal (menggantikan chunk/batch sekuensial)
        const workerPromises = [];
        const maxParallel = settings.maxParallelAccounts || 5;

        while (index < matchingEntries.length || activeWorkers > 0) {
          while (activeWorkers < maxParallel && index < matchingEntries.length) {
            const { accountId, session } = matchingEntries[index++];
            activeWorkers++;
            
            const promise = executeWorker(accountId, session).then(() => {
              activeWorkers--;
            });
            workerPromises.push(promise);
          }
          // Tunggu sampai salah satu worker selesai, agar slotnya bisa langsung diisi akun berikutnya
          await Promise.race(workerPromises);
        }
        
        // Pastikan seluruh sisa worker di pool ini tuntas sebelum lanjut cek kuota lagi
        await Promise.all(workerPromises);
      }

      if (pending.size === 0) break;

      const delay = randomPoolingDelay();
      console.log(`⏱ Menunggu ${delay} ms sebelum pooling ulang...`);
      await wait(delay);
    }
  }

  console.log("🎯 Proses selesai. Semua akun yang memungkinkan telah diproses.");
}