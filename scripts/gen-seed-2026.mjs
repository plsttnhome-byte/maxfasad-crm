// Generates supabase/demo/seed_2026.sql — «бізнес Макса з 1 січня 2026» for the TEST project only.
// Deterministic (no randomness), plain Node, no dependencies:
//   node scripts/gen-seed-2026.mjs            → writes supabase/demo/seed_2026.sql and prints a report
//   node scripts/gen-seed-2026.mjs --report   → only the report (nothing is written)
//
// The generator describes the year declaratively (clients, objects, materials by facade area, payments,
// expenses, sales, write-offs, edits and cancellations), orders every statement by business date and
// replays it with its own copy of the CRM stock rules (recost_item: business date → receipts first →
// seq; FIFO batches, partial take = round(take × value / qty, 2), manual write-off price spread over
// the remaining batches by the largest remainder). It refuses to write the SQL when:
//   - stock would go below zero, a payment total would exceed the object price, a business date is
//     after LAST_DAY, a record is added to a completed object;
//   - a NEW record would re-cost earlier records (the history of the CRM must only show real edits);
//   - an edit would change a completed object's costs unless that correction is planned.
// The SQL checks the same numbers again inside the database (any difference → exception → rollback).
import { writeFileSync } from 'node:fs'

const LAST_DAY = '2026-12-05' // nothing later (today is 07.12.2026, business dates ≤ today)
const OUT = new URL('../supabase/demo/seed_2026.sql', import.meta.url)
const REPORT_ONLY = process.argv.includes('--report')

// ================================ helpers ================================
const addDays = (d, n) => {
  const t = new Date(d + 'T00:00:00Z')
  t.setUTCDate(t.getUTCDate() + n)
  return t.toISOString().slice(0, 10)
}
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000)
const K = (uah) => Math.round(uah * 100) // money → kopecks
const Q = (q) => Math.round(q * 1000) // quantity → thousandths
/** round(num / den) half away from zero, exact for safe integers */
const roundDiv = (num, den) => {
  const s = Math.sign(num) * Math.sign(den)
  const a = Math.abs(num)
  const b = Math.abs(den)
  let q = Math.floor(a / b)
  while (q * b > a) q--
  while ((q + 1) * b <= a) q++
  return s * (2 * (a - q * b) >= b ? q + 1 : q)
}
/** trunc(num / den) toward zero, exact */
const truncDiv = (num, den) => {
  const s = Math.sign(num) * Math.sign(den)
  const a = Math.abs(num)
  const b = Math.abs(den)
  let q = Math.floor(a / b)
  while (q * b > a) q--
  while ((q + 1) * b <= a) q++
  return s * q
}
const money = (k) =>
  (k < 0 ? '-' : '') +
  Math.floor(Math.abs(k) / 100) +
  '.' +
  String(Math.abs(k) % 100).padStart(2, '0')
const qty = (m) => {
  const s =
    (m < 0 ? '-' : '') +
    Math.floor(Math.abs(m) / 1000) +
    '.' +
    String(Math.abs(m) % 1000).padStart(3, '0')
  return s.replace(/\.?0+$/, '')
}
const sq = (s) => "'" + String(s).replaceAll("'", "''") + "'"
const uah = (k) =>
  (k / 100).toLocaleString('uk-UA', { minimumFractionDigits: 0, maximumFractionDigits: 2 })
const fail = (msg) => {
  throw new Error(msg)
}

// ================================ items ================================
// key, name, unit, group, min stock, sale price, purchase lot, usual purchase, prices from Jan / Apr / Jul / Oct
const ITEM_ROWS = [
  ['f50', 'Пінопласт ПСБ-С 25, 50 мм', 'м²', 'Утеплювач', 80, 140, 50, 360, [95, 99, 104, 108]],
  ['f100', 'Пінопласт ПСБ-С 25, 100 мм', 'м²', 'Утеплювач', 40, 260, 50, 300, [185, 192, 199, 205]],
  ['w50', 'Мінвата фасадна 50 мм', 'м²', 'Утеплювач', 30, 230, 30, 180, [170, 176, 182, 188]],
  ['w100', 'Мінвата фасадна 100 мм', 'м²', 'Утеплювач', 30, 420, 30, 180, [320, 330, 342, 350]],
  ['xps', 'XPS 50 мм для цоколя', 'м²', 'Утеплювач', 10, 340, 20, 40, [260, 268, 275, 282]],
  [
    'gf',
    'Клей для пінопласту, 25 кг',
    'мішок',
    'Клеї та піна',
    15,
    420,
    10,
    120,
    [310, 318, 330, 338],
  ],
  ['gw', 'Клей для мінвати, 25 кг', 'мішок', 'Клеї та піна', 10, 480, 10, 60, [360, 368, 380, 390]],
  [
    'pf',
    'Піна-клей для утеплювача, балон',
    'шт',
    'Клеї та піна',
    6,
    380,
    12,
    12,
    [290, 295, 300, 305],
  ],
  [
    'pk',
    'Штукатурка «короїд» 2 мм, 25 кг',
    'мішок',
    'Штукатурки',
    8,
    650,
    10,
    50,
    [480, 490, 510, 520],
  ],
  [
    'pb',
    'Штукатурка «баранець» 1,5 мм, 25 кг',
    'мішок',
    'Штукатурки',
    8,
    640,
    10,
    50,
    [470, 480, 498, 510],
  ],
  [
    'mesh',
    'Сітка фасадна 160 г/м², рулон 50 м²',
    'рулон',
    'Сітка та кріплення',
    2,
    1600,
    1,
    12,
    [1200, 1230, 1260, 1290],
  ],
  [
    'd120',
    'Дюбель-парасолька 10×120, уп. 50 шт',
    'упаковка',
    'Сітка та кріплення',
    6,
    330,
    5,
    40,
    [230, 236, 242, 248],
  ],
  [
    'd160',
    'Дюбель-парасолька 10×160, уп. 50 шт',
    'упаковка',
    'Сітка та кріплення',
    5,
    400,
    5,
    30,
    [290, 298, 305, 312],
  ],
  [
    'corner',
    'Кутник ПВХ з сіткою',
    'м',
    'Сітка та кріплення',
    50,
    28,
    50,
    150,
    [18, 18.5, 19, 19.5],
  ],
  [
    'pr',
    'Ґрунтовка глибокого проникнення, 10 л',
    'відро',
    'Ґрунтовки та фарба',
    3,
    560,
    2,
    12,
    [420, 430, 440, 450],
  ],
  [
    'pq',
    'Ґрунтовка кварцова, 15 кг',
    'відро',
    'Ґрунтовки та фарба',
    3,
    850,
    2,
    8,
    [650, 665, 680, 695],
  ],
  [
    'paint',
    'Фарба фасадна силіконова',
    'л',
    'Ґрунтовки та фарба',
    20,
    290,
    10,
    120,
    [210, 215, 222, 228],
  ],
]
const ITEMS = Object.fromEntries(
  ITEM_ROWS.map(([key, name, unit, group, min, sale, lot, buy, prices]) => [
    key,
    {
      key,
      name,
      unit,
      group,
      min: Q(min),
      sale: K(sale),
      lot: Q(lot),
      buy: Q(buy),
      prices: prices.map(K),
      v: 'i_' + key,
    },
  ]),
)
const priceAt = (item, date) =>
  ITEMS[item].prices[Math.min(3, Math.floor((Number(date.slice(5, 7)) - 1) / 3))]

// ================================ clients ================================
const CLIENTS = {
  kov: ['Олена Коваль', '067 000 00 01', 'Приватні будинки: Ірпінь, потім Вишневе'],
  pet: ['Іван Петренко', '050 000 00 02', ''],
  bud: ['ТОВ «Будмайстер»', '044 000 00 03', 'Генпідрядник, платить етапами'],
  hna: ['Марія Гнатюк', '063 000 00 04', ''],
  bon: ['Сергій Бондар', '097 000 00 05', ''],
  osb: ['ОСББ «Зелений гай»', '044 000 00 06', 'Голова правління — Ніна Василівна'],
  mel: ['Андрій Мельник', '068 000 00 07', ''],
  tka: ['ФОП Ткаченко Р. В.', '095 000 00 08', 'Магазини у Фастові'],
  oli: ['Віктор Олійник', '067 000 00 09', 'Будує котеджі в Боярці на продаж'],
  she: ['Наталія Шевчук', '093 000 00 10', ''],
  kra: ['Юлія Кравченко', '066 000 00 11', ''],
  dah: ['ПП «Дах-Сервіс»', '044 000 00 12', 'Покрівельники; іноді купують матеріали'],
}

// ================================ objects ================================
// key, client, address, facade m², insulation, finish (k короїд / b баранець), paint, XPS m², start, completed (null = in work), options
const OBJECT_ROWS = [
  [
    'A01',
    'kov',
    'Ірпінь, вул. Садова 10',
    150,
    'f50',
    'k',
    true,
    15,
    '2026-02-16',
    '2026-03-27',
    { est: 'approved', tools: ['Диски для болгарки, валики', 900] },
  ],
  [
    'A02',
    'pet',
    'Буча, вул. Вокзальна 5',
    110,
    'w100',
    'k',
    false,
    0,
    '2026-03-02',
    '2026-04-10',
    {},
  ],
  [
    'A03',
    'bud',
    'Гостомель, вул. Мирна 2',
    220,
    'f100',
    'b',
    true,
    20,
    '2026-03-09',
    '2026-04-30',
    { est: 'approved' },
  ],
  [
    'A04',
    'hna',
    'Київ, вул. Лісова 45',
    90,
    'f50',
    'k',
    true,
    0,
    '2026-03-23',
    '2026-04-24',
    {
      rate: 780,
      sub: ['Ремонт карниза', 6000],
      unpaid: 8000,
      notes: 'Ціну занизили, додатково ремонт карниза',
    },
  ],
  [
    'A05',
    'bon',
    'Ворзель, вул. Курортна 3',
    130,
    'w50',
    'k',
    false,
    0,
    '2026-04-06',
    '2026-05-15',
    { est: 'approved' },
  ],
  [
    'A06',
    'osb',
    'Бровари, вул. Незалежності 14',
    320,
    'f100',
    'b',
    true,
    30,
    '2026-04-13',
    '2026-06-12',
    { est: 'approved', rateAdj: -60, sub: ['Монтаж відливів', 9000] },
  ],
  [
    'A07',
    'kov',
    'Вишневе, вул. Київська 7',
    100,
    'f50',
    'b',
    false,
    0,
    '2026-04-27',
    '2026-05-29',
    {},
  ],
  [
    'A08',
    'bud',
    'Бородянка, вул. Центральна 12',
    240,
    'f50',
    'k',
    true,
    25,
    '2026-05-04',
    '2026-06-19',
    { est: 'approved', tools: ['Кельми, шпателі', 1200] },
  ],
  [
    'A09',
    'mel',
    'Ірпінь, вул. Університетська 2',
    140,
    'w100',
    'k',
    true,
    15,
    '2026-05-11',
    '2026-06-26',
    {},
  ],
  [
    'A10',
    'tka',
    'Фастів, вул. Шевченка 30',
    180,
    'f100',
    'b',
    false,
    0,
    '2026-05-25',
    '2026-07-10',
    { est: 'approved', sub: ['Відкоси вікон', 7500] },
  ],
  [
    'A11',
    'oli',
    'Боярка, вул. Хрещатик 21',
    120,
    'f50',
    'k',
    false,
    12,
    '2026-06-01',
    '2026-07-10',
    {},
  ],
  [
    'A12',
    'oli',
    'Боярка, вул. Хрещатик 23',
    120,
    'f50',
    'k',
    false,
    12,
    '2026-06-15',
    '2026-07-24',
    {},
  ],
  [
    'A13',
    'osb',
    'Бровари, вул. Гагаріна 8',
    280,
    'f100',
    'b',
    true,
    30,
    '2026-06-22',
    '2026-08-14',
    { est: 'approved', rateAdj: -60, tools: ['Терки, валики', 1100] },
  ],
  [
    'A14',
    'she',
    'Біла Церква, вул. Леваневського 50',
    160,
    'w50',
    'k',
    true,
    0,
    '2026-07-06',
    '2026-08-21',
    {},
  ],
  [
    'A15',
    'bud',
    'Обухів, вул. Київська 120',
    200,
    'f50',
    'b',
    false,
    20,
    '2026-07-13',
    '2026-08-28',
    { est: 'approved' },
  ],
  [
    'A16',
    'kra',
    'Вишгород, вул. Шолуденка 3',
    95,
    'f50',
    'k',
    true,
    0,
    '2026-07-27',
    '2026-09-04',
    { rate: 950, unpaid: 10000 },
  ],
  [
    'A17',
    'oli',
    'Боярка, вул. Хрещатик 25',
    120,
    'f50',
    'k',
    false,
    12,
    '2026-08-03',
    '2026-09-11',
    {},
  ],
  [
    'A18',
    'mel',
    'Ірпінь, вул. Соборна 77',
    130,
    'w100',
    'b',
    false,
    0,
    '2026-08-17',
    '2026-09-25',
    { tools: ['Валики, кельми', 1300] },
  ],
  [
    'A19',
    'bon',
    'Макарів, вул. Шевченка 9',
    110,
    'f100',
    'k',
    true,
    10,
    '2026-08-24',
    '2026-10-02',
    { est: 'approved' },
  ],
  [
    'A20',
    'tka',
    'Фастів, вул. Соборна 4',
    150,
    'f100',
    'b',
    false,
    0,
    '2026-09-07',
    '2026-10-23',
    { tools: ['Диски, свердла', 800] },
  ],
  [
    'A21',
    'bud',
    'Гостомель, вул. Свято-Покровська 60',
    210,
    'w50',
    'k',
    true,
    20,
    '2026-09-14',
    '2026-10-30',
    { est: 'approved', lastStageUnpaid: true },
  ],
  [
    'A22',
    'pet',
    'Буча, вул. Яблунська 11',
    100,
    'f50',
    'k',
    false,
    0,
    '2026-10-05',
    '2026-11-13',
    {},
  ],
  [
    'B01',
    'osb',
    'Бровари, вул. Київська 250',
    300,
    'f100',
    'b',
    true,
    30,
    '2026-10-12',
    null,
    { est: 'approved', rateAdj: -60 },
  ],
  ['B02', 'oli', 'Боярка, вул. Хрещатик 27', 120, 'f50', 'k', false, 12, '2026-10-26', null, {}],
  [
    'B03',
    'she',
    'Біла Церква, вул. Ярослава Мудрого 5',
    140,
    'w100',
    'k',
    false,
    0,
    '2026-11-02',
    null,
    { est: 'approved' },
  ],
  [
    'B04',
    'kra',
    'Вишгород, вул. Межигірського Спаса 6',
    90,
    'f50',
    'k',
    false,
    0,
    '2026-11-09',
    null,
    {},
  ],
  [
    'B05',
    'bud',
    'Обухів, вул. Миру 3',
    230,
    'f50',
    'b',
    false,
    20,
    '2026-11-16',
    null,
    { est: 'approved' },
  ],
  ['B06', 'hna', 'Ворзель, вул. Яблунева 1', 110, 'w50', 'k', false, 0, '2026-11-23', null, {}],
  [
    'B07',
    'mel',
    'Макарів, вул. Садова 3',
    100,
    'f100',
    'k',
    false,
    0,
    '2026-11-30',
    null,
    { est: 'draft' },
  ],
  [
    'B08',
    'dah',
    'Київ, вул. Підлісна 9',
    160,
    'f50',
    'b',
    false,
    0,
    '2026-12-04',
    null,
    { est: 'draft' },
  ],
]
const INS_NAME = {
  f50: 'пінопластом 50 мм',
  f100: 'пінопластом 100 мм',
  w50: 'мінватою 50 мм',
  w100: 'мінватою 100 мм',
}
const FIN_NAME = { k: '«короїд»', b: '«баранець»' }
const AREA_SCALE = 0.52
const BASE_RATE = { f50: 1090, f100: 1240, w50: 1290, w100: 1440 } // UAH per m² for the client
const BASE_LABOUR = { f50: 330, f100: 350, w50: 380, w100: 400 } // crew, UAH per m²

const OBJECTS = Object.fromEntries(
  OBJECT_ROWS.map(([key, client, address, rawArea, ins, fin, paint, rawXps, start, end, o]) => {
    // the table keeps the original plan; the year is scaled to a smaller business (owner, 07.12.2026)
    const area = Math.round((rawArea * AREA_SCALE) / 5) * 5
    const xps = Math.round(rawXps * AREA_SCALE)
    const rate = o.rate ?? BASE_RATE[ins] + (paint ? 120 : 0) + (o.rateAdj ?? 0)
    const labour = area * (BASE_LABOUR[ins] + (paint ? 60 : 0))
    const plannedEnd = end ?? addDays(start, Math.round(area / 6) + 12)
    return [
      key,
      {
        key,
        client,
        address,
        area,
        ins,
        fin,
        paint,
        xps,
        start,
        end,
        plannedEnd,
        o,
        v: 'o_' + key,
        price: K(area * rate),
        rate,
        labour: K(labour),
        notes:
          o.notes ??
          `Утеплення ${INS_NAME[ins]}, ${FIN_NAME[fin]}${paint ? ', фарбування' : ''}${xps ? ', цоколь XPS' : ''}`,
      },
    ]
  }),
)
const at = (ob, frac) => addDays(ob.start, Math.round(frac * days(ob.start, ob.plannedEnd)))

/** planned materials of an object: [frac, item, qty (thousandths), comment] */
function materials(ob) {
  const a = ob.area
  const foam = ob.ins.startsWith('f')
  const ins = ob.ins
  const insQty = Math.ceil(a * 1.05)
  const glue = foam ? 'gf' : 'gw'
  const glueAll = Math.ceil(a * (foam ? 0.34 : 0.4)) + (ob.xps ? Math.ceil(ob.xps * 0.2) : 0)
  const glue1 = a > 150 ? Math.round(glueAll * 0.55) : glueAll
  const dowel = ins === 'f50' || ins === 'w50' ? 'd120' : 'd160'
  const list = []
  if (a > 150) {
    const first = Math.round(insQty * 0.6)
    list.push([0.03, ins, first], [0.2, ins, insQty - first])
  } else list.push([0.03, ins, insQty])
  list.push([0.03, glue, glue1], [0.05, dowel, Math.ceil(a * (foam ? 0.12 : 0.16))])
  // the plinth is glued with the same glue; a separate corner record only where the facade is painted
  if (ob.xps) list.push([0.03, 'xps', Math.ceil(ob.xps * 1.05)])
  list.push([0.35, 'mesh', Math.ceil((a * 1.1) / 50)])
  if (glueAll > glue1) list.push([0.35, glue, glueAll - glue1])
  if (ob.paint) list.push([0.35, 'corner', Math.round((a * 0.25) / 5) * 5])
  // one primer before the plaster: deep primer under «короїд», quartz primer under «баранець»
  if (ob.fin === 'k') list.push([0.6, 'pr', Math.ceil(a * 0.04)])
  list.push(...(ob.fin === 'b' ? [[0.7, 'pq', Math.ceil(a * 0.025)]] : []), [
    0.7,
    ob.fin === 'k' ? 'pk' : 'pb',
    Math.ceil(a * (ob.fin === 'k' ? 0.11 : 0.1)),
  ])
  if (ob.paint) list.push([0.85, 'paint', Math.round(a * 0.3 * 2) / 2])
  return list.map(([f, item, q]) => [f, item, Q(q)])
}

// ================================ events ================================
// Phases inside one business day: purchases → their instant fixes → payments → expenses → usages →
// sales → write-offs → edits / cancellations → completions.
const PH = {
  purchase: 1,
  purchaseFix: 2,
  payment: 3,
  expense: 4,
  usage: 5,
  sale: 6,
  writeoff: 7,
  edit: 8,
  complete: 9,
}
const events = []
let evN = 0
let varN = 0
const newVar = (p) => `${p}${++varN}`
const ev = (date, phase, e) => {
  const x = { date, phase, n: ++evN, ...e }
  events.push(x)
  return x
}

const CAT = {
  work: 'c_work',
  sub: 'c_sub',
  tr: 'c_tr',
  rent: 'c_rent',
  tools: 'c_tools',
  other: 'c_other',
}

// ---------- objects: payments, expenses, usages, completion ----------
for (const ob of Object.values(OBJECTS)) {
  const o = ob.o
  const r1000 = (k) => Math.round(k / 100000) * 100000
  // payments
  if (ob.client === 'bud') {
    const st = r1000(ob.price * 0.3)
    ev(addDays(ob.start, -3), PH.payment, {
      kind: 'payment',
      obj: ob.key,
      amount: st,
      comment: '1-й етап (аванс)',
    })
    if (at(ob, 0.4) <= LAST_DAY)
      ev(at(ob, 0.4), PH.payment, { kind: 'payment', obj: ob.key, amount: st, comment: '2-й етап' })
    if (ob.end) {
      ev(addDays(ob.end, 5), PH.payment, {
        kind: 'payment',
        obj: ob.key,
        amount: st,
        comment: '3-й етап',
      })
      if (!o.lastStageUnpaid)
        ev(addDays(ob.end, 25), PH.payment, {
          kind: 'payment',
          obj: ob.key,
          amount: ob.price - 3 * st,
          comment: 'остаточний розрахунок',
        })
    }
  } else {
    const adv = r1000(ob.price * 0.4)
    const mid = r1000(ob.price * 0.3)
    ob.adv = ev(addDays(ob.start, -3), PH.payment, {
      kind: 'payment',
      obj: ob.key,
      amount: adv,
      comment: 'аванс',
    })
    if (ob.area >= 90 && at(ob, 0.5) <= LAST_DAY)
      ob.mid = ev(at(ob, 0.5), PH.payment, {
        kind: 'payment',
        obj: ob.key,
        amount: mid,
        comment: 'другий платіж',
      })
    if (ob.end) {
      const rest = ob.price - adv - (ob.mid ? mid : 0) - K(o.unpaid ?? 0)
      ev(addDays(ob.end, 3), PH.payment, {
        kind: 'payment',
        obj: ob.key,
        amount: rest,
        comment: o.unpaid ? 'частина; решту обіцяли пізніше' : 'остаточний розрахунок',
      })
    }
  }
  // expenses
  // small objects: Max brings the materials himself
  if (ob.area >= 80 || ob.key === 'A20')
    ob.delivery = ev(ob.start, PH.expense, {
      kind: 'expense',
      obj: ob.key,
      cat: 'tr',
      amount: K(800 + Math.round((ob.area * 6) / 100) * 100),
      title: 'Доставка матеріалів',
    })
  if (ob.area >= 100)
    ev(ob.start, PH.expense, {
      kind: 'expense',
      obj: ob.key,
      cat: 'rent',
      amount: K(Math.round((ob.area * 28) / 100) * 100),
      title: 'Оренда риштування',
    })
  // small objects: the crew is paid once, at the end
  const crewAdv = ob.area >= 90 ? Math.round((ob.labour * 0.4) / 10000) * 10000 : 0
  if (crewAdv && at(ob, 0.5) <= LAST_DAY)
    ob.crewAdv = ev(at(ob, 0.5), PH.expense, {
      kind: 'expense',
      obj: ob.key,
      cat: 'work',
      amount: crewAdv,
      title: 'Бригада — аванс',
    })
  if (o.tools && at(ob, 0.4) <= LAST_DAY)
    ob.tools = ev(at(ob, 0.4), PH.expense, {
      kind: 'expense',
      obj: ob.key,
      cat: 'tools',
      amount: K(o.tools[1]),
      title: o.tools[0],
    })
  if (o.sub && at(ob, 0.8) <= LAST_DAY)
    ev(at(ob, 0.8), PH.expense, {
      kind: 'expense',
      obj: ob.key,
      cat: 'sub',
      amount: K(o.sub[1]),
      title: o.sub[0],
    })
  if (ob.end)
    ob.crewFinal = ev(ob.end, PH.expense, {
      kind: 'expense',
      obj: ob.key,
      cat: 'work',
      amount: ob.labour - crewAdv,
      title: crewAdv ? 'Бригада — розрахунок' : 'Бригада',
    })
  // materials
  ob.usages = []
  for (const [f, item, q] of materials(ob)) {
    const d = at(ob, f)
    if (d > LAST_DAY) continue
    ob.usages.push(ev(d, PH.usage, { kind: 'usage', obj: ob.key, item, qty: q, comment: '', f }))
  }
  if (ob.end) ev(ob.end, PH.complete, { kind: 'complete', obj: ob.key })
}

// ---------- general expenses (no object) ----------
const general = (date, cat, amount, title, extra = {}) =>
  ev(date, PH.expense, { kind: 'expense', obj: null, cat, amount: K(amount), title, ...extra })
for (let m = 1; m <= 12; m++)
  general(`2026-${String(m).padStart(2, '0')}-01`, 'rent', 5000, 'Оренда складу')
;[1800, 2200, 3100, 3600, 4200, 4400, 4600, 4500, 4100, 3500, 2600].forEach((a, i) =>
  general(`2026-${String(i + 1).padStart(2, '0')}-25`, 'tr', a, 'Пальне'),
)
;[2500, 3000, 3000, 2500, 2000].forEach((a, i) =>
  general(
    `2026-${String(i + 4).padStart(2, '0')}-10`,
    'other',
    a,
    'Реклама в Facebook / Instagram',
  ),
)
general('2026-02-03', 'other', 3600, 'Сайт: хостинг і домен на рік')
for (const d of ['2026-04-20', '2026-07-15', '2026-10-12'])
  general(d, 'other', 900, 'OLX: просування оголошень')
for (const d of ['2026-01-30', '2026-04-30', '2026-07-31', '2026-10-30'])
  general(d, 'other', 1800, 'Бухгалтерські послуги')
general('2026-03-03', 'tools', 6200, 'Перфоратор')
general('2026-04-02', 'tools', 4800, 'Міксер будівельний')
general('2026-06-08', 'tools', 1500, 'Ремонт риштування (зварювання)')
general('2026-08-18', 'tools', 2200, 'Шпателі, валики, кельми')
ev('2026-10-30', PH.expense, {
  kind: 'expense',
  obj: null,
  cat: null,
  catName: 'Ремонт авто',
  amount: K(6400),
  title: 'Ремонт бусика',
})

// ---------- sales (only paid; list price = the item's sale price) ----------
const SALES = [
  [
    '2026-02-14',
    null,
    'Приватний покупець',
    3000,
    'знижка',
    [
      ['pk', 4],
      ['pr', 1],
    ],
  ],
  ['2026-03-21', 'dah', '', 4200, '', [['gf', 10]]],
  ['2026-04-18', null, 'Сусід з Ірпеня', 2800, '', [['f50', 20]]],
  [
    '2026-05-09',
    null,
    'Приватний покупець',
    2200,
    'знижка',
    [
      ['mesh', 1],
      ['d120', 2],
    ],
  ],
  ['2026-05-30', 'dah', '', 3840, '', [['gw', 8]]],
  ['2026-06-16', 'bon', '', 2900, '', [['paint', 10]]],
  ['2026-07-04', null, 'Приватний покупець', 3400, '', [['xps', 10]]],
  ['2026-07-25', null, 'Приватний покупець', 3700, 'знижка', [['f100', 15]]],
  [
    '2026-08-12',
    'dah',
    '',
    8000,
    'знижка',
    [
      ['pb', 10],
      ['pq', 2],
    ],
  ],
  [
    '2026-08-25',
    null,
    'Приватний покупець',
    1400,
    '',
    [['f50', 10]],
    'Записано помилково — продажу не було, гроші не отримували',
  ],
  ['2026-09-05', 'kra', '', 1120, '', [['pr', 2]]],
  [
    '2026-09-26',
    null,
    'Приватний покупець',
    2920,
    '',
    [
      ['corner', 50],
      ['pf', 4],
    ],
  ],
  [
    '2026-10-14',
    null,
    'Сусід з Гостомеля',
    5500,
    '',
    [
      ['pk', 6],
      ['mesh', 1],
    ],
  ],
  ['2026-11-06', 'dah', '', 4600, '', [['w50', 20]]],
  ['2026-11-27', null, 'Приватний покупець', 1200, '', [['d160', 3]]],
]
for (const [date, client, buyer, received, comment, lines, cancel] of SALES) {
  const s = ev(date, PH.sale, {
    kind: 'sale',
    v: newVar('s'),
    client,
    buyer,
    received: K(received),
    comment,
    lines: lines.map(([item, q]) => ({ item, qty: Q(q), list: ITEMS[item].sale })),
  })
  if (cancel) ev(date, PH.edit, { kind: 'saleCancel', ref: s, reason: cancel })
}

// ---------- write-offs ----------
ev('2026-03-12', PH.writeoff, {
  kind: 'writeoff',
  item: 'f50',
  qty: Q(6),
  uc: null,
  comment: 'Пошкоджено під час розвантаження',
})
const w2 = ev('2026-06-20', PH.writeoff, {
  kind: 'writeoff',
  item: 'gf',
  qty: Q(3),
  uc: null,
  comment: 'Намокли мішки',
})
ev('2026-06-22', PH.edit, {
  kind: 'writeoffEdit',
  ref: w2,
  qty: Q(2),
  uc: null,
  comment: 'Намокли мішки; один вдалося використати',
})
ev('2026-08-18', PH.writeoff, {
  kind: 'writeoff',
  item: 'w50',
  qty: Q(3),
  uc: K(230),
  comment: 'Намокла під дощем — неліквід (оцінка за ціною продажу)',
})
ev('2026-10-10', PH.writeoff, {
  kind: 'writeoff',
  item: 'mesh',
  qty: Q(1),
  uc: null,
  comment: 'Порвана при перевезенні',
})
const w5 = ev('2026-10-28', PH.writeoff, {
  kind: 'writeoff',
  item: 'gw',
  qty: Q(2),
  uc: null,
  comment: 'Порвані мішки',
})
ev('2026-10-28', PH.edit, { kind: 'writeoffCancel', ref: w5, reason: 'Знайшли — мішки цілі' })
ev('2026-11-20', PH.writeoff, {
  kind: 'writeoff',
  item: 'paint',
  qty: Q(4),
  uc: null,
  comment: 'Замерзла — зіпсована',
})

// ---------- edits and cancellations (business scenarios) ----------
const OB = OBJECTS
const usageOf = (obKey, item, nth = 0) =>
  OB[obKey].usages.filter((u) => u.item === item)[nth] ?? fail(`no usage ${obKey} ${item}`)
// A13: second glue record +4 bags the next day (before completion)
{
  const u = usageOf('A13', 'gf', 0)
  ev(addDays(u.date, 1), PH.edit, {
    kind: 'usageEdit',
    ref: u,
    qty: u.qty + Q(4),
    comment: 'Дорахували 4 мішки',
  })
}
// A15: wrong item recorded and cancelled the same day
{
  const ob = OB.A15
  const u = ev(addDays(ob.start, 2), PH.usage, {
    kind: 'usage',
    obj: 'A15',
    item: 'f100',
    qty: Q(10),
    comment: '',
  })
  ev(u.date, PH.edit, {
    kind: 'usageCancel',
    ref: u,
    reason: 'Помилково: на цей об’єкт — пінопласт 50 мм',
  })
}
// B02: the same record entered twice, the duplicate cancelled
{
  const first = usageOf('B02', 'gf', 0)
  const u = ev(first.date, PH.usage, {
    kind: 'usage',
    obj: 'B02',
    item: 'gf',
    qty: first.qty,
    comment: '',
  })
  ev(first.date, PH.edit, { kind: 'usageCancel', ref: u, reason: 'Записали двічі' })
}
// A09: 5 l of paint came back after completion (quantity only; correction +)
{
  const u = usageOf('A09', 'paint', 0)
  ev(addDays(OB.A09.end, 4), PH.edit, {
    kind: 'usageEdit',
    ref: u,
    qty: u.qty - Q(5),
    comment: u.comment,
    corr: 'A09',
  })
}
// A03: the crew got 3 000 more after completion (correction −3 000)
ev(addDays(OB.A03.end, 8), PH.edit, {
  kind: 'expenseEdit',
  ref: OB.A03.crewFinal,
  amount: OB.A03.crewFinal.amount + K(3000),
  corr: 'A03',
})
// A20: the client paid the delivery himself — the expense is cancelled after completion (correction +)
ev(addDays(OB.A20.end, 5), PH.edit, {
  kind: 'expenseCancel',
  ref: OB.A20.delivery,
  reason: 'Доставку оплатив клієнт',
  corr: 'A20',
})
// A18: tools returned to the shop before completion
ev(addDays(OB.A18.tools.date, 2), PH.edit, {
  kind: 'expenseCancel',
  ref: OB.A18.tools,
  reason: 'Повернули в магазин',
})
// A02: extra work agreed after completion: price +6 000, paid 5 days later
ev(addDays(OB.A02.end, 20), PH.edit, {
  kind: 'priceCorr',
  obj: 'A02',
  price: OB.A02.price + K(6000),
  corr: 'A02',
})
ev(addDays(OB.A02.end, 25), PH.payment, {
  kind: 'payment',
  obj: 'A02',
  amount: K(6000),
  comment: 'доплата за відкоси',
})
// A16: discount after a complaint about the colour: price −4 000 (still unpaid 6 000)
ev(addDays(OB.A16.end, 12), PH.edit, {
  kind: 'priceCorr',
  obj: 'A16',
  price: OB.A16.price - K(4000),
  corr: 'A16',
})
// A10: second payment typed 9 000 too high, fixed the next day
{
  const p = OB.A10.mid
  const right = p.amount
  p.amount = right + K(9000)
  ev(addDays(p.date, 1), PH.edit, { kind: 'paymentEdit', ref: p, amount: right })
}
// B01: the advance entered twice, the duplicate cancelled
{
  const p = OB.B01.adv
  const dup = ev(p.date, PH.payment, {
    kind: 'payment',
    obj: 'B01',
    amount: p.amount,
    comment: 'аванс',
  })
  ev(p.date, PH.edit, { kind: 'paymentCancel', ref: dup, reason: 'Дубль оплати' })
}
// a duplicated fuel expense, cancelled
{
  const e = general('2026-09-25', 'tr', 2000, 'Пальне')
  ev('2026-09-25', PH.edit, { kind: 'expenseCancel', ref: e, reason: 'Дубль запису' })
}

// ================================ purchases (by need) ================================
// January stock-up, then a purchase two days before the stock would not cover an outflow (or the
// minimum); quantities in whole lots, the price of that quarter.
const JANUARY = [
  ['2026-01-15', 'f50', 300],
  ['2026-01-15', 'gf', 60],
  ['2026-01-15', 'mesh', 6],
  ['2026-01-20', 'd120', 20],
  ['2026-01-20', 'pr', 8],
  ['2026-01-20', 'pk', 30],
  ['2026-01-22', 'paint', 60],
  ['2026-01-22', 'corner', 150],
]
{
  const flows = {} // item → [{date, q}] (outflows, the largest quantity a record ever has)
  for (const e of events) {
    if (e.kind === 'usage') (flows[e.item] ??= []).push({ date: e.date, q: e.qty })
    if (e.kind === 'writeoff') (flows[e.item] ??= []).push({ date: e.date, q: e.qty })
    if (e.kind === 'sale')
      for (const l of e.lines) (flows[l.item] ??= []).push({ date: e.date, q: l.qty })
    if (e.kind === 'usageEdit' && e.qty > e.ref.qty)
      (flows[e.ref.item] ??= []).push({ date: e.date, q: e.qty - e.ref.qty })
  }
  const bought = {}
  for (const [d, item, q] of JANUARY) {
    ev(d, PH.purchase, { kind: 'purchase', item, qty: Q(q), uc: priceAt(item, d), comment: '' })
    ;(bought[item] ??= []).push({ date: d, q: Q(q) })
  }
  for (const [item, list] of Object.entries(flows)) {
    const it = ITEMS[item]
    list.sort((a, b) => a.date.localeCompare(b.date))
    let stock = (bought[item] ?? []).reduce((s, b) => s + b.q, 0)
    let prevDate = '2026-01-12'
    for (const f of list) {
      // from October Max buys only when an object needs it: half a usual lot, or the need plus the minimum
      const late = f.date >= '2026-10-01'
      if (stock - f.q < (late ? 0 : Math.round(it.min / 2))) {
        const want = f.q - stock + it.min
        const q = Math.max(
          late ? Math.ceil(it.buy / 2 / it.lot) * it.lot : it.buy,
          Math.ceil(want / it.lot) * it.lot,
        )
        let d = addDays(f.date, -2)
        if (d < prevDate) d = prevDate
        ev(d, PH.purchase, { kind: 'purchase', item, qty: q, uc: priceAt(item, d), comment: '' })
        stock += q
      }
      stock -= f.q
      prevDate = f.date
    }
  }
}
// E1: the first glue purchase from May — the price by the invoice is 4 UAH higher (fixed 2 days later)
{
  const p = events
    .filter((e) => e.kind === 'purchase' && e.item === 'gf' && e.date >= '2026-05-01')
    .sort((a, b) => a.date.localeCompare(b.date) || a.n - b.n)[0]
  ev(addDays(p.date, 2), PH.edit, {
    kind: 'purchaseEdit',
    ref: p,
    uc: p.uc + K(4),
    comment: 'Ціна за накладною',
  })
}
// E2: a dowel purchase entered twice, the duplicate cancelled at once
{
  const p = ev('2026-06-15', PH.purchase, {
    kind: 'purchase',
    item: 'd120',
    qty: Q(10),
    uc: priceAt('d120', '2026-06-15'),
    comment: '',
  })
  ev('2026-06-15', PH.purchaseFix, {
    kind: 'purchaseCancel',
    ref: p,
    reason: 'Помилково записано двічі',
  })
}

// ================================ order ================================
events.sort((a, b) => a.date.localeCompare(b.date) || a.phase - b.phase || a.n - b.n)
// variables for records referenced later
for (const e of events)
  if (e.ref && !e.ref.v)
    e.ref.v = newVar(
      e.ref.kind === 'purchase'
        ? 'p'
        : e.ref.kind === 'usage'
          ? 'u'
          : e.ref.kind === 'writeoff'
            ? 'w'
            : e.ref.kind === 'payment'
              ? 'pay'
              : 'x',
    )

// ================================ simulation ================================
let seq = 0
const recs = {} // item → stock records
const cost = new Map() // stock record → current cost (kopecks)
const objState = Object.fromEntries(
  Object.values(OBJECTS).map((o) => [o.key, { price: o.price, paid: 0, done: false, final: null }]),
)
const payments = []
const expenses = []
const sales = []
const writeoffs = []
const corrections = [] // {obj, date, amount}
const evTimes = new Map() // date → count of edit events that day (17:00 + n min)
const itemState = {}

function fifo(item) {
  const list = (recs[item] ?? [])
    .filter((r) => r.active)
    .sort((a, b) => a.date.localeCompare(b.date) || a.ord - b.ord || a.seq - b.seq)
  const layers = []
  const costs = new Map()
  let q = 0
  let v = 0
  for (const r of list) {
    if (r.kind === 'purchase') {
      const val = roundDiv(r.qty * r.uc, 1000)
      layers.push({ date: r.date, seq: r.seq, rq: r.qty, rv: val })
      q += r.qty
      v += val
      continue
    }
    if (r.qty > q)
      fail(`Stock of ${item} would go below zero on ${r.date}: ${qty(q)} < ${qty(r.qty)}`)
    let need = r.qty
    let out = 0
    for (const l of layers) {
      if (l.rq <= 0) continue
      const take = Math.min(need, l.rq)
      const val = take === l.rq ? l.rv : roundDiv(take * l.rv, l.rq)
      l.rq -= take
      l.rv -= val
      out += val
      need -= take
      if (need === 0) break
    }
    q -= r.qty
    if (r.kind !== 'writeoff' || r.uc == null) {
      costs.set(r, out)
      v -= out
      continue
    }
    const m = roundDiv(r.qty * r.uc, 1000)
    costs.set(r, m)
    const d = m - out
    if (d !== 0) {
      const rest = layers.filter((l) => l.rq > 0)
      const wSum = rest.reduce((s, l) => s + l.rv, 0)
      const qSum = rest.reduce((s, l) => s + l.rq, 0)
      if (qSum === 0) fail(`Manual write-off of the whole stock of ${item}`)
      if (d > wSum) fail(`Manual write-off of ${item} is larger than the stock value`)
      const byValue = wSum > 0
      const wAll = byValue ? wSum : qSum
      const parts = rest.map((l) => {
        const w = byValue ? l.rv : l.rq
        return { l, base: truncDiv(d * w, wAll), frac: Math.abs((d * w) % wAll) }
      })
      const restK = d - parts.reduce((s, p) => s + p.base, 0)
      const ranked = [...parts].sort(
        (a, b) => b.frac - a.frac || a.l.date.localeCompare(b.l.date) || a.l.seq - b.l.seq,
      )
      ranked.forEach((p, i) => {
        const amount = -(p.base + (i < Math.abs(restK) ? Math.sign(restK) : 0))
        p.l.rv += amount
      })
    }
    v -= m
  }
  if (layers.reduce((s, l) => s + l.rq, 0) !== q || layers.reduce((s, l) => s + l.rv, 0) !== v)
    fail(`FIFO cache mismatch ${item}`)
  return { costs, q, v }
}

function restock(item, e, own) {
  const res = fifo(item)
  itemState[item] = res
  for (const r of recs[item] ?? []) {
    if (r.kind === 'purchase') continue
    const before = cost.get(r)
    const after = r.active ? res.costs.get(r) : undefined
    if (r === own && before === undefined) {
      cost.set(r, after)
      continue
    }
    if (before === after) continue
    if (e.ts == null)
      fail(
        `A new record on ${e.date} (${e.kind}) re-costs an earlier record of ${item} — the CRM history would show a change nobody made`,
      )
    // a completed object's cost changed
    if (r.kind === 'usage' && objState[r.obj].done) {
      if (e.corr !== r.obj)
        fail(`Unplanned correction of ${r.obj} by ${e.kind} on ${e.date} (${item})`)
      corrections.push({ obj: r.obj, date: e.date, amount: (before ?? 0) - (after ?? 0) })
    }
    if (after === undefined) cost.delete(r)
    else cost.set(r, after)
  }
}

const checkPaid = (key, date) => {
  const s = objState[key]
  if (s.paid > s.price)
    fail(`Payments of ${key} (${money(s.paid)}) exceed its price ${money(s.price)} on ${date}`)
}
const checkOpen = (key, e) => {
  if (key && objState[key].done) fail(`${e.kind} on ${e.date} added to completed object ${key}`)
}

for (const e of events) {
  if (e.date > LAST_DAY) fail(`Business date after ${LAST_DAY}: ${e.kind} ${e.date}`)
  if (e.phase === PH.edit || e.phase === PH.purchaseFix) {
    const n = evTimes.get(e.date) ?? 0
    evTimes.set(e.date, n + 1)
    e.ts = `${e.date} ${String(17 + Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`
  } else e.ts = null
  switch (e.kind) {
    case 'purchase': {
      const r = {
        kind: 'purchase',
        date: e.date,
        ord: 0,
        seq: ++seq,
        qty: e.qty,
        uc: e.uc,
        active: true,
        e,
      }
      e.rec = r
      ;(recs[e.item] ??= []).push(r)
      restock(e.item, e, r)
      break
    }
    case 'purchaseEdit':
      e.ref.rec.uc = e.uc
      restock(e.ref.item, e)
      break
    case 'purchaseCancel':
      e.ref.rec.active = false
      restock(e.ref.item, e)
      break
    case 'usage': {
      checkOpen(e.obj, e)
      const r = {
        kind: 'usage',
        date: e.date,
        ord: 1,
        seq: ++seq,
        qty: e.qty,
        obj: e.obj,
        active: true,
        e,
      }
      e.rec = r
      ;(recs[e.item] ??= []).push(r)
      restock(e.item, e, r)
      break
    }
    case 'usageEdit':
      if (objState[e.ref.obj].done && e.comment !== e.ref.comment)
        fail('A completed object usage keeps its comment')
      e.ref.rec.qty = e.qty
      restock(e.ref.item, e)
      break
    case 'usageCancel':
      e.ref.rec.active = false
      restock(e.ref.item, e)
      break
    case 'writeoff': {
      const r = {
        kind: 'writeoff',
        date: e.date,
        ord: 1,
        seq: ++seq,
        qty: e.qty,
        uc: e.uc,
        active: true,
        e,
      }
      e.rec = r
      writeoffs.push(e)
      ;(recs[e.item] ??= []).push(r)
      restock(e.item, e, r)
      break
    }
    case 'writeoffEdit':
      e.ref.rec.qty = e.qty
      e.ref.rec.uc = e.uc
      restock(e.ref.item, e)
      break
    case 'writeoffCancel':
      e.ref.rec.active = false
      restock(e.ref.item, e)
      break
    case 'sale': {
      sales.push(e)
      e.active = true
      // lines are inserted in the order of item id in the DB; FIFO only depends on (date, seq) per item
      for (const l of e.lines) {
        const r = { kind: 'sale', date: e.date, ord: 1, seq: ++seq, qty: l.qty, active: true, e }
        l.rec = r
        ;(recs[l.item] ??= []).push(r)
        restock(l.item, e, r)
      }
      break
    }
    case 'saleCancel':
      e.ref.active = false
      for (const l of e.ref.lines) {
        l.rec.active = false
        restock(l.item, e)
      }
      break
    case 'payment':
      e.active = true
      payments.push(e)
      objState[e.obj].paid += e.amount
      checkPaid(e.obj, e.date)
      break
    case 'paymentEdit':
      objState[e.ref.obj].paid += e.amount - e.ref.amount
      e.ref.amountFinal = e.amount
      checkPaid(e.ref.obj, e.date)
      break
    case 'paymentCancel':
      e.ref.active = false
      objState[e.ref.obj].paid -= e.ref.amountFinal ?? e.ref.amount
      break
    case 'expense':
      checkOpen(e.obj, e)
      e.active = true
      e.amountFinal = e.amount
      expenses.push(e)
      break
    case 'expenseEdit': {
      const ob = e.ref.obj
      if (ob && objState[ob].done) {
        if (e.corr !== ob) fail(`Unplanned expense correction ${ob}`)
        corrections.push({ obj: ob, date: e.date, amount: e.ref.amountFinal - e.amount })
      }
      e.ref.amountFinal = e.amount
      break
    }
    case 'expenseCancel': {
      const ob = e.ref.obj
      if (ob && objState[ob].done) {
        if (e.corr !== ob) fail(`Unplanned expense correction ${ob}`)
        corrections.push({ obj: ob, date: e.date, amount: e.ref.amountFinal })
      }
      e.ref.active = false
      break
    }
    case 'complete': {
      const s = objState[e.obj]
      let mat = 0
      for (const list of Object.values(recs))
        for (const r of list)
          if (r.kind === 'usage' && r.active && r.obj === e.obj) mat += cost.get(r)
      const exp = expenses
        .filter((x) => x.active && x.obj === e.obj)
        .reduce((t, x) => t + x.amountFinal, 0)
      s.done = true
      s.final = { price: s.price, mat, exp, profit: s.price - mat - exp, date: e.date }
      break
    }
    case 'priceCorr': {
      const s = objState[e.obj]
      if (!s.done) fail('price correction of an open object')
      corrections.push({ obj: e.obj, date: e.date, amount: e.price - s.price })
      s.price = e.price
      checkPaid(e.obj, e.date)
      break
    }
    default:
      fail('unknown event ' + e.kind)
  }
}
// planned corrections all happened
for (const e of events)
  if (e.corr && !corrections.some((c) => c.obj === e.corr && c.date === e.date))
    fail(`Planned correction ${e.corr} ${e.date} did not happen`)

// ================================ totals ================================
const purchaseValue = (e) => roundDiv(e.rec.qty * e.rec.uc, 1000)
const activePurchases = events.filter((e) => e.kind === 'purchase' && e.rec.active)
const saleCost = (s) => s.lines.reduce((t, l) => t + cost.get(l.rec), 0)
const activeSales = sales.filter((s) => s.active)
const activePayments = payments.filter((p) => p.active)
const activeExpenses = expenses.filter((x) => x.active)
const activeWriteoffs = writeoffs.filter((w) => w.rec.active)
const sum = (list, f) => list.reduce((t, x) => t + f(x), 0)
const moneyIn =
  sum(activePayments, (p) => p.amountFinal ?? p.amount) + sum(activeSales, (s) => s.received)
const moneyOut = sum(activePurchases, purchaseValue) + sum(activeExpenses, (x) => x.amountFinal)
const completed = Object.values(OBJECTS).filter((o) => objState[o.key].done)
const works = sum(completed, (o) => objState[o.key].final.profit)
const salesProfit = sum(activeSales, (s) => s.received - saleCost(s))
const corr = sum(corrections, (c) => c.amount)
const writeoffSum = sum(activeWriteoffs, (w) => cost.get(w.rec))
const generalSum = sum(
  activeExpenses.filter((x) => !x.obj),
  (x) => x.amountFinal,
)
const profit = works + salesProfit + corr - writeoffSum - generalSum
const yearLine = `in ${money(moneyIn)} | out ${money(moneyOut)} | works ${money(works)} | sales ${money(salesProfit)} | corr ${money(corr)} | writeoff ${money(-writeoffSum)} | general −${money(generalSum)} | PROFIT ${money(profit)}`

// ================================ report ================================
const cnt = (k, f = () => true) => events.filter((e) => e.kind === k && f(e)).length
const months = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0'))
const inMonth = (d, m) => d.slice(5, 7) === m
const rep = []
rep.push('=== Обсяг ===')
rep.push(
  `Клієнти ${Object.keys(CLIENTS).length} · об’єкти ${OBJECT_ROWS.length} (завершено ${completed.length}, в роботі ${OBJECT_ROWS.length - completed.length}) · товари ${ITEM_ROWS.length}`,
)
rep.push(
  `Закупівлі ${cnt('purchase')} (скасовано ${cnt('purchaseCancel')}, змінено ${cnt('purchaseEdit')}) · використання ${cnt('usage')} (скасовано ${cnt('usageCancel')}, змінено ${cnt('usageEdit')})`,
)
rep.push(
  `Продажі ${sales.length} (рядків ${sum(sales, (s) => s.lines.length)}, скасовано ${cnt('saleCancel')}) · списання ${writeoffs.length} (змінено ${cnt('writeoffEdit')}, скасовано ${cnt('writeoffCancel')})`,
)
rep.push(
  `Оплати ${payments.length} (змінено ${cnt('paymentEdit')}, скасовано ${cnt('paymentCancel')}) · витрати ${expenses.length} (з об’єктом ${expenses.filter((x) => x.obj).length}, змінено ${cnt('expenseEdit')}, скасовано ${cnt('expenseCancel')})`,
)
rep.push(
  `Кошториси: ${Object.values(OBJECTS).filter((o) => o.o.est).length} (затверджено ${Object.values(OBJECTS).filter((o) => o.o.est === 'approved').length})`,
)
rep.push('', '=== Рік (як у checks_2026 → year) ===', yearLine)
rep.push(`Маржа прибутку від надходжень: ${((profit / moneyIn) * 100).toFixed(1)} %`)
rep.push('', '=== Місяці: надійшло / витрачено / прибуток ===')
const monthSum = { i: 0, o: 0, pr: 0 }
for (const m of months) {
  const i =
    sum(
      activePayments.filter((p) => inMonth(p.date, m)),
      (p) => p.amountFinal ?? p.amount,
    ) +
    sum(
      activeSales.filter((s) => inMonth(s.date, m)),
      (s) => s.received,
    )
  const o =
    sum(
      activePurchases.filter((p) => inMonth(p.date, m)),
      purchaseValue,
    ) +
    sum(
      activeExpenses.filter((x) => inMonth(x.date, m)),
      (x) => x.amountFinal,
    )
  const pr =
    sum(
      completed.filter((c) => inMonth(c.end, m)),
      (c) => objState[c.key].final.profit,
    ) +
    sum(
      activeSales.filter((s) => inMonth(s.date, m)),
      (s) => s.received - saleCost(s),
    ) +
    sum(
      corrections.filter((c) => inMonth(c.date, m)),
      (c) => c.amount,
    ) -
    sum(
      activeWriteoffs.filter((w) => inMonth(w.date, m)),
      (w) => cost.get(w.rec),
    ) -
    sum(
      activeExpenses.filter((x) => !x.obj && inMonth(x.date, m)),
      (x) => x.amountFinal,
    )
  monthSum.i += i
  monthSum.o += o
  monthSum.pr += pr
  rep.push(
    `${m}: ${uah(i).padStart(10)} / ${uah(o).padStart(10)} / ${uah(pr).padStart(9)}  (завершено ${completed.filter((c) => inMonth(c.end, m)).length})`,
  )
}
if (monthSum.i !== moneyIn || monthSum.o !== moneyOut || monthSum.pr !== profit)
  fail('Months do not add up to the year')
// stock: what came in = what went out + what is left (FIFO keeps every kopeck)
{
  let outCost = 0
  for (const list of Object.values(recs))
    for (const r of list) if (r.kind !== 'purchase' && r.active) outCost += cost.get(r)
  const left = Object.values(itemState).reduce((t, x) => t + x.v, 0)
  if (sum(activePurchases, purchaseValue) !== outCost + left) fail('Stock value does not add up')
  rep.push(
    '',
    `Звірка складу: закуплено ${uah(sum(activePurchases, purchaseValue))} = використано/продано/списано ${uah(outCost)} + залишок ${uah(left)}`,
  )
}
rep.push('', '=== Завершені об’єкти: ціна − матеріали − витрати = прибуток (маржа) · сплачено ===')
for (const o of completed) {
  const f = objState[o.key].final
  const s = objState[o.key]
  rep.push(
    `${o.key} ${o.end} ${o.address}: ${uah(f.price)} − ${uah(f.mat)} − ${uah(f.exp)} = ${uah(f.profit)} (${((f.profit / f.price) * 100).toFixed(1)} %) · сплачено ${uah(s.paid)}${s.paid < s.price ? ` · борг ${uah(s.price - s.paid)}` : ''}`,
  )
}
rep.push('', '=== В роботі: ціна · сплачено · матеріали · витрати ===')
for (const o of Object.values(OBJECTS).filter((x) => !objState[x.key].done)) {
  let mat = 0
  for (const list of Object.values(recs))
    for (const r of list) if (r.kind === 'usage' && r.active && r.obj === o.key) mat += cost.get(r)
  const exp = sum(
    activeExpenses.filter((x) => x.obj === o.key),
    (x) => x.amountFinal,
  )
  rep.push(
    `${o.key} з ${o.start} ${o.address}: ${uah(o.price)} · ${uah(objState[o.key].paid)} · ${uah(mat)} · ${uah(exp)}`,
  )
}
rep.push('', '=== Виправлення завершених об’єктів ===')
for (const c of corrections)
  rep.push(
    `${c.date} ${c.obj} ${OBJECTS[c.obj].address}: ${c.amount > 0 ? '+' : ''}${uah(c.amount)}`,
  )
rep.push('', '=== Склад на кінець: кількість · вартість (мінімум) ===')
let stockTotal = 0
for (const it of Object.values(ITEMS)) {
  const s = itemState[it.key]
  stockTotal += s.v
  rep.push(
    `${it.name}: ${qty(s.q)} ${it.unit} · ${uah(s.v)} грн${s.q < it.min ? `  ← нижче мінімуму ${qty(it.min)}` : ''}`,
  )
}
rep.push(`Разом склад: ${uah(stockTotal)} грн`)
rep.push('', '=== Неоплачені завершені ===')
for (const o of completed)
  if (objState[o.key].paid < objState[o.key].price)
    rep.push(`${o.key} ${o.address}: ${uah(objState[o.key].price - objState[o.key].paid)}`)
console.log(rep.join('\n'))
if (REPORT_ONLY) process.exit(0)

// ================================ SQL ================================
const L = []
const push = (...s) => L.push(...s)
const mark = (e) =>
  push(`  ev := ev || (select count(*) from public.operation_history)::text || '|${e.ts ?? '-'};';`)
const itemVar = (k) => ITEMS[k].v
const objVar = (k) => OBJECTS[k].v
const catVar = (c) => (c ? CAT[c] : 'null')

push(`-- Test data «бізнес Макса з 1 січня 2026» for the test project (maxfasad-crm-test ONLY).
-- GENERATED by scripts/gen-seed-2026.mjs — do not edit by hand; change the generator and run it again.
-- Not a migration: data only, the schema does not change. No BEGIN / COMMIT here — the wrapper runs
-- cleanup_old_demo.sql + this file + checks_2026.sql in ONE transaction and ends it with ROLLBACK
-- (dry run) or COMMIT (only with the owner's separate consent).
-- The wrapper sets the owner first:  select set_config('demo.owner', '<auth user id>', true);
--
-- Part 1 runs AS THE OWNER through the same functions the CRM screens call (save_purchase,
-- save_usage, save_sale, save_stock_adjustment, cancel_*, complete_object, correct_completed_price)
-- and plain inserts / updates where the screens write directly (clients, objects, items, estimate
-- lines, payments, expenses). Every statement is in business-date order (January → December).
-- Before every call that may write history the generator records a marker (history rows so far +
-- the business moment of a real edit, «-» for a new record); part 3 uses the markers to date history.
-- Part 1 ends with the numbers the generator expects (FIFO, final_*, stock, totals): any difference
-- raises an exception and the whole transaction is rolled back.
--
-- Part 2 (as the database owner): completed_at → the business completion date (18:00 Kyiv), the
-- objects_guard trigger disabled for that one UPDATE only, inside this transaction.
-- Part 3 (as the database owner): technical times as if every record was entered on its business day.
--
-- Expected year line (checks_2026.sql → year):
--   ${yearLine}
`)

push(`set local role authenticated;
select set_config('request.jwt.claims',
  json_build_object('sub', current_setting('demo.owner'), 'role', 'authenticated')::text, true);

do $$
declare
  me uuid := current_setting('demo.owner')::uuid;
  ev text := '';
  u_m2 uuid; u_bag uuid; u_roll uuid; u_pack uuid; u_bucket uuid; u_l uuid; u_m uuid; u_pcs uuid;
  c_work uuid; c_sub uuid; c_tr uuid; c_rent uuid; c_tools uuid; c_other uuid;`)
push(
  '  ' +
    Object.keys(CLIENTS)
      .map((k) => `cl_${k} uuid;`)
      .join(' '),
)
push(
  '  ' +
    Object.values(OBJECTS)
      .map((o) => `${o.v} uuid;`)
      .join(' '),
)
push(
  '  ' +
    Object.values(ITEMS)
      .map((i) => `${i.v} uuid;`)
      .join(' '),
)
const refVars = [...new Set(events.filter((e) => e.v).map((e) => e.v))]
for (let i = 0; i < refVars.length; i += 12) {
  push(
    '  ' +
      refVars
        .slice(i, i + 12)
        .map((v) => (v.startsWith('s') ? `${v} uuid := gen_random_uuid();` : `${v} uuid;`))
        .join(' '),
  )
}
push(`begin
  if auth.uid() is distinct from me then
    raise exception 'Seed must run as the owner';
  end if;
  perform public.ensure_starter_data();

  select id into u_m2 from public.units where name = 'м²' and not is_hidden;
  select id into u_bag from public.units where name = 'мішок' and not is_hidden;
  select id into u_roll from public.units where name = 'рулон' and not is_hidden;
  select id into u_pack from public.units where name = 'упаковка' and not is_hidden;
  select id into u_bucket from public.units where name = 'відро' and not is_hidden;
  select id into u_l from public.units where name = 'л' and not is_hidden;
  select id into u_m from public.units where name = 'м' and not is_hidden;
  select id into u_pcs from public.units where name = 'шт' and not is_hidden;
  select id into c_work from public.expense_categories where name = 'Робота' and not is_hidden;
  select id into c_sub from public.expense_categories where name = 'Підрядники' and not is_hidden;
  select id into c_tr from public.expense_categories where name = 'Транспорт / паливо' and not is_hidden;
  select id into c_rent from public.expense_categories where name = 'Оренда' and not is_hidden;
  select id into c_tools from public.expense_categories where name = 'Інструменти та дрібні матеріали' and not is_hidden;
  select id into c_other from public.expense_categories where name = 'Інші витрати' and not is_hidden;
  if u_m2 is null or u_bag is null or u_roll is null or u_pack is null or u_bucket is null or u_l is null
     or u_m is null or u_pcs is null or c_work is null or c_sub is null or c_tr is null or c_rent is null
     or c_tools is null or c_other is null then
    raise exception 'A unit or category is missing';
  end if;
`)
const UNIT_VAR = {
  'м²': 'u_m2',
  мішок: 'u_bag',
  рулон: 'u_roll',
  упаковка: 'u_pack',
  відро: 'u_bucket',
  л: 'u_l',
  м: 'u_m',
  шт: 'u_pcs',
}

push('  -- ================= clients =================')
for (const [k, [name, phone, notes]] of Object.entries(CLIENTS))
  push(
    `  insert into public.clients (name, phone, notes) values (${sq(name)}, ${sq(phone)}, ${sq(notes)}) returning id into cl_${k};`,
  )

push('', '  -- ================= objects =================')
for (const o of Object.values(OBJECTS))
  push(`  insert into public.objects (client_id, address, name, price, start_date, facade_area_m2, work_notes)
    values (cl_${o.client}, ${sq(o.address)}, ${sq(o.address)}, ${money(o.price)}, date '${o.start}', ${o.area}, ${sq(o.notes)})
    returning id into ${o.v};`)

push('', '  -- ================= items =================')
for (const it of Object.values(ITEMS))
  push(`  insert into public.items (name, unit_id, group_name, min_stock, default_sale_price)
    values (${sq(it.name)}, ${UNIT_VAR[it.unit]}, ${sq(it.group)}, ${qty(it.min)}, ${money(it.sale)}) returning id into ${it.v};`)

push('', '  -- ================= estimates (approved / draft) =================')
for (const o of Object.values(OBJECTS)) {
  if (!o.o.est) continue
  const plaster = 220
  const paint = o.paint ? 120 : 0
  const lines = [
    [
      `Утеплення фасаду ${INS_NAME[o.ins]}${o.xps ? ' (з цоколем)' : ''}`,
      'м²',
      o.area,
      o.rate - plaster - paint,
    ],
    [`Декоративна штукатурка ${FIN_NAME[o.fin]}`, 'м²', o.area, plaster],
  ]
  if (paint) lines.push(['Фарбування фасаду', 'м²', o.area, paint])
  if (sum(lines, (l) => K(l[2] * l[3])) !== o.price) fail('estimate ≠ price ' + o.key)
  push(
    `  insert into public.estimate_lines (object_id, section, sort, name, unit, qty, price) values`,
  )
  push(
    lines
      .map((l, i) => `    (${o.v}, 'client', ${i + 1}, ${sq(l[0])}, ${sq(l[1])}, ${l[2]}, ${l[3]})`)
      .join(',\n') + ';',
  )
  const mats = {}
  for (const [, item, q] of materials(o)) mats[item] = (mats[item] ?? 0) + q
  push(`  insert into public.estimate_lines (object_id, section, sort, item_id, qty, price) values`)
  push(
    Object.entries(mats)
      .map(
        ([item, q], i) =>
          `    (${o.v}, 'material', ${i + 1}, ${itemVar(item)}, ${qty(q)}, ${money(priceAt(item, o.start))})`,
      )
      .join(',\n') + ';',
  )
  const ex = [
    ['work', o.labour],
    ['tr', K(800 + Math.round((o.area * 6) / 100) * 100)],
  ]
  if (o.area >= 100) ex.push(['rent', K(Math.round((o.area * 28) / 100) * 100)])
  push(`  insert into public.estimate_lines (object_id, section, sort, category_id, amount) values`)
  push(
    ex.map(([c, a], i) => `    (${o.v}, 'expense', ${i + 1}, ${CAT[c]}, ${money(a)})`).join(',\n') +
      ';',
  )
  if (o.o.est === 'approved') {
    mark({ ts: null })
    push(`  update public.objects set estimate_approved_at = now() where id = ${o.v};`)
  }
}

push('', '  -- ================= the year, in business-date order =================')
let lastMonth = ''
for (const e of events) {
  const m = e.date.slice(0, 7)
  if (m !== lastMonth) {
    push('', `  -- ---------- ${m} ----------`)
    lastMonth = m
  }
  switch (e.kind) {
    case 'purchase':
      mark(e)
      push(
        `  ${e.v ? `${e.v} :=` : 'perform'} public.save_purchase(null, date '${e.date}', ${itemVar(e.item)}, ${qty(e.qty)}, ${money(e.uc)}, ${sq(e.comment)});`,
      )
      break
    case 'purchaseEdit':
      mark(e)
      push(
        `  perform public.save_purchase(${e.ref.v}, date '${e.ref.date}', ${itemVar(e.ref.item)}, ${qty(e.ref.qty)}, ${money(e.uc)}, ${sq(e.comment)});`,
      )
      break
    case 'purchaseCancel':
      mark(e)
      push(`  perform public.cancel_purchase(${e.ref.v}, ${sq(e.reason)});`)
      break
    case 'usage':
      mark(e)
      push(
        `  ${e.v ? `${e.v} :=` : 'perform'} public.save_usage(null, date '${e.date}', ${objVar(e.obj)}, ${itemVar(e.item)}, ${qty(e.qty)}, ${sq(e.comment)});`,
      )
      break
    case 'usageEdit':
      mark(e)
      push(
        `  perform public.save_usage(${e.ref.v}, date '${e.ref.date}', ${objVar(e.ref.obj)}, ${itemVar(e.ref.item)}, ${qty(e.qty)}, ${sq(e.comment)});`,
      )
      break
    case 'usageCancel':
      mark(e)
      push(`  perform public.cancel_usage(${e.ref.v}, ${sq(e.reason)});`)
      break
    case 'writeoff':
      mark(e)
      push(
        `  ${e.v ? `${e.v} :=` : 'perform'} public.save_stock_adjustment(${itemVar(e.item)}, date '${e.date}', 'writeoff', ${qty(e.qty)}, ${e.uc == null ? 'null' : money(e.uc)}, ${sq(e.comment)});`,
      )
      break
    case 'writeoffEdit':
      mark(e)
      push(
        `  perform public.save_stock_adjustment(${itemVar(e.ref.item)}, date '${e.ref.date}', 'writeoff', ${qty(e.qty)}, ${e.uc == null ? 'null' : money(e.uc)}, ${sq(e.comment)}, ${e.ref.v});`,
      )
      break
    case 'writeoffCancel':
      mark(e)
      push(`  perform public.cancel_stock_adjustment(${e.ref.v}, ${sq(e.reason)});`)
      break
    case 'sale':
      mark(e)
      push(`  perform public.save_sale(${e.v}, true, date '${e.date}', ${e.client ? 'cl_' + e.client : 'null'}, ${sq(e.buyer)}, ${money(e.received)}, ${sq(e.comment)},
    jsonb_build_array(${e.lines.map((l) => `jsonb_build_object('item_id', ${itemVar(l.item)}, 'qty', '${qty(l.qty)}', 'list_price', '${money(l.list)}')`).join(',\n      ')}));`)
      break
    case 'saleCancel':
      mark(e)
      push(`  perform public.cancel_sale(${e.ref.v}, ${sq(e.reason)});`)
      break
    case 'payment':
      push(`  insert into public.client_payments (object_id, date, amount, comment)
    values (${objVar(e.obj)}, date '${e.date}', ${money(e.amount)}, ${sq(e.comment)})${e.v ? ` returning id into ${e.v}` : ''};`)
      break
    case 'paymentEdit':
      mark(e)
      push(`  update public.client_payments set amount = ${money(e.amount)} where id = ${e.ref.v};`)
      break
    case 'paymentCancel':
      mark(e)
      push(
        `  update public.client_payments set cancelled_at = now(), cancel_reason = ${sq(e.reason)} where id = ${e.ref.v};`,
      )
      break
    case 'expense':
      push(`  insert into public.expenses (object_id, category_id, category_name, date, amount, title)
    values (${e.obj ? objVar(e.obj) : 'null'}, ${catVar(e.cat)}, ${e.catName ? sq(e.catName) : "''"}, date '${e.date}', ${money(e.amount)}, ${sq(e.title)})${e.v ? ` returning id into ${e.v}` : ''};`)
      break
    case 'expenseEdit':
      mark(e)
      push(`  update public.expenses set amount = ${money(e.amount)} where id = ${e.ref.v};`)
      break
    case 'expenseCancel':
      mark(e)
      push(
        `  update public.expenses set cancelled_at = now(), cancel_reason = ${sq(e.reason)} where id = ${e.ref.v};`,
      )
      break
    case 'complete':
      mark(e)
      push(`  perform public.complete_object(${objVar(e.obj)});  -- completed ${e.date}`)
      break
    case 'priceCorr':
      mark(e)
      push(`  perform public.correct_completed_price(${objVar(e.obj)}, ${money(e.price)});`)
      break
  }
}

// ---------- expected numbers ----------
push(
  '',
  '  -- ======================= expected numbers (the generator’s own FIFO replay) =======================',
)
const chk = (cond, msg) => push(`  if not (${cond}) then raise exception ${sq(msg)}; end if;`)
for (const o of completed) {
  const f = objState[o.key].final
  chk(
    `exists (select 1 from public.objects where id = ${o.v} and final_price = ${money(f.price)} and final_materials_cost = ${money(f.mat)} and final_expenses_cost = ${money(f.exp)} and final_profit = ${money(f.profit)})`,
    `${o.key} ${o.address}: final ≠ ${money(f.price)} − ${money(f.mat)} − ${money(f.exp)} = ${money(f.profit)}`,
  )
}
for (const o of Object.values(OBJECTS)) {
  let mat = 0
  for (const list of Object.values(recs))
    for (const r of list) if (r.kind === 'usage' && r.active && r.obj === o.key) mat += cost.get(r)
  chk(
    `(select coalesce(sum(total_cost), 0) from public.usages where object_id = ${o.v} and cancelled_at is null) = ${money(mat)}`,
    `${o.key}: materials now ≠ ${money(mat)}`,
  )
  chk(
    `(select price from public.objects where id = ${o.v}) = ${money(objState[o.key].price)}`,
    `${o.key}: price ≠ ${money(objState[o.key].price)}`,
  )
  chk(
    `(select coalesce(sum(amount), 0) from public.client_payments where object_id = ${o.v} and cancelled_at is null) = ${money(objState[o.key].paid)}`,
    `${o.key}: paid ≠ ${money(objState[o.key].paid)}`,
  )
}
for (const it of Object.values(ITEMS)) {
  const s = itemState[it.key]
  chk(
    `exists (select 1 from public.items where id = ${it.v} and stock_qty = ${qty(s.q)} and stock_value = ${money(s.v)})`,
    `Stock ${it.key} ≠ ${qty(s.q)} / ${money(s.v)}`,
  )
}
for (const s of sales) {
  if (!s.active) {
    chk(
      `exists (select 1 from public.sales where id = ${s.v} and cancelled_at is not null) and not exists (select 1 from public.sale_items where sale_id = ${s.v} and cancelled_at is null)`,
      `Sale ${s.date} is not cancelled`,
    )
    continue
  }
  chk(
    `(select sum(cost) from public.sale_items where sale_id = ${s.v}) = ${money(saleCost(s))} and (select sum(revenue) from public.sale_items where sale_id = ${s.v}) = ${money(s.received)}`,
    `Sale ${s.date}: cost ≠ ${money(saleCost(s))} or revenue ≠ ${money(s.received)}`,
  )
}
chk(
  `(select coalesce(sum(total_cost), 0) from public.stock_adjustments where cancelled_at is null) = ${money(writeoffSum)}`,
  `Write-offs ≠ ${money(writeoffSum)}`,
)
chk(
  `(select coalesce(sum(round(qty * unit_cost, 2)), 0) from public.purchases where cancelled_at is null) = ${money(sum(activePurchases, purchaseValue))}`,
  `Purchases ≠ ${money(sum(activePurchases, purchaseValue))}`,
)
chk(
  `(select coalesce(sum(amount), 0) from public.expenses where cancelled_at is null) = ${money(sum(activeExpenses, (x) => x.amountFinal))}`,
  `Expenses ≠ ${money(sum(activeExpenses, (x) => x.amountFinal))}`,
)
chk(
  `(select count(*) from public.purchases) = ${cnt('purchase')} and (select count(*) from public.usages) = ${cnt('usage')} and (select count(*) from public.sales) = ${sales.length} and (select count(*) from public.stock_adjustments) = ${writeoffs.length} and (select count(*) from public.client_payments) = ${payments.length} and (select count(*) from public.expenses) = ${expenses.length}`,
  'Record counts differ from the generator',
)
push(`
  perform set_config('demo.ev', ev, true);
end $$;

reset role;
`)

// ---------- part 2 ----------
const corrByObj = {}
for (const c of corrections) corrByObj[c.obj] = (corrByObj[c.obj] ?? 0) + c.amount
push(`-- ================= part 2: business completion dates (database owner) =================
do $$
declare
  me uuid := current_setting('demo.owner')::uuid;
  before_final jsonb;
  after_final jsonb;
  bad int;
begin
  select jsonb_object_agg(id, jsonb_build_array(final_price, final_materials_cost,
           final_expenses_cost, final_profit, status_id, price))
    into before_final from public.objects where owner_id = me and completed_at is not null;

  -- objects_guard forbids changing completed_at after completion; disabled for this one UPDATE
  -- only, inside this transaction (an error or ROLLBACK restores it)
  alter table public.objects disable trigger objects_guard;
  update public.objects o
     set completed_at = (v.d + time '18:00') at time zone 'Europe/Kyiv'
    from (values
${completed.map((o) => `      (${sq(o.address)}, date '${o.end}')`).join(',\n')}) v(addr, d)
   where o.owner_id = me and o.address = v.addr and o.completed_at is not null;
  get diagnostics bad = row_count;
  alter table public.objects enable trigger objects_guard;
  if bad <> ${completed.length} then raise exception 'Expected ${completed.length} completed objects, moved %', bad; end if;
  if (select count(*) from public.objects where owner_id = me and completed_at is not null) <> ${completed.length} then
    raise exception 'Unexpected number of completed objects';
  end if;

  if exists (select 1 from pg_trigger where tgname = 'objects_guard' and tgenabled = 'D') then
    raise exception 'objects_guard stayed disabled';
  end if;
  select jsonb_object_agg(id, jsonb_build_array(final_price, final_materials_cost,
           final_expenses_cost, final_profit, status_id, price))
    into after_final from public.objects where owner_id = me and completed_at is not null;
  if after_final is distinct from before_final then
    raise exception 'final_* changed while moving completion dates';
  end if;
  -- no usage / expense of a completed object is dated after its completion
  select count(*) into bad from (
    select 1 from public.usages u join public.objects o on o.id = u.object_id
     where o.owner_id = me and o.completed_at is not null and u.cancelled_at is null
       and u.date > (o.completed_at at time zone 'Europe/Kyiv')::date
    union all
    select 1 from public.expenses e join public.objects o on o.id = e.object_id
     where o.owner_id = me and o.completed_at is not null and e.cancelled_at is null
       and e.date > (o.completed_at at time zone 'Europe/Kyiv')::date) x;
  if bad <> 0 then raise exception '% records dated after completion', bad; end if;
  -- the corrections are checked in part 3: until the history gets its business moments, every
  -- change made BEFORE a completion still carries today's time and would look like a correction
end $$;
`)

// ---------- part 3 ----------
const OPS_SNAPSHOT = `
    select kind, jsonb_build_array(count(*), count(*) filter (where cancelled_at is not null),
      sum(money_in), sum(money_out), sum(stock_in), sum(stock_out_objects), sum(stock_out_sales),
      sum(profit), sum(revenue), sum(stock_adjust)) as v
    from public.v_operations where kind <> 'correction' group by kind`
const FIFO_SNAPSHOT = `md5((select coalesce(string_agg(to_jsonb(l)::text, ',' order by l.id), '') from public.stock_layers l where owner_id = me)
          || (select coalesce(string_agg(to_jsonb(a)::text, ',' order by a.id), '') from public.stock_allocations a where owner_id = me)
          || (select coalesce(string_agg(to_jsonb(v)::text, ',' order by v.id), '') from public.stock_revaluations v where owner_id = me))`
const corrByDay = {}
for (const c of corrections)
  corrByDay[c.obj + '|' + c.date] = (corrByDay[c.obj + '|' + c.date] ?? 0) + c.amount
push(`-- ================= part 3: technical times as if entered on the business day (database owner) =========
-- In one transaction now() is the same for every row, so lists ordered by created_at would come out in a
-- random order, and every change / cancellation would be dated today. Here every technical time gets its
-- business moment:
--   operations      — business date, Kyiv: purchases 08:00, payments 10:00, expenses 11:00,
--                     usages 13:00, sales 15:00, write-offs 16:00 (+1 min per record that day);
--   objects         — 5 days before the start of work (never after their first record), 10:00;
--   clients         — 2 days before their first object; items — 30 min before their first purchase;
--   estimate lines  — 1 hour after the object; the estimate was approved the next day at 12:00;
--   history         — every row belongs to the marker written before the call that made it (part 1):
--                     the business moment of that edit (17:00 + 1 min per edit of the day) + 1 ms per
--                     row, so one save (a change + its re-cost rows, a sale + its lines) is one event
--                     in the CRM history (SAME_SAVE_MS); a row under a «new record» marker → exception;
--   cancelled_at    — the moment of the cancel event; updated_at — the last event of the record.
-- Nothing else changes: amounts, business dates, FIFO batches / allocations / seq are checked to be
-- byte-for-byte the same. All user triggers of the touched tables are disabled for these UPDATEs only,
-- inside this transaction (an error or ROLLBACK restores them), and enabled again at the end.
do $$
declare
  me uuid := current_setting('demo.owner')::uuid;
  tbl text;
  touched text[] := array['clients', 'objects', 'items', 'estimate_lines', 'purchases', 'usages',
    'sales', 'sale_items', 'stock_adjustments', 'client_payments', 'expenses'];
  biz_before text; biz_after text; ops_before jsonb; ops_after jsonb; fifo_before text; fifo_after text;
  bad int;
begin
  -- ---------- markers of part 1: (history rows before the call, business moment or null) ----------
  create temp table seed_marks on commit drop as
    select t.ord, split_part(t.x, '|', 1)::bigint as h_before,
           nullif(split_part(t.x, '|', 2), '-')::timestamp at time zone 'Europe/Kyiv' as ts
      from regexp_split_to_table(rtrim(current_setting('demo.ev'), ';'), ';') with ordinality t(x, ord);
  create temp table seed_hist on commit drop as
    select h.id, row_number() over (order by h.changed_at, h.id) as i
      from public.operation_history h where h.owner_id = me;
  create temp table seed_hist_ts on commit drop as
    select s.id, s.i, m.ts, m.ord, s.i - m.h_before - 1 as k
      from seed_hist s
      cross join lateral (select * from seed_marks m where m.h_before < s.i
                           order by m.h_before desc, m.ord desc limit 1) m;
  if (select count(*) from seed_hist_ts) <> (select count(*) from seed_hist) then
    raise exception 'History rows before the first marker';
  end if;
  select count(*) into bad from seed_hist_ts where ts is null;
  if bad <> 0 then
    raise exception '% history rows were written by a call that only added a new record', bad;
  end if;
  -- every planned edit / cancellation wrote at least one history row
  select count(*) into bad from seed_marks m where m.ts is not null
     and not exists (select 1 from seed_hist_ts h where h.ord = m.ord);
  if bad <> 0 then raise exception '% edits left no history', bad; end if;
  if (select count(*) from seed_marks where ts is not null) <> ${events.filter((e) => e.ts).length} then
    raise exception 'Unexpected number of edit markers';
  end if;
`)
// reuse the generic body of part 3 (snapshots, created_at rules, cancelled_at, updated_at, checks)
push(`  -- ---------- snapshots: everything except the technical times ----------
  select string_agg(x, '|' order by x) into biz_before from (${BIZ_SNAPSHOT()}) s;
  select jsonb_object_agg(kind, v) into ops_before from (${OPS_SNAPSHOT}) x;
  select ${FIFO_SNAPSHOT} into fifo_before;

  foreach tbl in array touched loop
    execute format('alter table public.%I disable trigger user', tbl);
  end loop;

  -- ---------- operations: business day + kind hour + 1 min per record that day ----------
  update public.purchases t set created_at = (t.date + time '08:00' + n.rn * interval '1 minute') at time zone 'Europe/Kyiv'
    from (select id, row_number() over (partition by date order by seq) - 1 as rn from public.purchases where owner_id = me) n
   where n.id = t.id;
  update public.client_payments t set created_at = (t.date + time '10:00' + n.rn * interval '1 minute') at time zone 'Europe/Kyiv'
    from (select id, row_number() over (partition by date order by cancelled_at nulls first, ctid) - 1 as rn
            from public.client_payments where owner_id = me) n
   where n.id = t.id;
  update public.expenses t set created_at = (t.date + time '11:00' + n.rn * interval '1 minute') at time zone 'Europe/Kyiv'
    from (select id, row_number() over (partition by date order by cancelled_at nulls first, ctid) - 1 as rn
            from public.expenses where owner_id = me) n
   where n.id = t.id;
  update public.usages t set created_at = (t.date + time '13:00' + n.rn * interval '1 minute') at time zone 'Europe/Kyiv'
    from (select id, row_number() over (partition by date order by seq) - 1 as rn from public.usages where owner_id = me) n
   where n.id = t.id;
  update public.sales t set created_at = (t.date + time '15:00' + n.rn * interval '1 minute') at time zone 'Europe/Kyiv'
    from (select s.id, row_number() over (partition by s.date order by min(si.seq)) - 1 as rn
            from public.sales s join public.sale_items si on si.sale_id = s.id
           where s.owner_id = me group by s.id, s.date) n
   where n.id = t.id;
  update public.sale_items si set created_at = s.created_at from public.sales s where s.id = si.sale_id and si.owner_id = me;
  update public.stock_adjustments t set created_at = (t.date + time '16:00' + n.rn * interval '1 minute') at time zone 'Europe/Kyiv'
    from (select id, row_number() over (partition by date order by seq) - 1 as rn from public.stock_adjustments where owner_id = me) n
   where n.id = t.id;

  -- ---------- objects, clients, items, estimates ----------
  update public.objects o set created_at = (least(o.start_date - 5, coalesce(f.first_day, o.start_date) - 1)
                                            + time '10:00') at time zone 'Europe/Kyiv'
    from (select ob.id, (select min(d) from (
            select min(date) as d from public.client_payments p where p.object_id = ob.id
            union all select min(date) from public.expenses e where e.object_id = ob.id
            union all select min(date) from public.usages u where u.object_id = ob.id) z) as first_day
          from public.objects ob where ob.owner_id = me) f
   where f.id = o.id;
  update public.clients c set created_at = f.first_object - interval '2 days'
    from (select client_id, min(created_at) as first_object from public.objects
           where owner_id = me and client_id is not null group by client_id) f
   where f.client_id = c.id;
  update public.items i set created_at = f.first_purchase - interval '30 minutes'
    from (select item_id, min(created_at) as first_purchase from public.purchases where owner_id = me group by item_id) f
   where f.item_id = i.id;
  update public.estimate_lines l set created_at = o.created_at + interval '1 hour'
         + (case l.section when 'client' then 0 when 'material' then 100 else 200 end + l.sort) * interval '1 second'
    from public.objects o where o.id = l.object_id and l.owner_id = me;
  update public.objects o set estimate_changed_at = o.created_at + interval '1 hour 10 minutes'
   where o.owner_id = me and exists (select 1 from public.estimate_lines l where l.object_id = o.id and l.section = 'client');
  update public.objects o set estimate_approved_at = (((o.created_at at time zone 'Europe/Kyiv')::date + 1)
                                                      + time '12:00') at time zone 'Europe/Kyiv'
   where o.owner_id = me and o.estimate_approved_at is not null;

  -- ---------- history: the business moment of its edit + 1 ms per row of that edit ----------
  update public.operation_history h set changed_at = t.ts + t.k * interval '1 millisecond'
    from seed_hist_ts t where t.id = h.id;

  -- cancelled_at = the moment of the cancel event
${['purchases', 'usages', 'sales', 'sale_items', 'stock_adjustments', 'client_payments', 'expenses']
  .map(
    (t) => `  update public.${t} t set cancelled_at = h.changed_at from public.operation_history h
   where h.table_name = '${t}' and h.action = 'cancel' and h.record_id = t.id;`,
  )
  .join('\n')}

  -- the history snapshots carry the record's own created_at / cancelled_at: keep them in step
  update public.operation_history h set
      old_values = case when h.old_values ? 'created_at'
                        then jsonb_set(h.old_values, '{created_at}', to_jsonb(t.created_at)) else h.old_values end,
      new_values = case when h.new_values ? 'cancelled_at' and h.action = 'cancel'
                        then jsonb_set(jsonb_set(h.new_values, '{created_at}', to_jsonb(t.created_at)),
                                       '{cancelled_at}', to_jsonb(t.cancelled_at))
                        when h.new_values ? 'created_at'
                        then jsonb_set(h.new_values, '{created_at}', to_jsonb(t.created_at)) else h.new_values end
    from (select id, created_at, cancelled_at from public.purchases
          union all select id, created_at, cancelled_at from public.usages
          union all select id, created_at, cancelled_at from public.sales
          union all select id, created_at, cancelled_at from public.sale_items
          union all select id, created_at, cancelled_at from public.stock_adjustments
          union all select id, created_at, cancelled_at from public.client_payments
          union all select id, created_at, cancelled_at from public.expenses) t
   where t.id = h.record_id and h.owner_id = me;

  -- updated_at = the last event of the record
${['purchases', 'usages', 'sales', 'sale_items', 'stock_adjustments', 'client_payments', 'expenses']
  .map(
    (t) => `  update public.${t} t set updated_at = greatest(t.created_at, t.cancelled_at,
    (select max(changed_at) from public.operation_history h where h.record_id = t.id)) where owner_id = me;`,
  )
  .join('\n')}
  update public.objects t set updated_at = greatest(t.created_at, t.estimate_approved_at, t.completed_at,
    (select max(changed_at) from public.operation_history h where h.record_id = t.id)) where owner_id = me;
  update public.clients set updated_at = created_at where owner_id = me;
  update public.items set updated_at = created_at where owner_id = me;
  update public.estimate_lines set updated_at = created_at where owner_id = me;

  foreach tbl in array touched loop
    execute format('alter table public.%I enable trigger user', tbl);
  end loop;

  -- ======================= checks of part 3 =======================
  if exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid
             where c.relnamespace = 'public'::regnamespace and not t.tgisinternal and t.tgenabled = 'D') then
    raise exception 'A trigger stayed disabled';
  end if;
  select string_agg(x, '|' order by x) into biz_after from (${BIZ_SNAPSHOT()}) s;
  if biz_after is distinct from biz_before then
    raise exception 'Part 3 changed more than technical times: % → %', biz_before, biz_after;
  end if;
  select jsonb_object_agg(kind, v) into ops_after from (${OPS_SNAPSHOT}) x;
  if ops_after is distinct from ops_before then
    raise exception 'Finance totals changed: % → %', ops_before, ops_after;
  end if;
  select ${FIFO_SNAPSHOT} into fifo_after;
  if fifo_after is distinct from fifo_before then
    raise exception 'FIFO batches / allocations changed';
  end if;
  -- corrections (moved here from part 2: only now does the history carry its business moments, so a
  -- change made before a completion no longer looks like a correction): exactly the planned ones
  if (select coalesce(sum(profit), 0) from public.v_operations where kind = 'correction') <> ${money(corr)} then
    raise exception 'Corrections total ≠ ${money(corr)}';
  end if;
  if (select count(distinct object_id) from public.v_operations where kind = 'correction' and profit <> 0) <> ${Object.keys(corrByObj).length} then
    raise exception 'Unexpected objects with corrections';
  end if;`)
for (const [k, a] of Object.entries(corrByObj))
  push(`  if (select coalesce(sum(profit), 0) from public.v_operations where kind = 'correction' and object_address = ${sq(OBJECTS[k].address)}) <> ${money(a)} then
    raise exception 'Correction of ${OBJECTS[k].address} ≠ ${money(a)}';
  end if;`)
push(`  -- the corrections are now in their business days`)
for (const [key, a] of Object.entries(corrByDay)) {
  const [obj, date] = key.split('|')
  push(`  if (select coalesce(sum(profit), 0) from public.v_operations where kind = 'correction' and object_id = ${`(select id from public.objects where owner_id = me and address = ${sq(OBJECTS[obj].address)})`} and date = date '${date}') <> ${money(a)} then
    raise exception 'Correction of ${OBJECTS[obj].address} on ${date} ≠ ${money(a)}';
  end if;`)
}
push(`  if (select count(*) from public.v_operations where kind = 'correction' and date not in (${[...new Set(corrections.map((c) => `date '${c.date}'`))].join(', ')})) <> 0 then
    raise exception 'A correction outside its planned day';
  end if;
  -- order of events: created → changed → cancelled; nothing after a cancellation; nothing in the future
  select count(*) into bad from public.operation_history h
    join (select id, created_at, cancelled_at from public.purchases
          union all select id, created_at, cancelled_at from public.usages
          union all select id, created_at, cancelled_at from public.sales
          union all select id, created_at, cancelled_at from public.sale_items
          union all select id, created_at, cancelled_at from public.stock_adjustments
          union all select id, created_at, cancelled_at from public.client_payments
          union all select id, created_at, cancelled_at from public.expenses
          union all select id, created_at, null from public.objects) t on t.id = h.record_id
   where h.changed_at < t.created_at or h.changed_at > t.cancelled_at or h.changed_at > now();
  if bad <> 0 then raise exception '% history rows out of order', bad; end if;
  select count(*) into bad from (
    select cancelled_at from public.purchases where cancelled_at is not null
    union all select cancelled_at from public.usages where cancelled_at is not null
    union all select cancelled_at from public.sales where cancelled_at is not null
    union all select cancelled_at from public.sale_items where cancelled_at is not null
    union all select cancelled_at from public.stock_adjustments where cancelled_at is not null
    union all select cancelled_at from public.client_payments where cancelled_at is not null
    union all select cancelled_at from public.expenses where cancelled_at is not null) x
   where cancelled_at > now() or cancelled_at < timestamptz '2026-01-01 00:00 Europe/Kyiv';
  if bad <> 0 then raise exception '% cancellation times out of range', bad; end if;
  -- each re-cost row is within 1 s after the change that caused it (shown as one event)
  select count(*) into bad from public.operation_history rc
   where rc.owner_id = me and rc.source = 'recost'
     and not exists (select 1 from public.operation_history u
                      where u.owner_id = me and u.source <> 'recost'
                        and u.changed_at <= rc.changed_at and rc.changed_at - u.changed_at < interval '1 second');
  if bad <> 0 then raise exception '% re-cost rows away from their change', bad; end if;
  select count(*) into bad from public.objects where owner_id = me and estimate_changed_at > estimate_approved_at;
  if bad <> 0 then raise exception '% estimates changed after approval', bad; end if;
  select count(*) into bad from public.objects o where o.owner_id = me and o.created_at > coalesce(o.completed_at, now());
  if bad <> 0 then raise exception '% objects created after completion', bad; end if;
end $$;
`)

function BIZ_SNAPSHOT() {
  const t = (name, tbl, cols) =>
    `select '${name}' || md5(coalesce(string_agg((to_jsonb(t) - array[${cols.map(sq).join(', ')}])::text, ',' order by t.id), '')) as x from public.${tbl} t where owner_id = me`
  const op = ['created_at', 'updated_at', 'cancelled_at']
  return [
    t('clients', 'clients', ['created_at', 'updated_at']),
    t('objects', 'objects', [
      'created_at',
      'updated_at',
      'estimate_approved_at',
      'estimate_changed_at',
    ]),
    t('items', 'items', ['created_at', 'updated_at']),
    t('estimate', 'estimate_lines', ['created_at', 'updated_at']),
    t('purchases', 'purchases', op),
    t('usages', 'usages', op),
    t('sales', 'sales', op),
    t('sale_items', 'sale_items', op),
    t('adjustments', 'stock_adjustments', op),
    t('payments', 'client_payments', op),
    t('expenses', 'expenses', op),
    `select 'history' || md5(coalesce(string_agg((to_jsonb(h) - array['changed_at', 'old_values', 'new_values']
        || jsonb_build_object('o', h.old_values - array['created_at', 'cancelled_at'],
                              'n', h.new_values - array['created_at', 'cancelled_at']))::text, ',' order by h.id), ''))
      from public.operation_history h where owner_id = me`,
  ].join('\n    union all ')
}

writeFileSync(OUT, L.join('\n'))
console.log(`\nwritten supabase/demo/seed_2026.sql: ${L.join('\n').split('\n').length} lines`)
