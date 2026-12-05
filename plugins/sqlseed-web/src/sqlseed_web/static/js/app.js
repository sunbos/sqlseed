import { setConnBadge, store } from './api.js';
import { openConnectionDialog } from './workbench/connection.js';
import './tab-motion.js';
import {createDropdown} from './dropdown.js';
import {icon} from './workbench/ui.js';
import {tr, t, setText, setAttr, getLanguage, setLanguage, onLanguageChange, loadBackendMessages, errorText} from './i18n.js';
import './i18n/messages/shell.js';

const nav = document.getElementById('nav');
const navButtons = document.querySelectorAll('#nav button');
function placeRouteIndicator(animate = false) {
  const active = nav.querySelector('[aria-current="page"]');
  if (!active || !nav.style.setProperty) return;
  const left = `${active.offsetLeft}px`;
  const width = `${active.offsetWidth}px`;
  if (nav.style.getPropertyValue('--indicator-left') === left &&
      nav.style.getPropertyValue('--indicator-width') === width) return;
  nav.toggleAttribute('data-route-motion', animate);
  nav.style.setProperty('--indicator-left', left);
  nav.style.setProperty('--indicator-width', width);
}
if (typeof ResizeObserver !== 'undefined') {
  const resizeNav = new ResizeObserver(() => placeRouteIndicator());
  navButtons.forEach(button => resizeNav.observe(button));
}

const themeToggle = document.getElementById('theme-toggle');
const theme = window.sqlseedTheme;
if (themeToggle && theme) {
  const nextColor = () => theme.get().resolved === 'dark' ? 'light' : 'dark';
  const updateThemeToggle = () => {
    const next = nextColor();
    const label = tr('shell.switchTheme', {color: tr(`shell.${next}`)});
    themeToggle.replaceChildren(icon(next === 'light' ? 'sun' : 'moon'));
    setAttr(themeToggle, 'aria-label', label);
    setAttr(themeToggle, 'title', label);
    themeToggle.hidden = false;
  };
  themeToggle.onclick = () => theme.setPreference(nextColor());
  window.addEventListener('sqlseed:theme-changed', updateThemeToggle);
  updateThemeToggle();
}

const languageHost = document.getElementById('language-control');
if (languageHost) {
  const control = createDropdown({label: tr('shell.language'), value: getLanguage(),
    options: [{value: 'zh-CN', label: '简体中文'}, {value: 'en', label: 'English'}],
    onChange: value => setLanguage(value)});
  languageHost.append(control.el);
  onLanguageChange(value => { if (control.get() !== value) control.set(value); });
}
setAttr(nav, 'aria-label', tr('shell.navigation'));
navButtons.forEach(button => {
  let caption = button.querySelector('[data-nav-label]');
  if (!caption) {
    caption = document.createElement('span');
    caption.dataset.navLabel = '';
    button.append(caption);
  }
  const label = tr(`shell.${button.dataset.page}`);
  setText(caption, label);
  setAttr(button, 'aria-label', label);
});

// Retired connect/wizard/browse/heal/meta modules remain historical source only.
// Product navigation mounts the unified workbench or durable run history.
const pages = {
  workbench: () => import('./pages/workbench.js'),
  configs: () => import('./pages/configs.js'),
  runs: () => import('./pages/runs.js'),
  settings: () => import('./pages/settings.js')
};
let currentModule = null;
let routeVersion = 0;
let committedPage = null;
let routeConnectionId = store.connId;
const maintenance = document.documentElement?.dataset.pluginMaintenance === 'true';
const initialRecovery = document.documentElement?.dataset.pluginSupervisedMaintenance === 'true';
let titlePage = 'workbench';
function updateTitle() {
  const titleKey = maintenance ? 'shell.maintenance' : `shell.${titlePage}`;
  document.title = `sqlseed · ${t(titleKey)}`;
}
onLanguageChange(updateTitle);
updateTitle();
async function render() {
  const version = ++routeVersion;
  currentModule?.unmount?.();
  currentModule = null;
  const requested = location.hash.replace('#/', '').split('?')[0];
  const recovering = initialRecovery && committedPage === null;
  let page;
  if (maintenance || recovering) {
    page = 'settings';
  } else if (Object.hasOwn(pages, requested)) {
    page = requested;
  } else {
    page = 'workbench';
  }
  if ((maintenance || recovering) && location.hash !== '#/settings?section=plugins') {
    location.hash = '#/settings?section=plugins';
  }
  titlePage = page;
  updateTitle();
  const main = document.getElementById('app');
  navButtons.forEach(button => {
    const active = button.dataset.page === page;
    button.classList.toggle('active', active);
    if (active) {
      button.setAttribute('aria-current', 'page');
    } else {
      button.removeAttribute('aria-current');
    }
  });
  placeRouteIndicator(committedPage !== null && committedPage !== page);
  try {
    const module = await pages[page]();
    if (version !== routeVersion) {
      return;
    }
    currentModule = module;
    const content = module.render();
    if (committedPage !== null && committedPage !== page) {
      content.classList.add('page-enter');
    }
    main.replaceChildren(content);
    committedPage = page;
    await module.mount?.();
    if (version === routeVersion && !maintenance) {
      routeConnectionId = store.connId;
      setConnBadge();
    }
  } catch (error) {
    if (version === routeVersion) {
      setText(main, tr('shell.loadingFailed', {detail: errorText(error)}));
    }
  }
}
navButtons.forEach(button => {
  const unavailable = maintenance && button.dataset.page !== 'settings';
  button.hidden = unavailable;
  button.disabled = unavailable;
  button.onclick = () => {
    if (!unavailable) {
      location.hash = maintenance ? '#/settings?section=plugins' : `#/${button.dataset.page}`;
    }
  };
});
const connectionButton = document.getElementById('connection-button');
connectionButton.hidden = maintenance;
connectionButton.disabled = maintenance;
// Bind the initial shell before language assets or connection recovery finish.
setConnBadge();
connectionButton.onclick = () => {
  if (!maintenance) {
    openConnectionDialog({});
  }
};
window.addEventListener('hashchange', render);
window.addEventListener('sqlseed:connection-changed', event => {
  if (!maintenance) {
    if (routeConnectionId === store.connId) return;
    routeConnectionId = store.connId;
    // Document links belong to the previously selected target. Only the
    // explicit mismatch-recovery picker may continue the exact pending link.
    const keepRequest = store.connId && event.detail?.workbenchRequest === location.hash;
    if (location.hash.split('?')[0] === '#/workbench' && !keepRequest) {
      const paymentTask = new URLSearchParams(location.hash.split('?')[1]).get('task') === 'payments';
      history.replaceState(history.state, '', paymentTask ? '#/workbench?task=payments' : '#/workbench');
    }
    setConnBadge();
    return render();
  }
});
await loadBackendMessages();
await render();
