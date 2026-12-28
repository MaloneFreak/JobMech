// Minimal DOM toolkit: element builder, toasts, modal dialogs and dropdown menus.
import { icon } from './icons.js';
import { tr } from './i18n.js';

/** h('div.card', { onclick }, child, 'text', [more]) */
export function h(spec, props, ...children) {
  let tag = 'div';
  let cls = '';
  const m = /^([a-z0-9]+)?((?:\.[\w-]+)*)$/i.exec(spec);
  if (m) { tag = m[1] || 'div'; cls = (m[2] || '').split('.').filter(Boolean).join(' '); }
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (props && (props instanceof Node || typeof props !== 'object' || Array.isArray(props))) {
    children.unshift(props);
    props = null;
  }
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = (el.className ? el.className + ' ' : '') + v;
      else if (k === 'html') el.innerHTML = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'selected') el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  append(el, children);
  return el;
}

function append(el, kids) {
  for (const c of kids) {
    if (c == null || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else if (c instanceof Node) el.appendChild(c);
    else el.appendChild(document.createTextNode(String(c)));
  }
}

/** Lets the keyboard use an element that reacts to a click: Tab reaches it, Enter and the space bar press it. */
export function pressable(el, role = 'button') {
  el.tabIndex = 0;
  if (role) el.setAttribute('role', role);
  el.addEventListener('keydown', (e) => {
    if (e.target === el && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); el.click(); }
  });
  return el;
}

export const ic = (name, size = 16) => {
  const s = document.createElement('span');
  s.style.display = 'contents';
  s.innerHTML = icon(name, size);
  return s.firstChild;
};

export function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }
export function mount(el, ...kids) { clear(el); append(el, kids); return el; }

// ---- drawing again without getting in the way -------------------------------------------------
// A click is a press and a release on the same element. Leaving a text field redraws the page, and that happens between
// the two: the button under the pointer would be a new one, and the click would be lost.
let pressed = false;
const afterwards = [];
const release = () => {
  if (!pressed) return;
  pressed = false;
  setTimeout(() => { for (const fn of afterwards.splice(0)) { try { fn(); } catch (e) { console.error(e); } } });      // after the click itself
};
window.addEventListener('mousedown', () => { pressed = true; }, true);
for (const what of ['mouseup', 'dragend']) window.addEventListener(what, release, true);
window.addEventListener('blur', release);
window.addEventListener('mousemove', (e) => { if (!e.buttons) release(); }, true);       // released outside the window

/** Runs `fn` now, or once the mouse button that is down at the moment has done its click. */
export function afterPress(fn) { if (pressed) { if (!afterwards.includes(fn)) afterwards.push(fn); } else fn(); }

/** Runs `draw`, which builds the content of `root` anew, and gives the keyboard back to the field that had it. */
export function keepFocus(root, draw) {
  const at = document.activeElement;
  const fields = () => [...root.querySelectorAll('input, textarea, select')];
  const i = at && root.contains(at) ? fields().indexOf(at) : -1;
  const from = i >= 0 ? at.selectionStart : null;
  const to = i >= 0 ? at.selectionEnd : null;
  draw();
  const next = i >= 0 && !root.contains(at) ? fields()[i] : null;
  if (!next || next.tagName !== at.tagName || next.type !== at.type) return;
  next.focus({ preventScroll: true });
  if (from != null) next.setSelectionRange(from, to);
}

// ---- toasts --------------------------------------------------------------------------------
let toastHost = null;
export function toast(message, { type = 'ok', action = null, ms = 4200 } = {}) {
  if (!toastHost) { toastHost = h('div.toasts', { role: 'status', 'aria-live': 'polite' }); document.body.appendChild(toastHost); }
  const t = h('div.toast.' + type,
    ic(type === 'bad' ? 'alert' : type === 'info' ? 'info' : 'check'),
    h('div.grow', message),
    action ? h('button.act', { onclick: () => { action.fn(); t.remove(); } }, action.label) : null);
  toastHost.appendChild(t);
  setTimeout(() => { t.style.transition = 'opacity .25s'; t.style.opacity = '0'; setTimeout(() => t.remove(), 260); }, type === 'bad' ? Math.max(ms, 7000, String(message).length * 65) : ms);
  return t;
}

// ---- modal dialogs --------------------------------------------------------------------------
let dialogs = 0;

/**
 * Makes an overlay behave as a dialog: announced as one, the Tab key stays inside, and the keyboard returns to where it
 * was. Returns the function that takes the overlay away.
 */
export function openOverlay(ov, box, titleEl) {
  const back = document.activeElement;
  titleEl.id = titleEl.id || 'dialog-' + (++dialogs);
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-labelledby', titleEl.id);
  const onTab = (e) => {
    if (e.key !== 'Tab' || !isTop(ov)) return;
    const stops = [...box.querySelectorAll('button, input, textarea, select, summary, [tabindex="0"]')].filter((x) => !x.disabled && x.offsetParent);
    if (!stops.length) { e.preventDefault(); return; }
    const inside = box.contains(document.activeElement);
    if (!inside || document.activeElement === (e.shiftKey ? stops[0] : stops[stops.length - 1])) { e.preventDefault(); stops[e.shiftKey ? stops.length - 1 : 0].focus(); }
  };
  document.addEventListener('keydown', onTab, true);
  document.body.appendChild(ov);
  return () => {
    document.removeEventListener('keydown', onTab, true);
    ov.remove();
    if (back && back.isConnected && back !== document.body) back.focus();
  };
}

const isTop = (ov) => { const all = document.querySelectorAll('.overlay'); return all[all.length - 1] === ov; };

export function modal({ title, body, actions = [{ label: tr('Close'), value: null }], wide = false, dismissable = true }) {
  return new Promise((resolve) => {
    let away = () => {};
    const close = (v) => { document.removeEventListener('keydown', onKey, true); away(); resolve(v); };
    const onKey = (e) => {
      if (!isTop(ov)) return;                                    // another dialog on top answers first
      if (e.key === 'Escape' && dismissable) { e.stopPropagation(); close(null); }
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing || e.target.tagName === 'TEXTAREA') return;
      // Enter means the main button, except on another button of the dialog: then that one is pressed. A key that is
      // still held down from opening the dialog answers nothing.
      if (e.repeat) e.preventDefault();
      else if (!(box.contains(e.target) && /BUTTON|SUMMARY/.test(e.target.tagName))) {
        const prim = actions.findIndex((a) => a.primary);
        if (prim >= 0) { e.preventDefault(); foot.children[prim].click(); }
      }
    };
    const resolveValue = (a) => (typeof a.value === 'function' ? a.value() : a.value);
    const foot = h('div.modal-foot', actions.map((a) => h('button.btn' + (a.primary ? (a.danger ? '.btn-danger' : '.btn-primary') : '') + (a.accent ? '.btn-accent' : ''), {
      onclick: async () => {
        if (a.onclick) { const keep = await a.onclick(); if (keep === false) return; }
        close(resolveValue(a));
      },
    }, a.label)));
    const head = h('div.h2', title);
    const box = h('div.modal' + (wide ? '.wide' : ''),
      h('div.modal-head', head),
      h('div.modal-body', typeof body === 'string' ? h('p.soft', { style: { lineHeight: '1.55' } }, body) : body),
      foot);
    const ov = h('div.overlay', { onmousedown: (e) => { if (e.target === ov && dismissable) close(null); } }, box);
    away = openOverlay(ov, box, head);
    document.addEventListener('keydown', onKey, true);
    const first = box.querySelector('input, textarea, select') || foot.querySelector('.btn-primary, .btn-accent') || foot.lastChild;
    if (first) setTimeout(() => { if (isTop(ov)) first.focus(); }, 30);
  });
}

/** `must`: one of the two buttons has to be chosen, for a question whose second answer throws something away. */
export function confirmDialog(title, text, { ok = tr('Confirm'), cancel = tr('Cancel'), danger = false, must = false } = {}) {
  return modal({ title, body: text, dismissable: !must, actions: [{ label: cancel, value: false }, { label: ok, value: true, primary: true, danger }] }).then((v) => v === true);
}

export async function promptDialog(title, { label = '', value = '', placeholder = '', ok = tr('Save'), multiline = false, hint = '' } = {}) {
  const input = multiline
    ? h('textarea.textarea', { rows: 5, placeholder })
    : h('input.input', { type: 'text', placeholder });
  input.value = value;
  const res = await modal({
    title,
    body: h('div.field', label ? h('label', label) : null, input, hint ? h('div.hint', hint) : null),
    actions: [{ label: tr('Cancel'), value: null }, { label: ok, primary: true, value: () => input.value }],
  });
  return res;
}

// ---- dropdown menu --------------------------------------------------------------------------
let openMenu = null;
let menuAnchor = null;
export function closeMenu() { if (openMenu) { openMenu.remove(); openMenu = null; } }

/** items: [{ label, icon, hint, danger, onclick } | { separator: true } | { heading: 'text' }] */
export function menu(anchor, items, { align = 'left', width = null } = {}) {
  closeMenu();
  const el = h('div.menu', { style: width ? { minWidth: width + 'px' } : null });
  for (const it of items) {
    if (!it) continue;
    if (it.separator) { el.appendChild(h('div.ms')); continue; }
    if (it.heading) { el.appendChild(h('div.ml.eyebrow', it.heading)); continue; }
    el.appendChild(h('button.mi' + (it.danger ? '.danger' : ''), {
      onclick: () => { closeMenu(); it.onclick && it.onclick(); },
    }, it.icon ? ic(it.icon) : null, h('span', it.label), it.hint ? h('span.k', it.hint) : null));
  }
  document.body.appendChild(el);
  const r = anchor.getBoundingClientRect();
  const mw = el.offsetWidth;
  const mh = el.offsetHeight;
  let left = align === 'right' ? r.right - mw : r.left;
  let top = r.bottom + 6;
  if (top + mh > innerHeight - 8) top = Math.max(8, r.top - mh - 6);
  left = Math.max(8, Math.min(left, innerWidth - mw - 8));
  el.style.left = left + 'px';
  el.style.top = top + 'px';
  openMenu = el;
  menuAnchor = anchor;
  el.setAttribute('role', 'menu');
  for (const x of el.querySelectorAll('.mi')) x.setAttribute('role', 'menuitem');
  const first = el.querySelector('.mi');
  if (first) first.focus();
  return el;
}

document.addEventListener('mousedown', (e) => { if (openMenu && !openMenu.contains(e.target)) closeMenu(); }, true);
document.addEventListener('keydown', (e) => {
  if (!openMenu) return;
  if (e.key === 'Escape') { closeMenu(); if (menuAnchor && menuAnchor.isConnected) menuAnchor.focus(); return; }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const its = [...openMenu.querySelectorAll('.mi')];
    const i = its.indexOf(document.activeElement);
    const n = e.key === 'ArrowDown' ? (i + 1) % its.length : (i - 1 + its.length) % its.length;
    its[n] && its[n].focus();
  }
});
window.addEventListener('blur', closeMenu);

// ---- small builders -------------------------------------------------------------------------
export function field(label, control, hint) {
  return h('div.field', label ? h('label', label) : null, control, hint ? h('div.hint', hint) : null);
}

export function switchEl(checked, onchange, label) {
  const input = h('input', { type: 'checkbox', onchange: (e) => onchange(e.target.checked) });
  input.checked = !!checked;
  return h('label.switch', input, h('span.track'), label ? h('span', label) : null);
}

export function segmented(options, value, onchange) {
  const el = h('div.seg');
  const render = (v) => {
    clear(el);
    for (const o of options) {
      el.appendChild(h('button' + (o.value === v ? '.on' : ''), {
        title: o.title || '',
        onclick: () => { render(o.value); onchange(o.value); },
      }, o.icon ? ic(o.icon, 14) : null, o.label || null));
    }
  };
  render(value);
  el.setValue = render;
  return el;
}

export function busy(btn, on, label) {
  if (on) {
    btn.dataset.html = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '';
    btn.appendChild(h('span.spinner'));
    if (label) btn.appendChild(document.createTextNode(label));
  } else {
    btn.disabled = false;
    if (btn.dataset.html != null) { btn.innerHTML = btn.dataset.html; delete btn.dataset.html; }
  }
}
