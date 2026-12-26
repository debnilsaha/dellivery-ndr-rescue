// The desk's console: login, sections, and loading only when something has happened.
import { backlog } from './console-backlog.js';
import { brands } from './console-brands.js';
import { inbox } from './console-inbox.js';
import { insights } from './console-insights.js';
import { go, guard, here, shell } from './console-shared.js';
import { $, api, fillIcons, h, icon, keepFresh } from './ui.js';

const SECTIONS = {
  inbox: ['inbox', 'Chats', inbox],
  backlog: ['layers', 'Backlog', backlog],
  insights: ['chart', 'Insights', insights],
  brands: ['sliders', 'Rules', brands],
};
const login = $('#login');
let section = null,
  version = '',
  loaded = 0,
  me = {};

function showLogin() {
  $('#app').hidden = true;
  login.hidden = false;
  $('#demo-login').hidden = $('#or').hidden = !me.demo;
}
shell.showLogin = showLogin;
shell.refresh = () => section.refresh();
async function logIn(body) {
  try {
    await api('/api/ops/login', body);
    login.reset();
    $('.err', login).textContent = '';
    await start();
  } catch (e) {
    $('.err', login).textContent = e.message;
  }
}
login.addEventListener('submit', (e) => {
  e.preventDefault();
  logIn({ user: login.user.value, password: login.password.value });
});
$('#demo-login').addEventListener('click', () => logIn({ demo: true }));
$('#logout').addEventListener(
  'click',
  guard(async () => {
    await api('/api/ops/logout', {});
    showLogin();
  }),
);

$('#tabs').append(
  ...Object.entries(SECTIONS).map(([id, [name, label]]) =>
    h('button', { class: 'quiet', data: { id }, onclick: () => open(id) }, icon(name), label),
  ),
);
async function open(id, at = {}) {
  section = SECTIONS[id][2];
  for (const b of $('#tabs').children) b.setAttribute('aria-current', b.dataset.id === id ? 'page' : 'false');
  if (id !== 'inbox') go({ tab: id });
  const root = h('div', { class: id });
  $('#view').replaceChildren(root);
  await guard(() => section.open(root, { ...at, me }))();
}
const pulse = async () => {
  if ($('#app').hidden) return;
  try {
    const now = (await api('/api/ops/pulse')).version;
    if (now === version && Date.now() - loaded < 60_000) return; // nothing new; once a minute for the "4 min ago"
    version = now;
    loaded = Date.now();
    await section.refresh();
  } catch (e) {
    if (e.status === 401) showLogin();
  }
};
let wake;
async function start() {
  me = await api('/api/ops/login');
  if (!me.user) return showLogin();
  login.hidden = true;
  $('#app').hidden = false;
  const { tab, ...at } = here();
  await open(SECTIONS[tab] ? tab : 'inbox', at);
  wake ??= keepFresh(pulse, 3000, (paused) => ($('#paused').hidden = !paused));
}
$('#paused').addEventListener('click', () => wake());
fillIcons();
start().catch((e) => {
  showLogin();
  $('.err', login).textContent = e.message;
});
