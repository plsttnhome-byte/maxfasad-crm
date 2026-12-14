// Version compatibility of a backup with the target database (scripts/restore-lib.mjs), checked on
// the project's REAL migration history plus made-up cases for what the history doesn't have.
import { describe, expect, it } from 'vitest'
import { checkCompatibility, convertFormat, dataChanges, localMigrations } from './restore-lib.mjs'

const local = localMigrations('supabase/migrations')
const full = (v) => {
  const m = local.find((x) => x.version === v)
  if (!m) throw new Error(`no migration ${v}`)
  return `${m.version}_${m.name}`
}
const upTo = (v) =>
  local.filter((m) => m.version <= v).map(({ version, name }) => ({ version, name }))
const LATEST = local.at(-1).version

// a tiny backup and the columns a database of each version has
const settingsRow = {
  owner_id: 'o',
  company_name: '',
  phone: '',
  logo_path: null,
  starter_data_created_at: null,
  created_at: 't',
  updated_at: 't',
}
const tablesBefore = {
  app_settings: [settingsRow],
  clients: [{ id: 'c', owner_id: 'o', name: 'А' }],
}
const tablesAfter = {
  app_settings: [{ ...settingsRow, last_backup_at: null }],
  clients: tablesBefore.clients,
}
const col = (column, nullable = true, hasDefault = false) => ({ column, nullable, hasDefault })
const settingsCols = [
  col('owner_id', false, true),
  col('company_name', false, true),
  col('phone', false, true),
  col('logo_path'),
  col('starter_data_created_at'),
  col('created_at', false, true),
  col('updated_at', false, true),
]
const columns = {
  app_settings: [...settingsCols, col('last_backup_at')], // after 20261211195504_backup_reminder
  clients: [col('id', false, true), col('owner_id', false, true), col('name', false)],
}

describe('сумісність копії з базою', () => {
  it('та сама версія — можна', () => {
    const r = checkCompatibility({
      backupMigration: full(LATEST),
      backupTables: tablesAfter,
      local,
      applied: upTo(LATEST),
      columns,
    })
    expect(r).toEqual({ ok: true, reasons: [], newer: [] })
  })

  it('старіша копія → новіша сумісна база — можна (наша справжня ситуація)', () => {
    const r = checkCompatibility({
      backupMigration: full('20261211195504'),
      backupTables: tablesAfter,
      local,
      applied: upTo(LATEST),
      columns,
    })
    expect(r.ok).toBe(true)
    expect(r.newer).toEqual([
      '20261213134804_revoke_trigger_fn_execute',
      '20261214120000_object_markup',
      '20261214180000_usage_markup',
      '20261215090000_usage_client_price',
      '20261215150000_object_total_price',
    ])
  })

  it('старіша копія без нової колонки (до backup_reminder) → новіша база — можна, колонка лишиться порожньою', () => {
    const r = checkCompatibility({
      backupMigration: full('20261210191215'),
      backupTables: tablesBefore,
      local,
      applied: upTo(LATEST),
      columns,
    })
    expect(r.ok).toBe(true)
    expect(r.newer).toEqual([
      '20261211195504_backup_reminder',
      '20261213134804_revoke_trigger_fn_execute',
      '20261214120000_object_markup',
      '20261214180000_usage_markup',
      '20261215090000_usage_client_price',
      '20261215150000_object_total_price',
    ])
  })

  it('новіша копія → старіша база — заборонено', () => {
    const r = checkCompatibility({
      backupMigration: full(LATEST),
      backupTables: tablesAfter,
      local,
      applied: upTo('20261211195504'),
      columns,
    })
    expect(r.ok).toBe(false)
    expect(r.reasons.join(' ')).toMatch(/Копія зроблена новішою версією CRM/)
  })

  it('копія старіша за міграцію, що змінює дані, — заборонено з поясненням', () => {
    const r = checkCompatibility({
      backupMigration: full('20261207090000'),
      backupTables: tablesBefore,
      local,
      applied: upTo(LATEST),
      columns,
    })
    expect(r.ok).toBe(false)
    const text = r.reasons.join('\n')
    expect(text).toMatch(/20261207120000_count_surplus_price новіша за копію й змінює дані/)
    expect(text).toMatch(/20261207150000_remove_stock_count/)
    expect(text).toMatch(/Відновіть у базу версії копії/)
  })

  it('несумісна структура: колонки з копії немає в базі — заборонено', () => {
    const r = checkCompatibility({
      backupMigration: full(LATEST),
      backupTables: {
        ...tablesAfter,
        clients: [{ id: 'c', owner_id: 'o', name: 'А', discount: 5 }],
      },
      local,
      applied: upTo(LATEST),
      columns,
    })
    expect(r.ok).toBe(false)
    expect(r.reasons.join(' ')).toMatch(/Колонки clients\.discount з копії немає в базі/)
  })

  it("несумісна структура: нова обов'язкова колонка без значення за замовчуванням — заборонено", () => {
    const r = checkCompatibility({
      backupMigration: full(LATEST),
      backupTables: tablesAfter,
      local,
      applied: upTo(LATEST),
      columns: { ...columns, clients: [...columns.clients, col('tax_id', false, false)] },
    })
    expect(r.ok).toBe(false)
    expect(r.reasons.join(' ')).toMatch(/Нова колонка clients\.tax_id обов'язкова/)
  })

  it('несумісна структура: таблиці з копії немає в базі — заборонено', () => {
    const { clients: _, ...noClients } = columns
    const r = checkCompatibility({
      backupMigration: full(LATEST),
      backupTables: tablesAfter,
      local,
      applied: upTo(LATEST),
      columns: noClients,
    })
    expect(r.ok).toBe(false)
    expect(r.reasons.join(' ')).toMatch(/немає таблиці clients/)
  })

  it('база не відповідає коду (пропущена / чужа / перейменована міграція) — заборонено', () => {
    const skipped = upTo(LATEST).filter((m) => m.version !== '20261210191215')
    expect(
      checkCompatibility({
        backupMigration: full('20261208045119'),
        backupTables: tablesBefore,
        local,
        applied: skipped,
        columns,
      }).reasons.join(' '),
    ).toMatch(/не застосовано міграції цього коду: 20261210191215_security_grants/)
    const foreign = [...upTo(LATEST), { version: '20270101000000', name: 'someone_else' }]
    expect(
      checkCompatibility({
        backupMigration: full(LATEST),
        backupTables: tablesAfter,
        local,
        applied: foreign,
        columns,
      }).reasons.join(' '),
    ).toMatch(/є міграції, яких немає в цьому коді: 20270101000000_someone_else/)
    expect(
      checkCompatibility({
        backupMigration: '20261211195504_other_name',
        backupTables: tablesAfter,
        local,
        applied: upTo(LATEST),
        columns,
      }).reasons.join(' '),
    ).toMatch(/немає серед міграцій цього коду/)
  })

  it('копія без версії — заборонено', () => {
    const r = checkCompatibility({
      backupMigration: undefined,
      backupTables: tablesAfter,
      local,
      applied: upTo(LATEST),
      columns,
    })
    expect(r.ok).toBe(false)
  })
})

describe('міграції, що змінюють дані', () => {
  it('тіло функції не рахується, DO-блок і прямі зміни — рахуються', () => {
    expect(
      dataChanges(`create or replace function public.f() returns void language plpgsql as $$
      begin update public.items set name = 'x'; perform public.recost_item(null); end $$;
      grant execute on function public.f() to authenticated;`),
    ).toEqual([])
    expect(dataChanges(`do $$ begin perform public.recost_item(i.id); end $$;`)).toEqual([
      'perform public.recost_item()',
    ])
    expect(
      dataChanges(
        `-- update public.items set x = 1\nupdate public.stock_adjustments set reason = 'writeoff';`,
      ),
    ).toEqual(['update public.stock_adjustments'])
    expect(dataChanges(`alter table public.items alter column name type varchar(10);`)).toEqual([
      'alter column name type',
    ])
    expect(
      dataChanges(`do $$ begin execute format('delete from public.%I', 't'); end $$;`),
    ).toEqual(['execute format()'])
  })

  it('у справжній історії позначено саме 7 міграцій зі змінами даних', () => {
    const marked = local.filter((m) => dataChanges(m.sql).length).map((m) => m.version)
    expect(marked).toEqual([
      '20261130183804',
      '20261205140053',
      '20261206120000',
      '20261207120000',
      '20261207150000',
      '20261214180000', // з позначкою restore-safe-before (копії, старші за 20261214120000)
      '20261215150000', // з позначкою restore-safe-before (копії, старші за 20261214180000)
    ])
  })
})

describe('націнка на кожен матеріал (20261214180000)', () => {
  it('копія від 13.12 (20261211195504) → база з обома міграціями націнки — можна', () => {
    const r = checkCompatibility({
      backupMigration: full('20261211195504'),
      backupTables: tablesAfter,
      local,
      applied: upTo(LATEST),
      columns,
    })
    expect(r.ok).toBe(true)
    expect(r.newer).toContain('20261214180000_usage_markup')
  })

  it('міграція зі змінами даних без позначки — як і раніше, заборонено', () => {
    const fake = [
      ...local,
      { version: '29991231000000', name: 'fake', sql: 'update public.objects set price = 0;' },
    ]
    const r = checkCompatibility({
      backupMigration: full('20261211195504'),
      backupTables: tablesAfter,
      local: fake,
      applied: fake.map(({ version, name }) => ({ version, name })),
      columns,
    })
    expect(r.ok).toBe(false)
    expect(r.reasons.join(' ')).toMatch(/29991231000000_fake/)
  })

  it('позначка діє лише для копій, старших за вказану версію', () => {
    const r = checkCompatibility({
      backupMigration: full('20261214120000'),
      backupTables: tablesAfter,
      local,
      applied: upTo(LATEST),
      columns,
    })
    expect(r.ok).toBe(false) // копію такої версії спершу перетворює convertFormat
  })

  it('convertFormat: відсоток об’єкта → materials_billed і відсоток кожного активного запису', () => {
    const data = {
      latest_migration: '20261214120000_object_markup',
      tables: {
        objects: [
          {
            id: 'a',
            price: 50000,
            completed_at: null,
            markup_percent: 30,
            final_markup_percent: null,
            final_materials_cost: null,
            final_markup_amount: null,
          },
          {
            id: 'b',
            price: 62000,
            completed_at: null,
            markup_percent: null,
            final_markup_percent: null,
            final_materials_cost: null,
            final_markup_amount: null,
          },
          {
            id: 'c',
            price: 52000,
            completed_at: '2026-12-14',
            markup_percent: 32,
            final_markup_percent: 32,
            final_materials_cost: 1014,
            final_markup_amount: 324.48,
          },
        ],
        usages: [
          { id: 'u1', object_id: 'a', cancelled_at: null, total_cost: 500, qty: 5 },
          { id: 'u2', object_id: 'a', cancelled_at: '2026-12-14', total_cost: 100, qty: 1 },
          { id: 'u3', object_id: 'b', cancelled_at: null, total_cost: 200, qty: 2 },
          { id: 'u4', object_id: 'c', cancelled_at: null, total_cost: 1352, qty: 4 },
        ],
      },
    }
    const { data: out, from } = convertFormat(data)
    expect(from).toBe('20261214120000_object_markup')
    expect(out.latest_migration).toBe('20261215150000_object_total_price')
    // a: active, 50 000 + 500 + 30 % (150) = 50 650; b: old, as is; c: completed, 52 000 + 1 014 + 324,48
    expect(out.tables.objects.map((o) => [o.id, o.price, 'materials_billed' in o])).toEqual([
      ['a', 50650, false],
      ['b', 62000, false],
      ['c', 53338.48, false],
    ])
    expect(out.tables.usages.map((u) => u.markup_percent)).toEqual([30, null, null, 32])
  })

  it('convertFormat: копія 15.12 (ціна для клієнта) — загальна сума = колишнє «разом»', () => {
    const data = {
      latest_migration: '20261215090000_usage_client_price',
      tables: {
        objects: [
          {
            id: 'm',
            price: 10000,
            completed_at: null,
            materials_billed: true,
            final_materials_cost: null,
            final_markup_amount: null,
          },
          {
            id: 'o',
            price: 62000,
            completed_at: null,
            materials_billed: false,
            final_materials_cost: null,
            final_markup_amount: null,
          },
          {
            id: 'n',
            price: null,
            completed_at: null,
            materials_billed: true,
            final_materials_cost: null,
            final_markup_amount: null,
          },
        ],
        usages: [
          // 2 мішки, 20 %: 676 + 135,20 = 811,20; кутник 5 м × 30 = 150; скасований не рахується
          {
            id: 'u1',
            object_id: 'm',
            cancelled_at: null,
            total_cost: 676,
            qty: 2,
            markup_percent: 20,
            client_unit_price: null,
          },
          {
            id: 'u2',
            object_id: 'm',
            cancelled_at: null,
            total_cost: 95,
            qty: 5,
            markup_percent: null,
            client_unit_price: 30,
          },
          {
            id: 'u3',
            object_id: 'm',
            cancelled_at: '2026-12-15',
            total_cost: 999,
            qty: 1,
            markup_percent: 50,
            client_unit_price: null,
          },
        ],
      },
    }
    const { data: out, from } = convertFormat(data)
    expect(from).toBe('20261215090000_usage_client_price')
    expect(out.latest_migration).toBe('20261215150000_object_total_price')
    expect(out.tables.objects.map((o) => [o.id, o.price, 'materials_billed' in o])).toEqual([
      ['m', 10961.2, false],
      ['o', 62000, false],
      ['n', null, false],
    ])
  })

  it('convertFormat: формат за даними, а не за підписом версії (підпис старший за дані)', () => {
    // копію зробив код, зібраний до нових міграцій: підпис 20261214120000, а дані — формату 15.12
    const data = {
      latest_migration: '20261214120000_object_markup',
      tables: {
        objects: [
          {
            id: 'm',
            price: 10000,
            completed_at: null,
            materials_billed: true,
            final_materials_cost: null,
            final_markup_amount: null,
          },
        ],
        usages: [
          {
            id: 'u1',
            object_id: 'm',
            cancelled_at: null,
            total_cost: 676,
            qty: 2,
            markup_percent: 20,
            client_unit_price: null,
          },
          {
            id: 'u2',
            object_id: 'm',
            cancelled_at: null,
            total_cost: 95,
            qty: 5,
            markup_percent: null,
            client_unit_price: 30,
          },
        ],
      },
    }
    const { data: out } = convertFormat(data)
    expect(out.tables.objects[0]?.price).toBe(10961.2)
    // відсотки записів не затерто «перетворенням 14.12»
    expect(out.tables.usages.map((u) => [u.markup_percent, u.client_unit_price])).toEqual([
      [20, null],
      [null, 30],
    ])
  })

  it('convertFormat: старші й новіші копії не змінюються', () => {
    for (const v of ['20261211195504_backup_reminder', '20261215150000_object_total_price']) {
      const data = { latest_migration: v, tables: { objects: [], usages: [] } }
      expect(convertFormat(data)).toEqual({ data, from: null })
    }
  })
})

describe('«Ціна для клієнта» (20261215090000)', () => {
  it('міграція не змінює даних — у справжній історії її не позначено', () => {
    const m = local.find((x) => x.version === '20261215090000')
    expect(m).toBeDefined()
    expect(dataChanges(m.sql)).toEqual([])
  })

  it('копія з націнкою на запис (20261214180000): без перетворення — ні, після convertFormat — можна', () => {
    const raw = checkCompatibility({
      backupMigration: full('20261214180000'),
      backupTables: tablesAfter,
      local,
      applied: upTo(LATEST),
      columns,
    })
    expect(raw.ok).toBe(false) // міграція 20261215150000 змінює дані таких об'єктів
    const converted = convertFormat({
      latest_migration: full('20261214180000'),
      tables: {
        objects: [{ id: 'x', price: 1, completed_at: null, materials_billed: false }],
        usages: [],
      },
    })
    const r = checkCompatibility({
      backupMigration: converted.data.latest_migration,
      backupTables: tablesAfter,
      local,
      applied: upTo(LATEST),
      columns,
    })
    expect(r.ok).toBe(true)
    expect(r.newer).toEqual([])
  })

  it('копія від 13.12 (20261211195504) → нова база — можна', () => {
    const r = checkCompatibility({
      backupMigration: full('20261211195504'),
      backupTables: tablesAfter,
      local,
      applied: upTo(LATEST),
      columns,
    })
    expect(r.ok).toBe(true)
    expect(r.newer).toContain('20261215090000_usage_client_price')
  })

  it('нові колонки обов’язкові без значення — було б заборонено (перевірка працює)', () => {
    const r = checkCompatibility({
      backupMigration: full('20261214180000'),
      backupTables: { usages: [{ id: 'u', owner_id: 'o', qty: 1 }] },
      local,
      applied: upTo(LATEST),
      columns: {
        usages: [
          { column: 'id', nullable: false, hasDefault: true },
          { column: 'owner_id', nullable: false, hasDefault: true },
          { column: 'qty', nullable: false, hasDefault: false },
          { column: 'client_unit_price', nullable: false, hasDefault: false },
        ],
      },
    })
    expect(r.ok).toBe(false)
    expect(r.reasons.join(' ')).toMatch(/usages\.client_unit_price/)
  })
})
