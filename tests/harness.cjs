// ============================================================
// Test harness for the stock lookup.
//
// till-stock is one hand-written index.html with its code sealed inside an IIFE,
// and that is worth keeping — so nothing here reaches inside it. The tests drive
// the app the way a thumb does: through the handlers the buttons call, reading
// the rendered screen, and watching the REAL requests it tries to send.
//
// REWRITTEN 12 SEP 2026, when the page was repointed from the shop's cloud to
// the stock room computer's own book and the count screen was deleted. The old
// harness stubbed the shop's `shop_data` blob and the two tests on it drove the
// count screen, so both would have gone green against a page that had lost the
// whole stock list. What matters now is the read: paging, the schema header, the
// order, cents, and the three reasons a screen can be empty.
//
// There is no package.json here on purpose (the app ships as a single file to a
// static host). jsdom is borrowed from the Till desktop repo, which already has
// it for its own tests.
// ============================================================
const path = require('path');
const fs = require('fs');
const os = require('os');

function loadJsdom() {
  const tries = [
    'jsdom',
    process.env.TILL_REPO ? path.join(process.env.TILL_REPO, 'code', 'till', 'node_modules', 'jsdom') : null,
    path.join(os.homedir(), 'Till App (local copy)', 'code', 'till', 'node_modules', 'jsdom'),
    path.join(__dirname, '..', '..', 'Till App (local copy)', 'code', 'till', 'node_modules', 'jsdom'),
  ].filter(Boolean);
  for (const t of tries) {
    try { return require(t); } catch (e) { /* keep looking */ }
  }
  return null;
}

const jsdom = loadJsdom();
if (!jsdom) {
  // A SKIP IS PRINTED LOUDLY AND STILL EXITS 0, which is the honest trade: these
  // tests cannot run without a borrowed jsdom, and a red suite on a machine that
  // simply does not have one teaches nobody anything. Read the line.
  console.log('SKIPPED — jsdom not found.\n' +
    'These tests borrow it from the Till desktop repo. Either run `npm install` in\n' +
    '<Till repo>/code/till, or set TILL_REPO to point at that checkout.');
  process.exit(0);
}
const { JSDOM } = jsdom;

const HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

// Rows in the shape the STOCK ROOM's database hands them over: snake_case
// columns, and money as an integer number of cents. $40.75 is 4075. Getting this
// wrong in either direction is silent on screen, which is why the rows in the
// tests look like this rather than like the objects the page draws.
function row(over = {}) {
  return {
    id: 'p1', product_code: 'TR-2055516', size: '205/55R16', brand: 'Marchetti Primato 4',
    type: 'Car', ply: '91V', qty: 10, cost_cents: 7800, price_cents: 12900,
    location: 'Rack A2', section: 'Front floor',
    ...over,
  };
}

// A book of `n` tires, each one distinguishable.
function book(n) {
  const out = [];
  for (let i = 0; i < n; i += 1) {
    out.push(row({ id: 'p' + i, product_code: 'CODE' + i, size: (200 + i) + '/55R16' }));
  }
  return out;
}

function reply(body, status = 200, headers = {}) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (k) => headers[String(k).toLowerCase()] || null },
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(JSON.stringify(body)),
  });
}

function parseRange(headers) {
  const h = (headers && (headers.Range || headers.range)) || '';
  const m = String(h).match(/^(\d+)-(\d+)$/);
  if (!m) return null;
  return { from: Number(m[1]), to: Number(m[2]) };
}

/**
 * Boot a signed-in phone against a fake stock room.
 *
 * Both the session and the fetch stub have to be in place BEFORE the page's own
 * script runs — it reads the session at load and only then asks anything. Set
 * them afterwards and the app boots to the sign-in screen, which is a test of
 * nothing.
 *
 * opts:
 *   rows        the book (rows in database shape). Default: one tire.
 *   staff       true | false | 401 | 'fail'   what is_staff answers.
 *   pageFail    { at, status }  make the page starting at `at` answer `status`.
 *   emptyRange  true  -> answer 416 for any page past the end, rather than []
 *   seed        extra localStorage planted before the page runs.
 *
 * Returns { w, calls } where `calls` is every request the page made, in order,
 * as { url, method, headers, body }.
 */
function phone(opts = {}) {
  const rows = opts.rows || [row()];
  const staff = opts.staff === undefined ? true : opts.staff;
  const calls = [];
  let staffAsked = 0;
  let pageFailedOnce = false;
  // Every sale the page sent, in order, and the numbers already sold.
  const sales = [];
  const soldIds = new Map();
  // Every Remove the page sent, and the sales already taken out.
  const removals = [];
  const goneSales = new Map();
  // Every recount the page sent, in order.
  const recounts = [];
  // Every rack move the page sent.
  const moves = [];
  const countIds = new Map();

  function stub(url, init) {
    const u = String(url);
    const method = (init && init.method) || 'GET';
    const headers = (init && init.headers) || {};
    calls.push({ url: u, method, headers, body: init && init.body });

    // ANYTHING A TEST WANTS TO ANSWER ITSELF — 5 Oct 2026, for what the phone
    // sends for the counter to review and for the notes. Returns a reply, or
    // undefined to fall through to the stand-ins below.
    if (opts.extra){
      const own = opts.extra(u, method, init, headers);
      if (own !== undefined) return own;
    }

    if (u.indexOf('/auth/v1/token') !== -1) {
      return reply({ access_token: 'tok2', refresh_token: 'ref2', expires_in: 3600, user: { email: 'shop@example.test' } });
    }

    if (u.indexOf('/rest/v1/rpc/is_staff') !== -1) {
      staffAsked += 1;
      if (staff === 'fail') return Promise.reject(new Error('offline'));
      if (staff === 401) return reply({ message: 'JWT expired' }, 401);
      return reply(staff === true);
    }

    // A SALE — 21 Sep 2026. `opts.sale(body, n)` answers it when given, as a
    // promise of reply() or a rejection for a dropped signal; otherwise a
    // stand-in for till_stock.log_sale that takes the tires off `rows`, and
    // finds a sale number it has seen before and sells nothing twice.
    if (u.indexOf('/rest/v1/rpc/log_sale') !== -1) {
      const body = JSON.parse((init && init.body) || '{}');
      sales.push(body);
      if (opts.sale) return opts.sale(body, sales.length);
      const r = rows.find((x) => x.id === body.p_product_id);
      if (!r) return reply({ message: 'That tire is not on the book any more. Nothing was sold.' }, 400);
      // unit_cents since 27 Nov 2026 (log_sale_at): the price sent, else the tire's own.
      const was = soldIds.get(body.p_id);
      if (was) return reply({ id: body.p_id, already: true, product_id: r.id, qty_before: was.before, qty_left: r.qty, unit_cents: was.unit });
      const before = r.qty;
      const unit = body.p_price_cents === null || body.p_price_cents === undefined ? r.price_cents : body.p_price_cents;
      r.qty -= body.p_qty;
      soldIds.set(body.p_id, { before, unit });
      return reply({ id: body.p_id, already: false, product_id: r.id, product: r.size + ' ' + r.brand, qty_before: before, qty_left: r.qty, believed: body.p_believed, unit_cents: unit });
    }

    // A RECOUNT — 1 Oct 2026. `opts.recount(body, n)` answers it when given;
    // otherwise a stand-in for till_stock.recount, in ITS order: a Save number
    // already in is "already"; a book that no longer holds what the phone saw
    // is "moved" with nothing changed; a count it already holds is
    // "unchanged"; otherwise the count is set.
    if (u.indexOf('/rest/v1/rpc/recount') !== -1) {
      const body = JSON.parse((init && init.body) || '{}');
      recounts.push(body);
      if (opts.recount) return opts.recount(body, recounts.length, rows);
      const was = countIds.get(body.p_id);
      if (was) {
        const t = rows.find((x) => x.id === was.productId) || { qty: null };
        return reply({ product_id: was.productId, already: true, qty_before: was.before, qty_after: was.after, qty_now: t.qty });
      }
      const r = rows.find((x) => x.id === body.p_product_id);
      if (!r) return reply({ message: 'That tire is not on the book any more. Nothing was changed.' }, 400);
      if (r.qty !== body.p_seen) return reply({ product_id: r.id, moved: true, qty_now: r.qty });
      if (r.qty === body.p_qty) return reply({ product_id: r.id, unchanged: true, qty_before: r.qty, qty_after: r.qty });
      const before = r.qty;
      r.qty = body.p_qty;
      countIds.set(body.p_id, { productId: r.id, before, after: r.qty });
      return reply({ product_id: r.id, already: false, qty_before: before, qty_after: r.qty });
    }

    // THE SALES — 22 Sep 2026, the Sales log. `opts.sales` is the log in
    // database shape; this answers the page's own question about it, filter,
    // order, pages and all, so a test that breaks the query sees it.
    if (u.indexOf('/rest/v1/sales') !== -1) {
      if (opts.salesFail) return reply({ message: 'nope' }, opts.salesFail);
      const gte = /sold_on=gte\.([0-9-]+)/.exec(u);
      let log = (opts.sales || []).filter((x) => !gte || String(x.sold_on) >= gte[1]);
      // sold_on.desc, then id.desc — the order the page asks for.
      log = log.slice().sort((a, b) => (String(b.sold_on).localeCompare(String(a.sold_on))
        || String(b.id).localeCompare(String(a.id))));
      const r = parseRange(headers);
      const slice = r ? log.slice(r.from, r.to + 1) : log;
      return reply(slice, r ? 206 : 200);
    }

    // TAKING A SALE BACK OUT. `opts.remove(body, n)` answers it when given;
    // otherwise a stand-in for till_stock.remove_sale that takes the line out,
    // puts the tires back on `rows`, and answers a number it has seen before
    // with 'already' having moved nothing.
    if (u.indexOf('/rest/v1/rpc/remove_sale') !== -1) {
      const body = JSON.parse((init && init.body) || '{}');
      removals.push(body);
      if (opts.remove) return opts.remove(body, removals.length);
      const list = opts.sales || [];
      const at = list.findIndex((x) => x.id === body.p_id);
      const was = goneSales.get(body.p_id);
      if (at === -1) {
        if (!was) return reply({ message: 'That sale is not in the log. Nothing changed — check the Sales log.' }, 400);
        const t = rows.find((x) => x.id === was.productId) || { qty: null };
        return reply({ id: body.p_id, already: true, product_id: was.productId, qty_back: was.qty, qty_left: t.qty });
      }
      const s = list[at];
      list.splice(at, 1);
      const tire = rows.find((x) => x.id === s.product_id);
      if (tire) tire.qty += Number(s.qty) || 0;
      goneSales.set(body.p_id, { productId: s.product_id, qty: Number(s.qty) || 0 });
      return reply({ id: body.p_id, already: false, product_id: s.product_id,
        product: (tire ? tire.size + ' ' + tire.brand : null), qty_back: Number(s.qty) || 0,
        qty_before: tire ? tire.qty - (Number(s.qty) || 0) : null, qty_left: tire ? tire.qty : null,
        sold_on: s.sold_on });
    }

    // A RACK MOVE — 6 Oct 2026. `opts.rack(u, body, rows)` answers it when
    // given; otherwise a stand-in for PostgREST's guarded PATCH: it changes
    // the tire only where id AND location both match, and answers the rows
    // it changed.
    if (u.indexOf('/rest/v1/products') !== -1 && method === 'PATCH') {
      const body = JSON.parse((init && init.body) || '{}');
      moves.push({ url: u, body });
      if (opts.rack) return opts.rack(u, body, rows);
      const id = decodeURIComponent((/[?&]id=eq\.([^&]*)/.exec(u) || [])[1] || '');
      const loc = decodeURIComponent((/[?&]location=eq\.([^&]*)/.exec(u) || [])[1] || '');
      const r = rows.find((x) => x.id === id && String(x.location || '') === loc);
      if (!r) return reply([]);
      r.location = body.location;
      return reply([{ ...r }]);
    }
    if (u.indexOf('/rest/v1/products') !== -1 && /[?&]id=eq\./.test(u)) {
      const id = decodeURIComponent(/[?&]id=eq\.([^&]*)/.exec(u)[1]);
      // One tire's price, read again since 30 Nov 2026; else its rack.
      const price = u.indexOf('select=id,price_cents') !== -1;
      return reply(rows.filter((x) => x.id === id).map((x) => (price ? { id: x.id, price_cents: x.price_cents } : { location: x.location })));
    }

    if (u.indexOf('/rest/v1/products') !== -1) {
      // ASKED BY ID, which is how the Sales log finds the tires its sales name.
      // It reaches tires the stock list never sees — archived ones, and ones
      // with nothing on the shelf — so `opts.gone` stands for those.
      const byId = /id=in\.\(([^)]*)\)/.exec(u);
      if (byId) {
        const want = decodeURIComponent(byId[1]).split(',')
          .map((x) => x.replace(/^"|"$/g, '').replace(/\\"/g, '"'));
        const pool = rows.concat(opts.gone || []);
        const found = want.map((id) => pool.find((x) => x.id === id)).filter(Boolean);
        const r0 = parseRange(headers);
        return reply(r0 ? found.slice(r0.from, r0.to + 1) : found, r0 ? 206 : 200);
      }
      const range = parseRange(headers);
      const from = range ? range.from : 0;
      const to = range ? range.to : rows.length - 1;

      if (opts.pageFail && opts.pageFail.at === from && !pageFailedOnce) {
        pageFailedOnce = true;
        return reply({ message: 'nope' }, opts.pageFail.status);
      }
      if (opts.emptyRange && from >= rows.length && from > 0) {
        return reply({ message: 'Requested Range Not Satisfiable' }, 416);
      }
      const slice = rows.slice(from, to + 1);
      // A ranged request answers 206, not 200 — the page has to accept both.
      return reply(slice, range ? 206 : 200);
    }

    return reply([]);
  }

  const dom = new JSDOM(HTML, {
    runScripts: 'dangerously', url: 'https://example.test/',
    beforeParse(win) {
      win.localStorage.setItem('till_stock_session_v2',
        JSON.stringify({ access_token: 'tok', refresh_token: 'ref', remember: true }));
      if (opts.seed) Object.keys(opts.seed).forEach((k) => win.localStorage.setItem(k, opts.seed[k]));
      win.fetch = stub;
      win.confirm = () => true;
      win.__stripAlways = true;
      // Anything a test plants before the page runs — Stock Health's rules
      // (health.js), which the real page loads from a <script src> jsdom does not fetch.
      if (opts.before) opts.before(win);
    },
  });

  return { w: dom.window, calls, staffAsked: () => staffAsked, sales, removals, recounts, moves };
}

let failures = 0;
function ok(name, cond, extra) {
  if (cond) { console.log('  PASS  ' + name); return true; }
  console.log('  FAIL  ' + name + (extra !== undefined ? '  -> ' + JSON.stringify(extra) : ''));
  failures += 1;
  return false;
}
function finish(label) {
  console.log(failures ? '\n' + label + ' FAILED (' + failures + ')' : '\n' + label + ' PASSED');
  process.exit(failures ? 1 : 0);
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// A PULL DOWN TO REFRESH, the way a thumb does it (28 Oct 2026: the header's
// refresh button was replaced by it): touch down at the top of whichever list is
// in front, drag down past the line, let go.
const pull = async (w, dist = 120) => {
  const ids = ['list', 'salesList', 'notesList', 'healthList'];
  const el = ids.map((id) => w.document.getElementById(id)).find((x) => x && !x.hidden && x.style.display !== 'none');
  const fire = (type, y) => {
    const ev = new w.Event(type, { bubbles: true, cancelable: true });
    ev.touches = type === 'touchend' ? [] : [{ clientY: y }];
    el.dispatchEvent(ev);
  };
  fire('touchstart', 100); fire('touchmove', 100 + dist / 2); fire('touchmove', 100 + dist); fire('touchend', 100 + dist);
  await wait(10);
};
const list = (w) => (w.document.getElementById('list') || {}).innerHTML || '';
const fresh = (w) => (w.document.getElementById('freshText') || {}).textContent || '';
const onScreen = (w, id) => {
  const el = w.document.getElementById(id);
  return !!el && el.style.display !== 'none';
};
const stockCalls = (calls) => calls.filter((c) => c.url.indexOf('/rest/v1/products') !== -1);
const salesCalls = (calls) => calls.filter((c) => c.url.indexOf('/rest/v1/sales') !== -1);
const salesList = (w) => (w.document.getElementById('salesList') || {}).innerHTML || '';
const sheet = (w) => (w.document.getElementById('sheet') || {}).innerHTML || '';
const sheetOpen = (w) => {
  const el = w.document.getElementById('sheetWrap');
  return !!el && el.classList.contains('on');
};
const tap = (w, sel) => {
  const el = w.document.querySelector(sel);
  if (!el) return false;
  el.dispatchEvent(new w.Event('click', { bubbles: true }));
  return true;
};

module.exports = { phone, ok, finish, wait, pull, list, fresh, onScreen, stockCalls, row, book, reply,
  salesCalls, salesList, sheet, sheetOpen, tap };
