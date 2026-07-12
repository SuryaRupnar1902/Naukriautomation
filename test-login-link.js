const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ headless: false });
  const page = await browser.newPage();
  await page.goto('https://www.naukri.com/');
  await page.waitForTimeout(5000);
  const links = await page.$$eval('a', els => els.map(el => ({id: el.id, text: el.innerText.trim(), className: el.className})).filter(el => el.text.toLowerCase().includes('login') || el.id.includes('login')));
  console.log(links);
  await browser.close();
})();
