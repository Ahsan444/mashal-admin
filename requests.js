'use strict';
// New academy requests: the bell and its list, the owl that brings a single one,
// and the snackbar for several. Uses the springs and wings from scene.js.
const BURST = 60000; // Another request this soon after the last gets the snackbar.
const BIRD = 140;
let requests = null; // Waiting academies, newest first; null until first loaded.
let checkId = 0;
let lastArrival = 0;
let snackTimer = 0;
let snackCount = 0;
const seen = new Set(JSON.parse(localStorage.getItem('seen-requests') || '[]')); // Ids only.
const air = { stage: '' };
let bird;

function saveSeen() { localStorage.setItem('seen-requests', JSON.stringify([...seen])); }

async function checkRequests() {
  const id = ++checkId;
  let found;
  try {
    found = await api('/rest/v1/academies?select=id,name,city,cover_image_url,updated_at&status=eq.pending&order=updated_at.desc&limit=1000');
  } catch (e) {
    // Being offline is already shown under the title.
    if (id === checkId && e.status === 401) showLogin('Your session ended. Sign in again.');
    return;
  }
  if (id !== checkId) return;
  const before = requests && new Set(requests.map((r) => r.id));
  requests = found;
  const waiting = new Set(found.map((r) => r.id));
  for (const s of seen) if (!waiting.has(s)) seen.delete(s);
  saveSeen();
  const arrived = before ? found.filter((r) => !before.has(r.id)) : [];
  if (arrived.length) {
    announce(arrived);
    loadMetrics();
    if (tab === 'pending' && !$('suspend').open) load(true);
  }
  drawBell();
}

function announce(arrived) {
  const burst = arrived.length > 1 || Date.now() - lastArrival < BURST;
  lastArrival = Date.now();
  if (burst || air.stage || calm.matches || $('suspend').open || $('inbox').matches(':popover-open')) snack(arrived);
  else fly(arrived[0]);
}

const unread = () => (requests ?? []).filter((r) => !seen.has(r.id) && !(air.stage && !air.dropped && r.id === air.request.id));

function drawBell() {
  const n = unread().length;
  $('badge').hidden = !n;
  $('badge').textContent = n > 99 ? '99+' : n;
  $('bell').setAttribute('aria-label', n ? `Notifications, ${n} new` : 'Notifications');
}

function ring() {
  $('bell').classList.remove('ring');
  void $('bell').offsetWidth; // Restarts the animation.
  $('bell').classList.add('ring');
}

function ago(date) {
  const minutes = Math.round((Date.now() - new Date(date)) / 60000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} h ago`;
  return new Date(date).toLocaleDateString(undefined, { dateStyle: 'medium' });
}

function drawInbox() {
  const fresh = new Set(unread().map((r) => r.id));
  $('inbox-count').hidden = !fresh.size;
  $('inbox-count').textContent = `${fresh.size} new`;
  $('inbox-list').replaceChildren(...(requests ?? []).map((r) => el('button', {
    type: 'button', className: fresh.has(r.id) ? 'fresh' : '', onclick: () => { $('inbox').hidePopover(); showRequest(r.id); },
  }, thumb(r), el('span', {}, el('strong', {}, r.name), `${r.city} · ${ago(r.updated_at)}`),
  fresh.has(r.id) ? el('i', { role: 'img', ariaLabel: 'New' }) : null)));
  $('inbox-empty').hidden = !!requests?.length;
}

function markSeen(list) {
  for (const r of list) seen.add(r.id);
  saveSeen();
  drawBell();
}

// Opens one academy's page, with the pending list to go back to.
async function showRequest(id) {
  markSeen(requests?.filter((r) => r.id === id) ?? []);
  await open('pending');
  const academy = rows.find((r) => r.id === id);
  if (academy) openDetails(academy);
  else jumpTo('pending');
}

function snack(arrived) {
  snackCount += arrived.length;
  $('snack-text').textContent = snackCount === 1 ? `New request: ${arrived[0].name}` : `${snackCount} new requests`;
  $('snack').classList.add('show');
  $('snack').inert = false;
  ring();
  clearTimeout(snackTimer);
  snackTimer = setTimeout(hideSnack, 7000);
}

function hideSnack() {
  clearTimeout(snackTimer);
  snackCount = 0;
  $('snack').classList.remove('show');
  $('snack').inert = true;
}

// --- The owl's delivery ---

const centre = (node) => { const r = node.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
const small = () => innerWidth < 600;
// Read every frame, so turning a phone mid-flight still lands in the right place.
const SPOTS = {
  home: () => [...centre($('owl')), 50],
  perch: () => [innerWidth / 2, clamp(innerHeight * .33, 170, 320), small() ? 112 : BIRD],
  bell: () => { const [x, y] = centre($('bell')); return [x - 6, y + 74, 78]; },
};
// Each flight is a curve; `sag` is how far it dips below its lower end.
const LEGS = {
  out: { to: 'perch', time: 1.25, sag: 90, next: 'say' },
  deliver: { to: 'bell', time: 1.05, sag: 30, next: 'drop' },
  home: { to: 'home', time: .6, sag: 16 },
};

function fly(request) {
  if (!bird) {
    const svg = $('owl').querySelector('svg').cloneNode(true);
    $('bird').append(svg);
    const get = (s) => svg.querySelector(s);
    bird = { body: get('.body'), wings: svg.querySelectorAll('.wing'), feet: svg.querySelectorAll('.foot'), pupils: get('.pupils'), lids: get('.lids'), tassel: get('.tassel') };
  }
  $('news-text').textContent = '';
  const [x, y, size] = SPOTS.home();
  Object.assign(air, {
    request, dropped: false, t: 0, phase: 0, blink: 0, nextBlink: 1.6, last: performance.now(),
    x: spring(x), y: spring(y), size: spring(size), tilt: spring(), open: spring(), effort: spring(.5),
    squash: spring(), swing: spring(), letter: spring(), eyeX: spring(), eyeY: spring(),
  });
  stage('crouch');
  $('bird').dataset.mood = 'idle';
  flyDraw();
  $('courier').hidden = false;
  $('owl').classList.add('out');
  requestAnimationFrame(flyTick);
}

function stage(name) {
  air.stage = name;
  air.age = 0;
  air.from = [air.x.p, air.y.p];
  $('news').classList.toggle('show', name === 'say');
  $('news').inert = name !== 'say';
  if (name === 'say') {
    const [, y, size] = SPOTS.perch();
    $('news').style.top = `${y + size * .5 + 42}px`;
    $('news-photo').replaceChildren(thumb(air.request));
    $('news-text').replaceChildren(el('strong', {}, air.request.name), air.request.city);
  }
  if (name === 'drop') $('bird').dataset.mood = 'cheering';
  if (name === 'home') { air.dropped = true; drawBell(); ring(); }
}

function land() {
  air.stage = '';
  $('courier').hidden = true;
  $('news').classList.remove('show');
  $('news').inert = true;
  $('owl').classList.remove('out');
}

function flyTick(now) {
  if (!air.stage) return;
  let left = Math.min(.05, (now - air.last) / 1000);
  air.last = now;
  for (; left > 0 && air.stage; left -= 1 / 120) flyStep(Math.min(left, 1 / 120));
  if (!air.stage) return;
  flyDraw();
  requestAnimationFrame(flyTick);
}

function flyStep(dt) {
  const a = air;
  a.t += dt;
  a.age += dt;
  const leg = LEGS[a.stage];
  let [x, y, size] = SPOTS[leg?.to ?? { crouch: 'home', say: 'perch', drop: 'bell' }[a.stage]]();

  if (leg) {
    const p = Math.min(1, a.age / leg.time);
    const e = p < .5 ? 4 * p ** 3 : 1 - (2 - 2 * p) ** 3 / 2;
    const bend = [a.from[0] + (x - a.from[0]) * .45, Math.max(a.from[1], y) + leg.sag];
    const along = (from, mid, to) => (1 - e) ** 2 * from + 2 * e * (1 - e) * mid + e * e * to;
    const done = leg.next ? a.age > leg.time + .2 : a.age > leg.time && Math.hypot(a.x.p - x, a.y.p - y) < 1.5;
    if (done || a.age > leg.time + 1.5) {
      if (leg.next) stage(leg.next); else { land(); hop(); }
      return;
    }
    [x, y] = [along(a.from[0], bend[0], x), along(a.from[1], bend[1], y)];
  } else if (a.stage === 'crouch') {
    size = a.size.p;
    if (a.age > .28) { a.squash.v -= 5; stage('out'); }
  } else if (a.stage === 'say') {
    x += Math.sin(a.age * 1.3) * 6;
    y += Math.sin(a.age * 2.2) * 7;
    if ($('news').matches(':hover, :focus-within')) a.age = Math.min(a.age, 5);
    if (a.age > 6.5) stage('deliver');
  } else if (a.age > .5) stage('home');

  pull(a.x, x, 150, 23, dt);
  pull(a.y, y, 150, 23, dt);
  pull(a.size, size, 55, 14, dt);
  pull(a.tilt, clamp(a.x.v * .035, -22, 22), 80, 13, dt);
  // Beats hard to climb, holds its wings out to glide down.
  pull(a.effort, clamp(.6 - a.y.v / 420, .08, 1.15), 60, 14, dt);
  const folded = a.stage === 'crouch' || (a.stage === 'home' && a.age > .45);
  pull(a.open, folded ? 0 : 1, 120, 19, dt);
  pull(a.squash, a.stage === 'crouch' ? .2 : 0, 380, 20, dt);
  pull(a.letter, a.stage === 'crouch' ? 0 : 1, 90, 13, dt);
  pull(a.swing, clamp(a.x.v * .07, -40, 40), 70, 6, dt);
  a.phase += (12 + 11 * a.effort.p) * dt;
  const [lookX, lookY] = a.stage === 'say' ? [0, a.age % 3 > 2 ? 4 : 1] : a.stage === 'drop' ? [0, -4] : [clamp(a.x.v * .012, -4, 4), clamp(a.y.v * .012, -4, 4)];
  pull(a.eyeX, lookX, 220, 26, dt);
  pull(a.eyeY, lookY, 220, 26, dt);
  if (a.t > a.nextBlink) { a.blink = 1; a.nextBlink = a.t + 1.8 + Math.random() * 2; }
  a.blink = Math.max(0, a.blink - dt * 5.5);
}

function flyDraw() {
  const a = air;
  const scale = a.size.p / BIRD;
  const lift = Math.cos(a.phase) * a.open.p * a.effort.p * a.size.p * .035;
  const beat = a.open.p * (66 - 14 * a.effort.p + Math.sin(a.phase) * (6 + 38 * a.effort.p));
  const [x, y] = [a.x.p, a.y.p + lift];
  $('bird').style.transform = `translate(${x}px, ${y}px) rotate(${a.tilt.p}deg) scale(${scale}) translate(-${BIRD / 2}px, -${BIRD / 2}px)`;
  bird.body.style.transform = `translate(50px, 95px) scale(${1 + a.squash.p * .7}, ${1 - a.squash.p}) translate(-50px, -95px)`;
  bird.wings[0].style.transform = wing(-1, beat);
  bird.wings[1].style.transform = wing(1, beat);
  bird.feet.forEach((foot) => { foot.style.transform = `translate(0, ${a.open.p * 2}px)`; });
  bird.pupils.style.transform = `translate(${a.eyeX.p}px, ${a.eyeY.p}px)`;
  bird.lids.style.transform = `translate(0, 38.8px) scale(1, ${Math.sin(a.blink * Math.PI)}) translate(0, -38.8px)`;
  bird.tassel.style.transform = `translate(70px, 23px) rotate(${clamp(a.swing.p * 1.3, -60, 60)}deg) translate(-70px, -23px)`;

  // The envelope hangs from the feet, then hops into the bell.
  const lean = (a.tilt.p * Math.PI) / 180;
  const held = [x - Math.sin(lean) * a.size.p * .44, y + Math.cos(lean) * a.size.p * .44];
  const q = a.stage === 'drop' ? Math.min(1, a.age / .5) : a.stage === 'home' ? 1 : 0;
  const ease = q * q * (3 - 2 * q);
  const [bellX, bellY] = centre($('bell'));
  const at = [held[0] + (bellX - held[0]) * ease + Math.sin(Math.PI * ease) * 34, held[1] + (bellY - held[1]) * ease];
  $('letter').style.transform = `translate(${at[0]}px, ${at[1]}px) rotate(${a.swing.p + ease * 200}deg) scale(${Math.max(0, a.letter.p * (.35 + .65 * scale) * (1 - ease * .75))}) translate(-26px, -3px)`;
  $('letter').style.opacity = clamp((1 - q) * 6, 0, 1);
}

// --- Wiring ---

// Forgets everything on screen when the admin signs out.
function stopRequests() {
  checkId++;
  requests = null;
  lastArrival = 0;
  land();
  hideSnack();
  if ($('inbox').matches(':popover-open')) $('inbox').hidePopover();
  drawBell();
}

// Called by app.js once `$` exists.
function wireRequests() {
  $('inbox').addEventListener('toggle', (e) => {
    if (e.newState !== 'open') return;
    drawInbox();
    hideSnack();
    markSeen(unread());
  });
  $('snack-view').onclick = () => { hideSnack(); markSeen(unread()); jumpTo('pending'); };
  $('news-view').onclick = () => { const { id } = air.request; stage('deliver'); showRequest(id); };
  $('news-close').onclick = () => stage('deliver');

  const watch = () => { if (session && requests && !$('app').hidden && !document.hidden) checkRequests(); };
  setInterval(watch, 15000);
  document.addEventListener('visibilitychange', watch);
}
