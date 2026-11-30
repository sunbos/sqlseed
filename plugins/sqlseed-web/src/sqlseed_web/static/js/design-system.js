// 可运行的组件参考：固定样例，无业务请求；组件实现与正式工作台共用。
import { h, table } from './api.js';
import {
  button,
  createActionGroup,
  createDisclosureCard,
  createNumberControl,
  createSelectAllController,
  guardNumberWheel,
  icon,
  modal,
  pairedActions,
  trackScrollActivity
} from './workbench/ui.js';
import { createDropdown } from './dropdown.js';
import { createDatePicker } from './workbench/date-picker.js';
import { createSchemaGraph } from './workbench/graph.js';
import { createThemeControl } from './theme-control.js';
import './tab-motion.js';
import { createSegmentIndicator } from './segment-motion.js';

const root = document.getElementById('design-reference');
const disposables = [];
const themeSlot = document.querySelector('[data-theme-control]');
if (themeSlot) {
  const themeControl = createThemeControl();
  themeSlot.append(themeControl.el);
  disposables.push(themeControl);
}
let activeLayer = null;
let loadingTimer = null;
let appliedRule = { generator: 'integer', minimum: '18', date: '2026-09-26' };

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
  if (controlInput && controlInput.id) {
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

const intro = h('div', { class: 'ds-intro' },
  h('p', { class: 'crumb' }, 'SQLSEED / DESIGN REFERENCE'),
  h('h1', {}, '把设计变成可操作的标准。'),
  h('p', {}, '直接试用正式工作台的控件，观察焦点、选中、错误和浮层。这里的样例与 8630 共用样式和组件源码。'),
  h('p', { class: 'wb-settings-note' }, '交互样例，不连接数据库。表、日期和配置均为固定样例；页面不会保存业务配置或生成数据。'));
const sections = [
  ['foundation', '材质与文字'], ['controls', '基础控件'], ['numbers', '数字输入'],
  ['actions', '按钮与操作组'], ['selectall', '全选与计数'], ['disclosure', 'JSON 折叠与滚动'],
  ['pickers', '下拉与日期'], ['layers', '弹窗与抽屉'], ['relationships', '关系图'], ['references', '设计依据']
];
const nav = h('nav', { class: 'ds-nav', 'aria-label': '组件目录' },
  sections.map(([id, title]) => h('a', { href: `#${id}`, class: 'btn small' }, title)));
root.append(intro, nav);

// ─── Foundation ───
const readingTable = table(['#', '字段', '规则', '示例'], [
  ['01', h('code', { class: 'mono' }, 'full_name'), '姓名', '周书宁'],
  ['02', h('code', { class: 'mono' }, 'email'), '电子邮箱', 'shuning@example.test'],
  ['03', h('code', { class: 'mono' }, 'age'), '整数范围', '36']
]);
readingTable.classList.add('wb-preview-data');
root.append(section('foundation', '材质与文字', '透明度服从信息层级。功能层轻盈，数据与代码保持稳定阅读。', 'fields',
  h('div', { class: 'ds-grid ds-grid-three' },
    surface('wb-config-context', '控制层', '导航与临时操作使用轻透表面，通过边缘区分层级。', '--surface-control'),
    surface('wb-content', '阅读层', '字段、记录和配置正文使用稳定底色，不模糊其后的内容。', '--surface-data'),
    surface('drawer-help', '内嵌说明', '规则说明与写入事实使用安静的底板，不在浮层中叠加玻璃。', '--wash')),
  h('div', { class: 'ds-fonts' }, h('div', { class: 'table-title' }, h('h2', {}, 'users · 用户基础信息')),
    h('span', {}, 'orders · 每一行，都有依据。'), h('code', { class: 'mono' }, 'user_id INTEGER'),
    h('span', {}, '1,024 行 · 2026-09-26')),
  h('div', { class: 'wb-content ds-reading-table' }, readingTable),
  h('div', { class: 'ds-grid ds-font-inputs' },
    h('label', { class: 'settings-field' }, h('span', {}, '单行输入 · 字形完整性'),
      h('input', { type: 'text', value: 'google/gemma-4-e2b · g j p q y · 中文', 'aria-label': '单行输入字形样例' })),
    h('label', { class: 'settings-field' }, h('span', {}, '只读输入 · 同一字体'),
      h('input', { type: 'text', value: 'Mimesis / Faker · ÁÉÅ · 简体中文', readOnly: true, 'aria-label': '只读输入字形样例' }))),
  notes('中英文 UI 使用同一套圆角字形；字段标识与代码保留原有等宽字体。',
    '对照“用户基础信息”和按钮标签的笔端；字体加载后文字不应裁切或挤出控件。',
    '对照输入框的 g/j/p/q/y 下伸部分和 Á/É/Å 顶部重音；聚焦、全选和窄屏时仍须完整显示。',
    '正文保持中性灰绿，绿色重点用于主操作与选中状态；柔和来自材质，不通过淡化文字实现。',
    '数据区域的稳定底色是刻意的层级区分；不让正文随玻璃折射而变形。',
    '在不同滚动位置检查边缘与文字，使用系统减少透明度或高对比度设置检查回退。')));

// ─── Basic Controls ───
const actionStatus = status('可操作下方控件；反馈仅保留在当前页面。');
const primaryButton = button('确认示例', () => { actionStatus.textContent = '已确认这个交互样例，没有执行业务操作。'; }, { primary: true, glyph: 'check' });
const secondaryButton = button('普通操作', () => { actionStatus.textContent = '已触发普通操作示例。'; }, { glyph: 'save' });
const toggleButton = button('选中状态', () => {
  const next = toggleButton.getAttribute('aria-pressed') !== 'true';
  toggleButton.setAttribute('aria-pressed', String(next));
  actionStatus.textContent = next ? '按钮现为选中状态。' : '按钮已取消选中。';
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
  const input = h('input', { type: 'checkbox', checked, disabled, onchange: () => {
    actionStatus.textContent = `${label}：${input.checked ? '已勾选' : '未勾选'}。`;
  } });
  input.indeterminate = indeterminate;
  return h('label', { class: 'ds-choice' }, input, h('span', {}, label));
}
const stageSample = h('ol', { class: 'wb-guide-stages', 'aria-label': '生成流程样式示例' });
const pathShortcutSample = button('', () => {
  const selected = pathShortcutSample.getAttribute('aria-pressed') !== 'true';
  pathShortcutSample.setAttribute('aria-pressed', String(selected));
  actionStatus.textContent = selected ? '依赖路径入口已选中；此样例未修改配置。' : '依赖路径入口恢复普通状态；此样例未修改配置。';
}, { glyph: 'relations', plain: true, class: 'table-graph-shortcut', 'aria-label': '查看依赖路径样例', title: '查看依赖路径样例', 'aria-pressed': 'false' });
let stageIndicator;
for (const [index, [label, hint]] of [['设定规则', '选择表与字段'], ['预览样例', '只读查看结果'], ['确认写入', '核对生成计划']].entries()) {
  const stage = button('', () => {
    for (const item of stageSample.querySelectorAll('button')) item.removeAttribute('aria-current');
    stage.setAttribute('aria-current', 'step');
    stageIndicator.update({ animate: true });
    actionStatus.textContent = `样式示例：${label}。正式工作台会进入对应操作。`;
  }, { plain: true, ...(index === 0 ? { 'aria-current': 'step' } : {}) });
  stage.append(h('span', { class: 'wb-guide-number', 'aria-hidden': 'true' }, String(index + 1)),
    h('span', { class: 'wb-guide-label' }, h('strong', {}, label), h('small', {}, hint)));
  stageSample.append(h('li', {}, stage));
}
root.append(section('controls', '基础控件', '悬停、键盘焦点与选中分别表达，不通过尺寸变化提示状态。', 'sliders',
  h('div', { class: 'ds-row' }, primaryButton, secondaryButton, toggleButton,
    button('不可用', null, { disabled: true }), loadingButton),
  actionStatus,
  h('h3', {}, '关系图入口 · 节点与分支'),
  h('div', { class: 'ds-row' },
    pathShortcutSample,
    button('查看关系图', () => { actionStatus.textContent = '带文字的关系图入口样例，没有修改配置。'; }, { glyph: 'relations', small: true })),
  h('h3', {}, '生成流程 · 分段导航'), stageSample,
  h('h3', {}, '连接恢复 · 主次操作'),
  h('div', { class: 'wb-welcome-actions' },
    button('重试', () => { actionStatus.textContent = '连接恢复样例：重试为主要操作，未发起连接请求。'; }, { primary: true }),
    button('选择数据库', () => { actionStatus.textContent = '连接恢复样例：选择数据库为次要操作，未更改当前连接。'; })),
  h('div', { class: 'ds-grid' },
    h('div', { class: 'ds-stack' }, h('h3', {}, '复选框与单选框'),
      h('div', { class: 'ds-row ds-row-wide' }, checkbox('users', { checked: true }), checkbox('orders'),
        checkbox('部分选择', { indeterminate: true }), checkbox('不可修改', { disabled: true, checked: true })),
      h('fieldset', { class: 'wb-write-strategy' }, h('legend', {}, '预览范围 · 单选样例'),
        ['当前表', '所选表'].map((label, index) => h('label', {},
          h('input', { type: 'radio', name: 'ds-scope', value: String(index), checked: index === 0,
            onchange: () => { actionStatus.textContent = `预览范围样例：${label}。`; } }), h('span', {}, label))))),
    h('div', { class: 'rule-editor' }, field('配置名称', h('input', { type: 'text', value: '电商测试数据' })),
      field('数据库标识 · 禁用', h('input', { type: 'text', value: 'shop_demo.db', disabled: true })))),
  notes('Tab 逐项移动焦点，Space 切换复选框；焦点环不等同于已选状态。',
    '鼠标悬停呈现柔和阴影，按钮不移动；已选底色仍然保留，键盘焦点继续有清晰外圈。',
    '绿色主按钮使用同色相渐变、低反光内缘与柔和外阴影表达厚度；按下时回落，不出现白色亮顶线。',
    '关系入口使用居中的三个圆角节点和正交分支；点击样例切换选中状态。桌面触发区为 32×32px，窄屏及触控为 44×44px；检查明暗、悬停和键盘焦点，图标与触发区保持同心。',
    '生成流程共用底槽，选中底板短暂滑动，编号和文字保持原位；窄屏换行、初载和尺寸变化直接定位。',
    '快速来回切换时底板从当前位置转向；系统选择减少动态效果时立即切换。复选框和单选框只让标记短暂浮现，输入框不会位移。',
    '连接恢复按钮居中并保持间距，窄屏自然换行；主操作和次操作使用正式按钮样式。',
    '加载与禁用不可再次提交；前后保持布局宽度，反馈区域不会挤动其他控件。')));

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

const countError = h('small', { id: 'ds-count-error', class: 'editor-error' }, '请输入 1 至 1,000,000 的整数。');
const countInput = h('input', {
  type: 'number',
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
    numberStatus.textContent = valid
      ? `原生数字输入当前值：${countInput.value}。`
      : badInput
        ? '原生数字输入包含非数字字符，已保留原始输入。'
        : `原生数字输入无效：「${countInput.value}」。`;
  }
});
const stopCountWheel = guardNumberWheel(countInput);
const countField = field('生成数量 · 错误恢复（原生 input[type=number]）', countInput, '隐藏原生微调箭头；支持 ↑/↓ 方向键步进，聚焦时滚轮不改值。');
countField.append(countError);

root.append(section('numbers', '数字输入', '双态展示：原生 input[type=number]（隐藏微调箭头、保留 ↑/↓ 步进与滚轮防误改）及带 +/- 按钮的 .wb-number-control 步进器。', 'sliders',
  h('div', { class: 'ds-grid' },
    h('div', { class: 'ds-stack' },
      h('h3', {}, '.wb-number-control 步进器'),
      integerField,
      decimalField,
      field('禁用步进器', disabledControl.el, '输入框与 +/- 按钮同步禁用。')),
    h('div', { class: 'ds-stack' },
      h('h3', {}, '原生 input[type=number]'),
      countField,
      field('只读数字字段', h('input', { type: 'number', value: '250', readOnly: true, 'aria-label': '只读数字样例' }), '只读状态保留数值对齐与边框。'))),
  numberStatus,
  notes('所有数字字段均使用真实 input[type=number]（tabular-nums），CSS 隐藏浏览器原生 spinner 箭头但保留 ↑/↓ 键盘步进。',
    'guardNumberWheel 在输入聚焦时拦截 wheel 事件防止误改；未聚焦时滚轮正常滚动页面。',
    'wb-number-control 的 +/- 按钮在宽屏精细指针下紧凑垂直排列；≤760px 或 coarse 触控下转为横排 ≥44×44px 命中区。',
    '输入 0、负值或非数字字符时保留无效原文并显示错误，不静默回退；改为合法值（如 100）后错误提示消失。')));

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
  const dialog = modal('确认删除配置', { dismiss: 'footer', equalActions: true, onClose: () => {
    activeLayer = null;
    actionGroupStatus.textContent = confirmed ? '已确认删除样例，未删除任何配置。' : '已取消删除样例，焦点返回触发按钮。';
  } });
  activeLayer = dialog;
  dialog.body.append(
    h('p', {}, '确定要删除配置「电商测试数据」吗？此操作不可撤销。'),
    h('p', { class: 'muted' }, '此处演示危险确认弹窗的 .wb-actions-equal 等宽页脚与 .btn.danger 按钮。'));
  dialog.actions.append(
    button('取消', dialog.close),
    button('确认删除', () => { confirmed = true; dialog.close(); }, { danger: true }));
}

let settingsDraftDirty = true;
const settingsActionGroup = createActionGroup([
  { label: '保存设置', action: () => {
    settingsDraftDirty = false;
    actionGroupStatus.textContent = '设置操作组：已模拟保存设置（未写入磁盘或接口）。';
  }, primary: true, glyph: 'save' },
  { label: '撤销修改', action: () => {
    settingsDraftDirty = false;
    actionGroupStatus.textContent = '设置操作组：已模拟撤销未保存修改。';
  } },
  { label: '恢复默认值', action: () => {
    settingsDraftDirty = true;
    actionGroupStatus.textContent = '设置操作组：已模拟恢复默认参数（待保存）。';
  }, text: true }
], { class: 'settings-actions', label: '设置表单操作组' });

const pairedActionsSample = pairedActions(
  { label: '取消', action: () => { actionGroupStatus.textContent = '成对操作栏：已点击「取消」。'; } },
  { label: '确认应用', action: () => { actionGroupStatus.textContent = '成对操作栏：已点击「确认应用」。'; }, primary: true, glyph: 'check' },
  { label: '弹窗页脚成对操作演示' }
);

root.append(section('actions', '按钮与操作组', '补充危险操作（.btn.danger）、文字按钮（.btn.text）、确认弹窗等宽成对操作及设置表单操作组。', 'save',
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
  notes('danger 按钮使用 --danger / --danger-border tokens，与普通按钮共用圆角与焦点轮廓。',
    '确认弹窗使用 modal({ dismiss: "footer", equalActions: true })，页脚仅保留单一退出路径并等宽对齐。',
    'pairedActions 默认启用 .wb-actions-equal，窄屏按钮文字自然换行且触控最小高度 44px。',
    '设置表单操作组通过 createActionGroup 组织保存（主操作）、撤销修改（次操作）、恢复默认值（文字操作）三级层次。')));

// ─── Select All with Checkbox & Visible Count ───
const selectAllStatus = status('全选样例：当前 2 / 5 项已选中，表头复选框处于半选（indeterminate）状态。');

const selectAllCheckbox = h('input', { type: 'checkbox', 'aria-label': '全选当前可见表' });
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
  const cb = h('input', { type: 'checkbox', checked: item.checked, 'data-row-item': '', 'aria-label': `选择 ${item.name}` });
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
    const actionText = action === 'select-all' ? '全选可见项' : action === 'clear' ? '清空可见项' : '切换单项';
    selectAllStatus.textContent = `${actionText}：当前可见 ${selectedCount} / ${totalCount} 已选（表头状态：${state}）。`;
  }
});
disposables.push(selectAllController);

const selectFilterInput = h('input', {
  type: 'search',
  value: '',
  placeholder: '按表名筛选（如 order）…',
  'aria-label': '筛选全选样例表名',
  oninput: () => {
    selectFilterQuery = selectFilterInput.value.trim().toLowerCase();
    let visibleTotal = 0;
    for (const entry of selectRowEntries) {
      const match = !selectFilterQuery || entry.item.name.toLowerCase().includes(selectFilterQuery);
      entry.tr.hidden = !match;
      if (match) visibleTotal++;
    }
    selectAllEmpty.hidden = visibleTotal > 0;
    const { state, selectedCount, totalCount } = selectAllController.sync();
    selectAllStatus.textContent = `筛选更新：当前可见 ${selectedCount} / ${totalCount} 已选（表头状态：${state}）。`;
  }
});

const resetSelectSample = button('恢复半选初始态', () => {
  selectFilterInput.value = '';
  selectFilterQuery = '';
  for (const entry of selectRowEntries) {
    entry.tr.hidden = false;
    entry.cb.checked = entry.item.checked;
  }
  selectAllEmpty.hidden = true;
  const { state, selectedCount, totalCount } = selectAllController.sync();
  selectAllStatus.textContent = `已恢复初始半选状态：${selectedCount} / ${totalCount} 已选（${state}）。`;
}, { small: true });

root.append(section('selectall', '全选与计数', '表头复选框与行级复选框联动，支持 indeterminate 半选点击转全选、再点转清空，并同步当前可见计数。', 'check',
  h('div', { class: 'ds-select-panel' },
    h('div', { class: 'ds-select-toolbar' },
      h('div', { class: 'search ds-select-filter' }, icon('search'), selectFilterInput),
      resetSelectSample,
      selectAllCount),
    h('div', { class: 'ds-select-table-wrap' }, selectAllTable, selectAllEmpty)),
  selectAllStatus,
  notes('初始加载即有 2 / 5 勾选，可直接验证 :indeterminate 横杠外观与禁用前状态。',
    '点击半选（indeterminate）表头复选框会先转为全选所有可见行（5 / 5），再次点击才会清空（0 / 5）。',
    '输入筛选关键词（例如 order）时，表头复选框与可见计数仅统计当前可见行，不影响被隐藏行的勾选状态。',
    '所有复选框继续保持 17px 柔边、可见勾号/横杠及独立 :focus-visible 外圈。')));

// ─── JSON Disclosure & Multi-Layer Scroll Sandbox ───
const disclosureStatus = status('JSON 折叠区与多层滚动沙盒。可展开代码区、用 Tab 聚焦滚动容器并测试滚动移交。');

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
        { name: 'status', generator: 'choice', params: { choices: ['pending', 'paid', 'shipped', 'delivered'] } }
      ]
    }
  ]
}, null, 2);

const disclosureCard = createDisclosureCard({
  title: 'config.json · 共享折叠卡片样例（默认收起）',
  description: '展开查看完整 JSON。验证收起/展开连续外框、顶部圆角衔接，以及 <pre tabindex="0"> 独立键盘滚动。',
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

// Three-level nested scroll sandbox: Page -> Data List (.wb-scroll-box[tabindex="0"]) -> JSON Code (.wb-disclosure-card pre[tabindex="0"])
const sandboxItems = Array.from({ length: 14 }, (_, index) =>
  h('li', {}, `${String(index + 1).padStart(2, '0')} · ${['users', 'orders', 'products', 'order_items', 'audit'][index % 5]} · 写入 ${100 + index * 25} 行（第 2 层列表项）`));

const nestedSnapshotCard = createDisclosureCard({
  title: '第 3 层 · 嵌套运行快照 JSON（<pre tabindex="0"> 独立滚动）',
  description: '位于第 2 层可滚动列表内，用于验证嵌套滚动移交、焦点环内缩不裁切与滑块活跃加深。',
  code: jsonSample,
  codeLabel: '嵌套快照 JSON 代码区',
  open: true,
  class: 'ds-nested-disclosure'
});
disposables.push(nestedSnapshotCard);

const scrollSandbox = h('div', {
  class: 'ds-scroll-sandbox wb-scroll-box wb-scroll-region',
  tabindex: '0',
  role: 'region',
  'aria-label': '第 2 层数据列表嵌套滚动验收沙盒'
},
h('div', { class: 'ds-scroll-sandbox-head' },
  h('h4', {}, '第 2 层 · 页面 / 数据列表 / JSON 代码 三层嵌套滚动沙盒'),
  h('p', { class: 'muted' }, '在 JSON 内滚到底部应把滚轮移交给数据列表，列表到底后再移交给页面。')),
h('ol', { class: 'ds-scroll-data-list' }, ...sandboxItems.slice(0, 7)),
nestedSnapshotCard.el,
h('ol', { class: 'ds-scroll-data-list', start: '8' }, ...sandboxItems.slice(7)));

const sandboxScrollTracker = trackScrollActivity(scrollSandbox);
disposables.push(sandboxScrollTracker);

root.append(section('disclosure', 'JSON 折叠与滚动', '使用共享 .wb-disclosure-card 与 trackScrollActivity 展示带完整外缘的折叠代码区及三层嵌套滚动沙盒。', 'code',
  h('div', { class: 'ds-stack' },
    disclosureCard.el,
    yamlCard.el),
  scrollSandbox,
  disclosureStatus,
  notes('收起和展开 .wb-disclosure-card 时均有完整连续 1px 外框；展开时 summary 仅上角圆角并衔接底部分割线。',
    '<pre tabindex="0"> 与 .wb-scroll-box[tabindex="0"] 聚焦时使用内缩焦点环（outline-offset: -2px），不被容器边缘裁切。',
    '滑动时 trackScrollActivity 设置 data-scrolling="true"，scrollbars.css 使滑块短暂加深，停滚约 650ms 后恢复；prefers-reduced-motion 下不启用活跃态。',
    '在三层沙盒中先在 JSON <pre> 滚动，到达端点后继续滚轮应移交到第 2 层数据列表，列表到达端点后再移交到第 1 层页面。')));

// ─── Pickers ───
const providerStatus = status('已提交值：Faker');
const provider = createDropdown({
  value: 'faker', label: '数据生成引擎',
  options: [{ value: 'faker', label: 'Faker' }, { value: 'mimesis', label: 'Mimesis' },
    { value: 'unavailable', label: '不可用选项 · 状态样例', disabled: true }],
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
  value: 'zh_CN', label: '数据语言与地区', options: localeOptions,
  onChange: value => {
    const chosen = localeOptions.find(option => option.value === value);
    localeStatus.textContent = `已提交值：${chosen?.label || value}（${value}）`;
  }
});
const dateStatus = status('已提交日期：2026-09-26');
const datePicker = createDatePicker({ value: '2026-09-26', label: '起始日期样例',
  onChange: value => { dateStatus.textContent = `已提交日期：${value || '未设置'}`; }
});
disposables.push(provider, locale, datePicker);
root.append(section('pickers', '下拉与日期', '这里使用正式下拉和日历。展开后可以直接检查选中、探索和提交之间的区别。', 'sliders',
  h('div', { class: 'ds-grid rule-editor' },
    h('div', {}, field('数据生成引擎', provider.el), providerStatus,
      field('数据语言与地区', locale.el, '12 项固定样例，供滚动验收；不代表已安装引擎的支持列表，也不改变界面语言。'), localeStatus),
    h('div', {}, h('div', { class: 'control' }, h('p', { class: 'muted' }, '起始日期'), datePicker.el), dateStatus)),
  notes('下拉展开后用方向键探索，已提交值与勾号保持不变；Enter 或 Tab 提交，Escape 取消。',
    '活动项为浅灰，已选项保留浅绿底和勾号；两者重合时也能区分正在浏览与已经提交。',
    '展开“数据语言与地区”，用滚轮或上下按钮浏览；点击箭头只滚动，不改变已提交值，悬停不会自动滚动。',
    '短菜单不显示滚动按钮；长菜单到达端点后相应箭头消失，列表位置应保持稳定。Home / End 仍能浏览首尾。',
    '高对比度下恢复原生滑块并隐藏上下按钮；页面与表格的滚动条仍保留。',
    '日历方向键逐日或逐周移动，Page Up / Page Down 切月；Escape 只关闭日历并返回触发点。',
    '输入 2026-02-30 检查错误保留，再改为有效日期；未通过校验的日期不会成为已提交值。',
    '窄屏、滚动和浮层靠近窗口边缘时，菜单与日历仍应完整可操作。')));

// ─── Layers ───
const layerStatus = status('当前样例规则：整数，最小值 18，起始日期 2026-09-26。');
function showConfirmation() {
  let confirmed = false;
  const dialog = modal('确认样例', { dismiss: 'footer', equalActions: true, onClose: () => {
    activeLayer = null;
    layerStatus.textContent = confirmed ? '已确认样例，未生成数据。' : '已关闭确认样例，焦点返回打开按钮。';
  } });
  activeLayer = dialog;
  dialog.body.append(h('p', { class: 'muted' }, '用于检查确认弹窗的材质、表名与等宽成对操作层级。以下为固定样例。'),
    h('ul', { class: 'wb-summary-plan' },
      h('li', {}, h('span', { class: 'execution-table' }, 'users'), h('span', {}, '100 行')),
      h('li', {}, h('span', { class: 'execution-table' }, 'orders'), h('span', {}, '250 行'))),
    h('details', {}, h('summary', {}, '查看样例说明'),
      h('p', {}, '此页没有数据库连接，也不会调用检查、预览或生成接口。')));
  dialog.actions.append(button('取消', dialog.close), button('确认示例', () => {
    confirmed = true;
    dialog.close();
  }, { primary: true, glyph: 'check' }));
}
function showYaml() {
  const dialog = modal('YAML 交互样例', { wide: true, onClose: () => {
    activeLayer = null;
    layerStatus.textContent = '已关闭 YAML 样例；正文滚动位置与打开按钮焦点应保持。';
  } });
  activeLayer = dialog;
  dialog.body.append(h('p', { class: 'muted' }, '可编辑的固定文本，用于检查代码字体与滚动稳定性。关闭后丢弃修改。'),
    h('textarea', { class: 'wb-code ds-code-sample', rows: 12, 'aria-label': 'YAML 样例文本', spellcheck: 'false',
      value: 'provider: faker\nlocale: zh_CN\nseed: 42\ntables:\n  - name: users\n    count: 100\n  - name: orders\n    count: 250\n' }));
}
function showDrawer() {
  const draft = { ...appliedRule };
  let applied = false;
  let minimumValid = true;
  let dateValid = true;
  const children = [];
  const dialog = modal('字段规则样例', { drawer: true, dismiss: 'footer', onClose: () => {
    children.forEach(component => component.destroy());
    activeLayer = null;
    layerStatus.textContent = `${applied ? '已应用到页面样例' : '已取消修改'}：${appliedRule.generator === 'integer' ? '整数' : '小数'}，最小值 ${appliedRule.minimum}，起始日期 ${appliedRule.date || '未设置'}。`;
  } });
  activeLayer = dialog;
  const apply = button('应用到样例', () => {
    appliedRule = { ...draft };
    applied = true;
    dialog.close();
  }, { primary: true, glyph: 'check' });
  const validity = () => { apply.disabled = !minimumValid || !dateValid; };
  const rule = createDropdown({ value: draft.generator, label: '取值规则',
    options: [{ value: 'integer', label: '整数' }, { value: 'decimal', label: '小数' }],
    onChange: value => { draft.generator = value; }
  });
  const error = h('small', { class: 'editor-error', id: 'ds-minimum-error' });
  const minimum = h('input', { type: 'number', min: '0', max: '1000000', step: '1', value: draft.minimum,
    'aria-describedby': 'ds-minimum-error', oninput: () => {
      const badInput = Boolean(minimum.validity?.badInput);
      minimumValid = !badInput && /^\d+$/.test(minimum.value) && Number(minimum.value) <= 1000000;
      if (minimumValid) {
        minimum.removeAttribute('aria-invalid');
        draft.minimum = minimum.value;
      } else minimum.setAttribute('aria-invalid', 'true');
      error.textContent = minimumValid ? '' : '请输入 0 至 1,000,000 的整数。';
      validity();
    }
  });
  const stopMinimumWheel = guardNumberWheel(minimum);
  const minimumField = field('最小值（type="number"）', minimum);
  minimumField.append(error);
  const date = createDatePicker({ value: draft.date, label: '样例规则起始日期',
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
root.append(section('layers', '弹窗与抽屉', '验证开合、背景锁定、内部滚动与焦点恢复，而不只看静态外观。', 'code',
  h('div', { class: 'ds-row' }, button('打开确认弹窗', showConfirmation, { glyph: 'check' }),
    button('编辑 YAML 样例', showYaml, { glyph: 'code' }), button('打开规则抽屉', showDrawer, { glyph: 'sliders' })),
  layerStatus,
  notes('连续打开和关闭 YAML 样例：页面左右位置、当前阅读位置不能跳动。',
    'Tab / Shift+Tab 留在当前浮层；关闭后回到打开它的按钮。背景控件不能被操作。',
    '抽屉内数字输入使用真实 type=number 与滚轮防护；无效输入保留原文并禁用应用，取消不修改样例。',
    '先关闭日历或下拉，再关闭抽屉；每层分别恢复焦点，不能一次 Escape 关闭两层。')));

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
const graph = createSchemaGraph({ schema: fixture, focus: 'orders',
  onSelect: name => {
    graphStatus.textContent = `当前查看 ${name}。固定样例范围仍为 orders 100 行、order_items 250 行。`;
    return true;
  },
  onEdge: edge => {
    graphStatus.textContent = `列映射：${edge.source}.${edge.sourceColumns.join(' + ')} → ${edge.target}.${edge.targetColumns.join(' + ')}。`;
  }
});
disposables.push(graph);
root.append(section('relationships', '关系图', '正式关系图组件，使用 5 张表、3 条外键的固定结构。仅检查浏览行为。', 'schema',
  graph.toolbar, graph.el, graphStatus,
  notes('点节点切换当前查看对象，固定生成范围不改变；点连线显示真实样例列映射。选中表或关系只有一次短促的高亮反馈，不移动节点或箭头；减少动态效果时直接切换。',
    '搜索、整库 / 依赖路径、缩放、100% 阅读、展开和字段标签均可操作。百分比可直接输入：Enter 或移开焦点应用，Esc 恢复；越界输入须说明有效范围且保持图形比例。',
    '静态按钮与输入共用轻高光和短阴影；已选路径悬停后仍保留浅色选中态。',
    'orders → order_items 应直连；products → order_items 应从下方短路径接入，不穿过 orders，也不绕到顶部。',
    '在 125% / 150% 系统缩放下静置画布；节点与滚动条不得反复移动或出现。',
    '橙色图例分别解释检查涉及的表与引用关系，不表示已有数据损坏；箭头静态表达依赖方向，不暗示实时流动。',
    '关系图包含仅引用和其他表状态；“检查问题”为空仅表示此固定样例未提供问题，不表示业务检查通过。')));

// ─── References ───
const references = [
  ['Apple HIG · Materials', 'https://developer.apple.com/design/human-interface-guidelines/materials', '官方原则：玻璃用于导航和控制，内容层保持清晰。'],
  ['Microsoft · Materials in Windows', 'https://learn.microsoft.com/en-us/windows/apps/design/signature-experiences/materials', '官方原则：区分长期背景材质与临时浮层。'],
  ['Microsoft · WinUI Gallery', 'https://github.com/microsoft/WinUI-Gallery', '官方原生交互样例：组件、代码和可访问性共同呈现。'],
  ['Microsoft · Fluent UI', 'https://github.com/microsoft/fluentui', '官方 Web 参考：复用状态、交互与设计变量的组织方式。'],
  ['社区 · Liquid Glass React', 'https://github.com/rdev/liquid-glass-react', '仅作折射视觉参考；作者说明 Safari / Firefox 不显示位移效果。本项目未引入此依赖。']
];
root.append(section('references', '设计依据', '采用共同的层级与交互原则，保留 sqlseed 自己的跨平台组件。', 'link',
  h('ol', { class: 'ds-source-list' }, references.map(([title, url, description]) => h('li', {},
    h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, title), h('p', { class: 'muted' }, description)))),
  h('p', {}, '本页是持续维护的交互参考，不是“所有平台已经验收通过”的报告。视觉、键盘、缩放和系统回退仍需逐项实测。')));
root.append(h('p', { class: 'muted ds-end' }, '所有示例共用正式 style.css 与组件模块。刷新本页会恢复固定初始值。'));
stageIndicator = createSegmentIndicator(stageSample);
disposables.push(stageIndicator);

window.addEventListener('pagehide', event => {
  if (event.persisted) return;
  activeLayer?.close();
  disposables.forEach(component => component.destroy());
  if (loadingTimer !== null) clearTimeout(loadingTimer);
  stopCountWheel();
});
