import {get, h, post} from '../api.js';
import {errorText, formatDate, formatNumber, replaceContent, serverText, setText, tr} from '../i18n.js';
import {button, createDisclosureCard, download, icon, modal} from './ui.js';
import {createSelectAllController} from '../components/select-all.js';

const sessions = new Map();
const msg = (name, params) => tr('payments.' + name, params);
const idOf = row => JSON.stringify([row.tenant_id, row.order_id]);
const hook = name => ({'data-testid':name});
const cell = value => h('td', {}, value);
const money = value => value == null ? '—' : formatNumber(value);
const committedAmount = record => record.committed === true ? record.committed_total_cents ?? record.total_cents : null;
const dateText = seconds => seconds ? formatDate(seconds * 1000, {dateStyle:'medium',timeStyle:'medium'}) : '—';
function targetLabel(path) {
  const short = String(path || '').split(/[\\/]/).filter(Boolean).pop() || path;
  if (short === path) return short;
  return h('details', {class:'pay-target'}, h('summary', {title:msg('showTarget')}, short), h('code', {}, path));
}
const signed = value => value > 0 ? msg('positive', {amount:money(value)}) : money(value);
const meta = (title, value) => h('div', {}, h('dt', {}, msg(title)), h('dd', {}, value));
const showField = (obj, field) => obj[field + '_key'] ? serverText(obj, field) : obj[field];
const receiptLabel = format => msg(format === 'tenant_summary' ? 'summaryFormat' : 'detailsFormat');

function tenantTotals(rows) {
  const totals = new Map();
  for (const row of rows) {
    const total = totals.get(row.tenant_id) || {count:0, actual:0n, expected:0n, known:true};
    total.count++; total.known &&= row.actual_cents != null;
    total.actual += BigInt(row.actual_cents ?? 0);
    total.expected += BigInt(row.expected_cents);
    totals.set(row.tenant_id, total);
  }
  return [...totals].map(([tenant_id, total]) => ({tenant_id, count:total.count, expected_cents:String(total.expected),
    actual_cents:total.known ? String(total.actual) : null, delta_cents:total.known ? String(total.actual - total.expected) : null}));
}

export function createPaymentFlow({panel, connId, state, current, replaceRoute, connect, draft = null, editing = false,
  initialReceipt = null, canReconcile = Boolean(connId), readRun = null}) {
  const prefix = '/api/workbench/payments/' + encodeURIComponent(connId);
  const key = identity => JSON.stringify([connId, state.target_key, identity || '']);
  const identity = draft ? (editing ? 'draft:' : 'source:') + draft.draft_id : initialReceipt ? 'run:' + initialReceipt.id : '';
  const sessionKey = key(identity);
  const cached = sessions.get(sessionKey);
  let memory = cached || {selected:new Map(), search:'', tenant:'', format:draft?.receipt || 'detail'};
  sessions.set(sessionKey, memory);
  let saved = draft && editing ? {draft_id:draft.draft_id, revision:draft.revision} : {};
  let sourceDraft = draft && !editing ? draft : null;
  let step = 'select', plan = null, frozen = initialReceipt || (!draft ? memory.receipt : null), receipt = frozen, expired = false, busy = false;
  // Once confirmation leaves this tab, its result can be unknown. Preserve
  // that plan for an idempotent retry or a read-only history lookup.
  let submitted = false;
  const discard = id => post(prefix + '/cancel', {id}).catch(() => {});
  let dialog = null, disclosure = null, selection = null, stopped = false;
  const live = () => !stopped && current();
  let selected = memory.selected;
  const orders = [];
  const byKey = new Map();
  let offset = (state.orders || []).length;
  function mergeOrders(items) {
    for (const order of items) {
      const id = idOf(order);
      if (byKey.has(id)) Object.assign(byKey.get(id), order);
      else {const item = {...order}; byKey.set(id,item); orders.push(item);}
    }
  }
  mergeOrders(state.orders || []);
  let unavailable = [];
  if (editing && draft) {
    mergeOrders(draft.reviewed_orders || []);
    for (const pair of draft.reviewed_keys || []) {
      const id = JSON.stringify(pair);
      const order = byKey.get(id);
      if (order?.eligible) {
        if (!cached) selected.set(id,order);
      } else {
        unavailable.push({tenant:pair[0],order:pair[1],reason:order ? showField(order,'reason') : msg('unverified')});
      }
    }
  }
  // Known changes in eligibility invalidate the matching full key even when
  // returning to an in-memory edit. Every submit still needs a new plan.
  for (const order of orders) {
    if (selected.has(idOf(order))) {
      if (order.eligible) selected.set(idOf(order), order);
      else selected.delete(idOf(order));
    }
  }
  let hasMore = Boolean(state.has_more);
  const stageTitles = {select:'select', review:'review', audit:'audit'};
  const steps = h('ol', {class:'pay-steps', 'aria-label':msg('progress')});
  const content = h('div', {class:'pay-content'});
  const notice = h('p', {class:'pay-alert', role:'alert', hidden:true});
  const bar = h('div', {class:'pay-bar', ...hook('actionbar')});
  const section = h('div', {class:'pay-step', ...hook('page-step')}, content, bar);
  const source = button(msg('sources'), openSources, {glyph:'link',small:true,...hook('rule-source'), 'aria-haspopup':'dialog'});
  function alert(message) {
    notice.hidden = !message;
    setText(notice, message || '');
  }
  function openModal(title, options, id, opener) {
    dialog = modal(title, {...options, onClose:() => {dialog = null;}, returnFocus:() => opener});
    dialog.el.setAttribute('data-testid', id);
    return dialog;
  }
  function openSources() {
    const view = openModal(msg('sourcesTitle'), {drawer:true}, 'source-drawer', source);
    for (const rule of state.rules || []) {
      view.body.append(h('article', {class:'pay-source'}, h('h3', {}, showField(rule, 'title') || rule.id),
        h('p', {}, showField(rule, 'summary')), h('dl', {class:'pay-meta'}, meta('rule', rule.id), meta('scope', showField(rule, 'scope')), rule.fields ? meta('fields',rule.fields) : null),
        h('pre', {tabindex:'0'}, rule.source_text),
        rule.source?.startsWith('/') && !rule.source.startsWith('//')
          ? h('a', {href:rule.source, target:'_blank', rel:'noopener'}, msg('sourceLink')) : null));
    }
  }
  const rules = state.rules || [];
  replaceContent(panel, h('header', {class:'pay-intro'}, h('div', {}, h('h1', {}, msg('title')), h('p', {}, msg('intro'))), steps),
    rules.length ? h('div', {class:'pay-sources'}, icon('shield'),
      h('div', {}, h('small', {}, msg('rules')), h('strong', {}, showField(rules[0], 'summary') || rules[0].id)), source) : null,
    state.blocked ? h('p', {class:'pay-alert'}, serverText(state, 'blocked')) : null, notice, section);
  panel.setAttribute('data-testid', 'payment-capability');
  panel.setAttribute('data-status', state.compatible ? 'compatible' : 'incompatible');
  panel.setAttribute('aria-live', 'off');
  function changeStep(next, focus = true) {
    disclosure?.destroy(); disclosure = null;
    selection?.destroy(); selection = null;
    step = next;
    section.setAttribute('data-step', next);
    replaceContent(steps, ...Object.entries(stageTitles).map(([name, label], i) => h('li', {
      ...(name === next ? {'aria-current':'step'} : {})
    }, h('span', {}, String(i + 1)), msg(label))));
    replaceContent(content);
    if (next === 'select' && sourceDraft) configurationView();
    else if (next === 'select') selectionView();
    else if (next === 'review') reviewView();
    else auditView();
    renderBar();
    if (focus) content.querySelector('h2')?.focus({preventScroll:true});
  }
  const heading = (title, sub, extra = null) => h('div', {class:'pay-stage-heading'},
    h('div', {}, h('h2', {tabindex:'-1'}, msg(title)), sub ? h('p', {}, sub) : null), extra);
  function table(headers, rows, name) {
    return h('div', {class:'pay-sheet', tabindex:'0', role:'region', 'aria-label':msg(name)},
      h('table', {class:'pay-table'}, h('thead', {}, h('tr', {}, ...headers.map(label => h('th', {scope:'col'}, label)))),
        rows));
  }
  function selectValue(order, checked) {
    if (checked) selected.set(idOf(order), order);
    else selected.delete(idOf(order));
  }
  function selectionView() {
    const search = h('input', {type:'search', ...hook('search-orders'), 'aria-label':msg('search'), placeholder:msg('search')});
    search.value = memory.search;
    const tenant = h('select', {...hook('tenant-filter'), 'aria-label':msg('tenantFilter')});
    const visibleCount = h('span');
    const body = h('tbody');
    const all = h('input', {type:'checkbox', class:'wb-check', 'aria-label':msg('allVisible')});
    let shown = [], controls = [];
    function sync() {
      for (const [order, input, row] of controls) {
        input.checked = selected.has(idOf(order));
        input.disabled = !order.eligible || !state.compatible || busy;
        row.toggleAttribute('data-selected', input.checked);
      }
      selection.sync();
      renderBar();
    }
    selection = createSelectAllController({checkbox:all, getItems:() => shown.filter(order => order.eligible),
      isSelected:order => selected.has(idOf(order)), isDisabled:() => busy || !state.compatible,
      setSelected:(items, checked) => items.forEach(order => selectValue(order, checked)), onChange:sync});
    function rows() {
      shown = orders.filter(order => (!memory.tenant || order.tenant_id === memory.tenant) && order.order_id.includes(memory.search.trim()));
      controls = [];
      replaceContent(body, ...shown.map(order => {
        const input = h('input', {type:'checkbox', class:'wb-check', ...hook('select-' + order.tenant_id + '-' + order.order_id),
          'aria-label':msg('selectOrder', {tenant:order.tenant_id, order:order.order_id}),
          onchange:() => {selectValue(order, input.checked); sync();}});
        const row = h('tr', {}, cell(input), cell(order.tenant_id), h('th', {scope:'row'}, order.order_id),
          cell(money(order.amount_cents)), cell(h('span', {class:'pay-badge'}, order.eligible ? msg('eligible') : showField(order,'reason') || msg('ineligible'))));
        controls.push([order, input, row]); return row;
      }));
      if (!shown.length) body.append(h('tr', {}, h('td', {colspan:'5'}, msg('noOrders'))));
      setText(visibleCount, msg(hasMore ? 'loaded' : 'showing', {count:formatNumber(shown.length)}));
      sync();
    }
    function tenants() {
      const values = [...new Set(orders.map(order => order.tenant_id))];
      if (memory.tenant && !values.includes(memory.tenant)) values.push(memory.tenant);
      replaceContent(tenant, h('option', {value:''}, msg('allTenants')),
        ...values.map(value => h('option', {value}, msg('tenantN', {tenant:value}))));
      tenant.value = memory.tenant;
    }
    search.oninput = () => {memory.search = search.value; rows();};
    tenant.onchange = () => {memory.tenant = tenant.value; rows();};
    const format = h('select', {...hook('receipt-format'), 'aria-label':msg('format')},
      ...['detail','tenant_summary'].map(value => h('option', {value}, receiptLabel(value))));
    format.value = memory.format;
    format.onchange = () => {memory.format = format.value;};
    const more = button(msg('more'), async () => {
      if (busy) return;
      busy = true; more.disabled = true; sync();
      try {
        const page = await get(prefix + '/orders?offset=' + offset + '&limit=100');
        if (!live() || !more.isConnected) return;
        mergeOrders(page.orders); offset += page.orders.length; hasMore = page.has_more; more.hidden = !hasMore; tenants(); rows();
      } catch (error) {if (live()) alert(errorText(error));}
      finally {if (live() && more.isConnected) {busy = false; more.disabled = false; sync();}}
    }, {small:true});
    more.hidden = !hasMore;
    if (unavailable.length) content.append(h('section', {class:'pay-alert', ...hook('unavailable-orders')},
      h('strong', {}, msg('unavailable')), h('ul', {}, ...unavailable.map(item => h('li', {},
        msg('unavailableOrder', item))))));
    content.append(heading('scopeTitle', visibleCount, h('div', {class:'pay-filters'}, search, tenant)),
      table([all, msg('tenant'), msg('order'), msg('due'), msg('eligibility')], body, 'scopeTitle'), more,
      h('label', {class:'pay-format'}, h('strong', {}, msg('format')), format));
    tenants(); rows();
  }
  function snapshot(yaml) {
    if (!yaml) return;
    disclosure = createDisclosureCard({title:msg('yaml'), code:yaml, language:'yaml'});
    content.append(disclosure.el);
  }
  function configurationView() {
    const keys = sourceDraft.reviewed_keys || [];
    const exportYaml = button(msg('downloadYaml'), () => download('payment-' + sourceDraft.draft_id + '.yaml',
      sourceDraft.yaml, 'application/yaml'), {small:true, glyph:'download', ...hook('yaml-download')});
    content.append(heading('savedConfig', sourceDraft.name, exportYaml),
      h('dl', {class:'pay-meta'}, meta('database',targetLabel(state.database)), meta('rule',sourceDraft.rule_id),
        meta('format',receiptLabel(sourceDraft.receipt)), meta('revision',sourceDraft.revision)),
      table([msg('tenant'),msg('order')], h('tbody', {},
        ...keys.map(([tenant, order]) => h('tr', {}, cell(tenant), h('th', {scope:'row'}, order))),
        keys.length ? null : h('tr', {}, h('td', {colspan:'2'}, msg('emptyScope')))), 'savedScope'));
    snapshot(sourceDraft.yaml);
  }
  function reviewView() {
    content.append(heading('planTitle', msg('reviewHelp')),
      h('dl', {class:'pay-meta'}, meta('database', targetLabel(state.database)), meta('table',plan.table), meta('mode',msg('append')), meta('format',receiptLabel(memory.format))),
      table([msg('tenant'), msg('order'), msg('expected'), msg('time')], h('tbody', {}, ...plan.orders.map(order => h('tr', {},
        cell(order.tenant_id), h('th', {scope:'row'}, order.order_id), cell(money(order.amount_cents)), cell(order.paid_at)))), 'planTitle'));
    snapshot(plan.yaml);
  }
  function showRow(row, opener) {
    const view = openModal(msg('details', {order:row.order_id}), {}, 'result-dialog', opener);
    view.body.append(h('dl', {class:'pay-meta'}, meta('tenant',row.tenant_id), meta('order',row.order_id),
      meta('expected',money(row.expected_cents)), meta('actual',money(row.actual_cents)), meta('difference',signed(row.delta_cents)),
      meta('time',row.paid_at || '—'), meta('state',row.status || '—')));
  }
  function auditView() {
    const rows = receipt.rows || [];
    const actual = receipt.committed === true || receipt.verified_at ? receipt.total_cents : null;
    const canVerify = () => canReconcile && ['done','interrupted'].includes(frozen.status);
    const verify = button(msg('verify'), async () => {
      if (busy || !canVerify()) return;
      busy = true; verify.disabled = true; verify.setAttribute('aria-busy','true'); alert(null); renderBar();
      try {
        const checked = await get(prefix + '/runs/' + encodeURIComponent(frozen.id) + '/verify');
        if (!live()) return;
        receipt = checked;
        changeStep('audit',false);
        content.querySelector('[data-testid="reconcile"]')?.focus({preventScroll:true});
      } catch (error) {if (live()) alert(errorText(error));}
      finally {busy = false; verify.disabled = !canVerify(); verify.removeAttribute('aria-busy'); if (live()) renderBar();}
    }, {small:true, glyph:'refresh', ...hook('reconcile')});
    verify.disabled = !canVerify();
    const tools = h('div', {class:'pay-tools'}, verify,
      button(msg('downloadReceipt'), () => {
        download('payment-' + frozen.id + '.json', JSON.stringify({
          receipt_format:frozen.receipt, committed_snapshot:frozen,
          current_verification:receipt.verified_at ? receipt : null,
          ...(frozen.receipt === 'tenant_summary' ? {tenant_totals:tenantTotals(receipt.rows || [])} : {})
        },null,2));
      }, {small:true, glyph:'download', ...hook('receipt-download')}),
      button(msg('downloadYaml'), () => download('payment-' + frozen.id + '.yaml', frozen.yaml, 'application/yaml'),
        {small:true, glyph:'download', ...hook('yaml-download')}));
    content.append(heading('audit', receiptLabel(receipt.receipt), tools));
    if (!canReconcile) content.append(h('p', {class:'pay-target-help'}, msg('reconnect', {database:state.database}), ' ',
      button(msg('choose'), connect, {small:true})));
    if (frozen.status !== 'done') {
      const pending = ['queued','running'].includes(frozen.status);
      content.append(h('p', {class:'pay-alert'}, showField(frozen,'error') || msg(pending ? 'submitting' : 'runUnknown')));
    }
    content.append(
      h('dl', {class:'pay-meta pay-totals'}, meta('committedAmount', money(committedAmount(receipt))),
        meta(receipt.verified_at ? 'actualTotal' : 'snapshotCaptured', money(actual)),
        meta('check',rows.length ? msg(receipt.audit_ok ? 'matched' : 'mismatch') : '—')),
      h('p', {class:'pay-snapshot-note'}, msg('snapshotTime', {time:dateText(frozen.committed_at), rule:frozen.rule_id || '—'}),
        receipt.verified_at ? msg('verifiedTime', {time:dateText(receipt.verified_at)}) : null),
      table([msg('tenant'),msg('order'),msg('expected'),msg('actual'),msg('difference'),msg('check')], h('tbody', {}, ...rows.map(row => {
        const opener = button(row.order_id, () => showRow(row, opener), {plain:true, 'aria-haspopup':'dialog'});
        return h('tr', {...hook('result-row-' + row.tenant_id + '-' + row.order_id), ...(!row.matched ? {'data-mismatch':''} : {})},
          cell(row.tenant_id), h('th', {scope:'row'}, opener), cell(money(row.expected_cents)), cell(money(row.actual_cents)), cell(signed(row.delta_cents)),
          cell(h('span',{class:'pay-badge'},msg(row.matched ? 'matched' : 'mismatch'))));
      })), 'audit'));
    if (receipt.receipt === 'tenant_summary') {
      content.append(h('h3', {}, msg('summaryFormat')), h('ul', {}, ...tenantTotals(rows).map(group =>
        h('li', {}, msg('tenantSummary', {tenant:group.tenant_id, count:group.count, amount:money(group.actual_cents)})))));
    }
    if (frozen.rule_source) content.append(h('details', {class:'pay-subdetail'}, h('summary', {}, msg('originalRule')),
      h('pre', {}, frozen.rule_source)));
    snapshot(frozen.yaml);
  }
  function renderBar() {
    if (sourceDraft) {
      const newDraft = button(msg('reuse'), reuse, {primary:true,glyph:'reset', ...hook('reuse')});
      newDraft.disabled = busy || !state.compatible;
      replaceContent(bar, h('div', {class:'pay-stats'}, msg('savedScopeCount', {count:sourceDraft.count || 0})), newDraft);
      return;
    }
    const amount = step === 'select' ? [...selected.values()].reduce((sum, order) => sum + BigInt(order.amount_cents), 0n)
      : step === 'review' ? plan.total_cents : committedAmount(receipt);
    const count = step === 'select' ? selected.size : step === 'review' ? plan.count : receipt.count;
    const label = msg(step === 'select' ? 'plan' : step === 'review' ? 'confirmCount' : 'reuse', {count:formatNumber(count)});
    const main = button(step === 'audit' ? h('span', hook('reuse'), label) : label, () => {
      if (busy) return;
      if (step === 'select') return review();
      if (step === 'review') return confirm(main);
      return reuse();
    }, {primary:true, ...hook('main-action'), glyph:step === 'select' ? 'arrow' : step === 'review' ? 'tick' : 'reset'});
    main.disabled = busy || !state.compatible || step === 'select' && !count || step === 'review' && expired ||
      step === 'audit' && ['queued','running','interrupted'].includes(frozen.status);
    const cancel = button(msg('back'), cancelPlan, {...hook('cancel-plan')});
    cancel.disabled = busy;
    const hiddenCount = step === 'select' ? [...selected.values()].filter(order =>
      memory.tenant && memory.tenant !== order.tenant_id || !order.order_id.includes(memory.search.trim())).length : 0;
    replaceContent(bar, h('div', {class:'pay-stats','aria-live':'polite'},
      msg(step === 'select' ? 'selected' : step === 'review' ? 'planned' : receipt.committed === true ? 'submitted' : frozen.status === 'error' ? 'writeFailed' : 'commitUnknown', {count:formatNumber(count),amount:money(amount)}), hiddenCount ? h('small', {}, msg('hiddenCount', {count:hiddenCount})) : null),
      h('div', {class:'pay-actions'}, step === 'review' ? cancel : null, main));
  }
  async function review() {
    if (!selected.size || busy || !state.compatible) return;
    busy = true; alert(null); renderBar();
    content.inert = true;
    const keys = [...selected.values()].map(order => [order.tenant_id, order.order_id]);
    try {
      const response = await post(prefix + '/plan', {keys, receipt:memory.format, ...saved});
      if (!live()) {
        await discard(response.id);
        return;
      }
      submitted = false;
      plan = response;
      if (plan.draft_id && plan.revision) adoptDraft(plan);
      expired = false; changeStep('review');
    } catch (error) {if (live()) alert(errorText(error));}
    finally {if (live()) {content.inert = false; busy = false; renderBar();}}
  }
  function adoptDraft(doc) {
    saved = {draft_id:doc.draft_id, revision:doc.revision};
    sessions.set(key('draft:' + doc.draft_id), memory);
    replaceRoute('&draft=' + encodeURIComponent(doc.draft_id) + '&edit=1');
  }
  async function cancelPlan() {
    if (busy || !plan) return;
    busy = true; renderBar();
    try {
      await post(prefix + '/cancel', {id:plan.id});
      if (!live()) return;
      plan = null; alert(null); changeStep('select');
    } catch (error) {
      if (live()) {
        expired = true; alert(errorText(error));
        if ([404, 409].includes(error.status)) {plan = null; changeStep('select');}
      }
    }
    finally {if (live()) {busy = false; if (step === 'select') changeStep('select',false); else renderBar();}}
  }
  function confirm(opener) {
    if (!plan || expired) return;
    const view = openModal(msg('confirmCount',{count:plan.count}), {dismiss:'footer'}, 'confirm-dialog', opener);
    const feedback = h('p', {role:'status'});
    const close = button(msg('backReview'), view.close);
    const submit = button(msg('confirmCount',{count:plan.count}), async () => {
      if (busy || expired) return;
      submitted = true; busy = true; submit.disabled = close.disabled = true; setText(feedback, msg('submitting')); renderBar();
      try {
        let run;
        try {
          run = await post(prefix + '/apply', {id:plan.id});
        } catch (error) {
          if (error.status || !live()) throw error;
          // A transport failure can follow a durable acceptance. Looking it
          // up is read-only, and a retry always uses the same reviewed ID.
          run = await get(prefix + '/runs/' + encodeURIComponent(plan.id)).catch(() => {throw error;});
        }
        if (!live()) return;
        memory.runId = run.id;
        replaceRoute('&run=' + encodeURIComponent(run.id));
        await finishRun(run);
        if (!live()) return;
        view.close();
      } catch (error) {
        if (live()) {
          expired = Boolean(error.status === 409 || memory.runId);
          setText(feedback, errorText(error)); alert(errorText(error));
        }
      } finally {
        if (live()) {busy = false; submit.disabled = expired; close.disabled = false; renderBar();}
      }
    }, {primary:true, ...hook('confirm-apply')});
    view.body.append(h('p', {}, msg('confirmHelp')), h('dl', {class:'pay-meta'}, meta('database',targetLabel(state.database)),
      meta('table',plan.table), meta('mode',msg('append')), meta('expected',money(plan.total_cents))), feedback);
    view.actions.append(close, submit);
  }
  async function finishRun(initial, read = null) {
    let run = initial;
    while (live() && ['queued','running'].includes(run.status)) {
      await new Promise(resolve => setTimeout(resolve, 350));
      if (!live()) return;
      run = read ? await read() : await get(prefix + '/runs/' + encodeURIComponent(run.id));
    }
    if (!live()) return;
    memory.receipt = frozen = receipt = run;
    delete memory.runId;
    plan = null; alert(null); changeStep('audit');
  }
  async function reuse() {
    if (busy) return;
    busy = true; renderBar();
    try {
      const refresh = await get(prefix + '/state');
      if (!live()) return;
      if (!refresh.compatible) {alert(serverText(refresh,'blocked')); return;}
      const source = sourceDraft ? {draft_id:sourceDraft.draft_id,revision:sourceDraft.revision} : {run_id:frozen.id};
      const copy = await post(prefix + '/reuse', source);
      if (!live()) return;
      sourceDraft = null;
      memory = {selected:new Map(), search:'', tenant:'',format:copy.receipt || 'detail'};
      selected = memory.selected;
      adoptDraft(copy);
      orders.length = 0; byKey.clear(); unavailable = []; mergeOrders(refresh.orders);
      offset = refresh.orders.length; hasMore = refresh.has_more;
      receipt = frozen = memory.receipt = null; delete memory.runId; plan = null;
      alert(null); changeStep('select');
    } catch (error) {if (live()) alert(errorText(error));}
    finally {if (live()) {busy = false; changeStep(step,false);}}
  }
  changeStep(receipt ? 'audit' : 'select', false);
  if (readRun && initialReceipt && ['queued','running'].includes(initialReceipt.status)) {
    void finishRun(initialReceipt, readRun).catch(error => {if (live()) alert(errorText(error));});
  }
  return {
    setTarget(target) {
      canReconcile = true;
      Object.assign(state, target);
      panel.setAttribute('data-status', target.compatible ? 'compatible' : 'incompatible');
      const verify = content.querySelector('[data-testid="reconcile"]');
      if (verify) verify.disabled = !['done','interrupted'].includes(frozen.status);
      const hint = content.querySelector('.pay-target-help');
      if (hint) hint.hidden = true;
      alert(null); renderBar();
    },
    setConnectionError(detail, retry) {
      alert(detail);
      notice.append(button(msg('retry'), retry, {small:true}));
    },
    destroy() {
    stopped = true;
    if (plan && !submitted) void discard(plan.id);
    dialog?.close(); selection?.destroy(); disclosure?.destroy();
  }};
}
