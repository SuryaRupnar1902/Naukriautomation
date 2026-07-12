const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto('https://www.naukri.com/nlogin/login');
  await page.waitForTimeout(5000);
  const html = await page.content();
  console.log(html.substring(0, 500));
  await page.screenshot({ path: 'login_page.png' });
  const inputs = await page.$$eval('input', els => els.map(el => ({id: el.id, type: el.type, placeholder: el.placeholder, name: el.name, className: el.className})));
  console.log('Inputs:', inputs);
  await browser.close();
})();
