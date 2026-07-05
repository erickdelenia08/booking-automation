export default {
  delayPoolingMs: 5000,
  captchaSolverApiKey: process.env.CAPTCHA_SOLVER_API_KEY || '',
  recaptchaSiteKey: '6LfSSv8rAAAAAKn9tubpTsVNfxDKKPU4H4XU6yVy',
  
  // FIX: Ubah ke detik (Second) dan set ke 3 atau 5 detik agar responsif
  captchaPoolingSec: 3, 
  captchaTimeoutMs: 120000,
  
  maxParallelAccounts: 3,
  requestTimeoutMs: 15000,
  maxNetworkRetries: 2,
  retryDelayMs: 1500,
  targetUrl: 'https://bromotenggersemeru.id/',
};