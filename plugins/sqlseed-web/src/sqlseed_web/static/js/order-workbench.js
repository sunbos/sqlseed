import { h } from './api.js';
import { guardNumberWheel } from './components/number-control.js';
import { createSelectAllController } from './components/select-all.js';
import { createDisclosureCard } from './components/disclosure-card.js';
import { createExclusiveScrollTracker, trackStickyOverlap } from './components/scroll-activity.js';
import { createGlassDrawer } from './components/glass-drawer.js';
import { brandMark, button, icon, modal, trackPressState } from './components/actions.js';
import { ORDER_WORKBENCH_FIXTURE } from './order-workbench-fixture.js';

const ROUTES = [
  { id: 'workbench', label: '工作台', icon: 'workbench' },
  { id: 'configs', label: '配置管理', icon: 'layers' },
  { id: 'runs', label: '运行记录', icon: 'clock' },
  { id: 'settings', label: '设置', icon: 'sliders' }
];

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
    // Embedded / restricted locations still toggle theme in memory.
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
  const root = document.documentElement;
  const flip = root.dataset.theme !== resolved;
  if (flip && typeof root.setAttribute === 'function') root.setAttribute('data-theme-switching', '');
  root.dataset.theme = resolved;
  root.style.colorScheme = resolved;
  if (flip) {
    const token = ++themeSwitchToken;
    if (typeof window.getComputedStyle === 'function') {
      void window.getComputedStyle(document.body || root).backgroundColor;
    }
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (token === themeSwitchToken) root.removeAttribute?.('data-theme-switching');
      }));
    } else {
      root.removeAttribute?.('data-theme-switching');
    }
  }
  window.dispatchEvent(new CustomEvent('sqlseed:theme-changed', { detail: { preference: next, resolved } }));
  return { preference: next, resolved };
}

function resolveRouteFromHash() {
  const raw = (window.location?.hash || '').split('?')[0];
  const matched = ROUTES.find(route => `#/${route.id}` === raw);
  return matched ? matched.id : 'workbench';
}

function buildResponsePayload(fixture, selectedFields, rowCount) {
  const columnIndex = new Map(fixture.columns.map((col, idx) => [col.name, idx]));
  const rows = fixture.rows.slice(0, rowCount).map(row => {
    const record = {};
    for (const name of selectedFields) {
      const idx = columnIndex.get(name);
      const rawValue = idx === undefined ? null : row[idx];
      record[name] = name === 'order_no' || name === 'amount_cents' ? Number(rawValue) : rawValue;
    }
    return record;
  });
  return {
    table: fixture.table,
    provider: fixture.provider,
    locale: fixture.locale,
    count: fixture.count,
    preview_count: rows.length,
    fields: selectedFields,
    rows
  };
}

function buildFieldRuleSpec(fixture, column) {
  return {
    table: fixture.table,
    name: column.name,
    type: column.meta,
    generator: column.generator,
    params: column.params
  };
}

function renderCellContent(field, value) {
  if (field === 'status') {
    return h('span', { class: 'status-value', 'data-value': value }, h('i', { 'aria-hidden': 'true' }), value);
  }
  return String(value ?? '');
}

function buildOrdersTableElement({
  fixture,
  selectedFields,
  rowCount,
  interactiveHeaders = true,
  activeField = null,
  drawerOpen = false,
  onOpenField = null
}) {
  const columnIndex = new Map(fixture.columns.map((col, idx) => [col.name, idx]));
  const headerCells = [
    h('th', { scope: 'col', class: 'row-number' }, '#'),
    ...selectedFields.map(fieldName => {
      const thAttrs = { scope: 'col', ...(fieldName === 'amount_cents' ? { class: 'money' } : {}) };
      if (!interactiveHeaders) {
        return h('th', thAttrs, fieldName);
      }
      const isInspected = drawerOpen && activeField === fieldName;
      const trigger = h('button', {
        type: 'button',
        class: 'wb-col-trigger wb-state-layer',
        'data-action': 'drawer',
        'data-column': fieldName,
        'aria-controls': 'field-drawer',
        'aria-expanded': String(isInspected),
        'aria-haspopup': 'dialog',
        'aria-label': `查看 ${fieldName} 字段规则`,
        onclick: event => onOpenField?.(fieldName, event.currentTarget)
      }, fieldName, ...(fieldName === fixture.defaultField ? [icon('sliders')] : []));
      return h('th', thAttrs, trigger);
    })
  ];

  const rows = fixture.rows.slice(0, rowCount).map((row, rowIndex) => {
    const cells = [
      h('td', { class: 'row-number' }, String(rowIndex + 1)),
      ...selectedFields.map(fieldName => {
        const idx = columnIndex.get(fieldName);
        const value = idx === undefined ? '' : row[idx];
        const cls = [];
        if (fieldName === 'amount_cents') cls.push('money');
        if (fieldName === 'customer_name') cls.push('ui-col');
        return h('td', cls.length ? { class: cls.join(' ') } : {}, renderCellContent(fieldName, value));
      })
    ];
    return h('tr', {}, ...cells);
  });

  return h('table', {
    class: 'wb-orders-table',
    'aria-label': '所选 orders 订单样本'
  }, h('thead', {}, h('tr', {}, ...headerCells)), h('tbody', {}, ...rows));
}

function validRowCount(inputEl, maxRows) {
  if (inputEl.validity?.badInput) {
    return false;
  }
  const raw = String(inputEl.value ?? '').trim();
  if (!/^\d+$/.test(raw)) {
    return false;
  }
  const num = Number(raw);
  return Number.isSafeInteger(num) && num >= 1 && num <= maxRows;
}

export function mountOrderWorkbench({
  container = document.getElementById('app'),
  rootElement = document.getElementById('order-workbench'),
  fixture = ORDER_WORKBENCH_FIXTURE,
  queryString = (typeof window !== 'undefined' ? window.location?.search : '') || ''
} = {}) {
  const root = rootElement || container;
  const query = new URLSearchParams(queryString);
  const disposables = [];
  let activeField = fixture.defaultField;
  let fieldsExpanded = false;
  let activeModalHandle = null;
  let displayedRoute = resolveRouteFromHash();
  let savedWorkbenchScrollY = 0;
  let savedDrawerOpen = false;
  let simulatedConfirmCount = 0;

  const liveNotice = h('p', {
    class: 'sr-only',
    role: 'status',
    'aria-live': 'polite'
  });

  // ── 1. Fixed Glass Navigation ────────────────────────────────────────
  const navLinks = ROUTES.map(route => h('a', {
    href: `#/${route.id}`,
    class: 'wb-item',
    'data-route': route.id
  }, icon(route.icon), h('span', {}, route.label)));

  const mainNav = h('nav', {
    class: 'wb-main-nav',
    'aria-label': '主导航'
  }, ...navLinks);

  const drawerToggleBtn = h('button', {
    type: 'button',
    class: 'wb-field-toggle wb-state-layer',
    'data-action': 'drawer',
    'aria-controls': 'field-drawer',
    'aria-expanded': 'false',
    'aria-haspopup': 'dialog',
    title: '字段规则抽屉',
    'aria-label': `字段抽屉，${activeField} 的字段规则`
  }, icon('sliders'), h('span', {}, '字段抽屉'));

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
    'data-close-connection': '',
    'aria-label': '关闭连接信息',
    title: '关闭（Esc）'
  }, icon('close'));

  const connectionSummarySection = h('section', {
    class: 'connection-summary',
    'aria-labelledby': 'connection-title'
  },
  h('header', {}, h('h2', { id: 'connection-title' }, '当前连接'), connCloseBtn),
  h('dl', {},
    h('div', {}, h('dt', {}, '数据库'), h('dd', {}, fixture.db)),
    h('div', {}, h('dt', {}, '类型'), h('dd', {}, fixture.dialect)),
    h('div', {}, h('dt', {}, '引擎'), h('dd', {}, fixture.provider))));

  const connectionTrigger = h('summary', {
    class: 'wb-connection wb-state-layer',
    'aria-label': `当前连接，${fixture.db}`,
    title: '查看当前连接'
  }, icon('database'), h('span', {}, fixture.db), h('i', {
    class: 'wb-connection-dot',
    'aria-label': '已连接'
  }));

  const connectionPeek = h('details', { class: 'connection-peek' }, connectionTrigger, connectionSummarySection);

  const glassNav = h('header', { class: 'glass-nav' },
    h('a', { class: 'wordmark', href: '#/workbench', 'aria-label': 'sqlseed 订单工作台' },
      brandMark(), 'sqlseed', h('span', {}, '.')),
    mainNav,
    h('div', { class: 'wb-nav-end' }, drawerToggleBtn, themeToggleBtn, connectionPeek));

  // ── 2. Left Sticky Table Catalog ─────────────────────────────────────
  const catalogEntries = fixture.tables.map(name => {
    if (name === fixture.table) {
      const btn = h('button', {
        type: 'button',
        class: 'wb-catalog-row wb-item selected',
        'aria-current': 'true',
        onclick: () => {
          ordersViewport.scrollTo?.({ top: 0, behavior: 'auto' });
          window.scrollTo?.(0, 0);
        }
      }, icon('table'), h('span', {}, name), h('span', { class: 'table-tick' }, icon('tick')));
      return btn;
    }
    return h('div', { class: 'wb-catalog-row wb-item' }, icon('table'), h('span', {}, name));
  });

  const catalogAside = h('aside', {
    class: 'wb-catalog',
    'aria-label': '数据表目录'
  },
  h('h2', {}, '数据表', h('span', {}, String(fixture.tables.length))),
  ...catalogEntries,
  h('div', { class: 'wb-scope-note' },
    h('span', {}, '已选择 1 张表'),
    h('small', {}, `计划生成 ${fixture.count} 行`)));

  // ── 3. Main Sheet Header & Action Popovers ───────────────────────────
  const summaryPreviewCountValue = h('dd', { 'data-summary-preview-count': '' }, String(fixture.defaultPreviewCount));
  const configSummarySummary = h('summary', {
    class: 'wb-action is-secondary'
  }, icon('sliders'), h('span', {}, '配置摘要'));
  const configPop = h('details', { class: 'config-pop' },
    configSummarySummary,
    h('dl', { class: 'plan-facts' },
      h('div', {}, h('dt', {}, '引擎'), h('dd', {}, fixture.provider)),
      h('div', {}, h('dt', {}, '数据地区'), h('dd', {}, fixture.locale)),
      h('div', {}, h('dt', {}, '当前表'), h('dd', {}, fixture.table)),
      h('div', {}, h('dt', {}, '预览行数'), summaryPreviewCountValue)));

  const viewPlanButton = button('查看生成计划', openPlanDialog, {
    primary: true,
    class: 'wb-action is-primary',
    glyph: 'arrow',
    id: 'view-plan',
    'aria-haspopup': 'dialog'
  });

  const sampleSummaryOutput = h('output', {
    id: 'sample-summary',
    'aria-live': 'polite'
  });

  const sheetHeading = h('div', { class: 'wb-table-heading' },
    h('div', {},
      h('div', { class: 'wb-crumb' }, icon('database'), fixture.dialect, h('span', {}, '/'), fixture.db),
      h('h1', { id: 'orders-heading' }, fixture.table),
      h('div', { class: 'wb-table-meta' },
        h('span', {}, `${fixture.columns.length} 个字段`),
        h('i', { 'aria-hidden': 'true' }),
        h('span', {}, '生成数量 ', h('strong', {}, String(fixture.count)), ' 行'),
        h('i', { 'aria-hidden': 'true' }),
        sampleSummaryOutput)),
    h('div', { class: 'wb-head-actions' }, configPop, viewPlanButton));

  // ── 4. Layer 2: Orders Viewport + B Sticky Action Bar + Table ────────
  const fieldsToggleCount = h('output', {}, `${fixture.columns.length}/${fixture.columns.length}`);
  const fieldsToggleBtn = h('button', {
    type: 'button',
    class: 'wb-fields-toggle',
    'aria-controls': 'order-fields',
    'aria-expanded': 'false'
  }, '显示字段 ', fieldsToggleCount);

  const previewCountInput = h('input', {
    id: 'preview-count',
    class: 'wb-input',
    type: 'number',
    inputmode: 'numeric',
    min: '1',
    max: String(fixture.rows.length),
    step: '1',
    required: true,
    value: String(fixture.defaultPreviewCount),
    'aria-describedby': 'count-hint count-error'
  });
  disposables.push({ destroy: guardNumberWheel(previewCountInput) });

  const countErrorEl = h('small', { id: 'count-error', role: 'status' });
  const sourceTableInput = h('input', {
    id: 'source-table',
    class: 'wb-input wb-type-code',
    type: 'text',
    value: fixture.table,
    disabled: true,
    'aria-label': '来源表'
  });

  const openPreviewBtn = button('打开预览', openSamplePreviewDialog, {
    primary: true,
    class: 'wb-action is-primary',
    id: 'open-preview',
    'aria-haspopup': 'dialog'
  });
  const resetPreviewBtn = button('恢复默认', openResetConfirmDialog, {
    class: 'wb-action is-secondary',
    id: 'reset-preview',
    'aria-haspopup': 'dialog'
  });

  const selectAllMaster = h('input', {
    type: 'checkbox',
    id: 'select-all',
    class: 'wb-check'
  });

  const columnCheckboxes = fixture.columns.map(col => h('input', {
    type: 'checkbox',
    class: 'wb-check',
    name: 'column',
    value: col.name,
    checked: true
  }));
  for (const cb of columnCheckboxes) {
    cb.defaultChecked = true;
  }

  const columnFieldRows = fixture.columns.map((col, index) => h('label', {
    class: 'wb-check-row'
  }, columnCheckboxes[index], h('code', { class: 'wb-type-code' }, col.name)));

  const systemFieldRows = fixture.systemFields.map(sys => h('label', {
    class: 'wb-check-row wb-unavailable'
  }, h('input', { type: 'checkbox', class: 'wb-check', disabled: true }),
  h('code', { class: 'wb-type-code' }, sys.name),
  h('span', {}, sys.label)));

  const orderFieldsFieldset = h('fieldset', {
    id: 'order-fields',
    class: 'wb-orders-fields',
    hidden: true
  },
  h('legend', {}, '显示字段'),
  h('label', { class: 'wb-check-row wb-parent' }, selectAllMaster, '全选可用字段'),
  ...columnFieldRows,
  ...systemFieldRows);

  const ordersBar = h('section', {
    id: 'orders-bar',
    class: 'wb-orders-bar',
    'aria-label': '订单预览操作栏'
  },
  fieldsToggleBtn,
  h('div', { class: 'wb-bar-inputs' },
    h('div', { class: 'wb-bar-field' },
      h('label', { for: 'preview-count' }, '预览行数'),
      previewCountInput,
      h('small', { id: 'count-hint' }, `1–${fixture.rows.length} 行`),
      countErrorEl),
    h('div', { class: 'wb-bar-field' },
      h('label', { for: 'source-table' }, '来源表'),
      sourceTableInput)),
  h('div', { class: 'wb-bar-actions' }, openPreviewBtn, resetPreviewBtn),
  orderFieldsFieldset);

  const tableHost = h('div', {
    id: 'sample-table',
    class: 'wb-orders-table-wrap'
  });

  // ── 5. Layer 3: Collapsible Response JSON Disclosure ─────────────────
  const responseCard = createDisclosureCard({
    title: '查看原始响应 JSON',
    code: buildResponsePayload(fixture, fixture.columns.map(c => c.name), fixture.defaultPreviewCount),
    codeLabel: '原始响应 JSON',
    open: true,
    scrollActivity: false,
    onToggle: () => syncScrollRegions()
  });
  responseCard.el.id = 'sample-response';
  disposables.push(responseCard);

  const ordersDock = h('div', { class: 'wb-sticky-dock' }, ordersBar);

  const ordersViewport = h('div', {
    id: 'orders-viewport',
    class: 'wb-orders-viewport',
    role: 'region',
    'aria-label': '订单数据，可滚动观察操作栏透光与三层滚动'
  }, ordersDock, tableHost, responseCard.el);

  const guideDl = h('dl', { class: 'wb-guide-facts' },
    h('div', {}, h('dt', {}, '数据'), h('dd', {}, `同一份 retail.db / orders 只读响应，共 ${fixture.rows.length} 条订单样本；调整字段或行数同步更新表格与 JSON。`)),
    h('div', {}, h('dt', {}, '透光与表头'), h('dd', {}, '静止时订单操作栏贴附表头上方；有订单行滚入下方时呈现磨砂玻璃，列名保留不透明底色以保证可读。')),
    h('div', {}, h('dt', {}, '三层滚动'), h('dd', {}, '页面、订单区与 JSON 展开后均可独立聚焦滚动；只加深正在滚动的那一层，停滚约 700 毫秒后恢复。')),
    h('div', {}, h('dt', {}, '无障碍与回退'), h('dd', {}, '数字输入禁用滚轮误改并保留 ↑/↓ 步进；支持键盘焦点、44px 触控、减少透明度与强制高对比模式。')));
  const guideCard = createDisclosureCard({
    title: '控件与滚动验收说明',
    code: '',
    open: false,
    scrollActivity: false
  });
  guideCard.body.replaceChildren(guideDl);
  guideCard.el.id = 'workbench-guide';
  disposables.push(guideCard);

  const sheetFooter = h('div', { class: 'wb-sheet-foot' },
    icon('shield'),
    '预览使用 retail.db 的只读 orders 样例，数据库尚未写入。');

  const sheetSection = h('section', {
    class: 'wb-sheet',
    'aria-labelledby': 'orders-heading'
  }, sheetHeading, ordersViewport, sheetFooter, guideCard.el);

  const workbenchLayout = h('div', {
    id: 'orders-workspace',
    class: 'wb-layout',
    tabindex: '-1'
  }, catalogAside, sheetSection);

  const routePreviewSection = h('section', {
    class: 'wb-route-view',
    hidden: true
  });

  const workArea = h('main', {
    class: 'wb-work-area'
  }, workbenchLayout, routePreviewSection);

  // ── 6. Right Frosted Glass Field Drawer (#field-drawer) ──────────────
  const factTableEl = h('dd', { 'data-fact': 'table' }, fixture.table);
  const factDefEl = h('dd', { 'data-fact': 'definition' });
  const factRowsEl = h('dd', { 'data-fact': 'rows' });
  const infoFactList = h('dl', { class: 'field-facts' },
    h('div', {}, h('dt', {}, '所属表'), factTableEl),
    h('div', {}, h('dt', {}, '字段定义'), factDefEl),
    h('div', {}, h('dt', {}, '本次预览'), factRowsEl));

  const ruleDetailHeading = h('h3', {}, '枚举候选值');
  const ruleDetailHost = h('div', {});
  let drawer = null;
  const fieldRuleCard = createDisclosureCard({
    title: '查看规则 JSON',
    code: '',
    codeLabel: '字段规则 JSON',
    open: false,
    class: 'field-source',
    scrollActivity: false,
    onToggle: isOpen => {
      drawer?.updateScrollBoundary();
      if (isOpen && typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => fieldRuleCard.el.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }));
      }
    }
  });
  disposables.push(fieldRuleCard);

  drawer = createGlassDrawer({
    id: 'field-drawer',
    headingId: 'field-title',
    title: '字段规则',
    closeLabel: '关闭字段抽屉',
    gripLabel: '调整字段抽屉宽度',
    tabsLabel: '字段详情',
    initialTab: 'rules',
    rootElement: root,
    defaultOpener: () => drawerToggleBtn,
    tabs: [
      { id: 'info', buttonId: 'tab-info', panelId: 'panel-info', label: '字段信息', content: infoFactList },
      {
        id: 'rules',
        buttonId: 'tab-rules',
        panelId: 'panel-rules',
        label: '取值规则',
        content: [h('div', { class: 'enum-section' }, ruleDetailHeading, ruleDetailHost), fieldRuleCard.el]
      }
    ],
    onOpenChange: () => syncFieldSelectionHeaderButtons()
  });
  drawer.setPath(`${fixture.db} / ${fixture.table}`);
  drawer.setTitle(activeField);
  disposables.push(drawer);
  const fieldDrawer = drawer.el;

  container.replaceChildren(glassNav, workArea, fieldDrawer, liveNotice);

  // ── Reactive State Helpers ───────────────────────────────────────────
  function selectedFieldNames() {
    return columnCheckboxes.filter(cb => cb.checked).map(cb => cb.value);
  }

  function syncThemeUI() {
    const { resolved } = readThemeState();
    const dark = resolved === 'dark';
    const nextLabel = dark ? '切换浅色' : '切换深色';
    themeToggleBtn.title = nextLabel;
    themeToggleBtn.setAttribute('aria-label', nextLabel);
    themeToggleBtn.replaceChildren(icon(dark ? 'sun' : 'moon'));
    updateSettingsViewThemeCopy();
  }

  function syncFieldSelectionHeaderButtons() {
    const isOpen = drawer.isOpen();
    for (const btn of tableHost.querySelectorAll('.wb-col-trigger')) {
      btn.setAttribute('aria-expanded', String(isOpen && btn.dataset.column === activeField));
    }
    drawerToggleBtn.setAttribute('aria-expanded', String(isOpen));
    drawerToggleBtn.setAttribute('aria-label', `字段抽屉，${activeField} 的字段规则`);
  }

  function updateDrawerContent(columnName) {
    const col = fixture.columns.find(item => item.name === columnName) || fixture.columns[0];
    activeField = col.name;
    drawer.setTitle(col.name);
    drawer.setType(col.meta);
    factDefEl.textContent = col.meta;
    const valid = validRowCount(previewCountInput, fixture.rows.length);
    const activeRows = valid ? previewCountInput.valueAsNumber : 0;
    factRowsEl.textContent = `${activeRows} 行`;
    if (Array.isArray(col.choices)) {
      ruleDetailHeading.textContent = col.rule || '枚举候选值';
      ruleDetailHost.replaceChildren(h('ul', { class: 'enum-options' }, ...col.choices.map(c => h('li', {}, c))));
    } else {
      ruleDetailHeading.textContent = col.rule || '取值范围';
      ruleDetailHost.replaceChildren(h('p', { class: 'rule-detail-copy' }, col.detail));
    }
    fieldRuleCard.setContent(buildFieldRuleSpec(fixture, col));
    syncFieldSelectionHeaderButtons();
    drawer.updateScrollBoundary();
  }

  const stickyOverlap = trackStickyOverlap({
    viewport: ordersViewport,
    bar: ordersBar,
    boundarySelector: 'thead th',
    extraObserve: [tableHost]
  });
  disposables.push(stickyOverlap);

  function syncScrollRegions() {
    const pairs = [
      [ordersViewport, displayedRoute === 'workbench'],
      [responseCard.pre, Boolean(responseCard.el.open) && displayedRoute === 'workbench']
    ];
    for (const [region, active] of pairs) {
      const scrollable = Boolean(
        active &&
        (region.scrollHeight > region.clientHeight + 1 || region.scrollWidth > region.clientWidth + 1)
      );
      region.toggleAttribute('data-scrollable', scrollable);
      if (scrollable) {
        region.tabIndex = 0;
      } else {
        region.removeAttribute('tabindex');
      }
    }
    stickyOverlap.syncMetrics();
  }

  function closeAllConfigPops(restoreFocus = false) {
    let closed = closeConfigPop(restoreFocus);
    for (const pop of root.querySelectorAll('details.config-pop[open]')) {
      pop.open = false;
      closed = true;
    }
    return closed;
  }

  function setDrawerOpen(open, opener = null, restoreFocus = true, focusOnOpen = true) {
    if (open) {
      closeAllConfigPops(false);
      drawer.open(opener, { restoreFocus, focusOnOpen });
    } else {
      drawer.close({ restoreFocus });
    }
  }

  function renderSamples() {
    const selected = selectedFieldNames();
    const valid = validRowCount(previewCountInput, fixture.rows.length);
    const count = valid ? previewCountInput.valueAsNumber : 0;
    const hasSamples = selected.length > 0 && valid;

    fieldsToggleCount.textContent = `${selected.length}/${columnCheckboxes.length}`;
    previewCountInput.setAttribute('aria-invalid', String(!valid));
    countErrorEl.textContent = valid ? '' : `请输入 1 到 ${fixture.rows.length} 之间的整数。`;
    openPreviewBtn.disabled = !hasSamples;
    summaryPreviewCountValue.textContent = valid ? String(count) : '无效';
    factRowsEl.textContent = `${count} 行`;

    if (hasSamples) {
      tableHost.replaceChildren(buildOrdersTableElement({
        fixture,
        selectedFields: selected,
        rowCount: count,
        interactiveHeaders: true,
        activeField,
        drawerOpen: drawer.isOpen(),
        onOpenField: (fieldName, trigger) => {
          updateDrawerContent(fieldName);
          if (!drawer.isOpen()) {
            setDrawerOpen(true, trigger);
          } else {
            drawer.closeBtn.focus({ preventScroll: true });
          }
        }
      }));
      sampleSummaryOutput.textContent = `${selected.length} 个字段 · ${count} 行`;
    } else {
      const emptyCopy = selected.length
        ? '输入有效行数后将显示样本。'
        : '尚未选择字段。勾选字段后即可查看订单样本。';
      tableHost.replaceChildren(h('p', { class: 'wb-orders-empty' }, emptyCopy));
      sampleSummaryOutput.textContent = `${selected.length} 个字段 · 0 行`;
    }
    responseCard.setContent(buildResponsePayload(fixture, selected, count));
    syncScrollRegions();
  }

  function syncFieldsExpanded() {
    fieldsToggleBtn.setAttribute('aria-expanded', String(fieldsExpanded));
    orderFieldsFieldset.hidden = !fieldsExpanded;
    syncScrollRegions();
  }

  function closeConnectionPeek(restoreFocus = false) {
    if (!connectionPeek.open) {
      return false;
    }
    if (restoreFocus && connectionPeek.contains(document.activeElement)) {
      connectionTrigger.focus({ preventScroll: true });
    }
    connectionPeek.open = false;
    return true;
  }

  function closeConfigPop(restoreFocus = false) {
    if (!configPop.open) {
      return false;
    }
    if (restoreFocus && configPop.contains(document.activeElement)) {
      configSummarySummary.focus({ preventScroll: true });
    }
    configPop.open = false;
    return true;
  }

  // ── Modals (Built via #55 Shared modal() & pairedActions()) ──────────
  function openSamplePreviewDialog() {
    const selected = selectedFieldNames();
    const valid = validRowCount(previewCountInput, fixture.rows.length);
    if (!selected.length || !valid) {
      return;
    }
    const rowCount = previewCountInput.valueAsNumber;
    const dialog = modal('订单预览', {
      wide: true,
      dismiss: 'header',
      returnFocus: () => openPreviewBtn,
      onClose: () => {
        activeModalHandle = null;
      }
    });
    activeModalHandle = dialog;
    const clonedTable = buildOrdersTableElement({
      fixture,
      selectedFields: selected,
      rowCount,
      interactiveHeaders: false
    });
    dialog.body.append(
      h('p', { class: 'wb-plan-note' }, `${fixture.db} / ${fixture.table} · ${selected.length} 个字段 · ${rowCount} 行只读样本`),
      h('div', { class: 'wb-preview-modal-wrap' }, clonedTable)
    );
  }

  function openResetConfirmDialog() {
    const dialog = modal('恢复默认预览设置？', {
      dismiss: 'footer',
      equalActions: true,
      returnFocus: () => resetPreviewBtn,
      onClose: () => {
        activeModalHandle = null;
      }
    });
    activeModalHandle = dialog;
    dialog.body.append(
      h('p', { class: 'wb-plan-note' }, `将恢复显示全部 ${fixture.columns.length} 个订单字段，并将预览行数重置为 ${fixture.defaultPreviewCount} 行。`)
    );
    dialog.actions.append(
      button('取消', () => dialog.close(), { class: 'wb-action is-secondary' }),
      button('恢复默认', () => {
        for (const cb of columnCheckboxes) {
          cb.checked = true;
        }
        previewCountInput.value = String(fixture.defaultPreviewCount);
        selectAllController.sync();
        renderSamples();
        liveNotice.textContent = '已恢复默认字段与 10 行订单预览设置。';
        dialog.close();
      }, { primary: true, class: 'wb-action is-primary' })
    );
  }

  function openPlanDialog() {
    const dialog = modal('确认生成数据', {
      dismiss: 'footer',
      equalActions: true,
      returnFocus: () => viewPlanButton,
      onClose: () => {
        activeModalHandle = null;
      }
    });
    activeModalHandle = dialog;
    dialog.body.append(
      h('p', { class: 'wb-plan-note' }, '将向 ', h('strong', {}, fixture.db), ' 追加数据。'),
      h('dl', { class: 'plan-facts' },
        h('div', {}, h('dt', {}, '目标表'), h('dd', {}, fixture.table)),
        h('div', {}, h('dt', {}, '计划新增'), h('dd', {}, `${fixture.count} 行`)),
        h('div', {}, h('dt', {}, '写入方式'), h('dd', {}, '追加'))),
      h('p', { class: 'wb-plan-note' }, '保留已有记录。若中途失败，已经提交的批次保留，可在运行记录核对数量。'),
      h('p', { class: 'wb-demo-notice' }, icon('shield'), '本地只读订单样例 · 模拟确认实际写入 0 行')
    );
    dialog.actions.append(
      button('返回调整', () => dialog.close(), { class: 'wb-action is-secondary' }),
      button('写入数据库', () => {
        simulatedConfirmCount += 1;
        liveNotice.textContent = '模拟确认完成，本地样例实际写入 0 行。';
        dialog.close();
        if (displayedRoute === 'runs') {
          renderSecondaryRoute('runs');
        }
      }, { primary: true, class: 'wb-action is-primary' })
    );
  }

  // ── Navigation Pill Indicator & Secondary Views ──────────────────────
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

  function updateSettingsViewThemeCopy() {
    const statusEl = routePreviewSection.querySelector('[data-appearance-status]');
    const choiceBtn = routePreviewSection.querySelector('[data-appearance-choice]');
    const systemBtn = routePreviewSection.querySelector('[data-action="theme-system"]');
    if (!statusEl || !choiceBtn || !systemBtn) {
      return;
    }
    const { preference, resolved } = readThemeState();
    const colorText = resolved === 'dark' ? '深色' : '浅色';
    const isAuto = preference === 'system';
    choiceBtn.textContent = resolved === 'dark' ? '切换到浅色' : '切换到深色';
    systemBtn.setAttribute('aria-pressed', String(isAuto));
    statusEl.textContent = isAuto ? `跟随系统（${colorText}）` : `当前外观：${colorText}`;
  }

  function renderSecondaryRoute(routeId) {
    const meta = ROUTES.find(item => item.id === routeId);
    const heading = h('h1', { tabindex: '-1' }, meta ? meta.label : '工作台');
    if (routeId === 'configs') {
      const selected = selectedFieldNames();
      const valid = validRowCount(previewCountInput, fixture.rows.length);
      const count = valid ? previewCountInput.valueAsNumber : 0;
      routePreviewSection.replaceChildren(
        heading,
        h('h2', {}, '当前订单预览配置'),
        h('dl', { class: 'plan-facts' },
          h('div', {}, h('dt', {}, '连接'), h('dd', {}, fixture.db)),
          h('div', {}, h('dt', {}, '目标表'), h('dd', {}, fixture.table)),
          h('div', {}, h('dt', {}, '计划生成'), h('dd', {}, `${fixture.count} 行`)),
          h('div', {}, h('dt', {}, '已选字段 / 预览'), h('dd', {}, `${selected.length} 列 · ${count} 行`))),
        h('a', { class: 'wb-action is-quiet', href: '#/workbench' }, '回到工作台')
      );
      return;
    }
    if (routeId === 'runs') {
      const statusCopy = simulatedConfirmCount > 0
        ? `已执行 ${simulatedConfirmCount} 次模拟写入确认（只读订单样例，实际写入 0 行）。`
        : '当前订单工作台使用 retail.db 只读样例预览，尚未向数据库写入数据。';
      routePreviewSection.replaceChildren(
        heading,
        h('h2', {}, '本次会话记录'),
        h('p', {}, statusCopy),
        h('a', { class: 'wb-action is-quiet', href: '#/workbench' }, '查看订单预览')
      );
      return;
    }
    const toggleBtn = button('', () => selectThemePreference(readThemeState().resolved === 'dark' ? 'light' : 'dark'), {
      class: 'wb-action is-secondary',
      'data-appearance-choice': ''
    });
    const sysBtn = button('跟随系统', () => selectThemePreference('system'), {
      class: 'wb-action is-secondary',
      'data-action': 'theme-system'
    });
    routePreviewSection.replaceChildren(
      heading,
      h('h2', {}, '外观'),
      h('p', { 'data-appearance-status': '', role: 'status' }),
      h('div', { class: 'wb-route-actions' }, toggleBtn, sysBtn),
      h('h2', {}, '共享组件与正式入口'),
      h('div', { class: 'wb-route-actions' },
        h('a', { class: 'wb-action is-secondary', href: '/static/design-system.html' }, '打开组件交互样板'),
        h('a', { class: 'wb-action is-quiet', href: '/#/workbench' }, '打开既有正式工作台'))
    );
    updateSettingsViewThemeCopy();
  }

  function applyRoute(animate = false) {
    const next = resolveRouteFromHash();
    const isWorkbench = next === 'workbench';
    for (const link of navLinks) {
      if (link.dataset.route === next) {
        link.setAttribute('aria-current', 'page');
      } else {
        link.removeAttribute('aria-current');
      }
    }
    workbenchLayout.hidden = !isWorkbench;
    routePreviewSection.hidden = isWorkbench;
    drawerToggleBtn.inert = !isWorkbench;
    drawerToggleBtn.classList.toggle('off-route', !isWorkbench);
    placeRouteIndicator(animate);
    if (!isWorkbench) {
      renderSecondaryRoute(next);
    } else {
      syncScrollRegions();
    }
  }

  function handleHashChange() {
    const next = resolveRouteFromHash();
    if (displayedRoute === next) {
      return;
    }
    closeConnectionPeek(false);
    closeConfigPop(false);
    if (displayedRoute === 'workbench') {
      savedWorkbenchScrollY = window.scrollY || 0;
      savedDrawerOpen = drawer.isOpen();
      if (savedDrawerOpen) {
        setDrawerOpen(false, null, false);
      }
    }
    displayedRoute = next;
    applyRoute(true);
    window.scrollTo?.(0, next === 'workbench' ? savedWorkbenchScrollY : 0);
    if (next === 'workbench' && savedDrawerOpen) {
      setDrawerOpen(true, drawerToggleBtn, false, false);
    } else {
      mainNav.querySelector('[aria-current="page"]')?.focus?.({ preventScroll: true });
    }
  }

  // ── Shared #55 Select-All & Exclusive 3-Layer Scroll Controllers ─────
  const selectAllController = createSelectAllController({
    checkbox: selectAllMaster,
    getItems: () => columnCheckboxes,
    onChange: () => {
      renderSamples();
    }
  });
  disposables.push(selectAllController);

  for (const cb of columnCheckboxes) {
    const onColChange = () => {
      selectAllController.sync();
      renderSamples();
    };
    cb.addEventListener('change', onColChange);
    disposables.push({ destroy: () => cb.removeEventListener('change', onColChange) });
  }

  const exclusiveScroll = createExclusiveScrollTracker([
    { name: 'page', target: window, element: document.documentElement },
    { name: 'orders', target: ordersViewport },
    { name: 'json', target: responseCard.pre }
  ], { root, idleMs: 700 });
  disposables.push(exclusiveScroll);

  disposables.push(trackPressState());

  // ── Event Bindings & Lifecycle Cleanup ───────────────────────────────
  const onFieldsToggleClick = () => {
    fieldsExpanded = !fieldsExpanded;
    syncFieldsExpanded();
  };
  fieldsToggleBtn.addEventListener('click', onFieldsToggleClick);

  const onBarKeydown = event => {
    if (event.key === 'Escape' && fieldsExpanded) {
      event.preventDefault();
      fieldsExpanded = false;
      syncFieldsExpanded();
      fieldsToggleBtn.focus({ preventScroll: true });
    }
  };
  ordersBar.addEventListener('keydown', onBarKeydown);

  const onCountInput = () => renderSamples();
  previewCountInput.addEventListener('input', onCountInput);

  const onDrawerToggleClick = () => setDrawerOpen(!drawer.isOpen(), drawerToggleBtn);
  drawerToggleBtn.addEventListener('click', onDrawerToggleClick);

  const onConnCloseClick = () => closeConnectionPeek(true);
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
  const onConfigPopFocusOut = event => {
    if (event.relatedTarget && !configPop.contains(event.relatedTarget)) {
      configPop.open = false;
    }
  };
  const onConfigPopSummaryClick = () => {
    if (!configPop.open && drawer.isOpen()) {
      setDrawerOpen(false, null, false);
    }
  };
  const onConfigPopToggle = () => {
    if (configPop.open && drawer.isOpen()) {
      setDrawerOpen(false, null, false);
    }
  };
  connectionPeek.addEventListener('focusout', onConnectionFocusOut);
  configPop.addEventListener('focusout', onConfigPopFocusOut);
  configSummarySummary.addEventListener('click', onConfigPopSummaryClick);
  configPop.addEventListener('toggle', onConfigPopToggle);

  const onDocPointerDown = event => {
    if (!event.target.closest('.connection-peek')) {
      closeConnectionPeek(false);
    }
    if (!event.target.closest('.config-pop')) {
      closeConfigPop(false);
    }
    if (drawer.isOpen() &&
        !fieldDrawer.contains(event.target) &&
        !event.target.closest('[data-action="drawer"]') &&
        !event.target.closest('button, input, summary, a, [tabindex]')) {
      setDrawerOpen(false, null, true);
    }
  };
  const onDocKeydown = event => {
    if (event.key !== 'Escape' || event.defaultPrevented || activeModalHandle) {
      return;
    }
    if (closeConnectionPeek(true)) {
      event.preventDefault();
      return;
    }
    if (closeConfigPop(true)) {
      event.preventDefault();
      return;
    }
    if (drawer.stopDrag()) {
      return;
    }
    if (drawer.isOpen()) {
      event.preventDefault();
      setDrawerOpen(false);
    }
  };
  document.addEventListener('pointerdown', onDocPointerDown);
  document.addEventListener('keydown', onDocKeydown);

  const onThemeChanged = () => syncThemeUI();
  window.addEventListener('sqlseed:theme-changed', onThemeChanged);
  window.addEventListener('hashchange', handleHashChange);

  let resizeObserver = null;
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => {
      placeRouteIndicator(false);
      syncScrollRegions();
    });
    for (const node of [root, ordersViewport, ordersBar, responseCard.pre, tableHost]) {
      resizeObserver.observe(node);
    }
  }

  // Initialize state cleanly.
  updateDrawerContent(activeField);
  drawer.selectTab('rules');
  syncThemeUI();
  renderSamples();
  syncFieldsExpanded();
  drawer.size();
  applyRoute(false);

  if (displayedRoute === 'workbench' && query.get('drawer') === 'open') {
    setDrawerOpen(true, drawerToggleBtn, false, false);
  }

  const positionOrdersView = () => {
    if (displayedRoute !== 'workbench' || query.get('position') !== 'orders') {
      return;
    }
    const firstRow = tableHost.querySelector('tbody tr');
    if (!firstRow) {
      return;
    }
    const barRect = glassNav.getBoundingClientRect();
    const rowRect = firstRow.getBoundingClientRect();
    window.scrollTo?.(0, (window.scrollY || 0) + rowRect.top + rowRect.height / 2 - barRect.bottom + 8);
  };
  document.fonts?.ready?.then(() => {
    placeRouteIndicator(false);
    syncScrollRegions();
    positionOrdersView();
  });

  function destroy() {
    activeModalHandle?.close?.();
    resizeObserver?.disconnect();
    window.removeEventListener('sqlseed:theme-changed', onThemeChanged);
    window.removeEventListener('hashchange', handleHashChange);
    document.removeEventListener('pointerdown', onDocPointerDown);
    document.removeEventListener('keydown', onDocKeydown);
    connectionPeek.removeEventListener('focusout', onConnectionFocusOut);
    configPop.removeEventListener('focusout', onConfigPopFocusOut);
    configSummarySummary.removeEventListener('click', onConfigPopSummaryClick);
    configPop.removeEventListener('toggle', onConfigPopToggle);
    fieldsToggleBtn.removeEventListener('click', onFieldsToggleClick);
    ordersBar.removeEventListener('keydown', onBarKeydown);
    previewCountInput.removeEventListener('input', onCountInput);
    drawerToggleBtn.removeEventListener('click', onDrawerToggleClick);
    connCloseBtn.removeEventListener('click', onConnCloseClick);
    themeToggleBtn.removeEventListener('click', onThemeToggleClick);
    for (const item of disposables) {
      item?.destroy?.();
    }
  }

  return {
    destroy,
    renderSamples,
    setDrawerOpen,
    updateOverlap: () => stickyOverlap.update(),
    syncScrollRegions
  };
}

if (typeof document !== 'undefined' && document.getElementById('order-workbench') && document.getElementById('app')) {
  const controller = mountOrderWorkbench();
  window.addEventListener('pagehide', event => {
    if (!event.persisted) {
      controller.destroy();
    }
  });
}
