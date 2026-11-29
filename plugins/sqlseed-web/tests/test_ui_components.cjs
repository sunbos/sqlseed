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
      'icon', 'button', 'createActionGroup', 'pairedActions', 'modal',
      'guardNumberWheel', 'createNumberControl', 'createSelectAllController',
      'createDisclosureCard', 'trackScrollActivity', 'download', 'valueText'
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

