// 可运行的组件参考：固定样例，无业务请求；组件实现与订单工作台共用 neutral-components.css 与 ./workbench/ui.js。
import { h, table } from './api.js';
import {
  brandMark,
  button,
  createActionGroup,
  createCodeEditor,
  createDisclosureCard,
  createExclusiveScrollTracker,
  createGlassDrawer,
  createNumberControl,
  createSearchControl,
  createSelectAllController,
  guardNumberWheel,
  icon,
  modal,
  pairedActions,
  renderHighlightedCode,
  trackPressState,
  trackStickyOverlap
} from './workbench/ui.js';
import { createDropdown } from './dropdown.js';
import { createDatePicker } from './workbench/date-picker.js';
import { createSchemaGraph } from './workbench/graph.js';
import { createThemeControl } from './theme-control.js';
import './tab-motion.js';
import { createSegmentIndicator } from './segment-motion.js';

const shellRoot = document.body;
const navRoot = document.getElementById('glass-nav-root');
const root = document.getElementById('design-reference');
const disposables = [];
let activeLayer = null;
let loadingTimer = null;
let appliedRule = { generator: 'integer', minimum: '18', date: '2026-09-26' };

function readThemeState() {
  const doc = document.documentElement;
  const resolved = doc.dataset.theme === 'dark' ? 'dark' : 'light';
  if (window.__sqlseedThemePreview === 'light' || window.__sqlseedThemePreview === 'dark') {
    return { preference: 'preview', resolved };
  }
  const stored = window.sqlseedTheme?.get?.();
  return stored || { preference: resolved, resolved };
}

function clearThemePreviewQuery() {
  if (!window.__sqlseedThemePreview) {
    return;
  }
  delete window.__sqlseedThemePreview;
  try {
    const current = new URL(window.location.href);
    if (current.searchParams.has('theme')) {
      current.searchParams.delete('theme');
      window.history?.replaceState?.(window.history.state, '', current.href);
    }
  } catch {
    // Restricted environments still update theme state in memory.
  }
}

let themeSwitchToken = 0;

function selectThemePreference(next) {
  clearThemePreviewQuery();
  if (window.sqlseedTheme?.setPreference) {
    return window.sqlseedTheme.setPreference(next);
  }
  const dark = next === 'dark' || (next === 'system' && window.matchMedia?.('(prefers-color-scheme: dark)')?.matches);
  const resolved = dark ? 'dark' : 'light';
  const docEl = document.documentElement;
  const flip = docEl.dataset.theme !== resolved;
  if (flip && typeof docEl.setAttribute === 'function') docEl.setAttribute('data-theme-switching', '');
  docEl.dataset.theme = resolved;
  docEl.style.colorScheme = resolved;
  if (flip) {
    const token = ++themeSwitchToken;
    if (typeof window.getComputedStyle === 'function') {
      void window.getComputedStyle(document.body || docEl).backgroundColor;
    }
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (token === themeSwitchToken) docEl.removeAttribute?.('data-theme-switching');
      }));
    } else {
      docEl.removeAttribute?.('data-theme-switching');
    }
  }
  window.dispatchEvent(new CustomEvent('sqlseed:theme-changed', { detail: { preference: next, resolved } }));
  return { preference: next, resolved };
}

function status(text) {
  return h('p', { class: 'muted ds-status', role: 'status', 'aria-live': 'polite' }, text);
}

function notes(...items) {
  const action = h('span', { class: 'disclosure-action', 'aria-hidden': 'true' }, '展开');
  const details = h('details', { class: 'ds-notes' },
    h('summary', {}, icon('check'), h('span', {}, '验收时看什么'), action),
    h('ul', {}, items.map(item => h('li', {}, item))));
  details.addEventListener('toggle', () => { action.textContent = details.open ? '收起' : '展开'; });
  return details;
}

function section(id, title, description, glyph, ...children) {
  return h('section', { id, class: 'settings-panel ds-section', 'aria-labelledby': `${id}-title` },
    h('div', { class: 'ds-section-heading' }, icon(glyph), h('h2', { id: `${id}-title` }, title)),
    h('p', { class: 'muted' }, description), ...children);
}

function field(label, control, hint) {
  const controlInput = control?.classList?.contains('wb-number-control') ? control.querySelector('input') : null;
  if (controlInput?.id) {
    return h('div', { class: 'control ds-control' },
      h('label', { for: controlInput.id }, h('span', { class: 'editor-control-label' }, label)),
      control,
      hint ? h('small', { class: 'muted' }, hint) : null);
  }
  return h('div', { class: 'control ds-control' },
    h('label', {}, h('span', { class: 'editor-control-label' }, label), control),
    hint ? h('small', { class: 'muted' }, hint) : null);
}

function surface(kind, title, description, token) {
  return h('div', { class: `${kind} ds-surface` }, h('h3', {}, title),
    h('code', { class: 'mono' }, token), h('p', { class: 'muted' }, description));
}

// ─── Fixed Frosted Glass Navigation (.glass-nav) ───
const navItems = [
  { id: 'library', label: '组件库', href: '#design-reference', glyph: 'layers', current: true },
  { id: 'orders', label: '订单工作台', href: '/static/order-workbench.html', glyph: 'workbench', current: false },
  { id: 'app', label: '正式入口', href: '/#/workbench', glyph: 'schema', current: false }
];

const mainNavLinks = navItems.map(item => h('a', {
  href: item.href,
  class: 'wb-item',
  ...(item.current ? { 'aria-current': 'page' } : {})
}, icon(item.glyph), h('span', {}, item.label)));

const mainNav = h('nav', { class: 'wb-main-nav', 'aria-label': '工作区视图切换' }, ...mainNavLinks);

const navDrawerBtn = h('button', {
  type: 'button',
  class: 'wb-field-toggle wb-state-layer',
  'data-action': 'glass-drawer',
  'aria-controls': 'ds-glass-drawer',
  'aria-expanded': 'false',
  'aria-haspopup': 'dialog',
  title: '非模态玻璃抽屉演示'
}, icon('sliders'), h('span', {}, '玻璃抽屉'));

const themeToggleBtn = h('button', {
  type: 'button',
  class: 'wb-theme-toggle wb-icon-button',
  'data-action': 'theme',
  'aria-label': '切换深色',
  title: '切换深色'
});

const connCloseBtn = h('button', {
  type: 'button',
  class: 'wb-icon-button',
  'aria-label': '关闭连接信息',
  title: '关闭（Esc）'
}, icon('close'));

const connectionSummarySection = h('section', {
  class: 'connection-summary',
  'aria-labelledby': 'ds-connection-title'
},
h('header', {}, h('h2', { id: 'ds-connection-title' }, '样板上下文'), connCloseBtn),
h('dl', {},
  h('div', {}, h('dt', {}, '数据源'), h('dd', {}, 'retail.db')),
  h('div', {}, h('dt', {}, '方言'), h('dd', {}, 'SQLite（只读）')),
  h('div', {}, h('dt', {}, '共享样式'), h('dd', {}, 'neutral-components.css'))));

const connectionTrigger = h('summary', {
  class: 'wb-connection wb-state-layer',
  'aria-label': '查看样板上下文，retail.db',
  title: '查看样板上下文'
}, icon('database'), h('span', {}, 'retail.db'), h('i', {
  class: 'wb-connection-dot',
  'aria-label': '已就绪'
}));

const connectionPeek = h('details', { class: 'connection-peek' }, connectionTrigger, connectionSummarySection);

const glassNav = h('header', { class: 'glass-nav' },
  h('a', { class: 'wordmark', href: '/static/order-workbench.html', 'aria-label': 'sqlseed 订单工作台' },
    brandMark(), 'sqlseed', h('span', {}, '.')),
  mainNav,
  h('div', { class: 'wb-nav-end' }, navDrawerBtn, themeToggleBtn, connectionPeek));

if (navRoot) {
  navRoot.append(glassNav);
}

function placeRouteIndicator(animate = false) {
  const activeLink = mainNav.querySelector('[aria-current="page"]');
  if (!activeLink) {
    return;
  }
  const left = `${activeLink.offsetLeft}px`;
  const width = `${activeLink.offsetWidth}px`;
  if (mainNav.style.getPropertyValue('--indicator-left') === left &&
      mainNav.style.getPropertyValue('--indicator-width') === width) {
    return;
  }
  mainNav.toggleAttribute('data-route-motion', animate);
  mainNav.style.setProperty('--indicator-left', left);
  mainNav.style.setProperty('--indicator-width', width);
}

function syncThemeToggleUI() {
  const { resolved } = readThemeState();
  const nextLabel = resolved === 'dark' ? '切换浅色' : '切换深色';
  themeToggleBtn.replaceChildren(icon(resolved === 'dark' ? 'sun' : 'moon'));
  themeToggleBtn.setAttribute('aria-label', nextLabel);
  themeToggleBtn.setAttribute('title', nextLabel);
}

function closeConnectionPeek(restoreFocus = false) {
  if (!connectionPeek.open) {
    return false;
  }
  connectionPeek.open = false;
  if (restoreFocus) {
    connectionTrigger.focus();
  }
  return true;
}

const onConnCloseClick = event => {
  event.preventDefault();
  closeConnectionPeek(true);
};
connCloseBtn.addEventListener('click', onConnCloseClick);

const onThemeToggleClick = () => {
  const { resolved } = readThemeState();
  selectThemePreference(resolved === 'dark' ? 'light' : 'dark');
};
themeToggleBtn.addEventListener('click', onThemeToggleClick);

const onConnectionFocusOut = event => {
  if (event.relatedTarget && !connectionPeek.contains(event.relatedTarget)) {
    connectionPeek.open = false;
  }
};
connectionPeek.addEventListener('focusout', onConnectionFocusOut);
window.addEventListener('sqlseed:theme-changed', syncThemeToggleUI);

// ─── Intro & Directory ───
const intro = h('div', { class: 'ds-intro' },
  h('p', { class: 'crumb' }, 'SQLSEED / NEUTRAL COMPONENT LIBRARY'),
  h('h1', {}, '中性 UI 组件库与交互标准。'),
  h('p', {}, '订单工作台与共享组件层共用一套中性明暗调色板、固定雾面顶栏、贴附转玻璃操作栏、三层独立滚动条、统一平边折叠卡与非模态玻璃抽屉。'),
  h('p', { class: 'wb-settings-note' }, '本地交互样板，无数据库写入或业务接口调用；与 /static/order-workbench.html 共用 neutral-components.css 与共享 JS 原语。'));

const sections = [
  ['foundation', '中性材质与字体'],
  ['controls', '按钮层级与基础控件'],
  ['numbers', '数字输入'],
  ['sticky-bar', '贴附转玻璃操作栏'],
  ['actions', '操作组与确认弹窗'],
  ['selectall', '全选与计数'],
  ['disclosure', 'JSON 折叠与三层滚动'],
  ['pickers', '下拉与日期'],
  ['layers', '非模态玻璃抽屉与弹窗'],
  ['relationships', '关系图'],
  ['references', '设计依据']
];

const nav = h('nav', { class: 'ds-nav', 'aria-label': '组件目录' },
  sections.map(([id, title]) => h('a', { href: `#${id}`, class: 'btn small' }, title)));
root.append(intro, nav);

// ─── Foundation ───
const themeControl = createThemeControl({ label: '浅色 / 深色 / 跟随系统' });
const themeMenuButton = themeControl.el.querySelector('button');
const onThemeMenuInteraction = () => clearThemePreviewQuery();
themeControl.el.addEventListener('click', onThemeMenuInteraction, true);
themeControl.el.addEventListener('keydown', onThemeMenuInteraction, true);
disposables.push(themeControl);
if (themeMenuButton) {
  themeMenuButton.setAttribute('aria-describedby', 'ds-theme-note');
}

const readingTable = table(['#', '字段', '规则', '示例'], [
  ['01', h('code', { class: 'mono' }, 'full_name'), '姓名', '周书宁'],
  ['02', h('code', { class: 'mono' }, 'email'), '电子邮箱', 'shuning@example.test'],
  ['03', h('code', { class: 'mono' }, 'age'), '整数范围', '36']
]);
readingTable.classList.add('wb-preview-data');

root.append(section('foundation', '中性材质与字体', '固定顶栏与浮层保留中性柔光雾面玻璃，工作区卡片与数据表正文维持高对比中性实底。', 'fields',
  h('div', { class: 'ds-grid ds-grid-three' },
    surface('wb-config-context', '控制栏与贴附面', '上下文条与贴附操作栏静止态使用实底中性面，滚动重叠切换为 --wb-rail-glass；固定顶栏使用 --soft-fill。', '--wb-rail-face / --wb-rail-glass'),
    surface('wb-content', '数据与阅读层', '字段表格、配置正文与摘要使用中性卡片实底，避免正文被背后内容透出干扰。', '--wb-card-face / --shell-surface'),
    surface('drawer-help', '内嵌提示与说明卡', '规则约束与只读事实说明使用克制灰阶底板与精细分割线区分层级。', '--wb-help-face / --divider')),
  h('div', { class: 'wb-content ds-theme-band' },
    h('div', { class: 'ds-theme-band-copy' },
      h('h3', {}, '主题切换与 ?theme= 预览对齐'),
      h('p', { id: 'ds-theme-note', class: 'muted' }, '右上角图标与此处菜单共享同一主题状态；支持 URL ?theme=light|dark 预览，用户手动切换后自动清除预览参数。')),
    themeControl.el),
  h('div', { class: 'ds-fonts' },
    h('div', { class: 'table-title' }, h('h2', {}, 'users · 用户基础信息')),
    h('span', {}, 'orders · 每一行，都有依据。'),
    h('code', { class: 'mono' }, 'user_id INTEGER'),
    h('span', {}, '1,024 行 · 2026-09-26')),
  h('div', { class: 'wb-content ds-reading-table' }, readingTable),
  h('div', { class: 'ds-grid ds-font-inputs' },
    h('label', { class: 'settings-field' }, h('span', {}, '单行输入 · 中性字体与字形'),
      h('input', { type: 'text', value: 'google/gemma-4-e2b · g j p q y · 简体中文', 'aria-label': '单行输入字形样例' })),
    h('label', { class: 'settings-field' }, h('span', {}, '只读输入 · 等宽与数字对齐'),
      h('input', { type: 'text', value: 'Mimesis / Faker · 0123456789 · ÁÉÅ', readOnly: true, 'aria-label': '只读输入字形样例' }))),
  notes('中性界面去除绿色主色调：主操作在浅色下为深炭黑（#2d2e32），在深色下为柔银白（#e7e7e9），采用平直表面与统一细边。',
    '正文保持中性石墨灰与高对比文字色（#222326 / #f1f1f2），次要说明使用 #53555a / #bfc0c4，代码与数值启用 tabular-nums。',
    '所有玻璃材质（顶栏、弹出摘要、滚动穿过操作栏、右侧抽屉）在 prefers-reduced-transparency 与 forced-colors 下退回纯净实底。',
    '检查顶部固定 .glass-nav 的字标 sqlseed.、三项导航胶囊及右侧零售库 retail.db 连接弹出层。')));

// ─── Basic Controls & Neutral Hierarchy ───
const actionStatus = status('可操作下方按钮与复选控件；所有交互反馈仅作用于当前演示区域。');
const neutralPrimaryBtn = button('主操作 .wb-action.is-primary', () => {
  actionStatus.textContent = '已点击中性主操作（.wb-action.is-primary）。';
}, { primary: true, glyph: 'check', class: 'wb-action is-primary' });
const neutralSecondaryBtn = button('次操作 .wb-action.is-secondary', () => {
  actionStatus.textContent = '已点击柔边次要操作（.wb-action.is-secondary）。';
}, { class: 'wb-action is-secondary', glyph: 'save' });
const neutralQuietBtn = button('轻量操作 .wb-action.is-quiet', () => {
  actionStatus.textContent = '已点击无框轻量操作（.wb-action.is-quiet）。';
}, { text: true, class: 'wb-action is-quiet' });
const neutralDangerBtn = button('危险操作 .wb-action.is-danger', () => {
  actionStatus.textContent = '已触发工作台危险操作样例（.wb-action.is-danger），未执行破坏动作。';
}, { danger: true, glyph: 'reset', class: 'wb-action is-danger' });
const neutralPrimaryDisabledBtn = button('不可用主操作', null, { primary: true, disabled: true, class: 'wb-action is-primary' });

const primaryButton = button('确认示例 (.btn.primary)', () => {
  actionStatus.textContent = '已确认 .btn.primary 样例，与 .wb-action.is-primary 共用视觉规范。';
}, { primary: true, glyph: 'check' });
const secondaryButton = button('普通操作 (.btn)', () => {
  actionStatus.textContent = '已触发 .btn 普通操作示例。';
}, { glyph: 'save' });
const smallButton = button('小号操作 (.btn.small)', () => {
  actionStatus.textContent = '已触发 .btn.small 紧凑动作样例。';
}, { small: true });
const toggleButton = button('选中状态', () => {
  const next = toggleButton.getAttribute('aria-pressed') !== 'true';
  toggleButton.setAttribute('aria-pressed', String(next));
  actionStatus.textContent = next ? '按钮现为选中状态（aria-pressed="true"）。' : '按钮已取消选中。';
}, { 'aria-pressed': 'true' });
const loadingButton = button('演示加载', () => {
  loadingButton.disabled = true;
  loadingButton.setAttribute('aria-busy', 'true');
  loadingButton.textContent = '处理中…';
  actionStatus.textContent = '正在演示加载状态，未发起网络请求。';
  loadingTimer = setTimeout(() => {
    loadingButton.disabled = false;
    loadingButton.removeAttribute('aria-busy');
    loadingButton.textContent = '演示加载';
    actionStatus.textContent = '加载演示结束，按钮恢复可用。';
    loadingTimer = null;
  }, 900);
}, { class: 'ds-loading' });

function checkbox(label, { checked = false, disabled = false, indeterminate = false } = {}) {
  const input = h('input', {
    type: 'checkbox',
    class: 'wb-check',
    checked,
    disabled,
    onchange: () => {
      actionStatus.textContent = `${label}：${input.checked ? '已勾选' : '未勾选'}。`;
    }
  });
  input.indeterminate = indeterminate;
  return h('label', { class: 'ds-choice' }, input, h('span', {}, label));
}

const stageSample = h('ol', { class: 'wb-guide-stages', 'aria-label': '生成流程样式示例' });
const pathShortcutSample = button('', () => {
  const selected = pathShortcutSample.getAttribute('aria-pressed') !== 'true';
  pathShortcutSample.setAttribute('aria-pressed', String(selected));
  actionStatus.textContent = selected ? '依赖路径入口已选中。' : '依赖路径入口恢复普通状态。';
}, { glyph: 'relations', plain: true, class: 'table-graph-shortcut', 'aria-label': '查看依赖路径样例', title: '查看依赖路径样例', 'aria-pressed': 'false' });

let stageIndicator;
for (const [index, [label, hint]] of [['设定规则', '选择表与字段'], ['预览样例', '只读查看结果'], ['确认写入', '核对生成计划']].entries()) {
  const stage = button('', () => {
    for (const item of stageSample.querySelectorAll('button')) item.removeAttribute('aria-current');
    stage.setAttribute('aria-current', 'step');
    stageIndicator.update({ animate: true });
    actionStatus.textContent = `流程分段切换：${label}。`;
  }, { plain: true, ...(index === 0 ? { 'aria-current': 'step' } : {}) });
  stage.append(h('span', { class: 'wb-guide-number', 'aria-hidden': 'true' }, String(index + 1)),
    h('span', { class: 'wb-guide-label' }, h('strong', {}, label), h('small', {}, hint)));
  stageSample.append(h('li', {}, stage));
}

const statusPills = ['paid', 'pending', 'shipped', 'refunded'].map(val =>
  h('span', { class: 'status-value', 'data-value': val }, h('i', { 'aria-hidden': 'true' }), val));

root.append(section('controls', '按钮层级与基础控件', '统一 .wb-action 与 .btn 四级中性动作层、4 态中性复选框/单选框、订单语义状态徽章及滑动状态底板。', 'sliders',
  h('h3', {}, '工作台动作组件 (.wb-action)'),
  h('div', { class: 'ds-row' }, neutralPrimaryBtn, neutralSecondaryBtn, neutralQuietBtn,
    neutralDangerBtn, neutralPrimaryDisabledBtn,
    button('不可用 .wb-action', null, { disabled: true, class: 'wb-action is-secondary' })),
  h('h3', {}, '通用按钮与切换态 (.btn)'),
  h('div', { class: 'ds-row' }, primaryButton, secondaryButton, toggleButton, smallButton,
    button('不可用 (.btn)', null, { disabled: true }), loadingButton),
  h('h3', {}, '语义状态徽章 (.status-value / .wb-status-pill)'),
  h('div', { class: 'ds-row' }, ...statusPills),
  actionStatus,
  h('h3', {}, '关系图入口与生成流程分段'),
  h('div', { class: 'ds-row' },
    pathShortcutSample,
    button('查看关系图', () => { actionStatus.textContent = '关系图入口样例，没有修改配置。'; }, { glyph: 'relations', small: true })),
  stageSample,
  h('div', { class: 'ds-grid' },
    h('div', { class: 'ds-stack' },
      h('h3', {}, '复选框与单选框（含半选与禁用态）'),
      h('div', { class: 'ds-row ds-row-wide' },
        checkbox('users', { checked: true }),
        checkbox('orders'),
        checkbox('部分选择', { indeterminate: true }),
        checkbox('不可修改', { disabled: true, checked: true })),
      h('fieldset', { class: 'wb-write-strategy' }, h('legend', {}, '预览范围 · 单选样例'),
        ['当前表', '所选表'].map((label, index) => h('label', {},
          h('input', {
            type: 'radio',
            name: 'ds-scope',
            value: String(index),
            checked: index === 0,
            onchange: () => { actionStatus.textContent = `预览范围样例：${label}。`; }
          }), h('span', {}, label))))),
    h('div', { class: 'rule-editor' },
      field('配置名称', h('input', { type: 'text', class: 'wb-input', value: 'retail_orders_seed' })),
      field('数据库标识 · 禁用', h('input', { type: 'text', class: 'wb-input', value: 'retail.db', disabled: true })))),
  notes('主按钮、次按钮与危险按钮采用平直无凸起倒角表面与统一 10px 柔边，悬停由共享 state layer 叠加柔色反馈而不改变尺寸。',
    '复选框与单选框统一 18×18px 规格，选中切换至高对比中性主色实底与对勾/半选横杠/中心圆点，单选框组标题内置；forced-colors 下交还系统绘制。',
    'status-value 徽章使用浅灰/琥珀/天蓝/绛红圆点区分 paid、pending、shipped 与 refunded，不借高饱和整块背景破坏中性阅读节律。',
    'Tab 逐项移动焦点，Space 切换选中；所有控件共用 2px #2f75c3 / #aac1d6 高对比 :focus-visible 轮廓。')));

// ─── Number Input (type=number + .wb-number-control) ───
const numberStatus = status('数字输入样例。可操作 +/- 按钮、↑/↓ 方向键或直接输入；聚焦时滚轮不改值。');

const integerError = h('small', { id: 'ds-stepper-error', class: 'editor-error' });
const integerControl = createNumberControl({
  id: 'ds-stepper-int',
  value: '100',
  min: 1,
  max: 1000000,
  step: 1,
  integer: true,
  ariaLabel: '生成数量（整数步进器）',
  ariaDescribedby: 'ds-stepper-error',
  onInput: (_event, api) => {
    const raw = api.getValue();
    const badInput = Boolean(api.input.validity?.badInput);
    const valid = !badInput && /^\d+$/.test(raw) && Number(raw) >= 1 && Number(raw) <= 1000000;
    if (valid) {
      api.input.removeAttribute('aria-invalid');
      integerError.textContent = '';
      numberStatus.textContent = `整数步进器当前值：${raw}。`;
    } else {
      api.input.setAttribute('aria-invalid', 'true');
      integerError.textContent = '请输入 1 至 1,000,000 的整数。';
      numberStatus.textContent = badInput
        ? '整数步进器包含非数字字符，已保留原始输入。'
        : `整数步进器输入无效：「${raw}」，已保留原值。`;
    }
  },
  onStep: value => {
    integerControl.input.removeAttribute('aria-invalid');
    integerError.textContent = '';
    numberStatus.textContent = `整数步进器步进到：${value}。`;
  }
});
disposables.push(integerControl);
const integerField = field('生成数量 · 整数步进器（.wb-number-control）', integerControl.el, '1 至 1,000,000；步长 1。');
integerField.append(integerError);

const decimalError = h('small', { id: 'ds-decimal-error', class: 'editor-error' });
const decimalControl = createNumberControl({
  id: 'ds-stepper-decimal',
  value: '0.5',
  min: 0,
  max: 1,
  step: 'any',
  ariaLabel: 'NULL 比例（小数步进器）',
  ariaDescribedby: 'ds-decimal-error',
  placeholder: '0.0 – 1.0',
  onInput: (_event, api) => {
    const raw = api.getValue();
    const badInput = Boolean(api.input.validity?.badInput);
    const parsed = Number(raw);
    const valid = !badInput && raw.trim() !== '' && /^-?(?:\d+(?:\.\d+)?|\.\d+)$/.test(raw.trim()) && Number.isFinite(parsed) && parsed >= 0 && parsed <= 1;
    if (valid) {
      api.input.removeAttribute('aria-invalid');
      decimalError.textContent = '';
      numberStatus.textContent = `小数步进器当前值：${raw}。`;
    } else {
      api.input.setAttribute('aria-invalid', 'true');
      decimalError.textContent = '请输入 0 至 1 的小数。';
      numberStatus.textContent = badInput ? '小数步进器包含非数字字符，已保留原始输入。' : `小数步进器输入无效：「${raw}」。`;
    }
  },
  onStep: value => {
    decimalControl.input.removeAttribute('aria-invalid');
    decimalError.textContent = '';
    numberStatus.textContent = `小数步进器步进到：${value}。`;
  }
});
disposables.push(decimalControl);
const decimalField = field('NULL 比例 · 小数步进器（step="any"）', decimalControl.el, '0 至 1；允许小数。');
decimalField.append(decimalError);

const disabledControl = createNumberControl({
  id: 'ds-stepper-disabled',
  value: '42',
  disabled: true,
  ariaLabel: '禁用数字步进器'
});
disposables.push(disabledControl);

const describeRawCountStatus = (rawValue, valid, badInput) => {
  if (valid) {
    return `原生数字输入当前值：${rawValue}。`;
  }
  if (badInput) {
    return '原生数字输入包含非数字字符，已保留原始输入。';
  }
  return `原生数字输入无效：「${rawValue}」。`;
};

const countError = h('small', { id: 'ds-count-error', class: 'editor-error' }, '请输入 1 至 1,000,000 的整数。');
const countInput = h('input', {
  type: 'number',
  class: 'wb-input',
  min: '1',
  max: '1000000',
  step: '1',
  value: '0',
  'aria-invalid': 'true',
  'aria-describedby': 'ds-count-error',
  oninput: () => {
    const badInput = Boolean(countInput.validity?.badInput);
    const valid = !badInput && /^\d+$/.test(countInput.value) && Number(countInput.value) >= 1 && Number(countInput.value) <= 1000000;
    if (valid) countInput.removeAttribute('aria-invalid');
    else countInput.setAttribute('aria-invalid', 'true');
    countError.textContent = valid ? '' : '请输入 1 至 1,000,000 的整数。';
    numberStatus.textContent = describeRawCountStatus(countInput.value, valid, badInput);
  }
});
const stopCountWheel = guardNumberWheel(countInput);
const countField = field('生成数量 · 错误恢复（原生 input[type=number]）', countInput, '隐藏原生微调箭头；支持 ↑/↓ 方向键步进，聚焦时滚轮不改值。');
countField.append(countError);

root.append(section('numbers', '数字输入', '双态展示：带 +/- 按钮的 .wb-number-control 步进器，以及隐藏原生箭头并支持 ↑/↓ 步进与滚轮防护的 .wb-input[type=number]。', 'sliders',
  h('div', { class: 'ds-grid' },
    h('div', { class: 'ds-stack' },
      h('h3', {}, '.wb-number-control 步进器'),
      integerField,
      decimalField,
      field('禁用步进器', disabledControl.el, '输入框与 +/- 按钮同步禁用。')),
    h('div', { class: 'ds-stack' },
      h('h3', {}, '柔边原生 input[type=number]'),
      countField,
      field('只读数字字段', h('input', { type: 'number', class: 'wb-input', value: '250', readOnly: true, 'aria-label': '只读数字样例' }), '只读状态保留中性边框与数值对齐。'))),
  numberStatus,
  notes('所有数字字段均使用真实 input[type=number]（tabular-nums），隐藏原生 spinner 但保留 ↑/↓ 方向键步进。',
    'guardNumberWheel 在输入聚焦时拦截 wheel 事件防止误改；未聚焦时滚轮正常滚动页面。',
    '.wb-number-control 的 +/- 按钮在宽屏精细指针下紧凑排列；<=760px 或触控指针下扩大至 >=44×44px 命中区。',
    '输入 0、负值或非数字字符时展示 --wb-error 红框与提示文字并保留原始输入，输入合法值后错误态即时消除。')));

// ─── Sticky Attached-to-Glass Bar Showcase (B 版操作栏) ───
const stickyStatus = status('当前状态：静止实底贴附表头（未触发 data-overlap，backdrop-filter: none）。');
const stickyColumnsAll = [
  { name: 'order_no', label: 'order_no', sample: idx => 10420 + idx },
  { name: 'customer_name', label: 'customer_name', ui: true, sample: idx => ['林致远', '周书宁', '陈若琳', '许知行', '顾明轩', '苏婉晴'][idx % 6] },
  { name: 'status', label: 'status', sample: idx => ['paid', 'pending', 'shipped', 'refunded'][idx % 4] },
  { name: 'amount_cents', label: 'amount_cents', money: true, sample: idx => (4280 + idx * 1350).toLocaleString('en-US') }
];
const stickySelectedCols = new Set(stickyColumnsAll.map(col => col.name));
let stickyFieldsExpanded = false;

const stickyFieldCountOut = h('output', {}, '4 / 4');
const stickyFieldsToggle = h('button', {
  type: 'button',
  class: 'ds-sticky-bar-title wb-fields-toggle wb-state-layer',
  'aria-expanded': 'false',
  'aria-controls': 'ds-sticky-fields-panel'
}, icon('sliders'), h('span', {}, '显示列'), stickyFieldCountOut);

const stickyOverlapMeta = h('span', { class: 'ds-sticky-bar-meta' }, '静止实底贴附 · thead th 与操作栏零缝隙衔接');

const stickyFieldsPanel = h('fieldset', {
  id: 'ds-sticky-fields-panel',
  class: 'ds-sticky-fields',
  hidden: true
}, h('legend', {}, '切换展示字段'));

const stickyViewport = h('div', {
  id: 'ds-sticky-viewport',
  class: 'ds-sticky-viewport wb-scroll-overlap wb-scroll-layer',
  tabindex: '0',
  role: 'region',
  'aria-label': 'B 版贴附转玻璃操作栏演示区'
});

const stickyTableHost = h('div', { id: 'ds-sticky-table-host' });

function renderStickyTable() {
  const visibleCols = stickyColumnsAll.filter(col => stickySelectedCols.has(col.name));
  const headCells = [
    h('th', { scope: 'col', class: 'row-number' }, '#'),
    ...visibleCols.map(col => h('th', { scope: 'col', ...(col.money ? { class: 'money' } : {}) }, col.label))
  ];
  const bodyRows = Array.from({ length: 16 }, (_, idx) => h('tr', {},
    h('td', { class: 'row-number' }, String(idx + 1)),
    ...visibleCols.map(col => {
      const value = col.sample(idx);
      if (col.name === 'status') {
        return h('td', {}, h('span', { class: 'status-value', 'data-value': value }, h('i', { 'aria-hidden': 'true' }), value));
      }
      const cls = col.money ? 'money' : col.ui ? 'ui-col' : '';
      return h('td', cls ? { class: cls } : {}, String(value));
    })
  ));
  stickyTableHost.replaceChildren(
    h('table', { id: 'ds-sticky-table', class: 'wb-sticky-table ds-sticky-table', 'aria-label': '贴附转玻璃样例表' },
      h('thead', {}, h('tr', {}, ...headCells)),
      h('tbody', {}, ...bodyRows))
  );
  stickyFieldCountOut.textContent = `${visibleCols.length} / ${stickyColumnsAll.length}`;
}

for (const col of stickyColumnsAll) {
  const cb = h('input', {
    type: 'checkbox',
    class: 'wb-check',
    checked: true,
    'aria-label': `切换列 ${col.label}`,
    onchange: () => {
      if (cb.checked) {
        stickySelectedCols.add(col.name);
      } else if (stickySelectedCols.size > 1) {
        stickySelectedCols.delete(col.name);
      } else {
        cb.checked = true;
        stickyStatus.textContent = '至少保留 1 列以便展示表头与操作栏对齐效果。';
        return;
      }
      renderStickyTable();
    }
  });
  stickyFieldsPanel.append(h('label', { class: 'wb-check-row ds-choice' }, cb, h('span', {}, col.label)));
}

let stickyOverlapTracker = null;

stickyFieldsToggle.addEventListener('click', () => {
  stickyFieldsExpanded = !stickyFieldsExpanded;
  stickyFieldsToggle.setAttribute('aria-expanded', String(stickyFieldsExpanded));
  stickyFieldsPanel.hidden = !stickyFieldsExpanded;
  stickyOverlapTracker?.syncMetrics();
});

const stickyOverlapBtn = button('滚动触发玻璃', () => {
  stickyViewport.scrollTop = 120;
}, { class: 'wb-action is-secondary' });

const stickyResetBtn = button('回顶恢复实底', () => {
  stickyViewport.scrollTop = 0;
}, { primary: true, class: 'wb-action is-primary' });

const stickyBar = h('div', { id: 'ds-sticky-bar', class: 'wb-sticky-bar' },
  stickyFieldsToggle,
  stickyOverlapMeta,
  h('div', { class: 'ds-sticky-bar-actions' }, stickyOverlapBtn, stickyResetBtn),
  stickyFieldsPanel);

const stickyDock = h('div', { class: 'wb-sticky-dock' }, stickyBar);

stickyViewport.append(stickyDock, stickyTableHost);
renderStickyTable();

stickyOverlapTracker = trackStickyOverlap({
  viewport: stickyViewport,
  bar: stickyBar,
  boundarySelector: 'thead th',
  firstContentSelector: 'tbody tr',
  attribute: 'data-overlap',
  extraObserve: [stickyTableHost]
});
disposables.push(stickyOverlapTracker);

const overlapObserver = new MutationObserver(() => {
  const active = stickyViewport.hasAttribute('data-overlap');
  stickyOverlapMeta.textContent = active
    ? '已触发 data-overlap · 半透明雾面玻璃透光（thead th 实底置顶）'
    : '静止实底贴附 · thead th 与操作栏零缝隙衔接';
  stickyStatus.textContent = active
    ? '当前状态：已有订单行经过下方（data-overlap 已激活，开启雾面玻璃）。'
    : '当前状态：静止实底贴附表头（未触发 data-overlap，backdrop-filter: none）。';
});
overlapObserver.observe(stickyViewport, { attributes: true, attributeFilter: ['data-overlap'] });
disposables.push({ destroy: () => overlapObserver.disconnect() });

root.append(section('sticky-bar', '贴附转玻璃操作栏', '使用共享 .wb-sticky-bar 与 trackStickyOverlap：静止时实底贴附表头并呈现上高光边，当数据行滚到操作栏下方时切换为真实半透明玻璃，同时保持 thead th 实底可读。', 'workbench',
  stickyViewport,
  stickyStatus,
  notes('操作栏在 scrollTop = 0 时不设 backdrop-filter，呈现与表头一致的中性凸起栏；一旦 tbody 首行顶边穿过操作栏底边即激活 [data-overlap] 雾面玻璃。',
    'trackStickyOverlap 自动测量 --wb-orders-bar-height，展开「显示列」勾选面板时 thead th 的 sticky top 同步下移，表头与行之间无穿孔缝隙。',
    '可点击「滚动触发玻璃」或直接在容器内滚动，体验静止 → 透光 → 回顶恢复实底的完整周期；prefers-reduced-transparency 下关闭模糊退回 --sheet。')));

// ─── Button Variants & Action Groups ───
const actionGroupStatus = status('按钮与操作组样例。所有操作仅更新当前页面状态。');

const dangerButton = button('删除配置', () => {
  actionGroupStatus.textContent = '已触发危险操作按钮样例（.btn.danger），未执行删除。';
}, { danger: true, glyph: 'reset' });

const textButton = button('查看详情', () => {
  actionGroupStatus.textContent = '已触发轻量文字按钮样例（.btn.text）。';
}, { text: true });

function showDangerConfirm() {
  let confirmed = false;
  const dialog = modal('确认删除配置', {
    dismiss: 'footer',
    equalActions: true,
    onClose: () => {
      activeLayer = null;
      actionGroupStatus.textContent = confirmed ? '已确认删除样例，未删除任何配置。' : '已取消删除样例，焦点返回触发按钮。';
    }
  });
  activeLayer = dialog;
  dialog.body.append(
    h('p', {}, '确定要删除配置「电商测试数据」吗？此操作不可撤销。'),
    h('p', { class: 'muted' }, '此处演示危险确认弹窗的 .wb-actions-equal 等宽页脚与 .btn.danger 按钮。'));
  dialog.actions.append(
    button('取消', dialog.close),
    button('确认删除', () => { confirmed = true; dialog.close(); }, { danger: true }));
}

const settingsActionGroup = createActionGroup([
  {
    label: '保存设置',
    action: () => {
      actionGroupStatus.textContent = '设置操作组：已模拟保存设置（未写入磁盘或接口）。';
    },
    primary: true,
    glyph: 'save'
  },
  {
    label: '撤销修改',
    action: () => {
      actionGroupStatus.textContent = '设置操作组：已模拟撤销未保存修改。';
    }
  },
  {
    label: '恢复默认值',
    action: () => {
      actionGroupStatus.textContent = '设置操作组：已模拟恢复默认参数（待保存）。';
    },
    text: true
  }
], { class: 'settings-actions', label: '设置表单操作组' });

const pairedActionsSample = pairedActions(
  { label: '取消', action: () => { actionGroupStatus.textContent = '成对操作栏：已点击「取消」。'; } },
  { label: '确认应用', action: () => { actionGroupStatus.textContent = '成对操作栏：已点击「确认应用」。'; }, primary: true, glyph: 'check' },
  { label: '弹窗页脚成对操作演示' }
);

root.append(section('actions', '操作组与确认弹窗', '补充危险操作（.btn.danger）、轻量文字按钮（.btn.text）、确认弹窗等宽成对操作及设置表单操作组。', 'save',
  h('h3', {}, '危险与辅助按钮变体'),
  h('div', { class: 'ds-row' },
    dangerButton,
    textButton,
    button('小号危险', () => { actionGroupStatus.textContent = '已触发小号危险按钮样例。'; }, { danger: true, small: true }),
    button('不可用危险', null, { danger: true, disabled: true })),
  h('h3', {}, '确认弹窗成对操作（取消 vs 确认 / 删除）'),
  h('div', { class: 'ds-row' },
    button('打开普通确认弹窗', showConfirmation, { glyph: 'check' }),
    button('打开危险删除弹窗', showDangerConfirm, { danger: true, glyph: 'reset' })),
  h('h3', {}, '内联等宽成对操作（pairedActions / .wb-actions-equal）'),
  h('div', { class: 'ds-paired-box' }, pairedActionsSample),
  h('h3', {}, '设置表单操作组（createActionGroup）'),
  settingsActionGroup,
  actionGroupStatus,
  notes('danger 按钮使用 --danger / --danger-border tokens，与中性按钮共用圆角与焦点轮廓。',
    '确认弹窗使用 modal({ dismiss: "footer", equalActions: true })，页脚保留清晰单退出路径并等宽对齐。',
    'pairedActions 默认启用 .wb-actions-equal，窄屏按钮文字自然换行且触控最小高度 44px。',
    '设置表单操作组通过 createActionGroup 组织保存（主操作）、撤销修改（次操作）、恢复默认值（文字操作）三级层次。')));

// ─── Select All with Checkbox & Visible Count ───
const selectAllStatus = status('全选样例：当前 2 / 5 项已选中，表头复选框处于半选（indeterminate）状态。');

const selectAllCheckbox = h('input', { type: 'checkbox', class: 'wb-check', 'aria-label': '全选当前可见表' });
const selectAllCount = h('span', { class: 'muted ds-select-count', role: 'status', 'aria-live': 'polite' });
const selectAllEmpty = h('p', { class: 'ds-select-empty', hidden: true }, '没有匹配的样例表。');

const selectRowsData = [
  { name: 'users', count: '100', role: '基础主表', checked: true },
  { name: 'orders', count: '250', role: '关联订单', checked: true },
  { name: 'products', count: '40', role: '商品目录', checked: false },
  { name: 'order_items', count: '600', role: '订单明细', checked: false },
  { name: 'audit', count: '50', role: '审计日志', checked: false }
];

const selectRowEntries = selectRowsData.map(item => {
  const cb = h('input', { type: 'checkbox', class: 'wb-check', checked: item.checked, 'data-row-item': '', 'aria-label': `选择 ${item.name}` });
  const tr = h('tr', {},
    h('td', {}, h('label', { class: 'ds-choice' }, cb, h('span', {}, item.name))),
    h('td', { class: 'mono' }, item.count),
    h('td', {}, item.role));
  return { item, cb, tr };
});

const selectAllTable = h('table', { class: 'wb-preview-data ds-select-table' },
  h('thead', {},
    h('tr', {},
      h('th', { scope: 'col' }, h('label', { class: 'ds-choice' }, selectAllCheckbox, h('span', {}, '全选表名'))),
      h('th', { scope: 'col' }, '预设行数'),
      h('th', { scope: 'col' }, '说明'))),
  h('tbody', {}, ...selectRowEntries.map(entry => entry.tr)));

let selectFilterQuery = '';
const visibleCheckboxes = () => selectRowEntries.filter(entry => !entry.tr.hidden).map(entry => entry.cb);

const selectAllController = createSelectAllController({
  checkbox: selectAllCheckbox,
  countEl: selectAllCount,
  getItems: visibleCheckboxes,
  container: selectAllTable,
  rowSelector: 'input[data-row-item]',
  formatCount: ({ selectedCount, totalCount }) => `可见已选 ${selectedCount} / ${totalCount}`,
  onChange: ({ state, selectedCount, totalCount, action }) => {
    const actionText = {
      'select-all': '全选可见项',
      clear: '清空可见项'
    }[action] || '切换单项';
    selectAllStatus.textContent = `${actionText}：当前可见 ${selectedCount} / ${totalCount} 已选（表头状态：${state}）。`;
  }
});
disposables.push(selectAllController);

const applySelectFilter = value => {
  selectFilterQuery = String(value ?? '').trim().toLowerCase();
  let visibleTotal = 0;
  for (const entry of selectRowEntries) {
    const match = !selectFilterQuery || entry.item.name.toLowerCase().includes(selectFilterQuery);
    entry.tr.hidden = !match;
    if (match) visibleTotal++;
  }
  selectAllEmpty.hidden = visibleTotal > 0;
  const { state, selectedCount, totalCount } = selectAllController.sync();
  selectAllStatus.textContent = `筛选更新：当前可见 ${selectedCount} / ${totalCount} 已选（表头状态：${state}）。`;
};

const selectFilterControl = createSearchControl({
  value: '',
  placeholder: '按表名筛选（如 order）',
  ariaLabel: '筛选全选样例表名',
  clearLabel: '清空筛选',
  class: 'ds-select-filter',
  onInput: applySelectFilter,
  onClear: () => applySelectFilter('')
});
disposables.push(selectFilterControl);

const resetSelectSample = button('恢复半选初始态', () => {
  selectFilterControl.setValue('');
  selectFilterQuery = '';
  for (const entry of selectRowEntries) {
    entry.tr.hidden = false;
    entry.cb.checked = entry.item.checked;
  }
  selectAllEmpty.hidden = true;
  const { state, selectedCount, totalCount } = selectAllController.sync();
  selectAllStatus.textContent = `已恢复初始半选状态：${selectedCount} / ${totalCount} 已选（${state}）。`;
}, { small: true });

root.append(section('selectall', '全选与计数', '表头中性复选框与行级复选框联动，支持 indeterminate 半选点击转全选、再点转清空，并同步当前可见计数。', 'check',
  h('div', { class: 'ds-select-panel' },
    h('div', { class: 'ds-select-toolbar' },
      selectFilterControl.el,
      resetSelectSample,
      selectAllCount),
    h('div', { class: 'ds-select-table-wrap' }, selectAllTable, selectAllEmpty)),
  selectAllStatus,
  notes('初始加载即有 2 / 5 勾选，可直接验证中性 :indeterminate 横杠外观与禁用前状态。',
    '点击半选（indeterminate）表头复选框会先转为全选所有可见行（5 / 5），再次点击才会清空（0 / 5）。',
    '输入筛选关键词（例如 order）时，表头复选框与可见计数仅统计当前可见行，不影响被隐藏行的勾选状态。',
    '所有复选框继续保持 18px 中性柔边、纯净勾号/横杠及独立 :focus-visible 外圈。')));

// ─── JSON Disclosure & Three-Layer Exclusive Scroll Sandbox ───
const disclosureStatus = status('三层互斥滚动沙盒：静止态所有滚动条保持微弱静息态；仅正在滚动的一层加深，停滚约 700ms 后自动恢复。');

const jsonSample = JSON.stringify({
  provider: 'faker',
  locale: 'zh_CN',
  seed: 42,
  tables: [
    {
      name: 'users',
      count: 100,
      columns: [
        { name: 'id', generator: 'integer', params: { min: 1 } },
        { name: 'full_name', generator: 'name' },
        { name: 'email', generator: 'email', params: { safe: true } },
        { name: 'age', generator: 'integer', params: { min: 18, max: 80 } },
        { name: 'created_at', generator: 'date_time', params: { start: '2020-01-01' } }
      ]
    },
    {
      name: 'products',
      count: 40,
      columns: [
        { name: 'id', generator: 'integer', params: { min: 1 } },
        { name: 'sku', generator: 'pattern', params: { template: 'SKU-####-AA' } },
        { name: 'title', generator: 'text', params: { max_nb_chars: 32 } },
        { name: 'price', generator: 'decimal', params: { min: 9.9, max: 999.0 } }
      ]
    },
    {
      name: 'orders',
      count: 250,
      columns: [
        { name: 'id', generator: 'integer', params: { min: 1 } },
        { name: 'user_id', derive_from: 'users.id' },
        { name: 'total', generator: 'decimal', params: { min: 10, max: 9999.99 } },
        { name: 'status', generator: 'choice', params: { choices: ['pending', 'paid', 'shipped', 'refunded'] } }
      ]
    }
  ]
}, null, 2);

const disclosureCard = createDisclosureCard({
  title: 'config.json · 共享折叠卡片样例（默认收起）',
  description: '使用统一 1px 连续细边与平直中性标题底：展开查看完整 JSON 并测试 <pre tabindex="0"> 独立键盘滚动。',
  code: jsonSample,
  codeLabel: '生成配置 JSON 样例',
  open: false,
  onToggle: isOpen => {
    disclosureStatus.textContent = isOpen ? '已展开 JSON 折叠卡片。' : '已收起 JSON 折叠卡片。';
  }
});
disposables.push(disclosureCard);

const yamlSample = `provider: faker
locale: zh_CN
seed: 42
tables:
  - name: users
    count: 100
    columns:
      - name: id
        generator: integer
        params: { min: 1 }
      - name: full_name
        generator: name
      - name: email
        generator: email
      - name: age
        generator: integer
        params: { min: 18, max: 80 }
  - name: orders
    count: 250
    columns:
      - name: id
        generator: integer
      - name: user_id
        derive_from: users.id
      - name: total
        generator: decimal
        params: { min: 10, max: 9999.99 }`;

const yamlCard = createDisclosureCard({
  title: 'config.yaml · 默认展开的折叠卡片样例',
  code: yamlSample,
  codeLabel: 'YAML 配置样例',
  open: true,
  onToggle: isOpen => {
    disclosureStatus.textContent = isOpen ? '已展开 YAML 折叠卡片。' : '已收起 YAML 折叠卡片。';
  }
});
disposables.push(yamlCard);

const sandboxItems = Array.from({ length: 14 }, (_, index) =>
  h('li', {}, `${String(index + 1).padStart(2, '0')} · ${['users', 'orders', 'products', 'order_items', 'audit'][index % 5]} · 写入 ${100 + index * 25} 行（第 2 层列表项）`));

const nestedSnapshotCard = createDisclosureCard({
  title: '第 3 层 · 嵌套运行快照 JSON（<pre tabindex="0"> 独立滚动）',
  description: '位于第 2 层可滚动列表内，通过 createExclusiveScrollTracker 实现三层互斥滑块高亮与 700ms 停滚恢复。',
  code: jsonSample,
  codeLabel: '嵌套快照 JSON 代码区',
  open: true,
  class: 'ds-nested-disclosure'
});
disposables.push(nestedSnapshotCard);

const scrollSandbox = h('div', {
  id: 'ds-scroll-sandbox',
  class: 'ds-scroll-sandbox wb-scroll-box wb-scroll-layer wb-scroll-region',
  tabindex: '0',
  role: 'region',
  'aria-label': '第 2 层数据列表嵌套滚动验收沙盒'
},
h('div', { class: 'ds-scroll-sandbox-head' },
  h('h4', {}, '第 2 层 · 页面 / 数据列表 / JSON 代码 三层互斥滚动沙盒'),
  h('p', { class: 'muted' }, '任意时刻只加深正在滚动的那一层，停滚约 700ms 后自动恢复微弱静态滑块。')),
h('ol', { class: 'ds-scroll-data-list' }, ...sandboxItems.slice(0, 7)),
nestedSnapshotCard.el,
h('ol', { class: 'ds-scroll-data-list', start: '8' }, ...sandboxItems.slice(7)));

const exclusiveScroll = createExclusiveScrollTracker([
  { name: 'page', target: window, element: document.documentElement },
  { name: 'orders', target: scrollSandbox },
  { name: 'json', target: nestedSnapshotCard.pre },
  { name: 'sticky', target: stickyViewport }
], { root: shellRoot, idleMs: 700 });
disposables.push(exclusiveScroll);

const scrollStateObserver = new MutationObserver(() => {
  const active = shellRoot.getAttribute('data-scroll-active');
  if (active === 'sticky') {
    return;
  }
  const labelMap = {
    page: '第 1 层 · 页面整页（page）正在滚动，其余层保持静息态。',
    orders: '第 2 层 · 中层列表（orders / .wb-scroll-box）正在滚动，其余层保持静息态。',
    json: '第 3 层 · 内嵌 JSON（json / <pre>）正在滚动，其余层保持静息态。'
  };
  disclosureStatus.textContent = labelMap[active] || '三层互斥滚动沙盒：静止态所有滚动条保持微弱静息态（700ms 已恢复）。';
});
scrollStateObserver.observe(shellRoot, { attributes: true, attributeFilter: ['data-scroll-active'] });
disposables.push({ destroy: () => scrollStateObserver.disconnect() });

root.append(section('disclosure', 'JSON 折叠与三层滚动', '使用统一平边 .wb-disclosure-card 与 createExclusiveScrollTracker（700ms 停滚恢复）。', 'code',
  h('div', { class: 'ds-stack' },
    disclosureCard.el,
    yamlCard.el),
  scrollSandbox,
  disclosureStatus,
  notes('独立折叠行与 .wb-disclosure-card 共用连续 1px 外框与平直折叠头；展开时 summary 仅上角圆角并衔接底部分割线。',
    '<pre tabindex="0"> 与 .wb-scroll-box[tabindex="0"] 聚焦时使用内缩焦点环（outline-offset: -2px），不被容器边缘裁切。',
    'createExclusiveScrollTracker 为 page / orders(list) / json 三层维护互斥 data-scroll-active 与 data-scrolling="true"，停滚约 700ms 后自动清除；prefers-reduced-motion 下不启用活跃加深。',
    '在 JSON 内滚到底部可继续观察滚动边界与嵌套层切换效果；forced-colors 下恢复系统标准滚动条。')));

// ─── Pickers ───
const providerStatus = status('已提交值：Faker');
const provider = createDropdown({
  value: 'faker',
  label: '数据生成引擎',
  options: [
    { value: 'faker', label: 'Faker' },
    { value: 'mimesis', label: 'Mimesis' },
    { value: 'unavailable', label: '不可用选项 · 状态样例', disabled: true }
  ],
  onChange: value => { providerStatus.textContent = `已提交值：${value === 'faker' ? 'Faker' : 'Mimesis'}`; }
});

const localeOptions = [
  { value: 'zh_CN', label: '中文 · 中国' },
  { value: 'zh_TW', label: '繁体中文 · 台湾' },
  { value: 'en_US', label: '英语 · 美国' },
  { value: 'en_GB', label: '英语 · 英国' },
  { value: 'ja_JP', label: '日语 · 日本' },
  { value: 'ko_KR', label: '韩语 · 韩国' },
  { value: 'fr_FR', label: '法语 · 法国' },
  { value: 'de_DE', label: '德语 · 德国' },
  { value: 'es_ES', label: '西班牙语 · 西班牙' },
  { value: 'it_IT', label: '意大利语 · 意大利' },
  { value: 'pt_BR', label: '葡萄牙语 · 巴西' },
  { value: 'ru_RU', label: '俄语 · 俄罗斯' }
];
const localeStatus = status('已提交值：中文 · 中国（zh_CN）');
const locale = createDropdown({
  value: 'zh_CN',
  label: '数据语言与地区',
  options: localeOptions,
  onChange: value => {
    const chosen = localeOptions.find(option => option.value === value);
    localeStatus.textContent = `已提交值：${chosen?.label || value}（${value}）`;
  }
});
const dateStatus = status('已提交日期：2026-09-26');
const datePicker = createDatePicker({
  value: '2026-09-26',
  label: '起始日期样例',
  onChange: value => { dateStatus.textContent = `已提交日期：${value || '未设置'}`; }
});
disposables.push(provider, locale, datePicker);

root.append(section('pickers', '下拉与日期', '共享下拉菜单与日历浮层同样接入中性雾面玻璃表面、柔和投影、高对比选区与焦点轮廓。', 'sliders',
  h('div', { class: 'ds-grid rule-editor' },
    h('div', {}, field('数据生成引擎', provider.el), providerStatus,
      field('数据语言与地区', locale.el, '12 项固定样例，供长菜单滚动与键盘探索验收；不改变界面语言。'), localeStatus),
    h('div', {}, h('div', { class: 'control' }, h('p', { class: 'muted' }, '起始日期'), datePicker.el), dateStatus)),
  notes('下拉展开后用方向键探索，已提交值与勾号保持不变；Enter 或 Tab 提交，Escape 取消。',
    '活动项高亮采用温和中性浅灰，已选项保留清晰中性选区底色与深墨（深色下亮白）勾号。',
    '展开“数据语言与地区”，用滚轮或上下滚动箭头浏览；到达两端时对应箭头自动隐藏。',
    '日历方向键逐日或逐周移动，Page Up / Page Down 切月；输入无效日期（如 2026-02-30）保留原文报错而不污染已提交值。')));

// ─── Layers: Non-Modal Resizable Glass Drawer + Modals ───
const layerStatus = status('当前样例规则：整数，最小值 18，起始日期 2026-09-26；非模态玻璃抽屉可与背景页面共存交互。');

const drawerPreviewPre = h('pre', { class: 'mono wb-scroll-layer', tabindex: '0', style: 'margin:12px 0 0;padding:12px;border:1px solid var(--rest-edge);border-radius:12px;background:var(--plane);overflow:auto;' });
renderHighlightedCode(drawerPreviewPre, JSON.stringify({
  component: 'wb-glass-drawer',
  modal: false,
  resizable: ['pointer', 'ArrowLeft', 'ArrowRight'],
  tabs: ['overview', 'tokens'],
  restoreFocusOnEsc: true
}, null, 2), 'json');

const drawerOverviewPanel = h('div', {},
  h('div', { class: 'drawer-help' },
    h('strong', {}, '非模态玻璃侧抽屉（createGlassDrawer）'),
    h('p', {}, '抽屉打开时不锁死页面滚动或表单控件，左侧 .edge-grip 支持指针拖动及键盘左右方向键调整宽度。')),
  h('dl', { class: 'plan-facts' },
    h('div', {}, h('dt', {}, '组件原语'), h('dd', {}, 'createGlassDrawer()')),
    h('div', {}, h('dt', {}, '默认宽度'), h('dd', {}, 'clamp(290px, 40vw, 484px)')),
    h('div', {}, h('dt', {}, '模糊材质'), h('dd', {}, 'backdrop-filter: blur(13px)'))),
  h('p', { class: 'muted' }, '在抽屉打开状态下，尝试把鼠标移到左侧细把手左右拖动，或焦点停在把手上按 ← / → 键改变宽度。'),
  drawerPreviewPre);

const drawerTokensPanel = h('div', {},
  h('p', { class: 'muted' }, '以下中性变量控制玻璃抽屉、贴附操作栏与弹窗在浅色与深色下的边缘与透光：'),
  h('dl', { class: 'plan-facts' },
    h('div', {}, h('dt', {}, '--glass-rgb'), h('dd', {}, '250 250 251 / 31 31 35')),
    h('div', {}, h('dt', {}, '--soft-fill'), h('dd', {}, 'rgb(var(--glass-rgb) / 82%)')),
    h('div', {}, h('dt', {}, '--wb-drawer-glass'), h('dd', {}, 'rgb(var(--glass-rgb) / 86%)')),
    h('div', {}, h('dt', {}, '--wb-rail-glass'), h('dd', {}, 'rgb(var(--glass-rgb) / 78%)')),
    h('div', {}, h('dt', {}, '--glass-dialog'), h('dd', {}, 'rgb(var(--glass-rgb) / 92%)')),
    h('div', {}, h('dt', {}, '--soft-blur / --wb-rail-blur'), h('dd', {}, 'blur(7px) / blur(13px)')),
    h('div', {}, h('dt', {}, '--soft-border'), h('dd', {}, '12% / 11% neutral edge')),
    h('div', {}, h('dt', {}, '--wb-motion-panel'), h('dd', {}, '240ms'))),
  h('div', { class: 'drawer-help' },
    h('strong', {}, '无障碍与回退约束'),
    h('p', {}, '按 Esc 先关闭内层弹出（如连接摘要），再次按 Esc 关闭非模态抽屉并将焦点精准归还给触发按钮。')));

let openGlassDrawerBtn = null;
const glassDrawer = createGlassDrawer({
  id: 'ds-glass-drawer',
  headingId: 'ds-glass-drawer-title',
  title: '组件详情抽屉',
  closeLabel: '关闭玻璃抽屉',
  gripLabel: '调整玻璃抽屉宽度',
  footerHint: '拖动左缘调宽 · 背景仍可交互',
  footerShortcutKey: 'Esc',
  footerShortcutLabel: '收起',
  tabsLabel: '抽屉检查分页',
  tabs: [
    { id: 'overview', buttonId: 'ds-tab-overview', panelId: 'ds-panel-overview', label: '结构与尺寸', content: drawerOverviewPanel },
    { id: 'tokens', buttonId: 'ds-tab-tokens', panelId: 'ds-panel-tokens', label: '中性 Tokens', content: drawerTokensPanel }
  ],
  initialTab: 'overview',
  rootElement: shellRoot,
  defaultOpener: () => openGlassDrawerBtn || navDrawerBtn,
  onOpenChange: open => {
    navDrawerBtn.setAttribute('aria-expanded', String(open));
    openGlassDrawerBtn?.setAttribute('aria-expanded', String(open));
    layerStatus.textContent = open
      ? '非模态玻璃抽屉已打开（可在页面继续滚动或拖动抽屉左缘调宽，按 Esc 收起）。'
      : '非模态玻璃抽屉已关闭，焦点已恢复到触发按钮。';
  },
  onTabChange: tabId => {
    layerStatus.textContent = `玻璃抽屉已切换分页：${tabId === 'tokens' ? '中性 Tokens' : '结构与尺寸'}。`;
  }
});
glassDrawer.setPath('neutral-components.css / .wb-glass-drawer');
glassDrawer.setType('non-modal · resizable · frosted');
glassDrawer.setTitle('createGlassDrawer');
document.body.append(glassDrawer.el);
disposables.push(glassDrawer);

openGlassDrawerBtn = button('打开非模态玻璃抽屉', event => {
  glassDrawer.toggle(event.currentTarget);
}, {
  primary: true,
  glyph: 'sliders',
  class: 'wb-action is-primary',
  'data-action': 'glass-drawer',
  'aria-controls': 'ds-glass-drawer',
  'aria-expanded': 'false',
  'aria-haspopup': 'dialog'
});

navDrawerBtn.addEventListener('click', () => {
  glassDrawer.toggle(navDrawerBtn);
});

function showConfirmation() {
  let confirmed = false;
  const dialog = modal('确认样例', {
    dismiss: 'footer',
    equalActions: true,
    onClose: () => {
      activeLayer = null;
      layerStatus.textContent = confirmed ? '已确认样例，未生成数据。' : '已关闭确认样例，焦点返回打开按钮。';
    }
  });
  activeLayer = dialog;
  dialog.body.append(h('p', { class: 'muted' }, '用于检查确认弹窗的玻璃材质、表名列表与等宽成对操作层级。'),
    h('dl', { class: 'plan-facts' },
      h('div', {}, h('dt', {}, 'users'), h('dd', {}, '100 行')),
      h('div', {}, h('dt', {}, 'orders'), h('dd', {}, '250 行'))),
    h('details', {}, h('summary', {}, '查看样例说明'),
      h('p', {}, '此页没有数据库连接，也不会调用检查、预览或生成接口。')));
  dialog.actions.append(button('取消', dialog.close), button('确认示例', () => {
    confirmed = true;
    dialog.close();
  }, { primary: true, glyph: 'check' }));
}

function showYaml() {
  let yamlEditor = null;
  const dialog = modal('YAML 交互样例', {
    wide: true,
    onClose: () => {
      yamlEditor?.destroy();
      activeLayer = null;
      layerStatus.textContent = '已关闭 YAML 样例；正文滚动位置与打开按钮焦点应保持。';
    }
  });
  activeLayer = dialog;
  yamlEditor = createCodeEditor({
    language: 'yaml',
    rows: 12,
    ariaLabel: 'YAML 样例文本',
    textareaClass: 'wb-code ds-code-sample',
    value: 'provider: faker\nlocale: zh_CN\nseed: 42\ntables:\n  - name: users\n    count: 100\n  - name: orders\n    count: 250\n'
  });
  dialog.body.append(h('p', { class: 'muted' }, '支持行号、YAML/JSON 语法高亮、Tab 缩进与回车自动续行；关闭后丢弃修改。'),
    yamlEditor.el);
}

function showDrawer() {
  const draft = { ...appliedRule };
  let applied = false;
  let minimumValid = true;
  let dateValid = true;
  const children = [];
  const dialog = modal('模态规则抽屉样例（.wb-drawer）', {
    drawer: true,
    dismiss: 'footer',
    onClose: () => {
      children.forEach(component => component.destroy());
      activeLayer = null;
      layerStatus.textContent = `${applied ? '已应用到页面样例' : '已取消修改'}：${appliedRule.generator === 'integer' ? '整数' : '小数'}，最小值 ${appliedRule.minimum}，起始日期 ${appliedRule.date || '未设置'}。`;
    }
  });
  activeLayer = dialog;
  const apply = button('应用到样例', () => {
    appliedRule = { ...draft };
    applied = true;
    dialog.close();
  }, { primary: true, glyph: 'check' });
  const validity = () => { apply.disabled = !minimumValid || !dateValid; };
  const error = h('small', { class: 'editor-error', id: 'ds-minimum-error' });
  const minimum = h('input', {
    type: 'number',
    class: 'wb-input',
    min: '0',
    max: '1000000',
    step: draft.generator === 'decimal' ? 'any' : '1',
    value: draft.minimum,
    'aria-describedby': 'ds-minimum-error'
  });
  function validateMinimum() {
    const isDecimal = draft.generator === 'decimal';
    minimum.step = isDecimal ? 'any' : '1';
    const raw = String(minimum.value ?? '').trim();
    const badInput = Boolean(minimum.validity?.badInput);
    const parsed = Number(raw);
    const pattern = isDecimal ? /^(?:\d+(?:\.\d+)?|\.\d+)$/ : /^\d+$/;
    minimumValid = !badInput && raw !== '' && pattern.test(raw) && Number.isFinite(parsed) && parsed >= 0 && parsed <= 1000000;
    if (minimumValid) {
      minimum.removeAttribute('aria-invalid');
      draft.minimum = raw;
      error.textContent = '';
    } else {
      minimum.setAttribute('aria-invalid', 'true');
      error.textContent = isDecimal
        ? '请输入 0 至 1,000,000 的数值（可含小数）。'
        : '请输入 0 至 1,000,000 的整数。';
    }
    validity();
  }
  minimum.addEventListener('input', validateMinimum);
  const rule = createDropdown({
    value: draft.generator,
    label: '取值规则',
    options: [{ value: 'integer', label: '整数' }, { value: 'decimal', label: '小数' }],
    onChange: value => {
      draft.generator = value;
      validateMinimum();
    }
  });
  validateMinimum();
  const stopMinimumWheel = guardNumberWheel(minimum);
  const minimumField = field('最小值（type="number"）', minimum);
  minimumField.append(error);
  const date = createDatePicker({
    value: draft.date,
    label: '样例规则起始日期',
    onChange: value => { draft.date = value || ''; },
    onValidity: message => { dateValid = !message; validity(); }
  });
  children.push(rule, date, { destroy: stopMinimumWheel });
  dialog.body.append(h('p', { class: 'muted' }, '修改只存在于本页，应用后可再次打开检查；取消则保留原值。'),
    h('div', { class: 'rule-editor' }, field('取值规则', rule.el), minimumField,
      h('div', { class: 'control' }, h('p', { class: 'muted' }, '起始日期'), date.el)),
    h('div', { class: 'drawer-help' }, h('strong', {}, '嵌套浮层'),
      h('p', {}, '先打开下拉或日历，再按 Escape：先返回抽屉，再按一次关闭抽屉。')));
  dialog.actions.append(button('取消', dialog.close), apply);
}

root.append(section('layers', '非模态玻璃抽屉与弹窗', '提供两类共享抽屉/浮层模式：工作台非模态可调宽玻璃抽屉（createGlassDrawer）与聚焦锁定模态对话框（modal）。', 'code',
  h('div', { class: 'ds-row' },
    openGlassDrawerBtn,
    button('打开确认弹窗', showConfirmation, { glyph: 'check' }),
    button('编辑 YAML 样例', showYaml, { glyph: 'code' }),
    button('打开模态规则抽屉', showDrawer, { glyph: 'sliders' })),
  layerStatus,
  notes('非模态玻璃抽屉（createGlassDrawer）悬浮于右缘，背景区域依然可以滚动与点击；.edge-grip 支持拖动及 ← / → 键盘调宽，滑动式 .field-tabs 分页使用同一居中指示槽。',
    '模态对话框（modal）锁定背景滚动并将 Tab 焦点循环限定在浮层内，关闭后将焦点归还触发按钮且页面横向不抖动。',
    '所有浮层在 prefers-reduced-transparency 与 forced-colors 下均关闭透明模糊并呈现清晰的实底对比度。')));

// ─── Graph ───
const fixture = {
  tables: [
    { name: 'users', row_count: 20, columns: [{ name: 'id' }, { name: 'full_name' }] },
    { name: 'products', row_count: 12, columns: [{ name: 'id' }, { name: 'name' }] },
    { name: 'orders', row_count: 0, columns: [{ name: 'id' }, { name: 'user_id' }] },
    { name: 'order_items', row_count: 0, columns: [{ name: 'id' }, { name: 'order_id' }, { name: 'product_id' }] },
    { name: 'audit', row_count: 0, columns: [{ name: 'id' }] }
  ],
  nodes: [
    { id: 'users', name: 'users', referenced: true },
    { id: 'products', name: 'products', referenced: true },
    { id: 'orders', name: 'orders', selected: true, count: 100 },
    { id: 'order_items', name: 'order_items', selected: true, count: 250 },
    { id: 'audit', name: 'audit' }
  ],
  edges: [
    { id: 'users-orders', source: 'users', target: 'orders', sourceColumns: ['id'], targetColumns: ['user_id'], nullable: false },
    { id: 'orders-items', source: 'orders', target: 'order_items', sourceColumns: ['id'], targetColumns: ['order_id'], nullable: false },
    { id: 'products-items', source: 'products', target: 'order_items', sourceColumns: ['id'], targetColumns: ['product_id'], nullable: false }
  ]
};
const graphStatus = status('当前查看 orders。固定样例范围：orders 100 行、order_items 250 行。');
const graph = createSchemaGraph({
  schema: fixture,
  focus: 'orders',
  onSelect: name => {
    graphStatus.textContent = `当前查看 ${name}。固定样例范围仍为 orders 100 行、order_items 250 行。`;
    return true;
  },
  onEdge: edge => {
    graphStatus.textContent = `列映射：${edge.source}.${edge.sourceColumns.join(' + ')} → ${edge.target}.${edge.targetColumns.join(' + ')}。`;
  }
});
disposables.push(graph);
root.append(section('relationships', '关系图', '共享关系图画布接入中性 --graph-* 令牌，使用 5 张表、3 条外键的固定结构。仅检查浏览行为。', 'schema',
  graph.toolbar, graph.el, graphStatus,
  notes('中性关系图通过细粒度灰阶填色（--graph-chosen-fill / --graph-reference-fill）与网格背景替代青绿配色，保留高对比蓝（--graph-inspect）作焦点/连线高亮。',
    '搜索、整库 / 依赖路径、缩放、100% 阅读、展开和字段标签均可操作；静态按钮与输入共用柔和边框与短阴影。',
    'orders → order_items 直连，products → order_items 保持最短正交路径，不穿越 orders 节点。')));

// ─── References ───
const references = [
  ['Apple HIG · Materials', 'https://developer.apple.com/design/human-interface-guidelines/materials', '原理参考：雾面玻璃用于导航、浮动控件与侧栏抽屉，内容区维持净面高可读底色。'],
  ['Microsoft · Materials in Windows', 'https://learn.microsoft.com/en-us/windows/apps/design/signature-experiences/materials', '原理参考：明确区分长期工作区背景底色与临时轻透材质层。'],
  ['Microsoft · WinUI Gallery', 'https://github.com/microsoft/WinUI-Gallery', '组件样板参考：控件交互态、无障碍快捷键与即时说明同屏验收。'],
  ['Microsoft · Fluent UI', 'https://github.com/microsoft/fluentui', '前端工程参考：状态层叠加、中性令牌架构与键盘焦点隔离。']
];
root.append(section('references', '设计依据', '采用克制的中性层次与真实交互原则，保持 sqlseed Web 零构建 ESM 共享组件架构。', 'link',
  h('ol', { class: 'ds-source-list' }, references.map(([title, url, description]) => h('li', {},
    h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, title), h('p', { class: 'muted' }, description)))),
  h('p', {}, '本组件库页面面向中性视觉与可用性持续维护；明暗切换、雾面透光、390px 窄屏与系统无障碍回退均由真实浏览器自动化门禁逐项实测。')));
root.append(h('p', { class: 'muted ds-end' }, '所有交互原语共用 neutral-components.css、style.css 与 ./workbench/ui.js。刷新本页会恢复初始只读样例。'));

// ─── Global Listeners, Observers & Teardown ───
stageIndicator = createSegmentIndicator(stageSample);
disposables.push(stageIndicator);

const pressTracker = trackPressState();
disposables.push(pressTracker);

const onDocPointerDown = event => {
  if (!event.target.closest('.connection-peek')) {
    closeConnectionPeek(false);
  }
  if (glassDrawer.isOpen() &&
      !glassDrawer.el.contains(event.target) &&
      !event.target.closest('[data-action="glass-drawer"]') &&
      !event.target.closest('button, input, summary, a, [tabindex]')) {
    glassDrawer.close({ restoreFocus: true });
  }
};

const onDocKeydown = event => {
  if (event.key !== 'Escape' || event.defaultPrevented || activeLayer) {
    return;
  }
  if (closeConnectionPeek(true)) {
    event.preventDefault();
    return;
  }
  if (glassDrawer.stopDrag()) {
    return;
  }
  if (glassDrawer.isOpen()) {
    event.preventDefault();
    glassDrawer.close({ restoreFocus: true });
  }
};

document.addEventListener('pointerdown', onDocPointerDown);
document.addEventListener('keydown', onDocKeydown);

let resizeObserver = null;
if (typeof ResizeObserver !== 'undefined') {
  resizeObserver = new ResizeObserver(() => {
    placeRouteIndicator(false);
    glassDrawer.updateScrollBoundary();
  });
  resizeObserver.observe(shellRoot);
  resizeObserver.observe(mainNav);
  resizeObserver.observe(glassDrawer.el);
}

syncThemeToggleUI();
placeRouteIndicator(false);
glassDrawer.size();
document.fonts?.ready?.then(() => {
  placeRouteIndicator(false);
  glassDrawer.updateScrollBoundary();
});

const query = new URLSearchParams(typeof window !== 'undefined' ? window.location?.search || '' : '');
if (query.get('drawer') === 'open') {
  glassDrawer.open(openGlassDrawerBtn || navDrawerBtn, { restoreFocus: false, focusOnOpen: false });
}

window.addEventListener('pagehide', event => {
  if (event.persisted) return;
  activeLayer?.close();
  resizeObserver?.disconnect();
  window.removeEventListener('sqlseed:theme-changed', syncThemeToggleUI);
  document.removeEventListener('pointerdown', onDocPointerDown);
  document.removeEventListener('keydown', onDocKeydown);
  connCloseBtn.removeEventListener('click', onConnCloseClick);
  themeToggleBtn.removeEventListener('click', onThemeToggleClick);
  connectionPeek.removeEventListener('focusout', onConnectionFocusOut);
  themeControl.el.removeEventListener('click', onThemeMenuInteraction, true);
  themeControl.el.removeEventListener('keydown', onThemeMenuInteraction, true);
  disposables.forEach(component => component?.destroy?.());
  if (loadingTimer !== null) clearTimeout(loadingTimer);
  stopCountWheel();
});
