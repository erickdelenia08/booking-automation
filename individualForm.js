import settings from "./config/settings.js";
import {
  createAccountClient,
  getQuota,
  getSecretAndFormHash,
  validateForm,
  memberDelete,
  memberAdd,
  submitBooking,
  getAllMember,
  updateHash,
} from "./services/bromoApi.js";
import { parseQuotaHtml } from "./services/checker.js";
import { loadData } from "./utils/loadData.js";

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
  if (!match) {
    return null;
  }

  const [, day, monthName, year] = match;
  const monthMap = {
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
  const month = monthMap[monthName];
  if (!month) {
    return null;
  }

  return `${year}-${month}-${String(day).padStart(2, "0")}`;
}

const date_depart = "2026-08-01";
const date_arrival = "2026-08-02";
const cookies = "p3rtio3kfpmu9eeug18bl4sjv9gi1co1";

const resp = await getQuota("2026-08");
console.log(resp);


const masterConfig = await loadData("../data/master_config.json");
const pending = new Map(
  masterConfig.map((account) => [account.account_id, account]),
);

const availableDates = parseQuotaHtml(resp);

if (!availableDates.length) {
  console.log("❌ Tidak ada kuota tersedia, lanjut pooling.");
} else {
  console.log("✅ Kuota tersedia pada tanggal:", availableDates.join(", "));
}

// Jika ada kuota di bulan ini, langsung eksekusi semua akun pending
if (availableDates.length > 0) {
  const availableDateSet = new Set(
    availableDates
      .map((dateText) => parseQuotaDateToIso(dateText))
      .filter(Boolean),
  );
  console.log(availableDateSet);

  const entries = [...pending.entries()].map(([accountId, account]) => ({
    accountId,
    account,
  }));

  const matchingEntries = entries.filter(({ account }) =>
    availableDateSet.has(account.date_depart),
  );

  if (!matchingEntries.length) {
    console.log(
      `⚠️ Kuota tersedia tetapi tidak ada akun dengan date_depart cocok: ${availableDates.join(", ")}`,
    );
    console.log("continue");
  }

  console.log(
    `🔔 Kuota tersedia — mengeksekusi ${matchingEntries.length} akun (paralel dengan batch size ${settings.maxParallelAccounts})`,
  );
}

// const client = await createAccountClient(cookies, date_depart);

// const { secret, formHash } = await getSecretAndFormHash(client, date_depart);

// console.log("-> update_hash...");
// const resUpdate = await updateHash(client, secret, formHash);

// const res_grid = await getAllMember(client, secret);
// console.log(res_grid);

// const existingMembers = res_grid?.data ?? [];
// console.log(`✓ Existing members: ${existingMembers.length}`);

// const randomDelay = (min, max) =>
//   Math.floor(Math.random() * (max - min + 1)) + min;
// const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// for (const member of existingMembers) {
//   const res = await memberDelete(client, secret, formHash, member.id);

//   if (!res.ok || res.data?.success === false) {
//     // throw new Error(res.data?.message ?? `HTTP ${res.status}`);
//     console.log(res.data?.message ?? `HTTP ${res.status}`);
//   }
//   console.log(
//     `✓ Deleted member: ${member.id} – ${member.nama ?? member.name ?? ""}`,
//   );
//   //   await validateForm(client, secret, formHash);
//   await sleep(randomDelay(200, 500));
// }

// const data = await loadData("../data/geri.json");

// for (const member of data.members) {
//   console.log("member ", member);

//   const res = await memberAdd(client, member, secret, formHash);

//   if (!res.ok || res.data?.success === false) {
//     console.log(res.data?.message ?? `HTTP ${res.status}`);
//     //   throw new Error(res.data?.message ?? `HTTP ${res.status}`);
//   }
//   console.log(`✓ Added member: ${member.nama}`);
//   await sleep(randomDelay(200, 500));
// }

// const res_submit = await submitBooking(
//   client,
//   secret,
//   formHash,
//   date_depart,
//   date_arrival,
//   "",
//   data.leader,
// );

// console.log(res_submit);
