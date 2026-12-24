'use strict';
// The login owl. Springs and simple physics run every frame, so a change of state
// bends the current movement instead of cutting to a new pose.
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const GROUND = 266;
const clamp = (v, low, high) => Math.min(high, Math.max(low, v));
const spring = (p = 0) => ({ p, v: 0 });
const own = { state: '', running: false, last: 0 };
// How the owl holds the glass: how far the arm is out, and the tilt of the glass in the hand.
const POSES = { eye: [26, -48], rest: [32, 20], cheer: [112, 12] };
// The search, played in order. `pin` is how far the pin hides: 1 fully, 0 not at all.
const SEARCH = [
  { go: -130, gaze: [3, 1] },
  { hold: .9, gaze: [-3, 5], crouch: .13 },
  { hold: .8, gaze: [0, 0], shake: true, text: 'Not here…' },
  { go: 0, gaze: [4, 1], text: 'Looking for academies…' },
  { hold: .8, gaze: [-5, 1], pin: .2 },
  { hold: .8, gaze: [5, 1], text: 'Hmm?' },
  { hold: .8, gaze: [0, 0], blink: true, pin: .2 },
  { hold: .4, gaze: [5, 1], pin: .2 },
];
let part;

function pull(s, target, stiffness, damping, dt) {
  s.v += ((target - s.p) * stiffness - s.v * damping) * dt;
  s.p += s.v * dt;
}

// A wing turned `out` degrees away from the body, around its shoulder.
function wing(side, out) {
  const [shoulder, middle, turn] = side < 0 ? [26, 22, 14] : [74, 78, -14];
  return `translate(${shoulder}px, 56px) rotate(${-side * out}deg) translate(${middle - shoulder}px, 12px) rotate(${turn}deg) translate(${-middle}px, -68px)`;
}

function setUp() {
  const svg = $('scene').querySelector('svg');
  $('scene-owl').append(...$('owl').querySelector('svg').cloneNode(true).children);
  const get = (selector) => svg.querySelector(selector);
  part = {
    walker: get('.walker'), body: get('.body'), feet: svg.querySelectorAll('.foot'), wings: svg.querySelectorAll('.wing'),
    pupils: get('.pupils'), lids: get('.lids'), tassel: get('.tassel'), lens: get('.lens'), handle: get('.handle'), shadow: get('.shadow'),
    pin: get('.found-pin'), ring: get('.ring'), layers: svg.querySelectorAll('[data-depth]'), flags: svg.querySelectorAll('.flag'),
    bigEye: get('.big-eye'), bigPupil: get('.big-pupil'), bigLid: get('.big-lid'),
  };
  part.wings[1].after(part.lens); // In front of the face and in the hand.
  own.bits = Array.from({ length: 30 }, (_, i) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    const size = 5 + (i % 3) * 2;
    for (const [k, v] of Object.entries({ x: -size / 2, y: -size / 2, width: size, height: i % 2 ? size : size * 1.6, rx: i % 2 ? size / 2 : 1.5, opacity: 0, fill: ['#ffc94a', '#7be495', '#ff8fb0', '#fff'][i % 4] })) node.setAttribute(k, v);
    get('.confetti').append(node);
    return { node, life: 0 };
  });
  Object.assign(own, { t: 0, phase: 0, blink: 0, nextBlink: 2, nextLook: 0, gaze: [0, 0], cam: 0, pin: spring(1), squash: spring(), lens: spring(POSES.eye[1]), arm: spring(POSES.eye[0]), shy: spring(), flap: spring(), tassel: spring(), eyeX: spring(), eyeY: spring() });
}

function reset() {
  const box = $('scene').getBoundingClientRect();
  const scale = $('scene').querySelector('svg').getBoundingClientRect().width / 480 || 1;
  // Starts just outside the visible edge, however wide the window is.
  own.x = -340 - Math.max(0, box.width / scale - 480) / 2;
  own.cam = own.x;
  own.top = Math.max(115, (-130 - own.x) / 1.6);
  Object.assign(own, { goal: own.x, beat: -1, fall: 0, fallV: 0, v: 0, y: 0, vy: 0, jumps: [], crouch: 0 });
  own.pin = spring(1);
}

function bubble(text) {
  if ($('scene-text').textContent === text) return;
  $('scene-text').textContent = text;
  if (!calm.matches) $('scene-text').animate([{ opacity: 0, scale: .85 }, { opacity: 1, scale: 1.04, offset: .6 }, { opacity: 1, scale: 1 }], { duration: 420, easing: 'ease-out' });
}

// Moves to the next beat of the search; after the last one the pin is found.
function nextBeat() {
  const beat = SEARCH[++own.beat];
  if (!beat) return scene('found', 'Found one!');
  own.beatAge = 0;
  if (beat.go !== undefined) own.goal = beat.go;
  if (beat.text) bubble(beat.text);
  if (beat.blink) own.blink = 1;
}

function scene(state, text) {
  if (!part) setUp();
  if (state === 'hunt' || own.x === undefined) reset();
  if (state !== 'hunt') own.goal = own.x;
  own.state = state;
  own.age = 0;
  own.jumps = [];
  if (state === 'found') {
    own.jumps = [350, 290, 200];
    own.crouch = .16;
    own.burst = .3;
    own.lens.p -= 360; // Twirls the glass on the way up.
  }
  own.blink = 1; // The eyes change behind a blink.
  $('scene-owl').dataset.mood = state === 'found' ? 'cheering' : 'idle';
  bubble(text);
  if (calm.matches) {
    [own.arm.p, own.lens.p] = POSES[state === 'found' ? 'cheer' : 'eye'];
    Object.assign(own, { x: 0, goal: 0, cam: 0, v: 0, jumps: [], burst: 0, blink: 0 });
    own.pin.p = state === 'found' ? 0 : own.pin.p;
    return draw();
  }
  if (!own.running) {
    own.running = true;
    own.last = performance.now();
    requestAnimationFrame(tick);
  }
}

function hunt() {
  if (calm.matches) scene('found', 'Found one!');
  else scene('hunt', 'Looking for academies…');
}

function tick(now) {
  if ($('login').hidden) { own.running = false; return; }
  let left = Math.min(.05, (now - own.last) / 1000);
  own.last = now;
  for (; left > 0; left -= 1 / 120) step(Math.min(left, 1 / 120));
  draw();
  requestAnimationFrame(tick);
}

function step(dt) {
  const o = own;
  o.t += dt;
  o.age += dt;
  const searching = o.state === 'hunt' || o.state === 'look';

  if (o.state === 'hunt') {
    const now = SEARCH[o.beat];
    o.beatAge += dt;
    if (!now || (now.hold ? o.beatAge > now.hold : Math.abs(o.goal - o.x) < 6)) nextBeat();
    if (o.state !== 'hunt') return;
  }
  const beat = o.state === 'hunt' ? SEARCH[o.beat] : {};
  o.v += (clamp((o.goal - o.x) * 5, -o.top, o.top) - o.v) * Math.min(1, dt * 8);
  o.x += o.v * dt;
  o.phase += Math.min(15, Math.abs(o.v) * .1) * dt;
  o.cam += (o.x - o.cam) * Math.min(1, dt * 2.5);

  // Crouch, jump, land; the landing speed goes into the squash.
  if (o.crouch > 0 && (o.crouch -= dt) <= 0) o.vy = -(o.jumps.shift() || 0);
  if (o.vy || o.y) {
    o.vy += 1250 * dt;
    o.y += o.vy * dt;
    if (o.y >= 0) {
      o.squash.v += o.vy * .009;
      o.y = o.vy = 0;
      if (o.jumps.length) o.crouch = .1;
    }
  } else if (o.state === 'found' && !o.jumps.length && o.crouch <= 0 && o.age > 3) {
    $('scene-owl').dataset.mood = 'idle';
    if (o.age > 7) { o.age = 3; o.jumps = [150]; o.crouch = .14; }
  }
  const air = o.y < 0;
  pull(o.squash, o.crouch > 0 ? .17 : air ? clamp(-Math.abs(o.vy) * .0004, -.12, 0) : o.state === 'lost' && o.age < 1.4 ? .07 : beat.crouch || 0, 420, 20, dt);

  // The glass goes up to the eye to look, and overhead like a trophy to cheer.
  const cheering = o.state === 'found' && o.age < 2.6;
  const sad = o.state === 'lost' && o.age < 2.6;
  // Between things to do it relaxes, and shuts its eyes while a password is typed.
  const idle = !searching && !cheering && !sad;
  const shy = idle && document.activeElement === $('password');
  const sweep = Math.sin(o.t * 4.2);
  const pose = cheering ? 'cheer' : !idle || (!shy && o.t % 7 < 3.5) ? 'eye' : 'rest';
  const wobble = pose === 'eye' ? Math.sin(o.t * 2.3) * 2.5 : 0;
  pull(o.arm, POSES[pose][0] + wobble, 90, 13, dt);
  pull(o.lens, POSES[pose][1] - wobble * 1.4, cheering ? 48 : 90, cheering ? 10 : 13, dt);
  pull(o.shy, shy ? 1 : sad ? .45 : 0, 120, 20, dt);
  if (o.flown) { o.fallV += 260 * dt; o.fall = Math.min(60, o.fall + o.fallV * dt); }
  pull(o.flap, air ? 74 + Math.sin(o.t * 30) * 24 : cheering ? 30 : 4 + Math.abs(o.v) * .07, 260, 18, dt);
  pull(o.tassel, o.v * .14 + o.vy * .06, 130, 7, dt);
  pull(o.pin, o.state === 'found' ? 0 : beat.pin ?? 1, 170, o.state === 'found' ? 11 : 20, dt);

  // Eyes: follow the search, dart about while checking, otherwise small glances around.
  if (o.t > o.nextLook) {
    o.nextLook = o.t + 1.1 + Math.random() * 1.8;
    o.gaze = [[4, 1], [0, 0], [2, 4], [-3, 1], [0, 4]][Math.floor(Math.random() * 5)];
  }
  const [lookX, lookY] = sad ? [0, 3] : beat.gaze ? beat.gaze : searching ? [sweep * 5, 1] : o.gaze;
  pull(o.eyeX, lookX, 260, 26, dt);
  pull(o.eyeY, lookY, 260, 26, dt);
  if (o.t > o.nextBlink) { o.blink = 1; o.nextBlink = o.t + 2 + Math.random() * 3; }
  o.blink = Math.max(0, o.blink - dt * 5.5);

  if (o.burst > 0 && (o.burst -= dt) <= 0) {
    for (const b of o.bits) {
      const angle = -Math.PI / 2 + (Math.random() - .5) * 2.2;
      const speed = 230 + Math.random() * 300;
      Object.assign(b, { x: 330, y: 200, vx: Math.cos(angle) * speed - 40, vy: Math.sin(angle) * speed, turn: Math.random() * 360, spin: (Math.random() - .5) * 500, life: 2 + Math.random() });
    }
  }
  for (const b of o.bits) {
    if (b.life <= 0) continue;
    b.life -= dt;
    b.vx -= b.vx * 1.7 * dt;
    b.vy += (330 - b.vy * 1.9) * dt;
    b.x += (b.vx + Math.sin(b.life * 5 + b.spin) * 22) * dt;
    b.y += b.vy * dt;
    b.turn += b.spin * dt;
  }
}

function draw() {
  const o = own;
  const pace = Math.min(1, Math.abs(o.v) / 110);
  const step1 = Math.sin(o.phase);
  const shakeAge = o.state === 'lost' ? o.age : o.state === 'hunt' && SEARCH[o.beat]?.shake ? o.beatAge : 9;
  const shake = Math.sin(shakeAge * 21) * Math.exp(-shakeAge * 3.2);
  const lift = o.y - Math.abs(step1) * 7 * pace;
  const lean = step1 * 6 * pace + shake * 5;
  const flat = o.squash.p + Math.sin(o.t * 2.1) * .012;

  part.walker.style.transform = `translate(${o.x + shake * 7}px, ${lift}px) translate(232px, ${GROUND}px) rotate(${lean}deg) translate(-232px, -${GROUND}px)`;
  part.body.style.transform = `translate(50px, 95px) scale(${1 + flat * .75}, ${1 - flat}) translate(-50px, -95px)`;
  part.feet.forEach((foot, i) => {
    const at = o.phase + i * Math.PI;
    foot.style.transform = `translate(${Math.cos(at) * -6 * pace}px, ${Math.min(0, -Math.sin(at) * 9) * pace + (o.y < 0 ? 2 : 0)}px)`;
  });
  part.wings[0].style.transform = wing(-1, o.flap.p);
  part.wings[1].style.transform = wing(1, o.arm.p);
  // The hand, then the middle of the glass at the far end of its handle.
  const reach = ((o.arm.p + 14) * Math.PI) / 180;
  const tilt = (o.lens.p * Math.PI) / 180;
  const glass = [74 + 22 * Math.sin(reach) + 36 * Math.sin(tilt), 56 + 22 * Math.cos(reach) - 36 * Math.cos(tilt) + o.fall];
  part.lens.style.transform = `translate(${glass[0]}px, ${glass[1]}px)`;
  part.handle.style.transform = `rotate(${o.lens.p}deg)`;
  // What the glass shows: the eye behind it at 2.2 times its size.
  const off = [62 - glass[0], 49 - glass[1]];
  const lid = clamp(Math.max(Math.sin(o.blink * Math.PI), o.shy.p), 0, 1);
  part.bigEye.style.transform = `translate(${off[0] * 2.2}px, ${off[1] * 2.2}px) scale(2.2)`;
  part.bigEye.setAttribute('opacity', o.flown ? 0 : clamp(2.2 - Math.hypot(...off) / 9, 0, 1));
  part.bigPupil.style.transform = `translate(${o.eyeX.p}px, ${o.eyeY.p}px)`;
  part.bigLid.style.transform = `translate(0, -12px) scale(1, ${lid}) translate(0, 12px)`;
  part.pupils.style.transform = `translate(${o.eyeX.p}px, ${o.eyeY.p}px)`;
  part.lids.style.transform = `translate(0, 38.8px) scale(1, ${lid}) translate(0, -38.8px)`;
  part.tassel.style.transform = `translate(70px, 23px) rotate(${clamp(o.tassel.p, -60, 60)}deg) translate(-70px, -23px)`;
  part.shadow.style.transform = `translate(${232 + o.x}px, ${GROUND + 1}px) scale(${1 + o.y * .008})`;

  part.pin.style.transform = `translate(0, ${o.pin.p * 100 + Math.sin(o.t * 2) * 2.5}px)`;
  const pulse = o.state === 'found' ? (o.age % 2.2) / 1.6 : 1;
  part.ring.setAttribute('r', 24 + 34 * (1 - (1 - Math.min(1, pulse)) ** 3));
  part.ring.setAttribute('opacity', Math.max(0, .75 * (1 - pulse)));
  part.layers.forEach((layer) => { layer.style.transform = `translate(${-o.cam * layer.dataset.depth + (layer.dataset.drift || 0) * Math.sin(o.t * .12)}px, 0)`; });
  part.flags.forEach((flag, i) => { flag.style.transform = `skewY(${Math.sin(o.t * 4 + i * 2) * 9}deg) scale(${1 + Math.sin(o.t * 5 + i) * .06}, 1)`; });
  for (const b of o.bits) {
    b.node.setAttribute('opacity', clamp(b.life * 1.6, 0, 1));
    if (b.life > 0) b.node.style.transform = `translate(${b.x}px, ${b.y}px) rotate(${b.turn}deg) scale(${Math.cos(b.life * 7 + b.spin)}, 1)`;
  }
}

// Swaps the login for the dashboard. The owl flies in an arc from the scene to the header.
let leaving;
function openDashboard() {
  const login = $('login');
  if (login.hidden || calm.matches) { login.hidden = true; $('app').hidden = false; return hop(); }
  // Where the owl's middle is on screen, and how large the owl is drawn.
  const locate = (svg) => { const m = svg.getScreenCTM(); return { at: [m.a * 50 + m.c * 60 + m.e, m.b * 50 + m.d * 60 + m.f], size: Math.hypot(m.a, m.b) }; };
  const start = locate($('scene-owl'));
  login.classList.add('leaving'); // Out of the page's flow before the header is measured.
  $('app').hidden = false;
  scrollTo(0, 0);

  const owl = $('owl');
  const button = owl.getBoundingClientRect();
  const end = locate(owl.querySelector('svg'));
  const centre = [button.left + button.width / 2, button.top + button.height / 2];
  const [from, to, grow] = [start.at, end.at, start.size / end.size];
  const wings = owl.querySelectorAll('.wing');
  const path = [];
  const beats = [[], []];
  for (let i = 0; i <= 48; i++) {
    const p = i / 48;
    const e = p < .5 ? 4 * p ** 3 : 1 - (2 - 2 * p) ** 3 / 2;
    const size = grow + (1 - grow) * e;
    const arc = Math.sin(Math.PI * e);
    const at = [from[0] + (to[0] - from[0]) * e, from[1] + (to[1] - from[1]) * e + arc * 46];
    const x = at[0] - centre[0] - size * (to[0] - centre[0]);
    const y = at[1] - centre[1] - size * (to[1] - centre[1]);
    path.push({ transform: `translate(${x}px, ${y}px) rotate(${arc * 16}deg) scale(${size})`, backgroundColor: `rgb(255 255 255 / ${clamp(e * 4 - 3, 0, 1)})` });
    const flap = Math.sin(Math.PI * p) * (48 + 34 * Math.sin(p * 34));
    beats[0].push({ transform: wing(-1, flap + own.flap.p * (1 - p) ** 4) });
    beats[1].push({ transform: wing(1, flap + own.arm.p * (1 - p) ** 4) });
  }
  const timing = { duration: 950, fill: 'backwards' };
  wings.forEach((w, i) => w.animate(beats[i], timing));
  owl.animate(path, timing).onfinish = hop;

  $('scene').classList.add('flown'); // The glass is left behind and drops.
  own.flown = true;
  login.inert = true;
  leaving = login.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 550, easing: 'ease-in-out', fill: 'forwards' });
  leaving.onfinish = () => { login.hidden = true; stayOnLogin(); };
}

// Undoes a half-finished exit, so signing out straight away shows a normal login.
function stayOnLogin() {
  leaving?.cancel();
  leaving = null;
  $('login').classList.remove('leaving');
  $('login').inert = false;
  $('scene').classList.remove('flown');
  Object.assign(own, { flown: false, fall: 0, fallV: 0 });
}
