const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ headless: false });
  const page = await browser.newPage();
  await page.goto('https://www.naukri.com/nlogin/login');
  await page.waitForTimeout(5000);
  const inputs = await page.$$eval('input', els => els.map(el => ({id: el.id, type: el.type, placeholder: el.placeholder, name: el.name, className: el.className})));
  console.log(inputs);
  await browser.close();
})();
