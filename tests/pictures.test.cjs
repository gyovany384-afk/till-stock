// ============================================================
// Product pictures on the staff phone — 17 Dec 2026.
//
// A camera strip down the left of each card opens the product's pictures full
// screen. Look only. What would go wrong silently: a tap on the camera that
// also opens a sale or a recount, a late picture list redrawing the list under
// a typed price, a grey camera saying "none" without asking, a picture screen
// left up over the sign-in box, and any write at all.
//
//   node tests/pictures.test.cjs
// ============================================================
const { phone, ok, finish, wait, row, reply } = require('./harness.cjs');

const PRODUCTS = [
  row({ id: 'a', size: '225/65R17', brand: 'Invented One', qty: 6, archived: false }),
  row({ id: 'b', size: '195/65R15', brand: 'Invented Two', qty: 5, archived: false }),
];
const PIC = 'data:image/webp;base64,AAAA';

function boot(over = {}) {
  const writes = [];
  const state = { list: [{ product_id: 'a', slot: 1 }, { product_id: 'a', slot: 2 }], fail: false,
    pics: { a: [{ slot: 1, name: 'Tread', data: PIC }, { slot: 2, name: '<b>Side</b>', data: PIC }] } };
  Object.assign(state, over);
  const r = phone({
    rows: PRODUCTS.map((p) => ({ ...p })),
    extra: (u, method) => {
      if (u.indexOf('/rest/v1/product_images') === -1) return undefined;
      if (method !== 'GET') writes.push(method + ' ' + u);
      if (state.fail) return reply({ message: 'nope' }, 500);
      const one = /product_id=eq\.([^&]+)/.exec(u);
      return reply(one ? (state.pics[decodeURIComponent(one[1])] || []) : state.list);
    },
  });
  r.state = state;
  r.writes = writes;
  return r;
}
const $ = (w, sel) => w.document.querySelector(sel);
const all = (w, sel) => Array.from(w.document.querySelectorAll(sel));
const cam = (w, id) => $(w, '[data-pics="' + id + '"]');
const up = (w) => !$(w, '#pvWrap').hidden;
const click = async (w, el) => { el.click(); await wait(40); };
const point = (w, el, type, x, y) => el.dispatchEvent(new w.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 }));

(async function run() {
  console.log('\nProduct pictures on the phone\n');

  {
    const { w, writes, sales, recounts } = boot();
    await wait(100);
    ok('each card has a camera', all(w, '#list [data-pics]').length === 2);
    ok('blue where there are pictures, grey where none', cam(w, 'a').classList.contains('has') && !cam(w, 'b').classList.contains('has'));

    await click(w, cam(w, 'a'));
    ok('the camera opens the pictures full screen', up(w) && Boolean($(w, '#pvStage img')));
    ok('it names the product', /225\/65R17/.test($(w, '#pvWrap').textContent) && /Invented One/.test($(w, '#pvWrap').textContent));
    ok('it did not open a sale or a recount', !$(w, '#list .sellpanel'));
    ok('a button for each picture, its name shown as typed', all(w, '#pvTabs button').length === 2 && all(w, '#pvTabs b').length === 0 && /<b>Side<\/b>/.test($(w, '#pvTabs').textContent));

    const stage = $(w, '#pvStage');
    point(w, stage, 'pointerdown', 100, 100); point(w, stage, 'pointerup', 100, 100);
    ok('a tap zooms in', /scale/.test($(w, '#pvStage img').style.transform));
    point(w, stage, 'pointerdown', 100, 100); point(w, stage, 'pointerup', 100, 100);
    ok('and a tap zooms out', $(w, '#pvStage img').style.transform === '');
    point(w, stage, 'pointerdown', 300, 100); point(w, stage, 'pointermove', 150, 105); point(w, stage, 'pointerup', 150, 105);
    ok('a swipe turns to the second picture', /Side/.test(($(w, '#pvTabs button.on') || {}).textContent || ''));

    await click(w, $(w, '#pvWrap [data-pv="close"]'));
    ok('the X closes it', !up(w));
    ok('nothing was written', !writes.length && !sales.length && !recounts.length);
    w.close();
  }

  {
    const { w } = boot();
    await wait(100);
    await click(w, cam(w, 'a'));
    w.history.back();
    await wait(80);
    ok('the phone’s Back button closes the pictures', !up(w));
    w.close();
  }

  {
    const { w } = boot();
    await wait(100);
    await click(w, $(w, '.row[data-id="b"] [data-side="sell"]'));
    ok('a sale panel is open', Boolean($(w, '#list .sellpanel')));
    await click(w, cam(w, 'a'));
    await click(w, $(w, '#pvWrap [data-pv="close"]'));
    ok('looking at pictures leaves the open sale as it was', Boolean($(w, '#list .sellpanel')));
    w.close();
  }

  {
    const { w, state } = boot();
    await wait(100);
    await click(w, cam(w, 'b'));
    ok('a grey camera with none says so and opens nothing', !up(w) && /No pictures on this product yet/.test($(w, '#pvSay').textContent));
    state.pics.b = [{ slot: 1, name: 'Image 1', data: PIC }];
    await click(w, cam(w, 'b'));
    ok('one added since the list was read is found, and the camera turns blue', up(w) && cam(w, 'b').classList.contains('has'));
    w.close();
  }

  {
    const { w, state } = boot();
    await wait(100);
    state.fail = true;
    await click(w, cam(w, 'a'));
    ok('a picture that cannot be read says so, with Try again', up(w) && Boolean($(w, '#pvWrap [data-pv="again"]')));
    state.fail = false;
    await click(w, $(w, '#pvWrap [data-pv="again"]'));
    ok('Try again brings the picture', Boolean($(w, '#pvStage img')));
    await click(w, $(w, '#pvWrap [data-pv="close"]'));
    state.fail = true;
    await click(w, cam(w, 'b'));
    ok('a grey camera that cannot be checked does not claim there are none', !up(w) && /Couldn’t check/.test($(w, '#pvSay').textContent));
    w.close();
  }

  {
    const { w } = boot({ fail: true });
    await wait(100);
    ok('the stock list still draws when the picture list cannot be read', all(w, '.row[data-id]').length === 2 && !$(w, '#list .pics.has'));
    w.close();
  }

  {
    const { w, state } = boot();
    await wait(100);
    state.pics.b = [{ slot: 1, name: 'Image 1', data: PIC }];
    // Tap the grey camera, then start a sale before the answer is in.
    cam(w, 'b').click();
    const sell = $(w, '.row[data-id="a"] [data-side="sell"]');
    point(w, sell, 'pointerdown', 10, 10); sell.click();
    await wait(60);
    ok('a late answer does not cover a sale started meanwhile', !up(w) && Boolean($(w, '#list .sellpanel')));
    $(w, '#spPrice').focus();
    point(w, cam(w, 'a'), 'pointerdown', 10, 10);
    await click(w, cam(w, 'a'));
    ok('opening pictures puts the keyboard away', up(w) && w.document.activeElement !== $(w, '#spPrice'));
    w.close();
  }

  {
    const { w } = boot();
    await wait(100);
    await click(w, cam(w, 'a'));
    w.document.getElementById('signOutBtn').click();
    await wait(60);
    ok('a sign-out takes the pictures off the screen', !up(w) && !$(w, '#pvWrap img'));
    w.close();
  }

  finish();
}());
