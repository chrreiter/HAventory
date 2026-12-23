import './hv-import-sheet';
import type { HVImportSheet } from './hv-import-sheet';
import type { ImportPreview, ImportSummary } from '../store/types';
import { all, makeCounts, mountComponent, q, settle } from '../test.utils';
import { setLanguage } from '../i18n';
// The clipboard itself is `ui/clipboard`'s own test; what this sheet owes is
// asking the helper and believing its answer, which needs both answers.
vi.mock('../ui/clipboard', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../ui/clipboard')>()),
  copyText: vi.fn(async () => true),
}));
import { copyText } from '../ui/clipboard';

const VALID_DOC = '{"haventory_export_version":1,"items":[],"locations":[]}';

function preview(patch: Partial<ImportPreview> = {}): ImportPreview {
  return {
    valid: true,
    errors: [],
    policy: 'merge',
    document: {
      haventory_export_version: 1,
      schema_version: 5,
      exported_at: null,
      integration_version: null,
    },
    items: { add: ['a'], update: ['b'], conflict: [], unchanged: [] },
    locations: { add: [], update: [], conflict: [], unchanged: [] },
    counts: {
      items: { total: 250, add: 128, update: 64, conflict: 5, unchanged: 58 },
      locations: { total: 13, add: 4, update: 2, conflict: 0, unchanged: 7 },
    },
    ...patch,
  };
}

function summary(): ImportSummary {
  return {
    applied: true,
    policy: 'merge',
    items: { total: 192, add: 128, update: 64, conflict: 0, unchanged: 0 },
    locations: { total: 4, add: 4, update: 0, conflict: 0, unchanged: 0 },
    totals: makeCounts({ items_total: 250, locations_total: 13 }),
  };
}

async function mount(props: Partial<HVImportSheet> = {}) {
  const { el } = await mountComponent<HVImportSheet>('hv-import-sheet', { open: true, ...props });
  return el;
}

async function type(el: HVImportSheet, text: string) {
  const area = q(el, '[data-testid="import-text"]') as HTMLTextAreaElement;
  area.value = text;
  area.dispatchEvent(new Event('input'));
  await el.updateComplete;
}

/** Step 2 the way a user reaches it: the document sent with Preview, then the server's answer. */
async function previewed(doc: unknown, patch: Partial<ImportPreview>) {
  const el = await mount();
  await type(el, JSON.stringify(doc));
  (q(el, '[data-testid="import-preview"]') as HTMLButtonElement).click();
  el.preview = preview(patch);
  await el.updateComplete;
  return el;
}

const conflictEntries = (el: HVImportSheet) =>
  all(el, '[data-testid="import-conflicts"] [data-testid="import-conflict-list"] li').map((li) =>
    li.textContent?.trim(),
  );

describe('hv-import-sheet: step 1', () => {
  it('defaults to merge and offers all three policies', async () => {
    const el = await mount();
    const policies = all(el, '[data-testid="import-policy"]');
    expect(policies.map((p) => p.dataset.policy)).toEqual(['merge', 'replace', 'skip']);
    expect(policies[0]?.getAttribute('aria-checked')).toBe('true');
    // Each explains what it does, rather than relying on the word alone.
    expect(policies[1]?.textContent).toContain('Overwrite items with the same id from the file');
  });

  it('says what an item is matched on, because it is the id and not the name', async () => {
    // A user who reads "matching" as matching by name will rebuild entities by
    // hand and expect a restore to merge onto them; it adds duplicates instead.
    const el = await mount();
    for (const policy of all(el, '[data-testid="import-policy"]')) {
      expect(policy.textContent).toMatch(/\bid\b/);
    }
  });

  it('promises no deletion, because no policy deletes', async () => {
    // The `replace` copy says other items are kept.
    const el = await mount();
    for (const policy of all(el, '[data-testid="import-policy"]')) {
      expect(policy.textContent?.toLowerCase()).not.toMatch(/delete|remove|wipe|erase/);
    }
  });

  it('cannot preview an empty document', async () => {
    const el = await mount();
    expect((q(el, '[data-testid="import-preview"]') as HTMLButtonElement).disabled).toBe(true);
    await type(el, VALID_DOC);
    expect((q(el, '[data-testid="import-preview"]') as HTMLButtonElement).disabled).toBe(false);
  });

  it.each([
    ['{ not json', 'not valid JSON'],
    ['null', 'not a HAventory backup'],
    ['[{"name": "Ladder"}]', 'not a HAventory backup'],
  ])('refuses %s before bothering the backend', async (text, message) => {
    const el = await mount();
    let previews = 0;
    el.addEventListener('preview', () => {
      previews += 1;
    });

    await type(el, text);
    (q(el, '[data-testid="import-preview"]') as HTMLButtonElement).click();
    await el.updateComplete;

    expect(previews).toBe(0);
    expect(q(el, '[data-testid="import-parse-error"]')?.textContent).toContain(message);
  });

  it('emits the parsed document and the chosen policy', async () => {
    const el = await mount();
    let detail: { document?: unknown; policy?: string } = {};
    el.addEventListener('preview', (e) => {
      detail = (e as CustomEvent).detail;
    });

    await type(el, VALID_DOC);
    (q(el, '[data-policy="replace"]') as HTMLButtonElement).click();
    await el.updateComplete;
    (q(el, '[data-testid="import-preview"]') as HTMLButtonElement).click();

    expect(detail.policy).toBe('replace');
    expect(detail.document).toEqual({ haventory_export_version: 1, items: [], locations: [] });
  });

  it('invalidates a stale preview when the policy changes', async () => {
    const el = await mount({ preview: preview() });
    let invalidated = 0;
    el.addEventListener('invalidate-preview', () => {
      invalidated += 1;
    });
    // Go back to the input step first, where the policy cards live.
    (q(el, '[data-testid="import-back"]') as HTMLButtonElement).click();
    el.preview = null;
    await el.updateComplete;

    (q(el, '[data-policy="skip"]') as HTMLButtonElement).click();
    expect(invalidated).toBe(2);
  });

  it('offers a file picker as well as pasting', async () => {
    const el = await mount();
    expect(q(el, '[data-testid="import-file"]')).toBe(null);
    (q(el, '[data-source="file"]') as HTMLButtonElement).click();
    await el.updateComplete;
    expect(q(el, '[data-testid="import-file"]')).toBeTruthy();
    expect(q(el, '[data-testid="import-filename"]')?.textContent).toContain('No file chosen');
  });
});

describe('hv-import-sheet: a chosen file', () => {
  /** Pick `text` as a file of that name, the way the browser reports it. */
  async function choose(el: HVImportSheet, name: string, text: string) {
    (q(el, '[data-source="file"]') as HTMLButtonElement).click();
    await el.updateComplete;
    const input = q(el, '[data-testid="import-file"]') as HTMLInputElement;
    Object.defineProperty(input, 'files', { configurable: true, value: [new File([text], name)] });
    input.dispatchEvent(new Event('change'));
    await settle(el);
  }

  // Chrome freezes for seconds laying out a text box that holds a backup of 1,000 items.
  it('is sent as it is and never drawn as text', async () => {
    const el = await mount();
    const sent: unknown[] = [];
    el.addEventListener('preview', (e) => sent.push((e as CustomEvent).detail.document));

    await choose(el, 'backup.json', VALID_DOC);

    expect(q(el, '[data-testid="import-filename"]')?.textContent).toContain('backup.json');
    expect(q(el, '[data-testid="import-text"]')).toBe(null);
    (q(el, '[data-testid="import-preview"]') as HTMLButtonElement).click();
    expect(sent).toEqual([JSON.parse(VALID_DOC)]);
  });

  it('keeps apart from the pasted text, whichever is in view is sent', async () => {
    const el = await mount();
    await type(el, 'pasted');
    await choose(el, 'backup.json', VALID_DOC);

    (q(el, '[data-source="paste"]') as HTMLButtonElement).click();
    await el.updateComplete;

    expect((q(el, '[data-testid="import-text"]') as HTMLTextAreaElement).value).toBe('pasted');
  });

  it('cannot be previewed before one is chosen, even with text pasted', async () => {
    const el = await mount();
    await type(el, VALID_DOC);
    (q(el, '[data-source="file"]') as HTMLButtonElement).click();
    await el.updateComplete;

    expect((q(el, '[data-testid="import-preview"]') as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('hv-import-sheet: preview', () => {
  it('breaks the plan down by items and locations', async () => {
    const el = await mount({ preview: preview() });
    const counts = Object.fromEntries(
      all(el, '[data-testid="import-count"]').map((c) => [
        c.dataset.key,
        c.textContent?.replace(/\s+/g, ' ').trim(),
      ]),
    );
    expect(counts['items-add']).toContain('+128');
    expect(counts['items-update']).toContain('64');
    expect(counts['items-conflict']).toContain('5');
    expect(counts['locations-add']).toContain('+4');
  });

  // The wire value is not what the user pressed, and the preview is quoting
  // their choice back at them.
  it('names the policy the way the card offered it', async () => {
    const merge = await mount({ preview: preview() });
    const sub = merge.shadowRoot?.querySelector('.head .sub')?.textContent?.replace(/\s+/g, ' ') ?? '';
    expect(sub).toContain('policy Merge');
    expect(sub).not.toContain('policy merge');

    const skip = await mount({ preview: preview({ policy: 'skip' }) });
    expect(skip.shadowRoot?.querySelector('.head .sub')?.textContent).toContain('Skip');
  });

  it('explains what the chosen policy does with conflicts', async () => {
    const merge = await mount({
      preview: preview({ items: { add: [], update: [], conflict: ['x'], unchanged: [] } }),
    });
    expect(q(merge, '[data-testid="import-conflicts"]')?.textContent).toContain(
      "Merge keeps the file's values",
    );

    const skip = await mount({
      preview: preview({ policy: 'skip', items: { add: [], update: [], conflict: ['x'], unchanged: [] } }),
    });
    expect(q(skip, '[data-testid="import-conflicts"]')?.textContent).toContain('Skip leaves them as they are');
  });

  it('hides the conflict banner when there are none', async () => {
    const el = await mount({ preview: preview() });
    expect(q(el, '[data-testid="import-conflicts"]')).toBe(null);
  });

  // The preview answers with ids; a count alone leaves the household to diff
  // the whole inventory against the file to find the one entry Skip kept.
  it('names each entry in conflict from the document it previewed, items before locations', async () => {
    const el = await previewed(
      {
        haventory_export_version: 1,
        items: [
          { id: 'i-hammer', name: 'Hammer' },
          { id: 'i-ladder', name: 'Leiter' },
        ],
        locations: [{ id: 'l-garage', name: 'Garage' }],
      },
      {
        policy: 'skip',
        items: { add: [], update: [], conflict: ['i-ladder'], unchanged: ['i-hammer'] },
        locations: { add: [], update: [], conflict: ['l-garage'], unchanged: [] },
      },
    );

    expect(conflictEntries(el)).toEqual(['Leiter', 'Garage']);
    expect(q(el, '[data-testid="import-conflicts"]')?.textContent).not.toContain('Hammer');
  });

  it('lists the first few conflicts and counts the rest', async () => {
    const items = Array.from({ length: 8 }, (_, i) => ({ id: `i${i}`, name: `Item ${i}` }));
    const el = await previewed(
      { haventory_export_version: 1, items, locations: [] },
      { policy: 'skip', items: { add: [], update: [], conflict: items.map((i) => i.id), unchanged: [] } },
    );

    expect(conflictEntries(el)).toEqual(['Item 0', 'Item 1', 'Item 2', 'Item 3', 'Item 4']);
    expect(q(el, '[data-testid="import-conflicts"]')?.textContent?.replace(/\s+/g, ' ')).toContain(
      'and 3 more',
    );
  });

  it('shows the id of a conflicting entry the document gives no name', async () => {
    const el = await previewed(
      { haventory_export_version: 1, items: [{ id: 'i-unnamed' }], locations: [] },
      { policy: 'skip', items: { add: [], update: [], conflict: ['i-unnamed', 'i-absent'], unchanged: [] } },
    );

    expect(conflictEntries(el)).toEqual(['i-unnamed', 'i-absent']);
  });

  it('flags an incoming name a different id already answers to', async () => {
    const el = await mount({
      preview: preview({
        warnings: [
          {
            code: 'name_collision',
            path: 'items[0]',
            message:
              '"Hammer" would be added while an item here already goes by that name, under a different id.',
            name: 'Hammer',
            existing_ids: ['abc'],
          },
        ],
      }),
    });
    const block = q(el, '[data-testid="import-warnings"]');
    expect(block?.textContent).toContain('1 name clash');
    expect(block?.textContent).toContain('"Hammer" would be added while an item here already goes by');
  });

  it('warns without gating: the import button stays enabled either way', async () => {
    const withWarnings = await mount({
      preview: preview({
        warnings: [{ code: 'name_collision', path: 'items[0]', message: 'a clash' }],
      }),
    });
    expect((q(withWarnings, '[data-testid="import-execute"]') as HTMLButtonElement).disabled).toBe(false);

    const without = await mount({ preview: preview() });
    expect((q(without, '[data-testid="import-execute"]') as HTMLButtonElement).disabled).toBe(false);
  });

  it('hides the warning block when there are none, and when the backend sends none', async () => {
    const empty = await mount({ preview: preview({ warnings: [] }) });
    expect(q(empty, '[data-testid="import-warnings"]')).toBe(null);

    // A backend that predates warnings omits the key entirely.
    const absent = await mount({ preview: preview() });
    expect(absent.preview?.warnings).toBeUndefined();
    expect(q(absent, '[data-testid="import-warnings"]')).toBe(null);
  });

  it('lists the first few clashes and counts the rest', async () => {
    const many = Array.from({ length: 8 }, (_, i) => ({
      code: 'name_collision',
      path: `items[${i}]`,
      message: `clash ${i}`,
    }));
    const el = await mount({ preview: preview({ warnings: many }) });
    const text = el.shadowRoot?.textContent?.replace(/\s+/g, ' ') ?? '';
    expect(text).toContain('8 name clashes');
    expect(text).toContain('clash 4');
    expect(text).not.toContain('clash 5');
    expect(text).toContain('and 3 more');
  });

  // The preview shows how many attachment files are missing.
  it.each([
    [
      'says how many attachments name files this install does not hold',
      { referenced: 14, missing: 7 },
      [
        '7 of 14 attachments name files this install does not have',
        'those photos and manuals will show as missing after the import',
        // The full-fidelity path, since this one cannot be.
        'Home Assistant backup carries the files as well',
      ],
    ],
    [
      'counts a single missing attachment in the singular',
      { referenced: 3, missing: 1 },
      ['1 of 3 attachments names a file this install does not have', 'that photo or manual'],
    ],
  ])('%s', async (_title, attachments, expected) => {
    const el = await mount({ preview: preview({ attachments }) });
    const text =
      q(el, '[data-testid="import-attachments-missing"]')?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    for (const part of expected) expect(text).toContain(part);
  });

  it('says nothing about attachments when every referenced file is here', async () => {
    const present = await mount({ preview: preview({ attachments: { referenced: 14, missing: 0 } }) });
    expect(q(present, '[data-testid="import-attachments-missing"]')).toBe(null);

    // A backend that predates the count omits the key entirely.
    const absent = await mount({ preview: preview() });
    expect(absent.preview?.attachments).toBeUndefined();
    expect(q(absent, '[data-testid="import-attachments-missing"]')).toBe(null);
  });

  it('labels the import button with what will actually be written', async () => {
    const el = await mount({ preview: preview() });
    expect(q(el, '[data-testid="import-execute"]')?.textContent).toContain('Import 192 items · 6 locations');
  });

  it('names only the kind a document actually writes', async () => {
    const locationsOnly = await mount({
      preview: preview({
        counts: {
          items: { total: 5, add: 0, update: 0, conflict: 0, unchanged: 5 },
          locations: { total: 4, add: 4, update: 0, conflict: 0, unchanged: 0 },
        },
      }),
    });
    expect(q(locationsOnly, '[data-testid="import-execute"]')?.textContent).toContain('Import 4 locations');
    expect(q(locationsOnly, '[data-testid="import-execute"]')?.textContent).not.toContain('item');

    const itemsOnly = await mount({
      preview: preview({
        counts: {
          items: { total: 5, add: 1, update: 0, conflict: 0, unchanged: 4 },
          locations: { total: 4, add: 0, update: 0, conflict: 0, unchanged: 4 },
        },
      }),
    });
    expect(q(itemsOnly, '[data-testid="import-execute"]')?.textContent).toContain('Import 1 item');
    expect(q(itemsOnly, '[data-testid="import-execute"]')?.textContent).not.toContain('location');
  });

  // With only statuses to write, the import button stays and says what it does.
  it('says what an import still writes when no item or location would change', async () => {
    const el = await mount({
      preview: preview({
        policy: 'skip',
        items: { add: [], update: [], conflict: ['x'], unchanged: [] },
        counts: {
          items: { total: 5, add: 0, update: 0, conflict: 1, unchanged: 4 },
          locations: { total: 2, add: 0, update: 0, conflict: 0, unchanged: 2 },
        },
      }),
    });
    const hint = q(el, '[data-testid="import-nothing-to-do"]')?.textContent?.replace(/\s+/g, ' ').trim();
    expect(hint).toBe("No item or location would change. Importing still applies the file's statuses.");

    const execute = q(el, '[data-testid="import-execute"]') as HTMLButtonElement;
    expect(execute.disabled).toBe(false);
    expect(execute.textContent?.trim()).toBe('Import');
  });

  it('does not claim nothing would change when only locations would', async () => {
    // A backup restored onto a hand-rebuilt tree: locations to write, no items.
    const el = await mount({
      preview: preview({
        counts: {
          items: { total: 5, add: 0, update: 0, conflict: 0, unchanged: 5 },
          locations: { total: 4, add: 4, update: 0, conflict: 0, unchanged: 0 },
        },
      }),
    });
    expect(q(el, '[data-testid="import-nothing-to-do"]')).toBe(null);
  });

  it('goes back to the input step', async () => {
    const el = await mount({ preview: preview() });
    let invalidated = 0;
    el.addEventListener('invalidate-preview', () => {
      invalidated += 1;
    });
    (q(el, '[data-testid="import-back"]') as HTMLButtonElement).click();
    expect(invalidated).toBe(1);
  });
});

describe('hv-import-sheet: invalid document', () => {
  const invalid = preview({
    valid: false,
    counts: {},
    errors: [
      { path: 'items[14].quantity', message: 'must be a number ≥ 0 (found "-3")' },
      { path: 'items[57].location_id', message: 'references unknown location "loc_attic"' },
      { path: 'locations[2].parent_id', message: 'creates a cycle: Garage → Shelf A → Garage' },
    ],
  });

  it('lists every problem with its JSON path, instead of one flat message', async () => {
    const el = await mount({ preview: invalid });
    expect(el.shadowRoot?.textContent).toContain("This file can't be imported");
    expect(el.shadowRoot?.textContent).toContain('3 problems found · nothing was changed');

    const rows = all(el, '[data-testid="import-error-row"]');
    expect(rows).toHaveLength(3);
    expect(rows[0]?.textContent).toContain('items[14].quantity');
    expect(rows[0]?.textContent).toContain('must be a number');
    expect(rows[2]?.textContent).toContain('creates a cycle');
  });

  it('words a row the backend keyed in the language in force, and keeps the rest as sent', async () => {
    setLanguage('de');
    const keyed = preview({
      valid: false,
      counts: {},
      errors: [
        {
          path: 'items[0].quantity',
          message: 'quantity must be an integer >= 0',
          translation_domain: 'haventory',
          translation_key: 'quantity_negative',
        },
        { path: 'statuses[1].icon', message: 'status icon must be one of: …' },
      ],
    });
    const el = await mount({ preview: keyed });

    const rows = all(el, '[data-testid="import-error-row"]');
    expect(rows[0]?.textContent).toContain('Die Menge muss eine ganze Zahl ab 0 sein.');
    expect(rows[1]?.textContent).toContain('status icon must be one of');
  });

  it('has no import action at all in this state', async () => {
    const el = await mount({ preview: invalid });
    expect(q(el, '[data-testid="import-execute"]')).toBe(null);
  });

  it('offers to copy the problems out', async () => {
    const el = await mount({ preview: invalid });
    const copy = q(el, '[data-testid="import-copy-errors"]') as HTMLButtonElement;
    expect(copy.textContent).toContain('Copy errors');
    copy.click();
    await settle(el);
    expect(copyText).toHaveBeenCalledWith(expect.stringContaining('items[14].quantity'));
    expect(copy.textContent).toContain('Copied');
  });

  // A failed copy is not reported as copied.
  it('says nothing about a copy the browser refused', async () => {
    vi.mocked(copyText).mockResolvedValueOnce(false);
    const el = await mount({ preview: invalid });
    const copy = q(el, '[data-testid="import-copy-errors"]') as HTMLButtonElement;

    copy.click();
    await settle(el);

    expect(copy.textContent).toContain('Copy errors');
  });
});

describe('hv-import-sheet: summary', () => {
  it('reports what landed and closes on Done', async () => {
    const el = await mount({ summary: summary() });
    let cancels = 0;
    el.addEventListener('cancel', () => {
      cancels += 1;
    });

    expect(q(el, '[data-testid="import-summary"]')?.textContent?.replace(/\s+/g, ' ')).toContain(
      'Added 128 items and 4 locations, updated 64 items.',
    );
    expect(el.shadowRoot?.textContent?.replace(/\s+/g, ' ')).toContain('250 items across 13 locations');

    (q(el, '[data-testid="import-done"]') as HTMLButtonElement).click();
    expect(cancels).toBe(1);
  });

  // The result sentence has a slot for location updates, or a locations-only
  // document completes with every number on the screen at zero.
  it('reports a locations-only import instead of a row of zeros', async () => {
    const s = summary();
    s.items = { total: 0, add: 0, update: 0, conflict: 0, unchanged: 0 };
    s.locations = { total: 1, add: 0, update: 1, conflict: 0, unchanged: 0 };
    const el = await mount({ summary: s });

    expect(q(el, '[data-testid="import-summary"]')?.textContent?.replace(/\s+/g, ' ')).toContain(
      'Updated 1 location.',
    );
  });

  // Under Skip an entry in conflict differs from the file and is kept, so the
  // inventory did not match the file; the statuses may also have moved.
  it('says in words when no item or location changed, and claims no more', async () => {
    const s = summary();
    s.policy = 'skip';
    s.items = { total: 2, add: 0, update: 0, conflict: 1, unchanged: 1 };
    s.locations = { total: 1, add: 0, update: 0, conflict: 0, unchanged: 1 };
    const el = await mount({ summary: s });

    expect(q(el, '[data-testid="import-summary"]')?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      'No item or location changed.',
    );
  });
});

describe('hv-import-sheet: failures that are not the document', () => {
  it('shows a storage or transport failure alongside the form', async () => {
    const el = await mount({ errorMessage: 'Storage is full' });
    expect(q(el, '[data-testid="import-error"]')?.textContent).toContain('Storage is full');
    // ...and the input is still there to retry from.
    expect(q(el, '[data-testid="import-text"]')).toBeTruthy();
  });
});

describe('hv-import-sheet: keyboard and focus', () => {
  it('announces itself as a modal dialog', async () => {
    const el = await mount();
    const sheet = q(el, '[data-testid="import-sheet"]') as HTMLElement;
    expect(sheet.getAttribute('role')).toBe('dialog');
    expect(sheet.getAttribute('aria-modal')).toBe('true');
    expect(sheet.getAttribute('aria-label')).toBe('Import backup');
  });

  it('takes focus on open so Escape reaches its handler', async () => {
    const el = await mount();
    expect(el.shadowRoot?.activeElement).toBe(q(el, '[data-testid="import-sheet"]'));
  });

  it('closes on Escape', async () => {
    const el = await mount();
    let cancels = 0;
    el.addEventListener('cancel', () => {
      cancels += 1;
    });

    (q(el, '[data-testid="import-sheet"]') as HTMLElement).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    await el.updateComplete;

    expect(cancels).toBe(1);
  });
});

describe('hv-import-sheet: the language in force', () => {
  it('says a document is not JSON in the language in force', async () => {
    // The parser's own words follow, in whatever language the browser wrote
    // them; the sentence around them is the card's and is translated.
    setLanguage('de');
    try {
      const el = await mount();
      await type(el, '{ not json');
      (q(el, '[data-testid="import-preview"]') as HTMLButtonElement).click();
      await el.updateComplete;
      expect(q(el, '[data-testid="import-parse-error"]')?.textContent).toContain(
        'Das ist kein gültiges JSON', // codespell:ignore
      );
    } finally {
      setLanguage('en');
    }
  });
});
