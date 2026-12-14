// Version compatibility of a backup with the target database (scripts/restore-lib.mjs), checked on
// the project's REAL migration history plus made-up cases for what the history doesn't have.
import { describe, expect, it } from 'vitest'
import { checkCompatibility, dataChanges, localMigrations } from './restore-lib.mjs'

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
    expect(r.newer).toEqual(['20261213134804_revoke_trigger_fn_execute'])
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

  it('у справжній історії позначено саме 5 міграцій зі змінами даних', () => {
    const marked = local.filter((m) => dataChanges(m.sql).length).map((m) => m.version)
    expect(marked).toEqual([
      '20261130183804',
      '20261205140053',
      '20261206120000',
      '20261207120000',
      '20261207150000',
    ])
  })
})
