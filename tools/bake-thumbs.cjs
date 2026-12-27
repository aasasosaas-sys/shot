// 銃の一覧画像を作り直す。武器や見た目を変えたときに実行する。
// 先に python3 -m http.server 8000 を動かしておく: node tools/bake-thumbs.cjs [http://127.0.0.1:8000] [作り直す武器のid,...]
const { chromium } = require('playwright'), fs = require('fs'), path = require('path');
(async () => {
  const base = process.argv[2] ?? 'http://127.0.0.1:8000', out = path.join(__dirname, '../assets/guns');
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  const ids = await (await ctx.newPage()).goto(`${base}/README.md`).then(async () => {
    const { WEAPONS } = await import('../js/rules.js'), { SKINS } = await import('../js/collection.js');
    return [Object.keys(WEAPONS).filter((id) => !process.argv[3] || process.argv[3].split(',').includes(id)), Object.keys(SKINS)];
  });
  await Promise.all([0, 1, 2].map(async (k) => { // 3つに分けて並行して描く
    const page = await ctx.newPage(); await page.goto(`${base}/style.css`);
    for (const [i, id] of ids[0].entries()) {
      if (i % 3 !== k) continue;
      const list = await page.evaluate(async ([base, id, skins]) => { const v = (await import(`${base}/js/gun.js`)).gunView(); await v.ready; return skins.map((s) => [s, v.thumbnail(id, s)]); }, [base, id, ids[1]]);
      for (const [skin, url] of list) fs.writeFileSync(path.join(out, `${id}-${skin}.webp`), Buffer.from(url.split(',')[1], 'base64'));
    }
  }));
  await browser.close();
  console.log(`${ids[0].length * ids[1].length}枚`);
})();
