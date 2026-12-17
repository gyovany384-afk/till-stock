// ============================================================
// Product pictures on the look-only page — 17 Dec 2026.
//
// The same camera strip as the staff page, through two look-only database
// functions. What would go wrong silently: the page reaching for the picture
// table (it is staff only), a camera that says "none" without asking, Back
// leaving the app with a picture up, or a picture left over the sign-in box.
//
//   node tests/viewer-pictures.test.cjs
// ============================================================
const fs = require('fs');
const os = require('os');
const path = require('path');

let jsdom = null;
for (const t of ['jsdom', path.join(os.homedir(), 'till-react', 'node_modules', 'jsdom')]) {
  try { jsdom = require(t); break; } catch (e) { /* keep looking */ }
}
if (!jsdom) { console.log('SKIPPED — jsdom not found (see tests/harness.cjs).'); process.exit(0); }
const HTML = fs.readFileSync(path.join(__dirname, '..', 'viewer.html'), 'utf8');

let failed = 0;
const ok = (name, cond, detail) => { if (!cond) failed += 1; console.log((cond ? '  ok   ' : '  FAIL ') + name + (!cond && detail !== undefined ? '  -> ' + JSON.stringify(detail) : '')); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const reply = (body, status = 200) => Promise.resolve({ ok: status >= 200 && status < 300, status, headers: { get: () => null }, json: () => Promise.resolve(body) });
const vrow = (id, size) => ({ id, product_code: 'C-' + id, size, brand: 'Invented ' + id, type: 'Car', qty: 4, price_cents: 9900, location: 'A1' });
const PIC = 'data:image/webp;base64,AAAA';

function boot(over = {}) {
  const state = Object.assign({ fail: false, pics: { a: [{ slot: 1, name: 'Tread', data: PIC }, { slot: 2, name: '<b>Side</b>', data: PIC }] } }, over);
  const calls = [];
  const dom = new jsdom.JSDOM(HTML, {
    runScripts: 'dangerously', url: 'https://example.test/till-stock/viewer.html',
    beforeParse(w) {
      w.__splashMinMs = 0;
      w.localStorage.setItem('till_stock_viewer_session_v1', JSON.stringify({ access_token: 't', refresh_token: 'r', expires_at: Date.now() + 3600000, email: 'v@x.test' }));
      w.fetch = (url, init = {}) => {
        const u = String(url);
        calls.push(u);
        if (u.indexOf('/rpc/is_viewer') !== -1) return reply(true);
        if (u.indexOf('/rpc/viewer_picture_list') !== -1) return state.fail ? reply({}, 500) : reply([{ product_id: 'a' }]);
        if (u.indexOf('/rpc/viewer_pictures') !== -1) return state.fail ? reply({}, 500) : reply(state.pics[JSON.parse(init.body).p_id] || []);
        if (u.indexOf('/rpc/viewer_products') !== -1) return reply([vrow('a', '225/65R17'), vrow('b', '195/65R15')], 206);
        return reply({}, 404);
      };
    },
  });
  return { w: dom.window, state, calls };
}
const $ = (w, sel) => w.document.querySelector(sel);
const all = (w, sel) => Array.from(w.document.querySelectorAll(sel));
const cam = (w, id) => $(w, '[data-pics="' + id + '"]');
const up = (w) => !$(w, '#pvWrap').hidden;
const click = async (w, el) => { el.click(); await wait(50); };

(async function run() {
  console.log('\nPictures on the look-only page\n');
  {
    const { w, calls } = boot();
    await wait(100);
    ok('each card has a camera on its left', all(w, '.row > .pics:first-child').length === 2);
    ok('blue where there are pictures, grey where none', cam(w, 'a').classList.contains('has') && !cam(w, 'b').classList.contains('has'));
    await click(w, cam(w, 'a'));
    ok('it opens the picture full screen', up(w) && Boolean($(w, '#pvStage img')));
    ok('both picture buttons, a name written as markup shown as text', all(w, '#pvTabs button').length === 2 && !$(w, '#pvTabs b'));
    ok('the picture table is never asked for', !calls.some((u) => /\/rest\/v1\/product_images/.test(u)), calls);
    await click(w, $(w, '[data-pv="close"]'));
    ok('the X closes it', !up(w));
    await click(w, cam(w, 'a'));
    w.history.back();
    await wait(80);
    ok('the Back button closes it', !up(w));
    await click(w, cam(w, 'b'));
    ok('a grey camera with none says so', !up(w) && /No pictures on this product yet/.test($(w, '#pvSay').textContent));
    w.close();
  }
  {
    const { w, state } = boot();
    await wait(100);
    state.fail = true;
    await click(w, cam(w, 'a'));
    ok('a picture that cannot be read offers Try again', Boolean($(w, '[data-pv="again"]')));
    state.fail = false;
    await click(w, $(w, '[data-pv="again"]'));
    ok('and Try again brings it', Boolean($(w, '#pvStage img')));
    w.document.getElementById('signOutBtn').click();
    await wait(60);
    ok('a sign-out takes the picture off the screen', !up(w) && !$(w, '#pvWrap img'));
    w.close();
  }
  console.log(failed ? '\n' + failed + ' FAILED' : '\nPASSED');
  process.exit(failed ? 1 : 0);
}());
