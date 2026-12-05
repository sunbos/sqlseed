const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {execFileSync} = require('node:child_process');
const {Element, createDom, loadFrontend, loadI18n} = require('./frontend_helpers.cjs');

const staticRoot = path.join(__dirname, '../src/sqlseed_web/static');

function domWithFocus({dark = false, reducedMotion = false} = {}) {
  const document = createDom();
  const window = new Element('window');
  const media = new Element('media');
  media.matches = reducedMotion;
  window.matchMedia = query => query === '(prefers-reduced-motion: reduce)' ? media : {
    matches: dark,
    addEventListener() {},
    removeEventListener() {}
  };
  const create = document.createElement.bind(document);
  document.createElement = tag => {
    const el = create(tag);
    el.focus = options => {
      document.activeElement = el;
      el.focusOptions = options;
    };
    if (tag === 'details') {
      Object.defineProperty(el, 'open', {
        get: () => el.getAttribute('open') !== null,
        set: value => value ? el.setAttribute('open', '') : el.removeAttribute('open')
      });
    }
    return el;
  };
  document.createElementNS = (_, tag) => document.createElement(tag);
  return {document, window, media};
}

function fakeTimers() {
  let nextId = 0;
  const active = new Map();
  return {
    active,
    setTimeout(callback, delay) {
      const id = ++nextId;
      active.set(id, {callback, delay});
      return id;
    },
    clearTimeout(id) {
      active.delete(id);
    },
    runAll() {
      for (const [id, entry] of [...active.entries()]) {
        active.delete(id);
        entry.callback();
      }
    }
  };
}

test('all component modules and ui.js re-exports link via native ESM with expected exports', () => {
  const output = execFileSync(process.execPath, ['--experimental-vm-modules', '--input-type=module', '--eval', `
    import fs from 'node:fs';
    import path from 'node:path';
    import vm from 'node:vm';
    const root = process.argv[1];
    const context = vm.createContext({console, document: {}, window: {}, URL, Blob, setTimeout, clearTimeout});
    const modules = new Map();
    function load(file) {
      if (!modules.has(file)) {
        modules.set(file, new vm.SourceTextModule(fs.readFileSync(file, 'utf8'), {context, identifier: file}));
      }
      return modules.get(file);
    }
    const ui = load(path.join(root, 'js/workbench/ui.js'));
    await ui.link((specifier, parent) => load(path.resolve(path.dirname(parent.identifier), specifier)));
    const expected = [
      'icon', 'brandMark', 'button', 'createActionGroup', 'pairedActions', 'modal', 'trackPressState',
      'guardNumberWheel', 'createNumberControl', 'createSelectAllController',
      'createDisclosureCard', 'renderHighlightedCode', 'createCodeEditor', 'createSearchControl',
      'trackScrollActivity', 'createExclusiveScrollTracker',
      'trackStickyOverlap', 'createGlassDrawer', 'download', 'valueText'
    ];
    const exported = Object.keys(ui.namespace);
    console.log(JSON.stringify({exported, expected}));
  `, '--', staticRoot], {encoding: 'utf8', stdio: 'pipe'});
  const {exported, expected} = JSON.parse(output);
  for (const name of expected) {
    assert.ok(exported.includes(name), `Missing export ${name} on workbench/ui.js`);
  }
});

test('button supports danger and text variants while plain stays semantic-only', () => {
  const {document} = domWithFocus();
  const ui = loadFrontend('workbench/ui.js', {document});

  const danger = ui.button('删除', () => {}, {danger: true, small: true, class: 'extra'});
  assert.ok(danger.classList.contains('btn'));
  assert.ok(danger.classList.contains('wb-button'));
  assert.ok(danger.classList.contains('danger'));
  assert.ok(danger.classList.contains('wb-danger'));
  assert.ok(danger.classList.contains('small'));
  assert.ok(danger.classList.contains('extra'));
  assert.equal(danger.getAttribute('danger'), null);

  const text = ui.button('跳过', () => {}, {text: true});
  assert.ok(text.classList.contains('btn'));
  assert.ok(text.classList.contains('text'));
  assert.ok(text.classList.contains('wb-text'));
  assert.equal(text.getAttribute('text'), null);

  const plain = ui.button('纯文本', () => {}, {plain: true, danger: true, primary: true, small: true, class: 'custom'});
  assert.deepEqual(plain.className.split(/\s+/).sort(), ['custom', 'wb-button']);
});

test('modal equalActions and pairedActions apply wb-actions-equal and single-exit rules', () => {
  const {document} = domWithFocus();
  const ui = loadFrontend('workbench/ui.js', {document});
  const trigger = ui.h('button', {}, '打开');
  document.body.append(trigger);
  trigger.focus();

  const dialog = ui.modal('确认删除', {dismiss: 'footer', equalActions: true});
  assert.equal(dialog.header.querySelector('button'), null);
  assert.ok(dialog.actions.classList.contains('wb-modal-actions'));
  assert.ok(dialog.actions.classList.contains('wb-actions-equal'));
  assert.equal(document.activeElement, dialog.header.querySelector('h2'));

  const pair = ui.pairedActions(
    {label: '取消', action: dialog.close},
    {label: '删除', action: () => {}, danger: true},
    {label: '操作组'}
  );
  assert.ok(pair.classList.contains('wb-actions'));
  assert.ok(pair.classList.contains('wb-actions-equal'));
  assert.equal(pair.getAttribute('aria-label'), '操作组');
  assert.equal(pair.querySelectorAll('button').length, 2);
  assert.ok(pair.querySelectorAll('button')[1].classList.contains('danger'));

  dialog.close();
  assert.equal(document.activeElement, trigger);
});

test('createNumberControl steps valid values, preserves invalid drafts, guards focused wheel, and toggles disabled', async () => {
  const {document} = domWithFocus();
  const inputs = [];
  const steps = [];
  const changes = [];
  const nc = loadFrontend('components/number-control.js', {document});
  const ctrl = nc.createNumberControl({
    value: '10',
    min: 1,
    max: 12,
    step: 1,
    ariaLabel: '生成行数',
    increaseLabel: '增加 1',
    decreaseLabel: '减少 1',
    onInput: e => inputs.push(e.target.value),
    onStep: val => steps.push(val),
    onChange: e => changes.push(e.target.value)
  });
  document.body.append(ctrl.el);

  assert.ok(ctrl.el.classList.contains('wb-number-control'));
  assert.equal(ctrl.input.type, 'number');
  assert.equal(ctrl.input.getAttribute('aria-label'), '生成行数');
  assert.equal(ctrl.increment.getAttribute('aria-label'), '增加 1');
  assert.equal(ctrl.decrement.getAttribute('aria-label'), '减少 1');

  await ctrl.increment.click();
  assert.equal(ctrl.input.value, '11');
  await ctrl.increment.click();
  assert.equal(ctrl.input.value, '12');
  // At max boundary: further increment does not fire onChange/onStep.
  await ctrl.increment.click();
  assert.deepEqual(steps, [11, 12]);
  assert.deepEqual(inputs, ['11', '12']);
  assert.deepEqual(changes, ['11', '12']);

  // Preserve raw invalid drafts and focus input instead of overwriting.
  for (const invalid of ['', '0', '-2', '1.5', '1e3', '9007199254740992']) {
    ctrl.input.value = invalid;
    document.activeElement = document.body;
    await ctrl.increment.click();
    assert.equal(ctrl.input.value, invalid);
    assert.equal(document.activeElement, ctrl.input);
    await ctrl.decrement.click();
    assert.equal(ctrl.input.value, invalid);
    assert.equal(document.activeElement, ctrl.input);
  }
  assert.deepEqual(steps, [11, 12]);

  // Focused wheel calls preventDefault(); unfocused wheel leaves page scroll untouched.
  let unfocusedPrevented = false;
  document.activeElement = document.body;
  await ctrl.input.dispatchEvent({type: 'wheel', deltaY: -100, preventDefault: () => { unfocusedPrevented = true; }});
  assert.equal(unfocusedPrevented, false);

  let focusedPrevented = false;
  ctrl.input.focus();
  await ctrl.input.dispatchEvent({type: 'wheel', deltaY: -100, preventDefault: () => { focusedPrevented = true; }});
  assert.equal(focusedPrevented, true);

  // Disabled disables input and both step buttons.
  ctrl.setDisabled(true);
  assert.equal(ctrl.input.disabled, true);
  assert.equal(ctrl.increment.disabled, true);
  assert.equal(ctrl.decrement.disabled, true);
  ctrl.setValue('5');
  await ctrl.increment.click();
  assert.equal(ctrl.getValue(), '5');

  ctrl.setDisabled(false);
  assert.equal(ctrl.input.disabled, false);
  assert.equal(ctrl.increment.disabled, false);

  ctrl.destroy();
  assert.equal(ctrl.input.listeners.get('wheel')?.size ?? 0, 0);
  assert.equal(ctrl.input.listeners.get('input')?.size ?? 0, 0);
});

test('createNumberControl supports decimal stepping without floating drift and respects badInput', async () => {
  const {document} = domWithFocus();
  const nc = loadFrontend('components/number-control.js', {document});
  const ctrl = nc.createNumberControl({value: '0.5', min: 0, max: 2, step: 0.5, integer: false});
  document.body.append(ctrl.el);
  await ctrl.increment.click();
  assert.equal(ctrl.getValue(), '1');
  await ctrl.decrement.click();
  assert.equal(ctrl.getValue(), '0.5');

  ctrl.input.validity = {badInput: true};
  ctrl.input.value = '';
  await ctrl.increment.click();
  assert.equal(ctrl.getValue(), '');
  assert.equal(document.activeElement, ctrl.input);
  ctrl.destroy();
});

test('createSelectAllController handles tri-state transitions, indeterminate-to-all click, count sync, and destroy', async () => {
  const {document} = domWithFocus();
  const sa = loadFrontend('components/select-all.js', {document});
  const master = document.createElement('input');
  master.setAttribute('type', 'checkbox');
  const countEl = document.createElement('span');
  const labelEl = document.createElement('span');
  const items = [{id: 'a', visible: true}, {id: 'b', visible: true}, {id: 'c', visible: false}];
  const picked = new Set(['a']);
  const events = [];

  const ctrl = sa.createSelectAllController({
    checkbox: master,
    countEl,
    labelEl,
    getItems: () => items.filter(item => item.visible),
    isSelected: item => picked.has(item.id),
    setSelected: (visible, on) => {
      for (const item of visible) {
        if (on) picked.add(item.id);
        else picked.delete(item.id);
      }
    },
    formatCount: ({selectedCount, totalCount}) => `${selectedCount}/${totalCount}`,
    formatLabel: ({state}) => `state:${state}`,
    onChange: detail => events.push(detail)
  });

  assert.equal(master.checked, false);
  assert.equal(master.indeterminate, true);
  assert.equal(countEl.textContent, '1/2');
  assert.equal(labelEl.textContent, 'state:some');

  // Even if browser clears indeterminate before change, clicking indeterminate selects all visible.
  master.indeterminate = false;
  master.checked = true;
  await master.dispatchEvent('change');
  assert.deepEqual([...picked], ['a', 'b']);
  assert.equal(master.checked, true);
  assert.equal(master.indeterminate, false);
  assert.equal(countEl.textContent, '2/2');
  assert.equal(events.at(-1).action, 'select-all');

  // Clicking checked master clears visible items.
  master.checked = false;
  await master.dispatchEvent('change');
  assert.deepEqual([...picked], []);
  assert.equal(master.checked, false);
  assert.equal(master.indeterminate, false);
  assert.equal(countEl.textContent, '0/2');
  assert.equal(events.at(-1).action, 'clear');

  // Empty visible set disables checkbox.
  items.forEach(item => { item.visible = false; });
  ctrl.sync();
  assert.equal(master.disabled, true);
  assert.equal(master.checked, false);
  assert.equal(master.indeterminate, false);

  ctrl.destroy();
  assert.equal(master.listeners.get('change')?.size ?? 0, 0);
});

test('createSelectAllController works with DOM container delegation', async () => {
  const {document} = domWithFocus();
  const sa = loadFrontend('components/select-all.js', {document});
  const master = document.createElement('input');
  master.setAttribute('type', 'checkbox');
  const table = document.createElement('div');
  const rowA = document.createElement('input');
  rowA.setAttribute('type', 'checkbox');
  rowA.classList.add('row-check');
  const rowB = document.createElement('input');
  rowB.setAttribute('type', 'checkbox');
  rowB.classList.add('row-check');
  table.append(rowA, rowB);

  const ctrl = sa.createSelectAllController({
    checkbox: master,
    container: table,
    rowSelector: '.row-check'
  });

  rowA.checked = true;
  await table.dispatchEvent({type: 'change', target: rowA});
  assert.equal(master.indeterminate, true);
  assert.equal(master.checked, false);

  // Indeterminate -> all even if checked stays false in synthetic dispatch
  await master.dispatchEvent('change');
  assert.equal(rowA.checked, true);
  assert.equal(rowB.checked, true);
  assert.equal(master.checked, true);
  assert.equal(master.indeterminate, false);

  ctrl.destroy();
  assert.equal(table.listeners.get('change')?.size ?? 0, 0);
});

test('createDisclosureCard renders .wb-disclosure-card, focusable pre, scroll tracking, and live i18n', async () => {
  const {document, window} = domWithFocus();
  const timers = fakeTimers();
  const i18n = loadI18n({document, window});
  const dc = loadFrontend('components/disclosure-card.js', {document, window, ...timers});

  const card = dc.createDisclosureCard({
    title: i18n.tr('runs.snapshot'),
    description: i18n.tr('runs.snapshotHint'),
    code: {tables: ['users']},
    codeLabel: i18n.joinText([i18n.tr('runs.snapshot'), ' JSON']),
    class: 'custom-card'
  });
  document.body.append(card.el);

  assert.equal(card.el.tagName, 'DETAILS');
  assert.ok(card.el.classList.contains('wb-disclosure-card'));
  assert.ok(card.el.classList.contains('custom-card'));
  assert.equal(card.pre.getAttribute('tabindex'), '0');
  assert.match(card.pre.getAttribute('aria-label'), /本次配置快照 JSON/);
  assert.match(card.pre.textContent, /"users"/);

  i18n.setLanguage('en');
  assert.match(card.pre.getAttribute('aria-label'), /Configuration snapshot JSON/);
  assert.equal(card.summary.textContent, 'Configuration snapshot');

  await card.pre.dispatchEvent('scroll');
  assert.equal(card.pre.getAttribute('data-scrolling'), 'true');
  assert.equal([...timers.active.values()][0].delay, 650);
  timers.runAll();
  assert.equal(card.pre.getAttribute('data-scrolling'), null);

  card.destroy();
  assert.equal(card.pre.listeners.get('scroll')?.size ?? 0, 0);
});

test('trackScrollActivity throttles data-scrolling, clears after 650ms idle, respects reduced-motion, and cleans up', async () => {
  const {document, window, media} = domWithFocus({reducedMotion: false});
  const timers = fakeTimers();
  const sa = loadFrontend('components/scroll-activity.js', {document, window, ...timers});
  const scroller = document.createElement('div');
  document.body.append(scroller);

  const tracker = sa.trackScrollActivity(scroller);
  assert.equal(timers.active.size, 0);

  await scroller.dispatchEvent('scroll');
  assert.equal(scroller.getAttribute('data-scrolling'), 'true');
  assert.equal(tracker.isScrolling(), true);
  assert.equal(timers.active.size, 1);

  const firstId = [...timers.active.keys()][0];
  await scroller.dispatchEvent('scroll');
  assert.equal(timers.active.has(firstId), false);
  assert.equal(timers.active.size, 1);

  timers.runAll();
  assert.equal(scroller.getAttribute('data-scrolling'), null);
  assert.equal(tracker.isScrolling(), false);

  // Switching to prefers-reduced-motion clears active scrolling immediately and suppresses new marks.
  await scroller.dispatchEvent('scroll');
  assert.equal(scroller.getAttribute('data-scrolling'), 'true');
  media.matches = true;
  await media.dispatchEvent('change');
  assert.equal(scroller.getAttribute('data-scrolling'), null);
  assert.equal(timers.active.size, 0);

  await scroller.dispatchEvent('scroll');
  assert.equal(scroller.getAttribute('data-scrolling'), null);

  tracker.destroy();
  assert.equal(scroller.listeners.get('scroll')?.size ?? 0, 0);
  assert.equal(media.listeners.get('change')?.size ?? 0, 0);
});

test('createExclusiveScrollTracker emphasizes only the active layer and clears after 700ms idle', async () => {
  const {document, window, media} = domWithFocus({reducedMotion: false});
  const timers = fakeTimers();
  const sa = loadFrontend('components/scroll-activity.js', {document, window, ...timers});
  const root = document.createElement('div');
  const orders = document.createElement('section');
  const json = document.createElement('pre');
  document.body.append(root, orders, json);

  const exclusive = sa.createExclusiveScrollTracker([
    {name: 'page', target: window, element: document.documentElement},
    {name: 'orders', target: orders},
    {name: 'json', target: json}
  ], {root, idleMs: 700});

  await orders.dispatchEvent('scroll');
  assert.equal(root.getAttribute('data-scroll-active'), 'orders');
  assert.equal(orders.getAttribute('data-scrolling'), 'true');
  assert.equal(json.getAttribute('data-scrolling'), null);
  assert.equal(document.documentElement.getAttribute('data-scrolling'), null);
  assert.equal([...timers.active.values()][0].delay, 700);

  await json.dispatchEvent('scroll');
  assert.equal(root.getAttribute('data-scroll-active'), 'json');
  assert.equal(json.getAttribute('data-scrolling'), 'true');
  assert.equal(orders.getAttribute('data-scrolling'), null);

  timers.runAll();
  assert.equal(root.getAttribute('data-scroll-active'), null);
  assert.equal(json.getAttribute('data-scrolling'), null);

  await window.dispatchEvent('scroll');
  assert.equal(root.getAttribute('data-scroll-active'), 'page');
  assert.equal(document.documentElement.getAttribute('data-scrolling'), 'true');
  media.matches = true;
  await media.dispatchEvent('change');
  assert.equal(root.getAttribute('data-scroll-active'), null);
  assert.equal(document.documentElement.getAttribute('data-scrolling'), null);

  exclusive.destroy();
  assert.equal(orders.listeners.get('scroll')?.size ?? 0, 0);
  assert.equal(json.listeners.get('scroll')?.size ?? 0, 0);
});

test('workbench scroll feedback follows the live rule list and JSON editor exclusively', async () => {
  const {harness} = require('./workbench_harness.cjs');
  const timers = fakeTimers();
  const ui = harness({timers});
  await ui.mount();
  const table = ui.root().querySelector('.wb-rules-scroll');
  assert.ok(table.querySelector('.wb-sticky-bar'));
  await ui.openRule('metadata');
  const code = ui.field('schema');
  const scroll = target => ui.document.dispatchEvent({type:'scroll', target});
  await scroll(ui.document);
  assert.equal(ui.document.body.getAttribute('data-scroll-active'), 'page');
  assert.equal(ui.document.documentElement.getAttribute('data-scrolling'), 'true');
  await scroll(table);
  assert.equal(ui.document.body.getAttribute('data-scroll-active'), 'orders');
  assert.equal(table.getAttribute('data-scrolling'), 'true');
  assert.equal(ui.document.documentElement.getAttribute('data-scrolling'), null);
  await scroll(code);
  assert.equal(ui.document.body.getAttribute('data-scroll-active'), 'json');
  assert.equal(code.getAttribute('data-scrolling'), 'true');
  assert.equal(table.getAttribute('data-scrolling'), null);
  timers.runAll();
  assert.equal(code.getAttribute('data-scrolling'), null);
  assert.equal(ui.document.body.getAttribute('data-scroll-active'), null);
  await scroll(code);
  ui.leave();
  assert.equal(code.getAttribute('data-scrolling'), null);
  assert.equal(ui.document.listeners.get('scroll').size, 0);
});

test('editor and generation-defaults-control guard focused wheel events and badInput without mutating drafts', async () => {
  const {document, window} = domWithFocus();
  const labels = loadFrontend('labels.js', {document, window});
  const dropdown = loadFrontend('dropdown.js', {document, window});
  const calendar = loadFrontend('workbench/date-picker.js', {document, window});
  const editorCtx = loadFrontend('workbench/editor.js', {
    document,
    window,
    createDatePicker: calendar.createDatePicker,
    createDropdown: dropdown.createDropdown,
    ...vm.runInContext('({genLabel, paramLabel, genGuide})', labels)
  });

  const editor = editorCtx.createRuleEditor({
    table: {name: 'items', columns: [{name: 'amount', type: 'REAL', nullable: true}], primary_key: [], unique_constraints: [], foreign_keys: []},
    column: {name: 'amount', type: 'REAL', nullable: true},
    rule: {generator: 'float', params: {min_value: 1, max_value: 9}, null_ratio: 0.1},
    baseline: {generator_name: 'float', params: {min_value: 1, max_value: 9}},
    catalog: {entries: [{id: 'float', output_type: 'number', params: [
      {name: 'min_value', type: 'number', default: 0, required: false},
      {name: 'max_value', type: 'number', default: 100, required: false}
    ]}]}
  });
  document.body.append(editor.el);

  const minInput = editor.el.querySelector('[data-field="min_value"]');
  const ratioInput = editor.el.querySelector('[data-field="null_ratio"]');
  assert.equal(minInput.getAttribute('step'), 'any');
  minInput.focus();
  let prevented = false;
  await minInput.dispatchEvent({type: 'wheel', deltaY: -120, preventDefault: () => { prevented = true; }});
  assert.equal(prevented, true);

  ratioInput.focus();
  prevented = false;
  await ratioInput.dispatchEvent({type: 'wheel', deltaY: -120, preventDefault: () => { prevented = true; }});
  assert.equal(prevented, true);

  editor.destroy();
  assert.equal(minInput.listeners.get('wheel')?.size ?? 0, 0);
  assert.equal(ratioInput.listeners.get('wheel')?.size ?? 0, 0);

  // generation-defaults-control wheel & badInput
  const ui = loadFrontend('workbench/ui.js', {document, window});
  const defaults = loadFrontend('generation-defaults.js', {document, window});
  const gdc = loadFrontend('generation-defaults-control.js', {
    document,
    window,
    AbortController,
    api: async url => url.includes('locales') ? {locales: [{code: 'zh_CN', label: '中文'}]} : {statuses: {base: {available: true}}},
    button: ui.button,
    createDropdown: dropdown.createDropdown,
    ...vm.runInContext('({GENERATION_DEFAULTS, readGenerationDefaults, saveGenerationDefaults, validateGenerationDefaults})', defaults)
  });
  const control = gdc.createGenerationDefaultsControl();
  document.body.append(control.el);
  await control.load();

  const countInput = control.el.querySelector('[aria-label="默认每表行数"]');
  const seedInput = control.el.querySelector('[aria-label="默认随机种子"]');
  seedInput.focus();
  let seedPrevented = false;
  await seedInput.dispatchEvent({type: 'wheel', deltaY: 100, preventDefault: () => { seedPrevented = true; }});
  assert.equal(seedPrevented, true);

  seedInput.validity = {badInput: true};
  seedInput.value = '';
  await seedInput.dispatchEvent('input');
  assert.equal(seedInput.getAttribute('aria-invalid'), 'true');
  const saveButton = control.el.querySelector('.settings-actions').querySelector('button');
  assert.equal(saveButton.textContent, '保存偏好');
  assert.equal(saveButton.disabled, true);

  control.destroy();
  assert.equal(countInput.listeners.get('wheel')?.size ?? 0, 0);
  assert.equal(seedInput.listeners.get('wheel')?.size ?? 0, 0);
});

test('runs page uses shared disclosure card, focusable pre with localized aria-label, and scroll activity cleanup', async () => {
  const {document, window} = domWithFocus();
  const timers = fakeTimers();
  const runRecord = {
    id: 'run-1', name: 'Run 1', status: 'done', target_key: 't1', target_label: 'demo.db',
    revision: 1, schema_hash: 's1', rows_inserted: 5, row_counts_exact: true,
    tables: [{name: 'users', status: 'done', requested_count: 5, rows_inserted: 5, errors: []}],
    document: {provider: 'base', locale: 'en_US', tables: [{name: 'users', count: 5, columns: []}]}
  };
  const bindings = {
    document, window, location: {hash: '#/runs'}, URLSearchParams, URL, AbortController, ...timers,
    fetch: async url => ({
      ok: true,
      json: async () => url === '/api/workbench/runs' ? {runs: [runRecord]} : runRecord
    })
  };
  const ui = loadFrontend('workbench/ui.js', bindings);
  const recovery = loadFrontend('workbench/recovery.js', bindings);
  const tableData = loadFrontend('workbench/table-data.js', {...bindings, modal: ui.modal, button: ui.button, valueText: ui.valueText});
  const runs = loadFrontend('pages/runs.js', {
    ...bindings,
    button: ui.button,
    download: ui.download,
    valueText: ui.valueText,
    remainingRun: recovery.remainingRun,
    openTableData: tableData.openTableData
  });

  const root = runs.render();
  document.body.append(root);
  await runs.mount();

  const snapshot = root.querySelector('.run-snapshot');
  assert.ok(snapshot.classList.contains('wb-disclosure-card'));
  const pre = snapshot.querySelector('pre');
  assert.equal(pre.getAttribute('tabindex'), '0');
  assert.match(pre.getAttribute('aria-label'), /本次配置快照 JSON/);
  const tableScroll = root.querySelector('.run-table-scroll');
  assert.equal(tableScroll.getAttribute('tabindex'), '0');

  runs.setLanguage('en');
  assert.match(pre.getAttribute('aria-label'), /Configuration snapshot JSON/);

  await pre.dispatchEvent('scroll');
  assert.equal(pre.getAttribute('data-scrolling'), 'true');
  runs.unmount();
  assert.equal(pre.getAttribute('data-scrolling'), null);
  assert.equal(timers.active.size, 0);
});

test('configs page uses danger button variants, equalActions delete dialog, and shared selectAll controller', async () => {
  const {document, window} = domWithFocus();
  const records = [
    {id: 'A', name: 'Cfg A', revision: 1, target_key: 'k1', target_label: 'a.db', schema_hash: 'h1', updated_at: 1700000000, document: {tables: []}},
    {id: 'B', name: 'Cfg B', revision: 1, target_key: 'k1', target_label: 'b.db', schema_hash: 'h1', updated_at: 1700000000, document: {tables: []}}
  ];
  const bindings = {
    document, window, store: {connId: null, target: null, tables: []},
    CustomEvent: class {constructor(type, init = {}) {this.type = type; this.detail = init.detail;}},
    URL, location: {hash: '#/configs'},
    fetch: async () => ({ok: true, json: async () => records})
  };
  const ui = loadFrontend('workbench/ui.js', bindings);
  const api = loadFrontend('api.js', bindings);
  const configs = loadFrontend('pages/configs.js', {
    ...bindings,
    safeTargetLabel: api.safeTargetLabel,
    button: ui.button,
    modal: ui.modal,
    download: ui.download,
    icon: ui.icon
  });

  const root = configs.render();
  document.body.append(root);
  await configs.mount();

  const bulkDeleteBtn = root.querySelectorAll('button').find(b => b.textContent === '删除所选');
  assert.ok(bulkDeleteBtn.classList.contains('danger'));
  const cardDeleteBtn = root.querySelector('[data-config-id="A"]').querySelectorAll('button').find(b => b.textContent === '删除');
  assert.ok(cardDeleteBtn.classList.contains('danger'));

  const rowA = root.querySelector('[data-config-select="A"]');
  rowA.checked = true;
  await rowA.dispatchEvent('change');
  const master = root.querySelector('[aria-label="全选当前筛选结果"]');
  assert.equal(master.indeterminate, true);

  // Indeterminate click selects all visible records.
  master.indeterminate = false;
  master.checked = true;
  await master.dispatchEvent('change');
  assert.equal(master.checked, true);
  assert.equal(master.indeterminate, false);
  assert.equal(root.querySelector('[data-config-select="B"]').checked, true);

  // Second click clears all visible records.
  master.checked = false;
  await master.dispatchEvent('change');
  assert.equal(root.querySelector('[data-config-select="A"]').checked, false);
  assert.equal(root.querySelector('[data-config-select="B"]').checked, false);

  await cardDeleteBtn.click();
  const dialog = document.querySelector('[role="dialog"]');
  assert.ok(dialog.querySelector('.wb-modal-actions').classList.contains('wb-actions-equal'));
  assert.ok(dialog.querySelector('.config-delete-confirm').classList.contains('danger'));
  await dialog.querySelectorAll('button').find(b => b.textContent === '取消').click();

  configs.unmount();
  assert.equal(master.listeners.get('change')?.size ?? 0, 0);
});

test('workbench generationCountControl attaches wheel guard and cleans up on unmount', async () => {
  const {harness} = require('./workbench_harness.cjs');
  const ui = harness();
  await ui.mount();
  ui.modelState().toggleTable('users', true);
  vm.runInContext('drawBody()', ui.context);
  const input = ui.root().querySelector('input[aria-label="users 生成数量"]');
  assert.ok(input);
  input.focus();
  let prevented = false;
  await input.dispatchEvent({type: 'wheel', deltaY: -100, preventDefault: () => { prevented = true; }});
  assert.equal(prevented, true);
  assert.equal(input.listeners.get('wheel')?.size ?? 0, 1);
  ui.leave();
  assert.equal(input.listeners.get('wheel')?.size ?? 0, 0);
});

test('createGlassDrawer handles tabs, ArrowLeft resize, and focus restoration cleanly', async () => {
  const {document, window} = domWithFocus();
  const baseCreate = document.createElement.bind(document);
  document.createElement = tag => {
    const el = baseCreate(tag);
    el.clientWidth = 1080;
    el.clientHeight = 320;
    el.scrollHeight = 320;
    const styleStore = {};
    el.style = {
      setProperty: (k, v) => { styleStore[k] = String(v); },
      getPropertyValue: k => styleStore[k] ?? ''
    };
    el.getBoundingClientRect = () => ({
      width: Number.parseFloat(el.style.getPropertyValue('--panel-width') || '484'),
      top: 0,
      bottom: 320
    });
    el.toggleAttribute = (n, f) => (f ? el.setAttribute(n, '') : el.removeAttribute(n));
    Object.defineProperty(el, 'inert', {
      get: () => el.getAttribute('inert') !== null,
      set: v => (v ? el.setAttribute('inert', '') : el.removeAttribute('inert'))
    });
    Object.defineProperty(el, 'hidden', {
      get: () => el.getAttribute('hidden') !== null,
      set: v => (v ? el.setAttribute('hidden', '') : el.removeAttribute('hidden'))
    });
    return el;
  };
  const ui = loadFrontend('workbench/ui.js', {document, window, innerWidth: 1440});
  const opener = ui.h('button', {}, 'open');
  document.body.append(opener);

  const infoNode = ui.h('p', {}, 'info body');
  const rulesNode = ui.h('p', {}, 'rules body');
  const drawer = ui.createGlassDrawer({
    id: 'test-drawer',
    initialTab: 'rules',
    tabs: [
      {id: 'info', label: '信息', content: infoNode},
      {id: 'rules', label: '规则', content: rulesNode}
    ]
  });
  document.body.append(drawer.el);
  assert.equal(drawer.isOpen(), false);
  drawer.open(opener);
  assert.equal(drawer.isOpen(), true);
  assert.equal(document.activeElement, drawer.closeBtn);

  drawer.selectTab('info');
  assert.equal(drawer.getActiveTab(), 'info');
  assert.equal(drawer.getPanel('info').hidden, false);
  assert.equal(drawer.getPanel('rules').hidden, true);

  const beforeWidth = Number.parseFloat(drawer.el.style.getPropertyValue('--panel-width'));
  await drawer.gripEl.dispatchEvent({type: 'keydown', key: 'ArrowLeft'});
  const afterWidth = Number.parseFloat(drawer.el.style.getPropertyValue('--panel-width'));
  assert.equal(afterWidth, beforeWidth + 24);

  drawer.close({restoreFocus: true});
  assert.equal(drawer.isOpen(), false);
  assert.equal(document.activeElement, opener);
  drawer.destroy();
});

test('trackStickyOverlap toggles data-overlap only when scrolled content crosses sticky bar', async () => {
  const {document, window} = domWithFocus();
  const baseCreate = document.createElement.bind(document);
  document.createElement = tag => {
    const el = baseCreate(tag);
    el.offsetHeight = 58;
    el.clientWidth = 760;
    el.scrollTop = 0;
    el.style = {setProperty: () => {}};
    el.toggleAttribute = (n, f) => (f ? el.setAttribute(n, '') : el.removeAttribute(n));
    return el;
  };
  const ui = loadFrontend('workbench/ui.js', {document, window});
  const bar = ui.h('div', {class: 'bar'});
  bar.getBoundingClientRect = () => ({top: 0, bottom: 60});
  const row = ui.h('tr', {});
  row.getBoundingClientRect = () => ({top: 100, bottom: 140});
  const viewport = ui.h('div', {}, bar, ui.h('table', {}, ui.h('tbody', {}, row)));

  const tracker = ui.trackStickyOverlap({viewport, bar});
  assert.equal(viewport.getAttribute('data-overlap'), null);

  viewport.scrollTop = 48;
  row.getBoundingClientRect = () => ({top: 40, bottom: 80});
  await viewport.dispatchEvent('scroll');
  assert.equal(viewport.getAttribute('data-overlap'), '');

  viewport.scrollTop = 0;
  row.getBoundingClientRect = () => ({top: 100, bottom: 140});
  await viewport.dispatchEvent('scroll');
  assert.equal(viewport.getAttribute('data-overlap'), null);
  tracker.destroy();
});

test('trackPressState clears data-wb-pressed when elementFromPoint returns null and cleans up listeners', async () => {
  const {document, window} = domWithFocus();
  const baseCreate = document.createElement.bind(document);
  document.createElement = tag => {
    const el = baseCreate(tag);
    el.toggleAttribute = (name, force) => {
      const on = force === undefined ? el.getAttribute(name) === null : Boolean(force);
      if (on) el.setAttribute(name, '');
      else el.removeAttribute(name);
      return on;
    };
    return el;
  };
  document.documentElement.toggleAttribute = (name, force) => {
    const on = force === undefined ? document.documentElement.getAttribute(name) === null : Boolean(force);
    if (on) document.documentElement.setAttribute(name, '');
    else document.documentElement.removeAttribute(name);
    return on;
  };

  let hitTarget = null;
  document.elementFromPoint = () => hitTarget;

  const actions = loadFrontend('components/actions.js', {document, window});
  const btn = document.createElement('button');
  const inner = document.createElement('span');
  const outside = document.createElement('div');
  btn.append(inner);
  document.body.append(btn, outside);

  const tracker = actions.trackPressState({document, window});

  // Touch pointerdown marks direct mode and sets data-wb-pressed on enclosing button.
  hitTarget = inner;
  await document.dispatchEvent({
    type: 'pointerdown',
    isPrimary: true,
    button: 0,
    pointerType: 'touch',
    pointerId: 7,
    target: inner
  });
  assert.equal(document.documentElement.getAttribute('data-wb-direct'), '');
  assert.equal(btn.getAttribute('data-wb-pressed'), '');

  // Pointer moves outside viewport -> elementFromPoint returns null: must not throw and must clear pressed state.
  hitTarget = null;
  await document.dispatchEvent({
    type: 'pointermove',
    pointerType: 'touch',
    pointerId: 7,
    clientX: -10,
    clientY: -10
  });
  assert.equal(btn.getAttribute('data-wb-pressed'), null);

  // Moving back over the control restores data-wb-pressed, then moving over sibling clears it.
  hitTarget = btn;
  await document.dispatchEvent({
    type: 'pointermove',
    pointerType: 'touch',
    pointerId: 7,
    clientX: 12,
    clientY: 12
  });
  assert.equal(btn.getAttribute('data-wb-pressed'), '');

  hitTarget = outside;
  await document.dispatchEvent({
    type: 'pointermove',
    pointerType: 'touch',
    pointerId: 7,
    clientX: 200,
    clientY: 200
  });
  assert.equal(btn.getAttribute('data-wb-pressed'), null);

  // Mouse pointermove clears direct-touch flag; pointerup clears contact.
  hitTarget = btn;
  await document.dispatchEvent({
    type: 'pointermove',
    pointerType: 'touch',
    pointerId: 7,
    clientX: 12,
    clientY: 12
  });
  assert.equal(btn.getAttribute('data-wb-pressed'), '');
  await document.dispatchEvent({type: 'pointermove', pointerType: 'mouse', pointerId: 1});
  assert.equal(document.documentElement.getAttribute('data-wb-direct'), null);
  await document.dispatchEvent({type: 'pointerup', pointerId: 7});
  assert.equal(btn.getAttribute('data-wb-pressed'), null);

  // Re-press then destroy clears state and detaches listeners.
  await document.dispatchEvent({
    type: 'pointerdown',
    isPrimary: true,
    button: 0,
    pointerType: 'pen',
    pointerId: 9,
    target: btn
  });
  assert.equal(btn.getAttribute('data-wb-pressed'), '');
  tracker.destroy();
  assert.equal(btn.getAttribute('data-wb-pressed'), null);
  assert.equal(document.documentElement.getAttribute('data-wb-direct'), null);
  for (const name of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'lostpointercapture']) {
    assert.equal(document.listeners.get(name)?.size ?? 0, 0);
  }
  for (const name of ['blur', 'pagehide']) {
    assert.equal(window.listeners.get(name)?.size ?? 0, 0);
  }
});

test('renderHighlightedCode and disclosure code header preserve raw pre textContent', async () => {
  const { document } = domWithFocus();
  const timers = fakeTimers();
  const copied = [];
  const navigator = {
    clipboard: { writeText: async text => { copied.push(text); } }
  };
  const codeMod = loadFrontend('components/code-editor.js', {
    document, navigator, setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout
  });
  const yamlSample = [
    '# schema config',
    'provider: faker',
    'seed: 42',
    'enabled: true',
    'tables:',
    '  - name: users'
  ].join('\n');
  const yamlTokens = codeMod.tokenizeCode(yamlSample, 'auto');
  assert.equal(yamlTokens.language, 'yaml');
  assert.equal(yamlTokens.lines[0][0].type, 'comment');
  assert.equal(yamlTokens.lines[1][0].type, 'key');
  assert.equal(yamlTokens.lines[2].at(-1).type, 'number');
  assert.equal(yamlTokens.lines[3].at(-1).type, 'bool');
  assert.equal(yamlTokens.lines[5].find(t => t.text === '- ')?.type, 'punct');

  const pre = document.createElement('pre');
  const detectedJson = codeMod.renderHighlightedCode(pre, '{\n  "count": 10,\n  "active": false\n}');
  assert.equal(detectedJson, 'json');
  assert.equal(pre.getAttribute('data-language'), 'json');
  assert.equal(pre.textContent, '{\n  "count": 10,\n  "active": false\n}');
  assert.ok(pre.querySelectorAll('.wb-tok-key').length >= 2);
  assert.ok(pre.querySelector('.wb-tok-number'));
  assert.ok(pre.querySelector('.wb-tok-bool'));

  const disclosureMod = loadFrontend('components/disclosure-card.js', {
    document, navigator, setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout
  });
  const card = disclosureMod.createDisclosureCard({
    title: '配置文件',
    content: yamlSample
  });
  assert.ok(card.el.querySelector('.wb-disclosure-code-head'));
  assert.equal(card.pre.textContent, yamlSample);
  assert.equal(card.pre.getAttribute('data-language'), 'yaml');
  const copyBtn = card.el.querySelector('.wb-code-tool');
  assert.ok(copyBtn);
  assert.equal(copyBtn.tagName, 'BUTTON');
  await copyBtn.click();
  assert.deepEqual(copied, [yamlSample]);
  timers.runAll();

  card.setContent('{"provider": "faker"}');
  assert.equal(card.pre.getAttribute('data-language'), 'json');
  assert.equal(card.pre.textContent, '{"provider": "faker"}');
  card.destroy();
});

test('large code keeps its complete source and restores highlighting after being shortened', () => {
  const { document } = domWithFocus();
  const codeModule = loadFrontend('components/code-editor.js', {document});
  const code = JSON.stringify({choices: Array.from({length: 70_000}, (_, index) => index)}, null, 2);
  const editor = codeModule.createCodeEditor({value: code, language: 'json'});
  const highlight = editor.el.querySelector('.wb-code-highlight');
  assert.equal(highlight.textContent, code);
  assert.equal(editor.getValue(), code);
  assert.equal(highlight.getAttribute('data-plain-code'), '');
  assert.equal(editor.el.querySelector('.wb-code-gutter').hidden, true);
  editor.setValue('{"choices": [1]}');
  assert.equal(highlight.getAttribute('data-plain-code'), null);
  assert.ok(highlight.querySelector('.wb-tok-key'));
  assert.equal(editor.el.querySelector('.wb-code-gutter').hidden, false);
  editor.destroy();
});

test('code tools only show copy feedback after clipboard writes succeed', async () => {
  const { document } = domWithFocus();
  const timers = fakeTimers();
  const navigator = {
    languages: ['en'],
    clipboard: {writeText: async () => { throw new Error('Clipboard denied'); }}
  };
  const bindings = {document, navigator, setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout};
  const codeEditor = loadFrontend('components/code-editor.js', bindings).createCodeEditor({value: '{}'});
  const disclosure = loadFrontend('components/disclosure-card.js', bindings)
    .createDisclosureCard({title: 'Snapshot', code: '{}'});
  for (const copy of [codeEditor.toolbar.querySelectorAll('button').at(-1), disclosure.el.querySelector('.wb-code-tool')]) {
    await copy.click();
    assert.equal(copy.textContent, 'Copy');
  }
  assert.equal(timers.active.size, 0);
  codeEditor.destroy();
  disclosure.destroy();
});

test('createCodeEditor supports Tab indent, Shift+Tab outdent, Enter auto-indent, format, copy, and destroy', async () => {
  const { document } = domWithFocus();
  const timers = fakeTimers();
  const copied = [];
  const navigator = {
    languages: ['zh-CN'],
    clipboard: { writeText: async text => { copied.push(text); } }
  };
  const codeMod = loadFrontend('components/code-editor.js', {
    document, navigator, setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout
  });
  const inputs = [];
  const editor = codeMod.createCodeEditor({
    value: 'tables:\n- name: users',
    language: 'yaml',
    ariaLabel: 'YAML 代码测试',
    onInput: val => inputs.push(val)
  });

  document.body.append(editor.el);
  assert.equal(editor.el.querySelector('.wb-code-lang').textContent, 'YAML');
  assert.equal(editor.el.querySelector('.wb-code-cursor').textContent, '行 1, 列 1');
  assert.equal(editor.el.querySelectorAll('.wb-code-gutter-num').length, 2);

  // Tab indents second line when caret is at start of line 2.
  editor.textarea.selectionStart = 8;
  editor.textarea.selectionEnd = 8;
  await editor.textarea.dispatchEvent({ type: 'keydown', key: 'Tab', shiftKey: false, preventDefault() {} });
  assert.equal(editor.getValue(), 'tables:\n  - name: users');

  // Enter at end of `tables:` (index 7) auto-indents with 2 spaces.
  editor.textarea.selectionStart = 7;
  editor.textarea.selectionEnd = 7;
  await editor.textarea.dispatchEvent({ type: 'keydown', key: 'Enter', preventDefault() {} });
  assert.equal(editor.getValue(), 'tables:\n  \n  - name: users');
  assert.equal(editor.el.querySelectorAll('.wb-code-gutter-num').length, 3);
  assert.equal(editor.el.querySelector('.wb-code-gutter-num.is-active').textContent, '2');

  // Shift+Tab outdents selected lines.
  editor.textarea.selectionStart = 0;
  editor.textarea.selectionEnd = editor.getValue().length;
  await editor.textarea.dispatchEvent({ type: 'keydown', key: 'Tab', shiftKey: true, preventDefault() {} });
  assert.equal(editor.getValue(), 'tables:\n\n- name: users');
  assert.ok(inputs.length >= 3);

  // Format converts leading tabs in YAML to two spaces and warns beforehand.
  editor.setValue('root:\n\tchild: 1');
  assert.equal(editor.el.querySelector('.wb-code-status').classList.contains('is-warning'), true);
  const [formatBtn, copyBtn] = editor.toolbar.querySelectorAll('button');
  await formatBtn.click();
  assert.equal(editor.getValue(), 'root:\n  child: 1');
  assert.equal(editor.el.querySelector('.wb-code-status').classList.contains('is-warning'), false);

  copyBtn.focus();
  await copyBtn.click();
  assert.deepEqual(copied, ['root:\n  child: 1']);
  assert.equal(copyBtn.textContent, '已复制');
  codeMod.setLanguage('en');
  assert.equal(copyBtn.textContent, 'Copied');
  assert.equal(document.activeElement, copyBtn);
  assert.match(editor.el.querySelector('.wb-code-cursor').textContent, /^Line 1, column 1$/);
  timers.runAll();
  assert.equal(copyBtn.textContent, 'Copy');

  editor.destroy();
  assert.equal(timers.active.size, 0);
  for (const ev of ['input', 'scroll', 'keydown', 'click', 'keyup', 'select']) {
    assert.equal(editor.textarea.listeners.get(ev)?.size ?? 0, 0);
  }
});

test('createSearchControl toggles clearButton, clears on click and Escape, restores focus, and cleans up', async () => {
  const { document } = domWithFocus();
  const ui = loadFrontend('workbench/ui.js', { document });
  const events = [];
  let clears = 0;
  const ctrl = ui.createSearchControl({
    placeholder: '筛选名称',
    ariaLabel: '筛选名称',
    clearLabel: '清空筛选',
    class: 'custom-search',
    onInput: v => events.push(['input', v]),
    onClear: () => { clears += 1; }
  });
  document.body.append(ctrl.el);

  assert.equal(ctrl.el.classList.contains('search'), true);
  assert.equal(ctrl.el.classList.contains('custom-search'), true);
  assert.equal(ctrl.el.classList.contains('is-filled'), false);
  assert.equal(ctrl.clearButton.hidden, true);
  assert.equal(ctrl.input.getAttribute('type'), 'search');
  assert.equal(ctrl.clearButton.getAttribute('aria-label'), '清空筛选');

  // Typing text exposes clearButton and sets .is-filled.
  ctrl.input.value = 'orders';
  await ctrl.input.dispatchEvent('input');
  assert.equal(ctrl.el.classList.contains('is-filled'), true);
  assert.equal(ctrl.clearButton.hidden, false);
  assert.deepEqual(events, [['input', 'orders']]);

  // Clicking clearButton clears text, invokes onClear, notifies input listeners, and restores focus.
  await ctrl.clearButton.click();
  assert.equal(ctrl.getValue(), '');
  assert.equal(ctrl.clearButton.hidden, true);
  assert.equal(ctrl.el.classList.contains('is-filled'), false);
  assert.equal(clears, 1);
  assert.equal(document.activeElement, ctrl.input);
  assert.equal(events.at(-1)[1], '');

  // Escape key clears non-empty input and stops propagation.
  ctrl.setValue('users');
  assert.equal(ctrl.clearButton.hidden, false);
  let stopped = false;
  await ctrl.input.dispatchEvent({
    type: 'keydown',
    key: 'Escape',
    preventDefault() {},
    stopPropagation() { stopped = true; }
  });
  assert.equal(stopped, true);
  assert.equal(ctrl.getValue(), '');
  assert.equal(ctrl.clearButton.hidden, true);
  assert.equal(clears, 2);

  // Disabled hides clearButton and preserves disabled state.
  ctrl.setValue('locked');
  ctrl.setDisabled(true);
  assert.equal(ctrl.clearButton.hidden, true);
  assert.equal(ctrl.el.classList.contains('is-disabled'), true);

  ctrl.destroy();
  assert.equal(ctrl.input.listeners.get('input')?.size ?? 0, 0);
  assert.equal(ctrl.input.listeners.get('keydown')?.size ?? 0, 0);
  assert.equal(ctrl.clearButton.listeners.get('click')?.size ?? 0, 0);
});
