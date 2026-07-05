import axios from "axios";
import settings from "../config/settings.js";
import qs from "qs";
import * as cheerio from "cheerio";

export function createAccountClient(cookie, dateDepart) {
  const client = axios.create({
    baseURL: "https://bromotenggersemeru.id/",
    timeout: settings.requestTimeoutMs || 15000,
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36",
      "Accept-Language": "en-US,en;q=0.9",
      Connection: "keep-alive",
    },
  });

  if (cookie) {
    client.defaults.headers.common["Cookie"] = `ci_session=${cookie}`;
  }

  client.interceptors.request.use(
    (config) => {
      const method = config.method.toUpperCase();
      // Tentukan URL halaman form utama sebagai acuan referer dinamis
      const formPageUrl = `https://bromotenggersemeru.id/booking/site/semeru?date_depart=${dateDepart}`;

      if (method === "GET") {
        // ➔ Skenario GET Halaman Form / Peraturan
        config.headers["Accept"] =
          "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8";
        
        // JIKA sedang me-request halaman form itu sendiri, pasang referer dari root/home.
        // Jika me-request yang lain, gunakan formPageUrl sebagai referer-nya.
        if (config.url.includes("booking/site/semeru")) {
          config.headers["Referer"] = "https://bromotenggersemeru.id/booking"; 
        } else {
          config.headers["Referer"] = "https://bromotenggersemeru.id/";
        }

        delete config.headers["Origin"];
        delete config.headers["X-Requested-With"];
      } else if (method === "POST") {
        // ➔ Skenario POST (Add/Delete member, Submit Booking)
        config.headers["Accept"] = "*/*";
        config.headers["Origin"] = "https://bromotenggersemeru.id";
        config.headers["X-Requested-With"] = "XMLHttpRequest";
        // Referer WAJIB mengarah ke halaman tempat form berada (beserta query date_depart-nya)
        config.headers["Referer"] = formPageUrl;
      }

      return config;
    },
    (error) => {
      return Promise.reject(error);
    },
  );

  return client;
}

export async function getQuota(yearMonth,  id_site = "8") {
  const anonClient = createAccountClient("");

  const payload = qs.stringify({
    action: "kapasitas",
    id_site: id_site,
    year_month: yearMonth,
  });

  const response = await anonClient.post("website/home/get_view", payload, {
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
  });

  return response.data;
}

/**
 * 3. AMBIL HALAMAN FORM (Scraping Secret & Hash)
 * Menerima objek 'accountClient' dari akun yang sedang diproses
 */
export async function fetchBookingForm(accountClient, dateDepart) {
  const response = await accountClient.get(
    `booking/site/semeru?date_depart=${dateDepart}`,
  );
  return response.data;
}

export async function memberAdd(accountClient, dataAnggota, secret, formHash) {
  const payload = qs.stringify({
    action: "member_update",
    secret: secret,
    form_hash: formHash,
    id: "",
    anggota_setuju: "0",
    id_country: "99",
    ...dataAnggota,
  });

  // Kirim data dengan header x-www-form-urlencoded
  const response = await accountClient.post("website/booking/action", payload, {
    headers: {
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
    },
  });
  return response.data;
}

export async function memberDelete(accountClient, secret, formHash, id_member) {
  const payload = qs.stringify({
    action: "member_delete",
    secret: secret,
    form_hash: formHash,
    id: id_member,
  });

  // Kirim data dengan header x-www-form-urlencoded
  const response = await accountClient.post("website/booking/action", payload, {
    headers: {
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
    },
  });
  return response.data;
}

export async function getAllMember(accountClient, secret) {
  const payload = qs.stringify({
    secret,
    draw: 4,
    columns: [
      {
        data: "nama",
        name: "",
        searchable: true,
        orderable: true,
        search: {
          value: "",
          regex: false,
        },
      },
      {
        data: "country",
        name: "",
        searchable: true,
        orderable: true,
        search: {
          value: "",
          regex: false,
        },
      },
    ],
    order: [
      {
        column: 0,
        dir: "asc",
      },
    ],
    start: 0,
    length: 10,
    search: {
      value: "",
      regex: false,
    },
  });
  const response = await accountClient.post("website/booking/grid", payload, {
    headers: {
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
    },
  });
  return response.data;
}

/**
 * 7. SUBMIT AKHIR (Booking Submit)
 */
export async function submitBooking(
  accountClient,
  secret,
  formHash,
  date_depart,
  date_arrival,
  captchaToken,
  leaderData,
) {
  const payload = qs.stringify({
    action: "do_booking",
    secret,
    form_hash: formHash,
    id_sector: "3",
    id_country: "99",
    leader_setuju: "0",
    termsCheckbox: "on",
    "table-member_length": "10",
    "g-recaptcha-response": captchaToken,
    date_depart: date_depart,
    date_arrival: date_arrival,
    ...leaderData,
  });

  const response = await accountClient.post("website/booking/action", payload, {
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
  });
  return response.data;
}

export async function getSecretAndFormHash(accountClient, dateDepart) {
  const url = `https://bromotenggersemeru.id/booking/site/semeru?date_depart=${dateDepart}`;
  const resHalaman = await accountClient.get(url);

  // 2. Scrape Kunci Rahasia
  const $ = cheerio.load(resHalaman.data);
  const rawJson = $(".cnt-page").text();

  if (!rawJson) {
    throw new Error(
      "Gagal ambil data! Lu belum klik 'Setuju' di T&C browser, atau cookie salah/mati.",
    );
  }

  try {
    const pageData = JSON.parse(rawJson);

    // Gunakan optional chaining (?.) untuk jaga-jaga kalau strukturnya berubah
    const secret = pageData?.booking?.secret;
    const formHash = pageData?.booking?.form_hash;

    if (!secret || !formHash) {
      throw new Error(
        "Struktur JSON berubah! Secret atau FormHash tidak ditemukan.",
      );
    }

    console.log(
      `🔑 [Scraper] Key Didapat -> Secret: ${secret.substring(0, 15)}... | FormHash: ${formHash.substring(0, 15)}...`,
    );
    return { secret, formHash };
  } catch (parseError) {
    // Jika rawJson isinya bukan JSON valid (misal malah teks error HTML biasa)
    throw new Error(`Gagal parsing data HTML ke JSON: ${parseError.message}`);
  }
}

export async function validateForm(accountClient,secret,formHash) {
    const payload=qs.stringify({
        action: 'validate_booking',
        secret:secret,
        form_hash:formHash
    })

    const response = await accountClient.post('website/booking/action', payload, {
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      }
    });

    console.log(`🔄 [Validator] Status Check:`, response.data);
    // return response.data
    
}

export async function updateHash(accountClient, secret, formHash) {
    const payload = qs.stringify({
        action: 'update_hash',
        secret: secret,
        form_hash: formHash
    });

    const response = await accountClient.post('website/booking/action', payload, {
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      }
    });
    
    // Kembalikan token baru (Gen-2) yang dikasih oleh server
    return response.data; 
}