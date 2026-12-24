'use strict';
// Access control lives in the database (RLS and admin_set_academy_status).
// Names, reviews and reasons are user input: only ever write them as text nodes.
const { url: URL_BASE, key: KEY } = window.MASHAL_CONFIG;
const $ = (id) => document.getElementById(id);
const TABS = { pending: 'Pending', active: 'Approved', suspended: 'Suspended', reviews: 'Reviews' };
const STATUS = { pending: 'Pending review', active: 'Approved', suspended: 'Suspended' };
const GENDER = { boys: 'Boys', girls: 'Girls only', coed: 'Co-ed' };

// sessionStorage, not localStorage: closing the tab signs the admin out.
let session = JSON.parse(sessionStorage.getItem('session') || 'null');
let tab = 'pending';
let loadId = 0;
let rows = [];
let counts = null;
let tipHidden = false;
let reactionTimer = 0;
let refreshing = null;
let viewing = null; // Id of the academy whose page is open.
let listScroll = 0;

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

// With `count`, returns how many rows match instead of the rows.
async function request(path, { method = 'GET', body, token, headers, count } = {}) {
  let res;
  try {
    res = await fetch(URL_BASE + path, {
      method,
      headers: {
        apikey: KEY,
        'Content-Type': 'application/json',
        ...(token && { Authorization: `Bearer ${token}` }),
        ...(count && { Prefer: 'count=exact' }),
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
  return count ? Number(res.headers.get('content-range').split('/')[1]) : data;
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
  clearTimeout(reactionTimer);
  reactionTimer = 0;
  rows = [];
  counts = null;
  $('list').replaceChildren();
  $('suspend').close();
  leaveDetails();
  $('app').classList.remove('settled');
  stopRequests();
  $('app').hidden = true;
  $('login').hidden = false;
  stayOnLogin();
  $('login-error').textContent = error;
  if (error) scene('lost', "Let's try that again");
  else hunt();
}

function fail(e) {
  if (e.status === 401) return showLogin('Your session ended. Sign in again.');
  $('message').className = 'error';
  $('message').textContent = e.message;
  if (viewing) $('details-error').textContent = e.message; // The list is hidden then.
}

function say(text) {
  $('message').className = 'muted';
  $('message').textContent = text;
}

async function start() {
  const rows = await api(`/rest/v1/profiles?select=role,full_name&id=eq.${session.uid}`);
  if (rows[0]?.role !== 'admin') return showLogin('This account is not an admin.');
  if (!$('login').hidden) {
    scene('found', 'Welcome back!');
    if (!calm.matches) await new Promise((done) => setTimeout(done, 1300));
  }
  $('welcome').textContent = `Welcome back, ${rows[0].full_name?.trim().split(' ')[0] || 'Admin'}`;
  tipHidden = false;
  openDashboard();
  await refresh();
}

function mood(value) { $('owl').dataset.mood = value; }

function hop() {
  $('owl').classList.remove('hop');
  void $('owl').offsetWidth; // Restarts the animation.
  $('owl').classList.add('hop');
}

// The owl's line: what is waiting, unless a reaction to an action is showing.
function drawTip() {
  if (reactionTimer) return;
  const n = counts?.pending;
  $('tip').hidden = tipHidden || n === undefined;
  $('tip-text').disabled = !n;
  $('tip-text').textContent = n
    ? `${n} ${n === 1 ? 'academy is' : 'academies are'} waiting for your review →`
    : 'All caught up. No academies are waiting.';
  mood('idle');
}

function react(text, cheer) {
  clearTimeout(reactionTimer);
  reactionTimer = setTimeout(() => { reactionTimer = 0; drawTip(); }, 5000);
  $('tip').hidden = false;
  $('tip-text').disabled = true;
  $('tip-text').textContent = text;
  mood(cheer ? 'cheering' : 'idle');
  if (cheer) hop();
}

function drawTabs() {
  $('tabs').replaceChildren(...Object.entries(TABS).map(([id, label]) => {
    const b = el('button', { type: 'button' }, counts && id in counts ? `${label} (${counts[id]})` : label);
    b.setAttribute('aria-pressed', id === tab);
    b.onclick = () => open(id);
    return b;
  }));
}

function open(id) {
  tab = id;
  $('search').value = '';
  $('city').value = '';
  return load();
}

// Running total at the end of each of the last 7 days, today last.
function weekTrend(total, dates) {
  const now = new Date();
  return [6, 5, 4, 3, 2, 1, 0].map((ago) => {
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ago + 1);
    return total - dates.filter((d) => new Date(d) >= end).length;
  });
}

function drawTrend(name, trend) {
  const low = Math.min(...trend);
  const span = Math.max(...trend) - low;
  const points = trend.map((v, i) => [3 + i * 11, span ? 27 - (24 * (v - low)) / span : 15]);
  const make = (tag, attributes) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attributes)) node.setAttribute(k, v);
    return node;
  };
  const svg = make('svg', { viewBox: '0 0 72 30', 'aria-hidden': 'true' });
  svg.append(make('polyline', { points: points.join(' ') }), make('circle', { cx: points[6][0], cy: points[6][1], r: 3 }));
  $(`s-${name}`).replaceChildren(svg);
  const added = trend[6] - trend[0];
  $(`w-${name}`).textContent = added > 0 ? `+${added.toLocaleString()} this week` : '';
}

async function loadMetrics() {
  const now = new Date();
  const weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6).toISOString();
  try {
    const [academies, parents, newParents, reviews] = await Promise.all([
      // shortcut: counted here from up to 1000 rows; count on the server past that.
      api('/rest/v1/academies?select=status,created_at&limit=1000'),
      api('/rest/v1/profiles?select=id&role=eq.parent&limit=1', { count: true }),
      api(`/rest/v1/profiles?select=created_at&role=eq.parent&created_at=gte.${weekStart}`),
      api('/rest/v1/academy_reviews?select=id&limit=1', { count: true }),
    ]);
    counts = { pending: 0, active: 0, suspended: 0 };
    for (const a of academies) counts[a.status]++;
    $('n-pending').textContent = counts.pending.toLocaleString();
    $('n-live').textContent = counts.active.toLocaleString();
    $('n-parents').textContent = parents.toLocaleString();
    $('n-reviews').textContent = reviews.toLocaleString();
    $('alert').hidden = counts.pending <= 5;
    // By the day the live academies were added; approval dates aren't stored.
    drawTrend('live', weekTrend(counts.active, academies.filter((a) => a.status === 'active').map((a) => a.created_at)));
    drawTrend('parents', weekTrend(parents, newParents.map((p) => p.created_at)));
    $('health').dataset.state = 'online';
    $('health').textContent = 'Mashal is online';
    drawTabs();
    drawTip();
  } catch (e) {
    // The last numbers stay up.
    if (e.status === 401) return showLogin('Your session ended. Sign in again.');
    $('health').dataset.state = 'offline';
    $('health').textContent = "Can't reach the server";
  }
}

const refresh = () => Promise.all([load(), loadMetrics(), checkRequests()]);

// Fills the list for the open tab. `quiet` keeps the current rows up meanwhile.
async function load(quiet = false) {
  const id = ++loadId;
  drawTabs();
  $('filters').hidden = tab === 'reviews';
  if (!quiet) {
    rows = [];
    $('list').replaceChildren();
    say('Loading…');
    if (!reactionTimer) mood('thinking');
  }
  try {
    // shortcut: first 100 academies and 50 reviews, as in the app; add paging past that.
    const found = await (tab === 'reviews'
      ? api('/rest/v1/academy_reviews?select=id,reviewer_name,rating,comment,created_at,academy:academies(name)&order=created_at.desc&limit=50')
      : api('/rest/v1/academies?select=id,name,gender_type,city,address,lat,lng,phone,whatsapp,description,cover_image_url,status,moderation_note,created_at,updated_at,fees:academy_fees(title,monthly_fee,position)'
        + `&status=eq.${tab}&order=updated_at.${tab === 'pending' ? 'asc' : 'desc'}&limit=100`));
    if (id !== loadId) return;
    rows = found;
    const city = $('city').value;
    const cities = tab === 'reviews' ? [] : [...new Set(rows.map((a) => a.city))].sort();
    $('city').replaceChildren(el('option', { value: '' }, 'All cities'), ...cities.map((c) => el('option', { value: c }, c)));
    $('city').value = cities.includes(city) ? city : '';
    drawList();
  } catch (e) {
    if (id === loadId) fail(e);
  } finally {
    if (id === loadId && !reactionTimer) mood('idle');
  }
}

function drawList() {
  const q = $('search').value.trim().toLowerCase();
  const city = $('city').value;
  const shown = tab === 'reviews' ? rows
    : rows.filter((a) => (!city || a.city === city) && a.name.toLowerCase().includes(q));
  $('list').replaceChildren(...shown.map(tab === 'reviews' ? reviewCard : academyCard));
  say(shown.length ? '' : rows.length ? 'No academies match.' : 'Nothing here.');
}

// Runs a change with the card's buttons off, so a double tap sends it once.
async function act(card, change, done, cheer = false) {
  const buttons = card.querySelectorAll('button');
  buttons.forEach((b) => { b.disabled = true; });
  try {
    await change();
    react(done, cheer);
    await refresh();
  } catch (e) {
    buttons.forEach((b) => { b.disabled = false; });
    fail(e);
  }
}

async function setStatus(id, status, note = null) {
  await api('/rest/v1/rpc/admin_set_academy_status', {
    method: 'POST', body: { p_academy_id: id, p_status: status, p_note: note },
  });
  leaveDetails();
}

// 03101234567 and +923101234567 are the same number.
const international = (phone) => phone.replace(/\D/g, '').replace(/^0/, '92');
const spaced = (phone) => `+${international(phone)}`.replace(/^(\+92)(\d{3})/, '$1 $2 ');
const link = (href, text) => el('a', { href, ...(href.startsWith('https') && { target: '_blank', rel: 'noopener noreferrer' }) }, text);

// One academy on its own page, in place of the dashboard.
function openDetails(a) {
  const row = (label, value, href, action) => el('div', { className: 'row' },
    el('div', {}, el('span', { className: 'muted' }, label), el('strong', {}, value)),
    Object.assign(link(href, action), { className: 'button' }));
  const fees = [...a.fees].sort((x, y) => x.position - y.position);
  const joined = new Date(a.created_at).toLocaleDateString(undefined, { dateStyle: 'medium' });
  const title = el('h2', { tabIndex: -1 }, a.name);
  // The owner sets this address, so only link to our own storage.
  const photo = a.cover_image_url?.startsWith(`${URL_BASE}/`) && link(a.cover_image_url, '');
  if (photo) {
    photo.className = 'cover';
    photo.append(el('img', { src: a.cover_image_url, alt: `Cover photo of ${a.name}, open full size` }));
  }

  $('details').replaceChildren(
    el('button', { type: 'button', className: 'back', onclick: leaveDetails }, `← ${TABS[a.status]}`),
    el('div', { className: 'top' }, photo || null, el('div', { className: 'title' }, title,
      el('span', { className: `chip ${a.status}` }, STATUS[a.status]),
      el('p', { className: 'muted' }, `${a.city} · ${GENDER[a.gender_type] ?? a.gender_type} · Joined ${joined}`))),
    ...(a.moderation_note ? [el('p', { className: 'reason' }, `Suspended: ${a.moderation_note}`)] : []),
    el('div', { className: 'columns' },
      el('div', {},
        el('section', {}, el('h3', {}, 'Contact'),
          row('Address', a.address, `https://www.google.com/maps/search/?api=1&query=${Number(a.lat)},${Number(a.lng)}`, 'Google Maps'),
          row('Phone', spaced(a.phone), `tel:+${international(a.phone)}`, 'Call'),
          a.whatsapp ? row('WhatsApp', spaced(a.whatsapp), `https://wa.me/${international(a.whatsapp)}`, 'Message') : null),
        a.description ? el('section', {}, el('h3', {}, 'About'), el('p', {}, a.description)) : null),
      el('section', {}, el('h3', {}, 'Monthly fees'),
        ...(fees.length
          ? fees.map((f) => el('div', { className: 'row' }, el('span', {}, f.title), el('strong', {}, `Rs ${f.monthly_fee.toLocaleString('en-PK')}`)))
          : [el('p', { className: 'muted' }, 'None listed.')]))),
    el('div', { className: 'decide' }, el('p', { id: 'details-error', className: 'error', role: 'alert' }), ...decisions(a, $('details'))));

  if (!viewing) {
    listScroll = scrollY;
    history.pushState('details', ''); // So the browser's Back returns to the list.
  }
  viewing = a.id;
  $('app').classList.add('viewing', 'settled');
  $('details').hidden = false;
  scrollTo(0, 0);
  title.focus({ preventScroll: true });
}

function hideDetails() {
  if (!viewing) return;
  const id = viewing;
  viewing = null;
  $('details').hidden = true;
  $('app').classList.remove('viewing');
  scrollTo(0, listScroll);
  document.querySelector(`[data-details="${id}"]`)?.focus({ preventScroll: true });
}

function leaveDetails() {
  if (!viewing) return;
  hideDetails();
  history.back();
}

// Approve and Suspend, whichever apply. `within` has its buttons switched off meanwhile.
function decisions(a, within) {
  const buttons = [];
  if (a.status !== 'active') {
    buttons.push(el('button', {
      type: 'button', className: 'approve',
      onclick: () => act(within, () => setStatus(a.id, 'active'), `${a.name} is live now.`, true),
    }, 'Approve'));
  }
  if (a.status !== 'suspended') {
    buttons.push(el('button', { type: 'button', className: 'danger', onclick: () => askSuspend(a, within) }, 'Suspend'));
  }
  return buttons;
}

// The small photo, or the first letter of the name.
const thumb = (a) => (a.cover_image_url
  ? el('img', { className: 'thumb-img', src: a.cover_image_url, alt: '', loading: 'lazy' })
  : el('div', { className: 'thumb-img', ariaHidden: 'true' }, a.name.trim().charAt(0).toUpperCase()));

function academyCard(a) {
  const day = (d) => new Date(d).toLocaleDateString(undefined, { dateStyle: 'medium' });
  const actions = el('div', { className: 'actions' });
  const card = el('article', {},
    thumb(a),
    el('div', { className: 'meta' },
      el('h2', {}, a.name),
      el('p', { className: 'muted' }, `${a.city} · Joined ${day(a.created_at)}`),
      el('span', { className: `chip ${a.status}` }, STATUS[a.status])),
    actions,
    a.moderation_note && el('p', { className: 'error note' }, `Suspension reason: ${a.moderation_note}`));
  const details = el('button', { type: 'button', onclick: () => openDetails(a) }, 'Details');
  details.dataset.details = a.id;
  actions.append(...decisions(a, card), details);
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
    act(card, () => setStatus(a.id, 'suspended', note), `${a.name} is suspended. The owner can see why.`);
  };
  $('suspend').showModal();
}

function reviewCard(r) {
  const card = el('article', { className: 'review' }, el('div', {},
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
  button.textContent = 'Signing in…';
  $('login-error').textContent = '';
  scene('look', 'Checking…');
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
    button.textContent = 'Sign in';
  }
};

$('search').oninput = drawList;
$('city').onchange = drawList;
$('owl').onclick = () => { tipHidden = false; hop(); drawTip(); };
$('tip-close').onclick = () => {
  clearTimeout(reactionTimer);
  reactionTimer = 0;
  tipHidden = true;
  drawTip();
};
const jumpTo = async (id) => {
  leaveDetails();
  const scroll = () => $('queue').scrollIntoView({ behavior: calm.matches ? 'auto' : 'smooth' });
  const loaded = open(id);
  scroll();
  await loaded;
  scroll(); // The page was shorter while the list was empty.
};
$('tip-text').onclick = () => jumpTo('pending');
for (const b of document.querySelectorAll('[data-open]')) b.onclick = () => jumpTo(b.dataset.open);

// Keeps the numbers fresh; the list reloads only when its count has changed.
setInterval(async () => {
  if (!session || $('app').hidden || document.hidden || $('suspend').open) return;
  const before = counts?.[tab];
  await loadMetrics();
  if (session && !$('suspend').open && counts?.[tab] !== before) load(true);
}, 60000);

history.scrollRestoration = 'manual';
addEventListener('popstate', hideDetails);
$('suspend-cancel').onclick = () => $('suspend').close();

$('sign-out').onclick = async () => {
  const token = session.access_token;
  showLogin();
  // Ends the session on the server too; signed out here either way.
  await request('/auth/v1/logout?scope=local', { method: 'POST', token }).catch(() => {});
};

wireRequests();

// GitHub Pages cannot send frame-ancestors, so refuse to run inside a frame.
if (window.top !== window.self) document.body.replaceChildren();
else if (session) start().catch((e) => showLogin(e.status === 401 ? 'Your session ended. Sign in again.' : e.message));
else showLogin();
