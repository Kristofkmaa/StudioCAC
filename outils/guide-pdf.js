// Refait le PDF du guide remis aux clients : node outils/guide-pdf.js   (écrit guides/vos-comptes.pdf)
// Avec --images <dossier>, écrit aussi une image par page, pour relire la mise en page.
const { chromium } = require('playwright'), path = require('path');
(async () => {
  const racine = path.join(__dirname, '..'), b = await chromium.launch(), p = await b.newPage();
  await p.goto('file://' + path.join(racine, 'guides/vos-comptes.html'));
  await p.evaluate(() => document.fonts.ready);
  await p.pdf({ path: path.join(racine, 'guides/vos-comptes.pdf'), format: 'A4', printBackground: true, preferCSSPageSize: true });
  const i = process.argv.indexOf('--images');
  if (i > 0) {
    await p.setViewportSize({ width: 1000, height: 1300 });
    const pages = await p.$$('.page'), hauteurs = [];
    let n = 0;
    for (const s of pages) {
      n++;
      await s.screenshot({ path: path.join(process.argv[i + 1], 'guide-' + n + '.png') });
      hauteurs.push(await s.evaluate(e => Math.round(e.scrollHeight / e.clientWidth * 210)));
    }
    console.log('hauteur de chaque page en mm (297 au plus) :', hauteurs.join(', '));
  }
  await b.close();
  console.log('guides/vos-comptes.pdf refait');
})();
