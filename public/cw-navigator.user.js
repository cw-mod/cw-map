// ==UserScript==
// @name         CatWar: навигатор по карте гор
// @namespace    https://cw-mod.github.io/cw-map/
// @version      0.1.0
// @description  Виджет в игровой: выберите, куда идти, и скрипт подсветит переход, на который нужно нажать. Маршруты берутся с карты cw-map.
// @author       cw-map
// @match        https://catwar.su/cw3/*
// @match        https://catwar.net/cw3/*
// @match        https://cw-mod.github.io/cw-map/*
// @match        http://localhost/*
// @match        http://127.0.0.1/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addValueChangeListener
// @grant        GM_xmlhttpRequest
// @connect      cw-mod.github.io
// @downloadURL  https://cw-mod.github.io/cw-map/cw-navigator.user.js
// @updateURL    https://cw-mod.github.io/cw-map/cw-navigator.user.js
// @run-at       document-idle
// @noframes
// ==/UserScript==

/* Скрипт ничего не нажимает сам: он только подсвечивает переход. */

(function () {
  'use strict';

  const MAP_URL = 'https://cw-mod.github.io/cw-map/maps/gory.json';
  const SITE_URL = 'https://cw-mod.github.io/cw-map/';
  const MAP_TTL_MS = 6 * 60 * 60 * 1000;
  const GRID_COLS = 10;
  const GRID_ROWS = 6;
  const OFFMAP = new Set(['camp', 'climb', 'swim', 'tunnel', 'forbidden', 'deadend']);
  /** How many differences between the game screen and the map still count as "this location". */
  const TOLERANCE = 2;

  // ---------------------------------------------------------------------------
  // Pure logic (no DOM, no GM_*): also loaded by the tests in Node.
  // ---------------------------------------------------------------------------

  function norm(name) {
    return String(name || '')
      .toLowerCase()
      .replace(/ё/g, 'е')
      .replace(/\s+—\s+.*$/, '')
      .replace(/\s*\([^)]*\)\s*/g, ' ')
      .replace(/№\s*\d+/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function compareStable(a, b) {
    if (a.y !== b.y) return a.y - b.y;
    if (a.x !== b.x) return a.x - b.x;
    return a.id.localeCompare(b.id);
  }

  /** Same labels as the site: «Горы», «Горы (2)», … */
  function makeLabels(locations) {
    const byName = new Map();
    for (const l of locations) {
      if (!byName.has(l.name)) byName.set(l.name, []);
      byName.get(l.name).push(l);
    }
    const labels = new Map();
    for (const [name, list] of byName) {
      const ordered = [...list].sort(compareStable);
      ordered.forEach((l, i) => labels.set(l.id, i === 0 ? name : `${name} (${i + 1})`));
    }
    return labels;
  }

  function buildIndex(map) {
    const locById = new Map(map.locations.map((l) => [l.id, l]));
    const out = new Map(map.locations.map((l) => [l.id, []]));
    const byCell = new Map();
    const names = new Set();
    for (const l of map.locations) names.add(norm(l.name));
    for (const e of map.edges) {
      if (!locById.has(e.fromLocationId)) continue;
      out.get(e.fromLocationId).push(e);
      byCell.set(`${e.fromLocationId}|${e.fromCell.x},${e.fromCell.y}`, e);
    }
    return { map, locById, out, byCell, names, labels: makeLabels(map.locations) };
  }

  function isWalkable(e) {
    return !!e.toLocationId && e.toLocationId !== e.fromLocationId && !OFFMAP.has(e.kind);
  }

  /** Differences between what the game shows and what the map says about `locId`. */
  function mismatch(index, locId, game) {
    const loc = index.locById.get(locId);
    let diff = norm(loc.name) === norm(game.name) ? 0 : 10;
    const gameCells = new Map(game.moves.map((m) => [`${m.x},${m.y}`, m]));
    const mapCells = new Set();
    for (const e of index.out.get(locId)) {
      const key = `${e.fromCell.x},${e.fromCell.y}`;
      mapCells.add(key);
      const m = gameCells.get(key);
      if (!m) {
        diff += 1;
        continue;
      }
      if ((e.kind === 'location' || e.kind === 'self') && e.toLocationId && m.name) {
        const to = index.locById.get(e.toLocationId);
        if (to && norm(to.name) !== norm(m.name)) diff += 1;
      }
    }
    for (const key of gameCells.keys()) if (!mapCells.has(key)) diff += 1;
    return diff;
  }

  /**
   * Where are we? `prev` is what we knew before: { cands: [ids], moved, cell: {x,y}|null }
   * (`moved`: the screen changed since then; `cell`: the transition the player clicked last). `hint` is an optional id
   * (the "from" of a route picked on the site).
   * Returns { status: 'offmap'|'known'|'ambiguous', cands: [ids] }.
   */
  function identify(index, game, prev, hint) {
    if (!index.names.has(norm(game.name))) return { status: 'offmap', cands: [] };
    const scored = [];
    for (const l of index.map.locations) {
      if (norm(l.name) !== norm(game.name)) continue;
      scored.push({ id: l.id, d: mismatch(index, l.id, game) });
    }
    const bestD = Math.min(...scored.map((s) => s.d));
    if (bestD > TOLERANCE) return { status: 'offmap', cands: [] };
    const ok = new Map(scored.filter((s) => s.d <= bestD + 1).map((s) => [s.id, s.d]));
    const best = scored.filter((s) => s.d === bestD).map((s) => s.id);
    const pick = (ids) => {
      const uniq = [...new Set(ids)].filter((id) => ok.has(id));
      if (uniq.length === 0) return null;
      const top = Math.min(...uniq.map((id) => ok.get(id)));
      return uniq.filter((id) => ok.get(id) === top);
    };
    const done = (ids) => ({ status: ids.length === 1 ? 'known' : 'ambiguous', cands: ids });

    const prevCands = (prev && prev.cands) || [];
    // 1. We saw which transition was clicked.
    if (prev && prev.cell && prevCands.length) {
      const next = [];
      for (const id of prevCands) {
        const e = index.byCell.get(`${id}|${prev.cell.x},${prev.cell.y}`);
        if (e && e.toLocationId) next.push(e.toLocationId);
      }
      const r = pick(next);
      if (r) return done(r);
    }
    // 2. Same place as before (page reload, or the click went nowhere).
    {
      const r = prev && !prev.moved ? pick(prevCands) : null;
      if (r) return done(r);
    }
    // 3. A neighbour of where we were.
    if (prevCands.length) {
      const next = [];
      for (const id of prevCands) for (const e of index.out.get(id) || []) if (e.toLocationId) next.push(e.toLocationId);
      const r = pick(next);
      if (r) return done(r);
    }
    // 4. The route's start from the site.
    if (hint && best.includes(hint)) return done([hint]);
    return done(best);
  }

  /** BFS by hop count; self-loops and off-map exits are ignored, as on the site. */
  function route(index, fromId, toId) {
    if (!index.locById.has(fromId) || !index.locById.has(toId)) return null;
    if (fromId === toId) return { hops: [] };
    const prev = new Map();
    const seen = new Set([fromId]);
    const queue = [fromId];
    while (queue.length) {
      const cur = queue.shift();
      if (cur === toId) break;
      for (const e of index.out.get(cur)) {
        if (!isWalkable(e) || seen.has(e.toLocationId)) continue;
        seen.add(e.toLocationId);
        prev.set(e.toLocationId, e);
        queue.push(e.toLocationId);
      }
    }
    if (!prev.has(toId)) return null;
    const hops = [];
    let cur = toId;
    while (cur !== fromId) {
      const e = prev.get(cur);
      hops.unshift(e);
      cur = e.fromLocationId;
    }
    return { hops };
  }

  /** What to highlight for every place we might be. */
  function plan(index, cands, targetId) {
    const steps = [];
    for (const id of cands) {
      const r = route(index, id, targetId);
      steps.push({ from: id, hops: r ? r.hops : null });
    }
    return steps;
  }

  const core = { norm, makeLabels, buildIndex, mismatch, identify, route, plan, GRID_COLS, GRID_ROWS };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = core;
    return;
  }

  // ---------------------------------------------------------------------------
  // Storage
  // ---------------------------------------------------------------------------

  const store = {
    get: (k, d) => {
      try {
        const v = GM_getValue(k);
        return v === undefined ? d : v;
      } catch {
        return d;
      }
    },
    set: (k, v) => {
      try {
        GM_setValue(k, v);
      } catch {
        /* ignore */
      }
    },
  };

  // ---------------------------------------------------------------------------
  // On the cw-map site: hand the picked route to the game tab.
  // ---------------------------------------------------------------------------

  if (location.hostname === 'cw-mod.github.io' || location.hostname === 'localhost' || location.hostname === '127.0.0.1') {
    const root = document.documentElement;
    root.dataset.cwNavigator = '0.1.0';
    window.dispatchEvent(new CustomEvent('cwnav:ready'));
    window.addEventListener('cwnav:target', (ev) => {
      let data = ev.detail;
      if (typeof data === 'string') {
        try {
          data = JSON.parse(data);
        } catch {
          return;
        }
      }
      if (!data || !data.toId) return;
      store.set('target', { id: data.toId, label: data.toLabel || '', at: Date.now() });
      if (data.fromId) store.set('hintFrom', data.fromId);
      window.dispatchEvent(new CustomEvent('cwnav:accepted'));
    });
    return;
  }

  // ---------------------------------------------------------------------------
  // In the game.
  // ---------------------------------------------------------------------------

  function loadMap() {
    return new Promise((resolve) => {
      const cached = store.get('mapCache', null);
      const fresh = cached && Date.now() - cached.at < MAP_TTL_MS;
      if (fresh) return resolve(cached.map);
      GM_xmlhttpRequest({
        method: 'GET',
        url: `${MAP_URL}?t=${Date.now()}`,
        onload: (res) => {
          try {
            const map = JSON.parse(res.responseText);
            if (!Array.isArray(map.locations) || !Array.isArray(map.edges)) throw new Error('bad map');
            store.set('mapCache', { at: Date.now(), map });
            resolve(map);
          } catch {
            resolve(cached ? cached.map : null);
          }
        },
        onerror: () => resolve(cached ? cached.map : null),
      });
    });
  }

  function readGame() {
    const table = document.querySelector('#cages');
    const locEl = document.querySelector('#location');
    if (!table || !locEl) return null;
    let name = locEl.textContent || '';
    const b = locEl.querySelector('b');
    if (b) name = name.replace(b.textContent, '');
    name = name.replace(/^\s*Моё местоположение:\s*/i, '').trim();
    const moves = [];
    const cells = [];
    const cats = new Map();
    for (let y = 0; y < table.rows.length && y < GRID_ROWS; y++) {
      const row = table.rows[y];
      for (let x = 0; x < row.cells.length && x < GRID_COLS; x++) {
        const td = row.cells[x];
        cells.push({ x, y, td });
        for (const a of td.querySelectorAll('.catWithArrow .cat_tooltip a[href^="/cat"]')) {
          cats.set(a.getAttribute('href').slice(1), { x, y });
        }
        const mp = td.querySelector('.move_parent');
        if (!mp) continue;
        const nm = mp.querySelector('.move_name');
        moves.push({ x, y, name: nm ? nm.textContent.trim() : '' });
      }
    }
    const bgEl = document.querySelector('#cages_div');
    const bg = bgEl ? bgEl.style.backgroundImage || '' : '';
    return { name, moves, cells, cats, bg };
  }

  function signature(game) {
    return `${game.name}#${game.bg}#${game.moves.map((m) => `${m.x},${m.y}:${m.name}`).join(';')}`;
  }

  /**
   * Two neighbouring locations can look exactly the same (same name, same exits).
   * Then the screen signature does not change, and we look at the cats instead:
   * our own cat lands on the arrival cell, and the crowd around is a new one.
   */
  function looksLikeTransition(index, before, after, cands, cell, myCat) {
    if (!before || !cell) return false;
    if (myCat && before.cats.has(myCat) && after.cats.has(myCat)) {
      const a = before.cats.get(myCat);
      const b = after.cats.get(myCat);
      if (a.x !== b.x || a.y !== b.y) {
        for (const id of cands) {
          const e = index.byCell.get(`${id}|${cell.x},${cell.y}`);
          if (e && e.toCell && e.toCell.x === b.x && e.toCell.y === b.y && (b.x !== cell.x || b.y !== cell.y)) return true;
        }
      }
    }
    const others = (g) => new Set([...g.cats.keys()].filter((k) => k !== myCat));
    const was = others(before);
    const now = others(after);
    if (was.size < 3 && now.size < 3) return false;
    let same = 0;
    for (const k of now) if (was.has(k)) same++;
    return same <= Math.min(was.size, now.size) / 3;
  }

  /** Our own cat is the one seen on every screen. */
  function learnMyCat(game) {
    if (store.get('myCat', null)) return;
    const ids = [...game.cats.keys()];
    const prev = store.get('myCatCands', null);
    const next = prev ? ids.filter((k) => prev.includes(k)) : ids;
    if (next.length === 1) store.set('myCat', next[0]);
    if (next.length >= 1) store.set('myCatCands', next);
    else store.set('myCatCands', null);
  }

  function hopsWord(n) {
    const a = n % 10;
    const b = n % 100;
    if (a === 1 && b !== 11) return 'переход';
    if (a >= 2 && a <= 4 && (b < 12 || b > 14)) return 'перехода';
    return 'переходов';
  }

  const CSS = `
  #cwnav{position:fixed;z-index:99999;width:270px;font:13px/1.4 system-ui,sans-serif;color:#1f2937;
    background:#fffdf7;border:1px solid #d6c7a1;border-radius:10px;box-shadow:0 6px 24px rgba(0,0,0,.25)}
  #cwnav *{box-sizing:border-box}
  #cwnav .h{display:flex;align-items:center;gap:6px;padding:6px 8px;cursor:move;background:#f5e9c8;border-radius:10px 10px 0 0;user-select:none}
  #cwnav .h b{flex:1}
  #cwnav button{font:inherit;cursor:pointer;border:1px solid #c9b88e;background:#fff;border-radius:6px;padding:2px 8px}
  #cwnav button:hover{background:#f9f1dc}
  #cwnav .b{padding:8px;display:flex;flex-direction:column;gap:6px}
  #cwnav.min .b{display:none}
  #cwnav .lbl{font-size:11px;color:#6b7280;text-transform:uppercase;letter-spacing:.03em}
  #cwnav input,#cwnav select{width:100%;font:inherit;padding:3px 6px;border:1px solid #c9b88e;border-radius:6px;background:#fff;color:#111}
  #cwnav .st{padding:6px 8px;border-radius:8px;background:#fef3c7}
  #cwnav .st.ok{background:#dcfce7}
  #cwnav .st.bad{background:#fee2e2}
  #cwnav .row{display:flex;gap:6px;align-items:center}
  #cwnav a{color:#92400e}
  #cages td.cwnav-next{position:relative;outline:4px solid #f59e0b;outline-offset:-4px;animation:cwnavPulse 1.2s ease-in-out infinite}
  #cages td.cwnav-maybe{position:relative;outline:3px dashed #f59e0b;outline-offset:-3px}
  #cages td.cwnav-next::after,#cages td.cwnav-maybe::after{content:"➜ сюда";position:absolute;top:2px;left:50%;transform:translateX(-50%);
    z-index:5;padding:1px 6px;border-radius:6px;background:#f59e0b;color:#fff;font:bold 12px system-ui,sans-serif;pointer-events:none;white-space:nowrap}
  #cages td.cwnav-maybe::after{content:"➜ сюда?";background:#d97706}
  @keyframes cwnavPulse{0%,100%{box-shadow:inset 0 0 0 0 rgba(245,158,11,.0)}50%{box-shadow:inset 0 0 24px 6px rgba(245,158,11,.75)}}
  `;

  function el(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v);
    }
    for (const k of kids) if (k != null) e.append(k);
    return e;
  }

  async function main() {
    const map = await loadMap();
    const style = el('style');
    style.textContent = CSS;
    document.head.append(style);

    const ui = buildWidget();
    if (!map) {
      ui.setStatus('bad', 'Не удалось загрузить карту гор с сайта cw-map. Обновите страницу позже.');
      return;
    }
    const index = buildIndex(map);
    ui.fillTargets(index);

    let state = store.get('where', { cands: [], sig: '' });
    let pendingCell = null;
    let lastSig = null;

    document.addEventListener(
      'click',
      (ev) => {
        const td = ev.target && ev.target.closest && ev.target.closest('#cages td');
        if (!td) return;
        const x = td.cellIndex;
        const y = td.parentElement.rowIndex;
        pendingCell = td.querySelector('.move_parent') ? { x, y } : null;
      },
      true,
    );

    let lastGame = null;

    function update(force) {
      const game = readGame();
      if (!game) return;
      const sig = signature(game);
      const twin =
        sig === lastSig &&
        looksLikeTransition(index, lastGame, game, state.cands || [], pendingCell, store.get('myCat', null));
      if (sig !== lastSig || twin || force) {
        const changed = (lastSig !== null && sig !== lastSig) || twin;
        if (changed || lastSig === null) learnMyCat(game);
        // After a reload, a different screen means we moved while the page was closed.
        const moved = changed || (lastSig === null && !!state.sig && state.sig !== sig);
        const prev = { cands: state.cands || [], moved, cell: changed ? pendingCell : null };
        const res = identify(index, game, prev, store.get('hintFrom', null));
        if (res.status !== 'offmap') state = { cands: res.cands, sig };
        else state = { cands: [], sig };
        state.status = res.status;
        store.set('where', state);
        if (changed) pendingCell = null;
        lastSig = sig;
      }
      lastGame = game;
      render(game);
    }

    function render(game) {
      for (const c of game.cells) c.td.classList.remove('cwnav-next', 'cwnav-maybe');
      const target = store.get('target', null);
      ui.setTarget(target ? index.labels.get(target.id) || target.label || target.id : '');
      ui.setWhere(index, state, game, (id) => {
        state = { cands: [id], sig: lastSig, status: 'known' };
        store.set('where', state);
        render(readGame());
      });
      if (state.status === 'offmap' || !state.cands.length) {
        ui.setStatus('bad', `«${game.name || '?'}» нет на карте гор. Дойдите до гор, и навигатор подхватит.`);
        return;
      }
      if (!target || !index.locById.has(target.id)) {
        ui.setStatus('', 'Выберите, куда идти: ниже или на сайте карты.');
        return;
      }
      const steps = plan(index, state.cands, target.id);
      if (steps.every((s) => s.hops && s.hops.length === 0)) {
        ui.setStatus('ok', 'Вы на месте!');
        return;
      }
      const cellOf = (s) => (s.hops && s.hops.length ? `${s.hops[0].fromCell.x},${s.hops[0].fromCell.y}` : null);
      const cells = [...new Set(steps.map(cellOf).filter(Boolean))];
      if (!cells.length) {
        ui.setStatus('bad', 'Отсюда до цели по карте пути нет.');
        return;
      }
      const sure = cells.length === 1 && steps.every((s) => cellOf(s) === cells[0]);
      for (const key of cells) {
        const [x, y] = key.split(',').map(Number);
        const c = game.cells.find((cc) => cc.x === x && cc.y === y);
        if (c) c.td.classList.add(sure ? 'cwnav-next' : 'cwnav-maybe');
      }
      const lens = steps.filter((s) => s.hops).map((s) => s.hops.length);
      const first = steps.find((s) => s.hops && s.hops.length);
      const toName = index.locById.get(first.hops[0].toLocationId).name;
      if (sure) {
        const lo = Math.min(...lens);
        const hi = Math.max(...lens);
        const left = lo === hi ? `${lo} ${hopsWord(lo)}` : `${lo}–${hi} ${hopsWord(hi)}`;
        ui.setStatus('', `Нажмите подсвеченный переход «${toName}». До цели ${left}.`);
      } else {
        ui.setStatus('', 'Не знаю точно, в какой из одинаковых локаций вы. Подсвечены все варианты; уточните место выше.');
      }
    }

    let timer = 0;
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => update(false), 120);
    };
    const target = document.querySelector('#cages_div') || document.body;
    new MutationObserver(schedule).observe(target, { childList: true, subtree: true, characterData: true });
    const locEl = document.querySelector('#location');
    if (locEl) new MutationObserver(schedule).observe(locEl, { childList: true, subtree: true, characterData: true });
    setInterval(() => update(false), 2000);

    ui.onTarget((id) => {
      store.set('target', id ? { id, label: index.labels.get(id), at: Date.now() } : null);
      render(readGame());
    });
    try {
      GM_addValueChangeListener('target', () => render(readGame()));
      GM_addValueChangeListener('hintFrom', () => update(true));
    } catch {
      /* old managers */
    }
    update(true);
  }

  function buildWidget() {
    const pos = store.get('widgetPos', { right: 16, top: 90 });
    const box = el('div', { id: 'cwnav' });
    box.style.right = `${pos.right}px`;
    box.style.top = `${pos.top}px`;
    if (store.get('widgetMin', false)) box.classList.add('min');

    const minBtn = el('button', { title: 'Свернуть' }, '–');
    const head = el('div', { class: 'h' }, el('b', {}, '🧭 Навигатор'), minBtn);
    const status = el('div', { class: 'st' }, 'Загружаю карту…');
    const where = el('div', {});
    const targetText = el('div', {}, '—');
    const input = el('input', { list: 'cwnav-list', placeholder: 'Найти локацию…' });
    const list = el('datalist', { id: 'cwnav-list' });
    const clearBtn = el('button', { title: 'Сбросить цель' }, '✕');
    const site = el('a', { href: SITE_URL, target: '_blank', rel: 'noopener' }, 'Выбрать маршрут на карте');
    const body = el(
      'div',
      { class: 'b' },
      status,
      el('div', { class: 'lbl' }, 'Где я'),
      where,
      el('div', { class: 'lbl' }, 'Куда'),
      el('div', { class: 'row' }, targetText, clearBtn),
      input,
      list,
      site,
    );
    box.append(head, body);
    document.body.append(box);

    minBtn.addEventListener('click', () => {
      box.classList.toggle('min');
      store.set('widgetMin', box.classList.contains('min'));
    });

    let drag = null;
    head.addEventListener('mousedown', (e) => {
      if (e.target === minBtn) return;
      const r = box.getBoundingClientRect();
      drag = { dx: e.clientX - r.left, dy: e.clientY - r.top };
      e.preventDefault();
    });
    window.addEventListener('mousemove', (e) => {
      if (!drag) return;
      const left = Math.max(0, Math.min(window.innerWidth - 60, e.clientX - drag.dx));
      const top = Math.max(0, Math.min(window.innerHeight - 30, e.clientY - drag.dy));
      box.style.top = `${top}px`;
      box.style.right = `${Math.max(0, window.innerWidth - left - box.offsetWidth)}px`;
    });
    window.addEventListener('mouseup', () => {
      if (!drag) return;
      drag = null;
      store.set('widgetPos', { right: parseInt(box.style.right, 10) || 0, top: parseInt(box.style.top, 10) || 0 });
    });

    let byLabel = new Map();
    let onTargetCb = () => {};
    const tryPick = () => {
      const id = byLabel.get(input.value.trim());
      if (id) {
        onTargetCb(id);
        input.value = '';
      }
    };
    input.addEventListener('change', tryPick);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') tryPick();
    });
    clearBtn.addEventListener('click', () => onTargetCb(null));

    let whereKey = '';
    return {
      setStatus(kind, text) {
        status.className = `st ${kind || ''}`;
        status.textContent = text;
      },
      setTarget(text) {
        targetText.textContent = text || '— не выбрано';
        clearBtn.style.display = text ? '' : 'none';
      },
      fillTargets(index) {
        byLabel = new Map();
        list.textContent = '';
        const items = [...index.labels.entries()].sort((a, b) => a[1].localeCompare(b[1], 'ru', { numeric: true }));
        for (const [id, label] of items) {
          byLabel.set(label, id);
          list.append(el('option', { value: label }));
        }
      },
      setWhere(index, state, game, onPick) {
        const key = `${state.status}|${state.cands.join(',')}|${game.name}`;
        if (key === whereKey) return;
        whereKey = key;
        where.textContent = '';
        if (state.status === 'offmap' || !state.cands.length) {
          where.append(`${game.name || '?'} (не на карте гор)`);
          return;
        }
        if (state.cands.length === 1) {
          where.append(index.labels.get(state.cands[0]));
          return;
        }
        const sel = el('select', {}, el('option', { value: '' }, `${game.name}: ${state.cands.length} похожих, выберите…`));
        for (const id of state.cands) {
          const near = [
            ...new Set(
              index.out
                .get(id)
                .filter((e) => e.toLocationId && e.toLocationId !== id)
                .map((e) => index.locById.get(e.toLocationId).name)
                .filter((n) => norm(n) !== norm(game.name)),
            ),
          ].slice(0, 3);
          const text = `${index.labels.get(id)}${near.length ? ` — рядом: ${near.join(', ')}` : ''}`;
          sel.append(el('option', { value: id }, text));
        }
        sel.addEventListener('change', () => sel.value && onPick(sel.value));
        where.append(sel);
      },
      onTarget(cb) {
        onTargetCb = cb;
      },
    };
  }

  main();
})();
