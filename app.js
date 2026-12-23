'use strict';
// Access control lives in the database (RLS and admin_set_academy_status).
// Names, reviews and reasons are user input: only ever write them as text nodes.
const { url: URL_BASE, key: KEY } = window.MASHAL_CONFIG;
const $ = (id) => document.getElementById(id);
const TABS = { pending: 'Pending', active: 'Approved', suspended: 'Suspended', reviews: 'Reviews' };
const GENDER = { boys: 'Boys', girls: 'Girls only', coed: 'Co-ed' };

// sessionStorage, not localStorage: closing the tab signs the admin out.
let session = JSON.parse(sessionStorage.getItem('session') || 'null');
let tab = 'pending';
let loadId = 0;
let refreshing = null;

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c != null));
  return node;
}

function saveSession(s) {
  session = s && {
    access_token: s.access_token,
    refresh_token: s.refresh_token,
    expires_at: Date.now() + s.expires_in * 1000,
    uid: s.user.id,
  };
  if (session) sessionStorage.setItem('session', JSON.stringify(session));
  else sessionStorage.removeItem('session');
}

async function request(path, { method = 'GET', body, token, headers } = {}) {
  let res;
  try {
    res = await fetch(URL_BASE + path, {
      method,
      headers: {
        apikey: KEY,
        'Content-Type': 'application/json',
        ...(token && { Authorization: `Bearer ${token}` }),
        ...headers,
      },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new Error('No connection. Check your internet and try again.');
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* a proxy error page */ }
  if (!res.ok) {
    throw Object.assign(new Error(data?.msg || data?.message || `Error ${res.status}`), { status: res.status });
  }
  return data;
}

async function api(path, options) {
  if (session.expires_at - Date.now() < 60000) {
    refreshing ??= request('/auth/v1/token?grant_type=refresh_token', {
      method: 'POST', body: { refresh_token: session.refresh_token },
    }).then(saveSession).finally(() => { refreshing = null; });
    try {
      await refreshing;
    } catch (e) {
      if (e.status) e.status = 401;
      throw e;
    }
  }
  return request(path, { ...options, token: session.access_token });
}

function showLogin(error = '') {
  saveSession(null);
  loadId++;
  $('list').replaceChildren();
  $('suspend').close();
  $('app').hidden = true;
  $('login').hidden = false;
  $('login-error').textContent = error;
}

function fail(e) {
  if (e.status === 401) return showLogin('Your session ended. Sign in again.');
  $('message').className = 'error';
  $('message').textContent = e.message;
}

function say(text) {
  $('message').className = 'muted';
  $('message').textContent = text;
}

async function start() {
  const rows = await api(`/rest/v1/profiles?select=role&id=eq.${session.uid}`);
  if (rows[0]?.role !== 'admin') return showLogin('This account is not an admin.');
  $('login').hidden = true;
  $('app').hidden = false;
  await load();
}

function drawTabs(counts = {}) {
  $('tabs').replaceChildren(...Object.entries(TABS).map(([id, label]) => {
    const b = el('button', { type: 'button' }, id in counts ? `${label} (${counts[id]})` : label);
    b.setAttribute('aria-pressed', id === tab);
    b.onclick = () => { tab = id; load(); };
    return b;
  }));
}

// `done` is a message to keep on screen once the list has reloaded.
async function load(done = '') {
  const id = ++loadId;
  drawTabs();
  $('list').replaceChildren();
  say('Loading…');
  try {
    // shortcut: first 100 academies and 50 reviews, as in the app; add paging past that.
    const list = tab === 'reviews'
      ? api('/rest/v1/academy_reviews?select=id,reviewer_name,rating,comment,created_at,academy:academies(name)&order=created_at.desc&limit=50')
      : api('/rest/v1/academies?select=id,name,gender_type,city,address,lat,lng,phone,whatsapp,description,cover_image_url,status,moderation_note,updated_at,fees:academy_fees(title,monthly_fee,position)'
        + `&status=eq.${tab}&order=updated_at.${tab === 'pending' ? 'asc' : 'desc'}&limit=100`);
    const [rows, statuses] = await Promise.all([
      list, api('/rest/v1/academies?select=status&limit=1000'),
    ]);
    if (id !== loadId) return;
    const counts = { pending: 0, active: 0, suspended: 0 };
    for (const r of statuses) counts[r.status]++;
    drawTabs(counts);
    $('list').replaceChildren(...rows.map(tab === 'reviews' ? reviewCard : academyCard));
    say(done || (rows.length ? '' : 'Nothing here.'));
  } catch (e) {
    if (id === loadId) fail(e);
  }
}

// Runs a change with the card's buttons off, so a double tap sends it once.
async function act(card, change, done) {
  const buttons = card.querySelectorAll('button');
  buttons.forEach((b) => { b.disabled = true; });
  try {
    await change();
    await load(done);
  } catch (e) {
    buttons.forEach((b) => { b.disabled = false; });
    fail(e);
  }
}

const setStatus = (id, status, note = null) => api('/rest/v1/rpc/admin_set_academy_status', {
  method: 'POST', body: { p_academy_id: id, p_status: status, p_note: note },
});

function academyCard(a) {
  const fees = [...a.fees].sort((x, y) => x.position - y.position)
    .map((f) => `${f.title}: Rs ${f.monthly_fee.toLocaleString('en-PK')}/month`).join('\n');
  const actions = el('div', { className: 'actions' });
  const card = el('article', { className: a.cover_image_url ? '' : 'plain' },
    a.cover_image_url && el('img', { src: a.cover_image_url, alt: '', loading: 'lazy' }),
    el('div', {},
      el('h2', {}, a.name),
      el('p', { className: 'muted' }, `${a.address}, ${a.city} · ${GENDER[a.gender_type] ?? a.gender_type}`),
      el('p', {}, `Phone: ${a.phone}${a.whatsapp ? ` · WhatsApp: ${a.whatsapp}` : ''}`),
      el('p', {}, a.description || 'No description.'),
      el('p', {}, fees || 'No fees listed.'),
      a.moderation_note && el('p', { className: 'error' }, `Suspension reason: ${a.moderation_note}`),
      el('p', { className: 'muted' }, `Updated ${new Date(a.updated_at).toLocaleString()}`),
      el('a', {
        href: `https://www.google.com/maps/search/?api=1&query=${Number(a.lat)},${Number(a.lng)}`,
        target: '_blank', rel: 'noopener noreferrer',
      }, 'Open in Google Maps'),
      actions));
  if (a.status !== 'active') {
    actions.append(el('button', {
      className: 'primary',
      onclick: () => act(card, () => setStatus(a.id, 'active'), `${a.name} is now live.`),
    }, 'Approve'));
  }
  if (a.status !== 'suspended') {
    actions.append(el('button', { className: 'danger', onclick: () => askSuspend(a, card) }, 'Suspend'));
  }
  return card;
}

function askSuspend(a, card) {
  $('suspend-title').textContent = `Suspend ${a.name}?`;
  $('reason').value = '';
  $('suspend-form').onsubmit = (e) => {
    e.preventDefault();
    const note = $('reason').value.trim();
    if (!note) { $('reason').value = ''; return $('reason').reportValidity(); }
    $('suspend').close();
    act(card, () => setStatus(a.id, 'suspended', note), `${a.name} is suspended.`);
  };
  $('suspend').showModal();
}

function reviewCard(r) {
  const card = el('article', { className: 'plain' }, el('div', {},
    el('h2', {}, r.academy?.name ?? 'Unknown academy'),
    el('p', {}, `${r.rating} of 5 · ${r.reviewer_name || 'A parent'}`),
    r.comment && el('p', {}, r.comment),
    el('p', { className: 'muted' }, new Date(r.created_at).toLocaleString()),
    el('div', { className: 'actions' }, el('button', {
      className: 'danger',
      onclick: () => {
        if (!confirm('Delete this review? This cannot be undone.')) return;
        act(card, async () => {
          const gone = await api(`/rest/v1/academy_reviews?id=eq.${r.id}&select=id`, {
            method: 'DELETE', headers: { Prefer: 'return=representation' },
          });
          // RLS deletes nothing, without an error, when it refuses.
          if (!gone.length) throw new Error('The review was not deleted.');
        }, 'Review deleted.');
      },
    }, 'Delete'))));
  return card;
}

$('login-form').onsubmit = async (e) => {
  e.preventDefault();
  const button = e.target.querySelector('button');
  button.disabled = true;
  $('login-error').textContent = '';
  try {
    saveSession(await request('/auth/v1/token?grant_type=password', {
      method: 'POST', body: { email: $('email').value.trim(), password: $('password').value },
    }));
    $('password').value = '';
    await start();
  } catch (err) {
    showLogin(err.message);
  } finally {
    button.disabled = false;
  }
};

$('suspend-cancel').onclick = () => $('suspend').close();

$('sign-out').onclick = async () => {
  const token = session.access_token;
  showLogin();
  // Ends the session on the server too; signed out here either way.
  await request('/auth/v1/logout?scope=local', { method: 'POST', token }).catch(() => {});
};

// GitHub Pages cannot send frame-ancestors, so refuse to run inside a frame.
if (window.top !== window.self) document.body.replaceChildren();
else if (session) start().catch((e) => showLogin(e.status === 401 ? 'Your session ended. Sign in again.' : e.message));
else showLogin();
