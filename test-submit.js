import 'dotenv/config';
import { loadData } from './utils/loadData.js';
import { processAccount } from './core/orchestrator.js';

async function runSubmitTest() {
  const masterConfig = await loadData('../data/master_config.json');
  const accounts = masterConfig;

  console.log(`🔧 Menjalankan submit paralel untuk ${accounts.length} akun...`);

  const results = await Promise.allSettled(
    accounts.map(async (account) => {
      const accountId = account.account_id || account.id || 'unknown';
      console.log(`▶️  Mulai submit ${accountId} | date_depart=${account.date_depart}`);

      try {
        const result = await processAccount(account);
        console.log(`✅ Selesai ${accountId}`);
        return { accountId, status: 'fulfilled', result };
      } catch (error) {
        console.error(`❌ Gagal ${accountId}:`, error?.message || error);
        return { accountId, status: 'rejected', error: error?.message || error };
      }
    }),
  );

  console.log('🎯 Hasil test submit paralel:');
  console.table(results.map((item) => ({ accountId: item.value?.accountId || item.reason?.accountId || 'unknown', status: item.status, info: item.status === 'fulfilled' ? JSON.stringify(item.value?.result) : item.reason?.error })));
}

runSubmitTest().catch((error) => {
  console.error('Fatal error saat menjalankan test submit:', error);
  process.exit(1);
});
