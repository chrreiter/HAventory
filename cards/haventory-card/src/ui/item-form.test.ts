import { makeItem } from '../test.utils';
import {
  containerPick,
  customFieldsFrom,
  formFromItem,
  inferType,
  isDirty,
  newCheckoutRow,
  newCustomFieldRow,
  newInspectionRow,
  newReminderRow,
  normalizeTags,
  toCreatePayload,
  toUpdatePayload,
  validateForm,
} from './item-form';
import type { ItemFormModel, ReminderRow } from './item-form';

const base = (): ItemFormModel => formFromItem(null);

const reminder = (patch: Partial<ReminderRow>): ReminderRow => ({ ...newReminderRow(), ...patch });

describe('formFromItem', () => {
  it('starts a create form with a quantity of one and nothing else set', () => {
    const model = base();
    expect(model).toMatchObject({
      name: '',
      description: '',
      quantity: 1,
      status: 'ok',
      lowStock: null,
      category: '',
      tags: [],
      locationId: null,
      checkouts: [],
      inspections: [],
      reminders: [],
    });
    expect(model.customFields).toEqual([]);
  });

  it('reads every editable field off an item', () => {
    const item = makeItem({
      name: 'Multimeter',
      description: 'Fluke 117',
      quantity: 1,
      low_stock_threshold: 1,
      category: 'Tools',
      tags: ['electric', 'meter'],
      location_id: 'shelf-b',
      checked_out: true,
      due_date: '2026-07-31',
      inspection_date: '2026-01-05',
      custom_fields: { serial: '44210-887', purchase_price: 189, calibrated: true, checked: '2026-02-01' },
    });
    const model = formFromItem(item);

    expect(model.name).toBe('Multimeter');
    expect(model.tags).toEqual(['electric', 'meter']);
    expect(model.checkouts).toMatchObject([{ id: item.id, quantity: 1, dueDate: '2026-07-31', note: '' }]);
    expect(model.inspections).toMatchObject([{ id: item.id, date: '2026-01-05' }]);
    expect(model.customFields.map((r) => [r.key, r.type, r.value])).toEqual([
      ['serial', 'string', '44210-887'],
      ['purchase_price', 'number', '189'],
      ['calibrated', 'boolean', 'true'],
      ['checked', 'date', '2026-02-01'],
    ]);
  });

  it('copies tags rather than aliasing the item', () => {
    const item = makeItem({ tags: ['a'] });
    const model = formFromItem(item);
    model.tags.push('b');
    expect(item.tags).toEqual(['a']);
  });
});

describe('inferType', () => {
  it('maps a scalar to the editor type that can round-trip it', () => {
    expect(inferType(true)).toBe('boolean');
    expect(inferType(42)).toBe('number');
    expect(inferType('2026-07-31')).toBe('date');
    expect(inferType('2026-7-31')).toBe('string');
    expect(inferType('hello')).toBe('string');
  });
});

describe('validateForm', () => {
  it('accepts a minimal valid form', () => {
    expect(validateForm({ ...base(), name: 'Screws' })).toEqual([]);
  });

  it('scopes each problem to its field', () => {
    const errors = validateForm({ ...base(), name: '  ', quantity: -3, lowStock: 2.5 });
    expect(errors.map((e) => e.field)).toEqual(['name', 'quantity', 'lowStock']);
    expect(errors[1]?.message).toBe('Quantity must be a whole number, 0 or more.');
  });

  it('enforces the backend name limit', () => {
    expect(validateForm({ ...base(), name: 'x'.repeat(121) })[0]?.message).toContain('120 characters');
    expect(validateForm({ ...base(), name: 'x'.repeat(120) })).toEqual([]);
  });

  it('rejects a fractional quantity', () => {
    expect(validateForm({ ...base(), name: 'A', quantity: 1.5 })[0]?.field).toBe('quantity');
  });

  it('rejects a non-numeric number field and a malformed date field', () => {
    const rows = [
      newCustomFieldRow({ key: 'price', type: 'number', value: 'abc' }),
      newCustomFieldRow({ key: 'checked', type: 'date', value: 'soon' }),
    ];
    const errors = validateForm({ ...base(), name: 'A', customFields: rows });
    expect(errors).toHaveLength(2);
    expect(errors[0]?.message).toContain('"price" must be a number');
    expect(errors[1]?.message).toContain('"checked" must be a date');
  });

  it('catches a duplicated custom-field key', () => {
    const rows = [
      newCustomFieldRow({ key: 'serial', value: 'a' }),
      newCustomFieldRow({ key: 'serial', value: 'b' }),
    ];
    expect(validateForm({ ...base(), name: 'A', customFields: rows })[0]?.message).toContain(
      '"serial" is used twice',
    );
  });

  it('asks for the name of a custom field that has a value', () => {
    const nameless = { ...base(), name: 'A', customFields: [newCustomFieldRow({ value: 'SN-1' })] };
    expect(validateForm(nameless)[0]?.message).toContain('Name this field');
    expect(isDirty({ ...nameless, name: '' }, null)).toBe(true);
  });

  it('ignores a row that has not been given a key yet', () => {
    const rows = [newCustomFieldRow({ key: '  ', type: 'number', value: '' })];
    expect(validateForm({ ...base(), name: 'A', customFields: rows })).toEqual([]);
  });

  // Cap values matching the backend is checked in `tests/test_item_form_caps.py`; this checks the editor
  // enforces them.
  it('refuses input past every size cap', () => {
    const over = [
      { model: { description: 'd'.repeat(4001) }, field: 'description' },
      { model: { category: 'c'.repeat(121) }, field: 'category' },
      { model: { tags: ['t'.repeat(65)] }, field: 'tags' },
      { model: { tags: Array.from({ length: 51 }, (_, i) => `t${i}`) }, field: 'tags' },
      {
        model: { customFields: [newCustomFieldRow({ key: 'k'.repeat(65), value: 'v' })] },
        field: 'custom:',
      },
      {
        model: { customFields: [newCustomFieldRow({ key: 'k', value: 'v'.repeat(1001) })] },
        field: 'custom:',
      },
      {
        model: {
          customFields: Array.from({ length: 51 }, (_, i) => newCustomFieldRow({ key: `k${i}`, value: 'v' })),
        },
        field: 'customFields',
      },
    ];
    for (const { model, field } of over) {
      const errors = validateForm({ ...base(), name: 'A', ...model });
      expect(errors.length, JSON.stringify(field)).toBeGreaterThan(0);
      expect(errors.some((e) => e.field.startsWith(field))).toBe(true);
    }
  });

  it('accepts a form sitting exactly at every cap', () => {
    const atCap = validateForm({
      ...base(),
      name: 'n'.repeat(120),
      description: 'd'.repeat(4000),
      category: 'c'.repeat(120),
      tags: ['t'.repeat(64)],
      customFields: [newCustomFieldRow({ key: 'k'.repeat(64), value: 'v'.repeat(1000) })],
    });
    expect(atCap).toEqual([]);
  });

  it('counts tags the way the backend counts them, after normalization', () => {
    // Fifty-one entries, but two are the same tag under different casings.
    const tags = ['Bolt', 'bolt', ...Array.from({ length: 49 }, (_, i) => `t${i}`)];
    expect(validateForm({ ...base(), name: 'A', tags })).toEqual([]);
  });

  // Caps limit growth past the stored item, so an over-cap item can still be saved, including a partial trim.
  describe('with a stored item as baseline', () => {
    const legacyDescription = 'd'.repeat(4500);
    const legacyTags = Array.from({ length: 55 }, (_, i) => `tag-${i}`);
    const legacyFields = { note: 'v'.repeat(1200), ['k'.repeat(70)]: 'x' };
    const legacy = () =>
      makeItem({
        name: 'Legacy',
        description: legacyDescription,
        tags: legacyTags,
        custom_fields: legacyFields,
      });

    it('accepts the untouched form of a legacy over-cap item', () => {
      expect(validateForm(formFromItem(legacy()), legacy())).toEqual([]);
    });

    it('accepts the edit that trims the excess without clearing it', () => {
      const model = {
        ...formFromItem(legacy()),
        description: legacyDescription.slice(0, 4200),
        tags: legacyTags.slice(0, 52),
      };
      expect(validateForm(model, legacy())).toEqual([]);
    });

    it('still refuses what the edit adds past the stored value', () => {
      const item = legacy();
      const grown = validateForm({ ...formFromItem(item), description: legacyDescription + 'x' }, item);
      expect(grown.map((e) => e.field)).toEqual(['description']);

      const moreTags = validateForm({ ...formFromItem(item), tags: [...legacyTags, 'one-more'] }, item);
      expect(moreTags.map((e) => e.field)).toEqual(['tags']);

      const newLongTag = validateForm(
        { ...formFromItem(item), tags: [...legacyTags.slice(0, 10), 'x'.repeat(65)] },
        item,
      );
      expect(newLongTag.map((e) => e.field)).toEqual(['tags']);
    });

    it('grandfathers stored custom-field keys and values but not new ones', () => {
      const item = legacy();
      expect(validateForm(formFromItem(item), item)).toEqual([]);

      const model = formFromItem(item);
      const grownValue = model.customFields.map((row) =>
        row.key === 'note' ? { ...row, value: 'v'.repeat(1300) } : row,
      );
      expect(
        validateForm({ ...model, customFields: grownValue }, item).some((e) => e.field.startsWith('custom:')),
      ).toBe(true);

      const newLongKey = [...model.customFields, newCustomFieldRow({ key: 'n'.repeat(65), value: 'v' })];
      expect(
        validateForm({ ...model, customFields: newLongKey }, item).some((e) => e.field.startsWith('custom:')),
      ).toBe(true);
    });

    it('applies the caps absolutely on the add-item form', () => {
      expect(validateForm({ ...base(), name: 'A', description: 'd'.repeat(4001) }).map((e) => e.field)).toEqual(
        ['description'],
      );
    });
  });
});

describe('customFieldsFrom', () => {
  it('coerces each row to its declared type', () => {
    const rows = [
      newCustomFieldRow({ key: 'serial', type: 'string', value: '44210' }),
      newCustomFieldRow({ key: 'price', type: 'number', value: '189' }),
      newCustomFieldRow({ key: 'calibrated', type: 'boolean', value: 'true' }),
      newCustomFieldRow({ key: 'off', type: 'boolean', value: 'false' }),
      newCustomFieldRow({ key: 'checked', type: 'date', value: '2026-02-01' }),
    ];
    expect(customFieldsFrom({ ...base(), customFields: rows })).toEqual({
      serial: '44210',
      price: 189,
      calibrated: true,
      off: false,
      checked: '2026-02-01',
    });
  });

  it('drops a cleared value so save unsets the key', () => {
    const rows = [newCustomFieldRow({ key: 'serial', value: '' })];
    expect(customFieldsFrom({ ...base(), customFields: rows })).toEqual({});
  });
});

describe('status in the form model', () => {
  it('reads the item status, treating an absent one as ok', () => {
    expect(formFromItem(makeItem({ status: 'needs_repair' })).status).toBe('needs_repair');
    expect(formFromItem(makeItem()).status).toBe('ok');
  });

  it('rides along on both save payloads when the edit picked one', () => {
    const item = makeItem({ status: 'ok' });
    const model = { ...formFromItem(item), status: 'missing' };
    expect(toUpdatePayload(model, item).status).toBe('missing');
    expect(toCreatePayload({ ...base(), name: 'A', status: 'missing' }).status).toBe('missing');
  });

  it('dirties the form when it changes', () => {
    const item = makeItem({ status: 'missing' });
    expect(isDirty(formFromItem(item), item)).toBe(false);
    expect(isDirty({ ...formFromItem(item), status: 'ok' }, item)).toBe(true);
  });
});

describe('normalizeTags', () => {
  it('matches how the backend stores tags', () => {
    expect(normalizeTags([' Metric ', 'METRIC', 'M4', '', '  '])).toEqual(['metric', 'm4']);
  });
});

describe('toCreatePayload', () => {
  it('builds the create message', () => {
    const model: ItemFormModel = {
      ...base(),
      name: '  M4 Screws  ',
      description: ' box of 500 ',
      quantity: 340,
      lowStock: 50,
      category: ' Hardware ',
      tags: ['Metric', 'm4'],
      locationId: 'shelf-a',
      customFields: [newCustomFieldRow({ key: 'supplier', value: 'Acme' })],
    };
    expect(toCreatePayload(model)).toEqual({
      name: 'M4 Screws',
      description: 'box of 500',
      quantity: 340,
      status: 'ok',
      low_stock_threshold: 50,
      category: 'Hardware',
      tags: ['metric', 'm4'],
      location_id: 'shelf-a',
      checkouts: [],
      inspections: [],
      reminders: [],
      custom_fields: { supplier: 'Acme' },
    });
  });

  it('sends null rather than an empty string for optional text', () => {
    const payload = toCreatePayload({ ...base(), name: 'A' });
    expect(payload.description).toBe(null);
    expect(payload.category).toBe(null);
  });

  it('sends each check-out with its quantity and due date, and no id before it is saved', () => {
    const checkouts = [newCheckoutRow({ quantity: 2, dueDate: '2026-07-31' }), newCheckoutRow()];
    expect(toCreatePayload({ ...base(), name: 'A', quantity: 3, checkouts }).checkouts).toEqual([
      { quantity: 2, due_date: '2026-07-31', note: null },
      { quantity: 1, due_date: null, note: null },
    ]);
  });
});

describe('a note on a check-out, an inspection and a reminder', () => {
  const functions = [
    ['checkouts', { checked_out: true, checkout_note: 'kept' }, () => newCheckoutRow()],
    [
      'inspections',
      { inspection_date: '2027-01-12', inspection_note: 'kept' },
      () => ({ ...newInspectionRow(), date: '2027-01-12' }),
    ],
    [
      'reminders',
      { reminder_date: '2027-01-12', reminder_note: 'kept' },
      () => reminder({ date: '2027-01-12' }),
    ],
  ] as const;

  it.each(functions)('is sent trimmed, and blank as null: %s', (list, _stored, row) => {
    const sent = (note: string) =>
      toCreatePayload({ ...base(), name: 'A', [list]: [{ ...row(), note }] })[list];
    expect(sent(' lent to Tom ')).toMatchObject([{ note: 'lent to Tom' }]);
    expect(sent('  ')).toMatchObject([{ note: null }]);
  });

  it.each(functions)('reads %s back off the item and sees an edit', (list, stored) => {
    const item = makeItem({ quantity: 1, ...stored });
    const form = formFromItem(item);
    expect(form[list]).toMatchObject([{ id: item.id, note: 'kept' }]);
    expect(isDirty(form, item)).toBe(false);
    expect(toUpdatePayload(form, item)).toEqual({});

    // An edited note sends its own list, with the stored id, and no other.
    const edited = { ...form, [list]: [{ ...form[list][0], note: 'kept longer' }] };
    expect(isDirty(edited, item)).toBe(true);
    const payload = toUpdatePayload(edited, item);
    expect(Object.keys(payload)).toEqual([list]);
    expect(payload[list]).toMatchObject([{ id: item.id, note: 'kept longer' }]);
  });
});

describe('several entries in the form', () => {
  const item = () =>
    makeItem({
      id: 'i1',
      quantity: 5,
      checkouts: [
        { id: 'a', quantity: 1, due_date: '2026-03-01', note: 'Tom' },
        { id: 'b', quantity: 2, due_date: null, note: null },
      ],
    });

  it('sends the whole list, the stored ids kept, when one row changed', () => {
    const form = formFromItem(item());
    const [a, b] = form.checkouts;
    const model = { ...form, checkouts: [a!, { ...b!, quantity: 3 }] };

    expect(toUpdatePayload(model, item())).toEqual({
      checkouts: [
        { id: 'a', quantity: 1, due_date: '2026-03-01', note: 'Tom' },
        { id: 'b', quantity: 3, due_date: null, note: null },
      ],
    });
  });

  it("keeps somebody else's added, changed and removed entries under this edit", () => {
    const opened = item();
    const current = makeItem({
      id: 'i1',
      quantity: 5,
      checkouts: [
        { id: 'a', quantity: 1, due_date: '2026-04-01', note: 'Tom' },
        { id: 'c', quantity: 1, due_date: null, note: 'Ann' },
      ],
    });
    const form = formFromItem(opened);
    const [a, b] = form.checkouts;
    // A note typed on the entry they moved, a row added here, and b left as it was though they checked it in.
    const added = newCheckoutRow({ note: 'mine' });
    const model = { ...form, checkouts: [{ ...a!, note: 'Tom, garage' }, b!, added] };

    expect(toUpdatePayload(model, opened, current).checkouts).toEqual([
      { id: 'a', quantity: 1, due_date: '2026-04-01', note: 'Tom, garage' },
      { quantity: 1, due_date: null, note: 'mine' },
      { id: 'c', quantity: 1, due_date: null, note: 'Ann' },
    ]);
  });

  it('keeps an entry this edit changed though somebody removed it, and drops the one removed here', () => {
    const opened = item();
    const current = makeItem({ id: 'i1', quantity: 5, checkouts: [opened.checkouts[0]!] });
    const form = formFromItem(opened);
    const [, b] = form.checkouts;
    const model = { ...form, checkouts: [{ ...b!, quantity: 1 }] };

    expect(toUpdatePayload(model, opened, current).checkouts).toEqual([
      { id: 'b', quantity: 1, due_date: null, note: null },
    ]);
  });

  it('merges inspections and reminders the same way', () => {
    const opened = makeItem({
      inspections: [{ id: 'n1', date: '2027-01-01', note: null }],
      reminders: [{ id: 'r1', date: '2027-01-01', anchor: '2027-01-01', interval: null, note: null }],
    });
    const current = makeItem({
      id: opened.id,
      inspections: [...opened.inspections, { id: 'n2', date: '2027-02-01', note: 'theirs' }],
      reminders: [...opened.reminders, { ...opened.reminders[0]!, id: 'r2', note: 'theirs' }],
    });
    const form = formFromItem(opened);
    const model = {
      ...form,
      inspections: [{ ...form.inspections[0]!, note: 'mine' }],
      reminders: [{ ...form.reminders[0]!, note: 'mine' }],
    };
    const payload = toUpdatePayload(model, opened, current);

    expect(payload.inspections?.map((e) => [e.id, e.note])).toEqual([
      ['n1', 'mine'],
      ['n2', 'theirs'],
    ]);
    expect(payload.reminders?.map((e) => [e.id, e.note])).toEqual([
      ['r1', 'mine'],
      ['r2', 'theirs'],
    ]);
  });

  it('saves no entry for a row with no date, and does not count it as an edit', () => {
    const stored = makeItem({ id: 'i1' });
    const model = {
      ...formFromItem(stored),
      inspections: [{ ...newInspectionRow(), note: 'half typed' }],
      reminders: [reminder({ count: 3 })],
    };

    expect(isDirty(model, stored)).toBe(false);
    expect(toUpdatePayload(model, stored)).toEqual({});
    expect(toCreatePayload({ ...model, name: 'A' })).toMatchObject({ inspections: [], reminders: [] });
  });

  it('refuses a year typed with two digits, which the browser hands over as 0026', () => {
    const date = '0026-12-24';
    const checkout = newCheckoutRow({ quantity: 1, dueDate: date });
    const inspection = { ...newInspectionRow(), date };
    const remind = reminder({ date });
    const custom = newCustomFieldRow({ key: 'warranty', type: 'date', value: date });
    const old = newCustomFieldRow({ key: 'built', type: 'date', value: '1885-05-01' });
    const errors = validateForm({
      ...base(),
      name: 'A',
      checkouts: [checkout],
      inspections: [inspection],
      reminders: [remind],
      customFields: [custom, old],
    });
    expect(errors).toEqual([
      { field: `due:${checkout.key}`, message: '"Due date" needs a year with four digits.' },
      { field: `inspection:${inspection.key}`, message: '"Next inspection" needs a year with four digits.' },
      { field: `reminder:${remind.key}`, message: '"Reminder" needs a year with four digits.' },
      { field: `custom:${custom.id}`, message: '"warranty" needs a year with four digits.' },
    ]);
  });

  it.each([null, 0, 1.5])('refuses a check-out quantity of %s on its own row', (quantity) => {
    const row = newCheckoutRow({ quantity });
    const errors = validateForm({ ...base(), name: 'A', quantity: 3, checkouts: [row] });
    expect(errors.map((e) => e.field)).toEqual([`checkout:${row.key}`]);
  });

  it('refuses more out than the item has, unless the stored item already had that gap', () => {
    const model = { ...formFromItem(item()), quantity: 2 };
    const errors = validateForm(model, item());
    expect(errors.map((e) => e.field)).toEqual(['checkouts']);
    expect(errors[0]?.message).toBe('3 would be checked out, but there are only 2.');

    const over = makeItem({ ...item(), quantity: 2 });
    expect(validateForm({ ...formFromItem(over), name: 'Renamed' }, over)).toEqual([]);
    expect(validateForm({ ...formFromItem(over), quantity: 1 }, over).map((e) => e.field)).toEqual([
      'checkouts',
    ]);
  });
});

describe('placement in an area', () => {
  const inGarage = makeItem({ location_id: null, area_id: 'garage', effective_area_id: 'garage' });
  const onShelf = makeItem({ location_id: 'shelf-a', area_id: null });

  it('creates an item in an area naming the area, and leaves the key out otherwise', () => {
    const placed = toCreatePayload({ ...base(), name: 'A', areaId: 'garage' });
    expect(placed).toMatchObject({ location_id: null, area_id: 'garage' });
    expect(toCreatePayload({ ...base(), name: 'A' })).not.toHaveProperty('area_id');
  });

  it('moves an item from a location into an area, and back', () => {
    expect(toUpdatePayload({ ...formFromItem(onShelf), locationId: null, areaId: 'garage' }, onShelf)).toEqual({
      location_id: null,
      area_id: 'garage',
    });
    expect(
      toUpdatePayload({ ...formFromItem(inGarage), locationId: 'shelf-a', areaId: null }, inGarage),
    ).toEqual({
      location_id: 'shelf-a',
      area_id: null,
    });
  });

  it('leaves the placement out of an edit that did not change it, so a removed area stays editable', () => {
    const model = { ...formFromItem(inGarage), name: 'Renamed' };
    expect(toUpdatePayload(model, inGarage)).toEqual({ name: 'Renamed' });
    expect(isDirty(formFromItem(inGarage), inGarage)).toBe(false);
    expect(isDirty({ ...formFromItem(inGarage), areaId: null }, inGarage)).toBe(true);
  });
});

describe('toUpdatePayload', () => {
  // Fields nobody touched stay out of the payload, so a concurrent edit to them is not reverted.
  it('carries the fields this edit changed and nothing else', () => {
    const item = makeItem({ name: 'Multimeter', description: 'mine', quantity: 10, tags: ['meter'] });
    const model = { ...formFromItem(item), description: 'mine, typo fixed' };

    expect(toUpdatePayload(model, item)).toEqual({ description: 'mine, typo fixed' });
  });

  it('sends nothing for a form nobody typed into', () => {
    const item = makeItem({
      name: 'A',
      quantity: 10,
      category: 'Tools',
      tags: ['meter'],
      custom_fields: { serial: 'a' },
    });

    expect(toUpdatePayload(formFromItem(item), item)).toEqual({});
  });

  it('sends null for a field cleared to empty', () => {
    const item = makeItem({ description: 'Fluke 117', category: 'Tools' });
    const model = { ...formFromItem(item), description: '   ', category: '' };

    const payload = toUpdatePayload(model, item);
    expect(payload.description).toBe(null);
    expect(payload.category).toBe(null);
  });

  it('sends an empty list for the check-in of the only check-out', () => {
    const item = makeItem({ checked_out: true, due_date: '2026-07-31' });
    const model = { ...formFromItem(item), checkouts: [] };

    expect(toUpdatePayload(model, item)).toEqual({ checkouts: [] });
  });

  it('sets exactly the custom fields this edit wrote', () => {
    const item = makeItem({ custom_fields: { serial: 'a', price: 1 } });
    const model = formFromItem(item);
    model.customFields = model.customFields.map((r) => (r.key === 'price' ? { ...r, value: '2' } : r));

    const payload = toUpdatePayload(model, item);
    expect(payload.custom_fields_set).toEqual({ price: 2 });
    expect(payload.custom_fields_unset).toBeUndefined();
  });

  it('sends neither half for a custom-field map nobody touched', () => {
    const item = makeItem({ custom_fields: { serial: 'a', price: 1 } });

    const payload = toUpdatePayload(formFromItem(item), item);
    expect(payload.custom_fields_set).toBeUndefined();
    expect(payload.custom_fields_unset).toBeUndefined();
  });

  it('unsets exactly the custom fields the form no longer describes', () => {
    const item = makeItem({ custom_fields: { serial: 'a', price: 1, gone: 'x' } });
    const model = formFromItem(item);
    model.customFields = model.customFields.filter((r) => r.key !== 'gone');

    const payload = toUpdatePayload(model, item);
    expect(payload.custom_fields_unset).toEqual(['gone']);
    expect(payload.custom_fields_set).toBeUndefined();
  });

  it('treats a cleared value as an unset', () => {
    const item = makeItem({ custom_fields: { serial: 'a' } });
    const model = formFromItem(item);
    model.customFields = model.customFields.map((r) => ({ ...r, value: '' }));

    const payload = toUpdatePayload(model, item);
    expect(payload.custom_fields_unset).toEqual(['serial']);
    expect(payload.custom_fields_set).toBeUndefined();
  });
});

describe('isDirty', () => {
  it('is false for an untouched form', () => {
    const item = makeItem({ name: 'A', tags: ['x'], custom_fields: { k: 1 } });
    expect(isDirty(formFromItem(item), item)).toBe(false);
    expect(isDirty(formFromItem(null), null)).toBe(false);
  });

  it('notices a scalar edit, a tag edit and a custom-field edit', () => {
    const item = makeItem({ name: 'A', tags: ['x'], custom_fields: { k: 1 } });

    expect(isDirty({ ...formFromItem(item), name: 'B' }, item)).toBe(true);
    expect(isDirty({ ...formFromItem(item), tags: ['x', 'y'] }, item)).toBe(true);

    const withField = formFromItem(item);
    withField.customFields = [...withField.customFields, newCustomFieldRow({ key: 'n', value: 'v' })];
    expect(isDirty(withField, item)).toBe(true);
  });

  it('ignores a tag edit that normalizes back to the same set', () => {
    const item = makeItem({ tags: ['metric'] });
    expect(isDirty({ ...formFromItem(item), tags: ['  METRIC '] }, item)).toBe(false);
  });

  it('notices typing a name into a blank create form', () => {
    expect(isDirty({ ...formFromItem(null), name: 'New' }, null)).toBe(true);
  });
});

describe('reminders', () => {
  const create = (patch: Partial<ReminderRow>) =>
    toCreatePayload({ ...base(), name: 'A', reminders: [reminder(patch)] }).reminders;

  it('reads a stored reminder onto the form', () => {
    const item = makeItem({
      reminder_date: '2026-09-01',
      reminder_interval: { unit: 'months', count: 3 },
    });
    expect(formFromItem(item).reminders).toMatchObject([{ date: '2026-09-01', count: 3, unit: 'months' }]);
  });

  it('opens a new row on a blank count so a single date needs nothing cleared', () => {
    expect(newReminderRow()).toMatchObject({ date: '', count: null, unit: 'months' });
  });

  it('sends no interval for a one-off, and the described one for a series', () => {
    expect(create({ date: '2026-09-01' })).toEqual([{ date: '2026-09-01', interval: null, note: null }]);
    expect(create({ date: '2026-09-01', count: 2, unit: 'weeks' })).toMatchObject([
      { interval: { unit: 'weeks', count: 2 } },
    ]);
  });

  it('ignores a repeat left behind by clearing the date', () => {
    // The repeat is disabled without a date and dropped from the payload, so
    // refusing the save would trap the one edit that clears it.
    expect(validateForm({ ...base(), name: 'A', reminders: [reminder({ count: 3 })] })).toEqual([]);
    expect(create({ count: 3 })).toEqual([]);
  });

  it.each([0, -1, 1001, 1.5])('refuses a repeat of %s', (count) => {
    const row = reminder({ date: '2026-09-01', count });
    const errors = validateForm({ ...base(), name: 'A', reminders: [row] });
    expect(errors.map((e) => e.field)).toEqual([`reminder:${row.key}`]);
  });

  it('accepts a date with no repeat, and a date with a valid one', () => {
    const reminders = [reminder({ date: '2026-09-01' }), reminder({ date: '2026-09-01', count: 3 })];
    expect(validateForm({ ...base(), name: 'A', reminders })).toEqual([]);
  });

  it('counts a changed reminder as dirty, and a unit change with no count as nothing', () => {
    const item = makeItem({ reminder_date: '2026-09-01' });
    const form = formFromItem(item);
    const edited = (patch: Partial<ReminderRow>) => ({
      ...form,
      reminders: [{ ...form.reminders[0]!, ...patch }],
    });
    expect(isDirty(form, item)).toBe(false);
    expect(isDirty(edited({ date: '2026-10-01' }), item)).toBe(true);
    expect(isDirty(edited({ count: 3 }), item)).toBe(true);
    // It describes the same one-off it started as, so saving would be a no-op that still bumps the version.
    expect(isDirty(edited({ unit: 'days' }), item)).toBe(false);
  });
});

describe('containers and related items in the form', () => {
  const box = makeItem({
    id: 'box',
    name: 'Toolbox',
    location_path: { id_path: ['g'], name_path: ['Garage'], display_path: 'Garage', sort_key: '' },
  });

  it('reads the nearest container off an item inside one, with the path above it', () => {
    const meter = makeItem({
      container_id: 'box',
      container_path: [
        { id: 'crate', name: 'Crate' },
        { id: 'box', name: 'Toolbox' },
      ],
      location_path: { id_path: ['g'], name_path: ['Garage'], display_path: 'Garage', sort_key: '' },
    });
    expect(formFromItem(meter).container).toEqual({ id: 'box', name: 'Toolbox', path: 'Garage › Crate' });
  });

  it('creates an item inside a box, naming no location or area', () => {
    const model = formFromItem(null, { container: containerPick(box) });
    const payload = toCreatePayload({ ...model, name: 'Multimeter' });
    expect(payload.container_id).toBe('box');
    expect(payload.location_id).toBe(null);
    expect('area_id' in payload).toBe(false);
  });

  it('leaves container_id and related_ids out of a create that uses neither', () => {
    const payload = toCreatePayload({ ...base(), name: 'Plain' });
    expect('container_id' in payload).toBe(false);
    expect('related_ids' in payload).toBe(false);
  });

  it('sends links as a difference, so a link made elsewhere stays', () => {
    const vacuum = makeItem({ related_ids: ['bags', 'hose'] });
    const model = { ...formFromItem(vacuum), related: ['hose', 'filter'] };
    expect(toUpdatePayload(model, vacuum)).toEqual({ related_add: ['filter'], related_remove: ['bags'] });
  });

  it('takes an item out of its box when it is put on a shelf', () => {
    const meter = makeItem({ container_id: 'box', container_path: [{ id: 'box', name: 'Toolbox' }] });
    const model = { ...formFromItem(meter), container: null, locationId: 'shelf' };
    expect(toUpdatePayload(model, meter)).toEqual({ container_id: null, location_id: 'shelf' });
  });

  it('counts a changed box or a changed link as an edit, and a reordered link list as none', () => {
    const meter = makeItem({ related_ids: ['a', 'b'] });
    expect(isDirty({ ...formFromItem(meter), related: ['b', 'a'] }, meter)).toBe(false);
    expect(isDirty({ ...formFromItem(meter), related: ['a'] }, meter)).toBe(true);
    expect(isDirty({ ...formFromItem(meter), container: containerPick(box) }, meter)).toBe(true);
  });

  it('counts nothing a create form was opened with as an edit, and saves all of it', () => {
    const seed = { container: containerPick(box), category: 'Camping', tags: ['summer'] };
    const model = formFromItem(null, seed);
    expect(isDirty(model, null, seed)).toBe(false);
    expect(isDirty({ ...model, category: '' }, null, seed)).toBe(true);
    expect(toCreatePayload({ ...model, name: 'Tent' })).toMatchObject({
      container_id: 'box',
      category: 'Camping',
      tags: ['summer'],
    });
  });
});
