// Shared read-only retail.db / orders fixture aligned with #52 review prototypes.
export const ORDER_WORKBENCH_FIXTURE = Object.freeze({
  db: 'retail.db',
  dialect: 'SQLite',
  provider: 'base',
  locale: 'en_US',
  table: 'orders',
  count: 100,
  defaultField: 'status',
  defaultPreviewCount: 10,
  tables: ['customers', 'order_items', 'orders', 'products'],
  systemFields: [{ name: 'rowid', label: '系统字段' }],
  columns: [
    {
      name: 'order_no',
      meta: 'INTEGER · NOT NULL',
      generator: 'integer',
      rule: '规则：整数',
      detail: '100000—999999',
      params: { min_value: 100000, max_value: 999999 }
    },
    {
      name: 'customer_name',
      meta: 'TEXT · NOT NULL',
      generator: 'choice',
      rule: '规则：枚举',
      detail: '陈思远 / 李安 / 沈嘉宁 / 周衡 / 张悦 / 宋昕 / 唐川 / 刘瑞雪 / 叶子涵 / 林语',
      choices: ['陈思远', '李安', '沈嘉宁', '周衡', '张悦', '宋昕', '唐川', '刘瑞雪', '叶子涵', '林语'],
      params: {
        choices: ['陈思远', '李安', '沈嘉宁', '周衡', '张悦', '宋昕', '唐川', '刘瑞雪', '叶子涵', '林语']
      }
    },
    {
      name: 'status',
      meta: 'TEXT · NOT NULL',
      generator: 'choice',
      rule: '规则：枚举',
      detail: 'pending / paid / shipped / refunded',
      choices: ['pending', 'paid', 'shipped', 'refunded'],
      params: {
        choices: ['pending', 'paid', 'shipped', 'refunded']
      }
    },
    {
      name: 'amount_cents',
      meta: 'INTEGER · NOT NULL',
      generator: 'integer',
      rule: '规则：整数',
      detail: '199—99999',
      params: { min_value: 199, max_value: 99999 }
    },
    {
      name: 'created_at',
      meta: 'DATETIME · NOT NULL',
      generator: 'datetime',
      rule: '规则：日期时间',
      detail: '使用生成器默认参数',
      params: { start_date: '2000-01-01', end_date: '2025-12-31' }
    }
  ],
  rows: [
    ['381350', '陈思远', 'refunded', '48829', '2018-04-01T01:14:23'],
    ['247084', '沈嘉宁', 'refunded', '24204', '2015-07-11T16:00:15'],
    ['761437', '陈思远', 'pending', '71519', '2017-05-14T15:56:41'],
    ['111642', '周衡', 'pending', '21039', '2007-08-22T17:32:38'],
    ['341829', '张悦', 'refunded', '65616', '2018-08-29T04:28:18'],
    ['999088', '陈思远', 'refunded', '12135', '2025-10-30T14:22:55'],
    ['803779', '宋昕', 'paid', '18848', '2017-10-22T18:56:55'],
    ['802368', '叶子涵', 'paid', '36900', '2004-02-27T11:43:45'],
    ['293480', '唐川', 'refunded', '78690', '2001-04-11T07:20:58'],
    ['104493', '周衡', 'refunded', '60057', '2005-12-31T06:14:45']
  ]
});
