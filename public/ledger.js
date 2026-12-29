// The Ledger page. Shares its helpers with app.js and imports.js.
const LEDGER_PAGE = 200;
/** The most changes the server takes in one request. */
const EDIT_BATCH = 100;
const TYPES = ['EXPENSE', 'INCOME', 'TRANSFER'];
const typeLabel = (type) => type[0] + type.slice(1).toLowerCase();
const noFilters = () => ({ text: '', from: '', to: '', type: '', account: '', category: '' });

/** Filters, selection and the open editor, kept through refreshes and dropped on sign-out. */
function ledgerState() {
  return (state.ledger ??= {
    filters: noFilters(),
    limit: LEDGER_PAGE,
    items: [],
    selected: new Set(),
    editor: null,
    /**
     * The last deletion. The server erased the details, so only this tab can restore them.
     * `revision` is null when the reply was lost.
     */
    undo: [],
    show: () => {},
  });
}
const entries = (count) => `${count} ${count === 1 ? 'entry' : 'entries'}`;
const digitsOf = (currency) =>
  new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
    .maximumFractionDigits;
/** "2026-11-14T18:05" on this computer's clock, as date and time fields use it. */
function localTime(millis) {
  const offset = new Date(millis).getTimezoneOffset() * 60_000;
  return new Date(millis - offset).toISOString().slice(0, 16);
}
const accountsOf = (item) =>
  item.type === 'TRANSFER' ? [item.accountName, item.toAccountName] : [item.accountName];

function matchesFilters(item, { text, from, to, type, account, category }) {
  const day = localTime(item.occurredAtMillis).slice(0, 10);
  return (
    (!type || item.type === type) &&
    (!category || item.category === category) &&
    (!account || accountsOf(item).some((name) => JSON.stringify(name) === account)) &&
    (!from || day >= from) &&
    (!to || day <= to) &&
    [item.title, item.category, ...accountsOf(item)]
      .join('\n')
      .toLowerCase()
      .includes(text.trim().toLowerCase())
  );
}
/** Money in and out per currency, pesos first. Like Insights, a transfer counts only its fee. */
function ledgerTotals(items) {
  const totals = new Map();
  for (const { currency, type, amountMinor, feeMinor } of items) {
    const total = totals.get(currency) ?? { currency, in: 0n, out: 0n };
    if (type === 'INCOME') total.in += BigInt(amountMinor);
    else total.out += BigInt(type === 'EXPENSE' ? amountMinor : feeMinor);
    totals.set(currency, total);
  }
  return [...totals.values()].sort((a, b) => (b.currency === 'PHP') - (a.currency === 'PHP'));
}
// A spreadsheet runs text that starts with one of these as a formula.
const cell = (value) =>
  `"${String(value ?? '')
    .replace(/^[=+\-@\t\r]/, "'$&")
    .replaceAll('"', '""')}"`;
function ledgerCsv(items) {
  const rows = items.map((item) => {
    const digits = digitsOf(item.currency);
    return [
      localTime(item.occurredAtMillis).replace('T', ' '),
      item.title,
      typeLabel(item.type),
      item.category,
      formatAmount(item.amountMinor, digits),
      formatAmount(item.feeMinor, digits),
      item.currency,
      item.accountName,
      item.toAccountName,
      item.source,
    ];
  });
  const header = 'Date,Title,Type,Category,Amount,Fee,Currency,Account,To account,Source'.split(
    ',',
  );
  // Excel reads UTF-8 only when the file starts with this mark.
  return `\uFEFF${[header, ...rows].map((row) => `${row.map(cell).join(',')}\r\n`).join('')}`;
}
/** The fields the server stores. It refuses any other, and removes an account name left out. */
function toLedgerEntry(item, patch = {}) {
  const { title, amountMinor, currency, type, category, occurredAtMillis, feeMinor } = item;
  return {
    title,
    amountMinor,
    currency,
    type,
    category,
    occurredAtMillis,
    feeMinor,
    ...(item.accountName && { accountName: item.accountName }),
    ...(item.toAccountName && { toAccountName: item.toAccountName }),
    ...patch,
  };
}
/** The entry a form describes. `original` is the entry being edited, if any. */
function readEntry(fields, original) {
  const currency = original?.currency ?? 'PHP';
  const digits = digitsOf(currency);
  const transfer = fields.type === 'TRANSFER';
  return toLedgerEntry({
    title: fields.title.trim(),
    amountMinor: parseAmount(fields.amount, digits),
    currency,
    type: fields.type,
    category: fields.category.trim(),
    // The field has no seconds, so an untouched time keeps the exact one it stands for.
    occurredAtMillis:
      original && fields.when === localTime(original.occurredAtMillis)
        ? original.occurredAtMillis
        : new Date(fields.when).getTime(),
    feeMinor: transfer ? parseAmount(fields.fee || '0', digits) : 0,
    accountName: fields.accountName.trim(),
    toAccountName: transfer ? fields.toAccountName.trim() : '',
  });
}

/** Saves changes in batches. After a failure, `results` still tells which ones were stored. */
async function sendEdits(changes) {
  const results = [];
  try {
    for (let i = 0; i < changes.length; i += EDIT_BATCH) {
      const body = { changes: changes.slice(i, i + EDIT_BATCH) };
      const send = () => api('ledger/changes', { method: 'POST', body });
      // Repeating a request changes nothing twice, and tells whether a lost reply was stored.
      const reply = await send().catch((error) => {
        if (error.name === 'AbortError' || !state.token) throw error;
        return send();
      });
      results.push(...reply.results);
    }
    return { results };
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    return { results, error };
  }
}
/** Changes many entries, redraws the page and reports what happened to each. */
async function changeEntries(items, entryFor, done, note = '') {
  const { results, error } = await sendEdits(
    items.map((item) => ({ id: item.id, revision: item.revision, entry: entryFor(item) })),
  );
  const applied = results.filter((result) => result.outcome === 'APPLIED');
  const refused = new Set(results.filter((r) => r.outcome !== 'APPLIED').map((r) => r.id));
  const skipped = items.filter((item) => refused.has(item.id));
  const answered = new Set(results.map((result) => result.id));
  const unanswered = items.filter((item) => !answered.has(item.id));
  const chosen = ledgerState();
  chosen.selected = refused;
  const report = () => {
    const parts = [`${done} ${entries(applied.length)}.`, note];
    if (skipped.length) {
      const names = skipped.slice(0, 5).map((item) => `“${item.title}”`);
      if (skipped.length > 5) names.push(`${skipped.length - 5} more`);
      parts.push(
        `Skipped ${entries(skipped.length)} changed elsewhere: ${new Intl.ListFormat('en').format(names)}. Check them and try again.`,
      );
    }
    if (error) parts.push(`Stopped before the rest, so check them. ${error.message}`);
    notice(parts.filter(Boolean).join(' '), Boolean(error || skipped.length));
  };
  return { applied, unanswered, report };
}
async function deleteEntries(items) {
  const what = items.length === 1 ? `“${items[0].title}”` : entries(items.length);
  if (
    !confirm(
      `Delete ${what}? Phones that have ${items.length === 1 ? 'it' : 'them'} will ask before deleting too. You can undo this until you delete something else, reload the page or sign out.`,
    )
  )
    return;
  const chosen = ledgerState();
  const { applied, unanswered, report } = await changeEntries(items, () => null, 'Deleted');
  const byId = new Map(items.map((item) => [item.id, item]));
  chosen.undo = [
    // Nothing confirmed, so the deletion before this one may still be the last.
    ...(applied.length ? [] : chosen.undo),
    ...applied.map(({ id, revision }) => ({ item: byId.get(id), revision })),
    ...unanswered.map((item) => ({ item, revision: null })),
  ];
  if (applied.some(({ id }) => id === chosen.editor?.id)) chosen.editor = null;
  await render();
  report();
}
async function undoDelete() {
  const chosen = ledgerState();
  const { undo } = chosen;
  // Repeating a deletion whose reply was lost only tells its version.
  const asked = await sendEdits(
    undo
      .filter(({ revision }) => !revision)
      .map(({ item }) => ({ id: item.id, revision: item.revision, entry: null })),
  );
  if (asked.error) throw asked.error;
  const told = new Map(asked.results.map((result) => [result.id, result]));
  const known = undo
    .filter(({ item, revision }) => revision || told.get(item.id).outcome === 'APPLIED')
    .map(({ item, revision }) => ({ item, revision: revision ?? told.get(item.id).revision }));
  const { results, error } = await sendEdits(
    known.map(({ item, revision }) => ({ id: item.id, revision, entry: toLedgerEntry(item) })),
  );
  const answered = new Set(results.map((result) => result.id));
  const left = known.filter(({ item }) => !answered.has(item.id));
  // Something else may have been deleted meanwhile, and can still be undone.
  chosen.undo = [...left, ...chosen.undo.filter((change) => !undo.includes(change))];
  const restored = results.filter((result) => result.outcome === 'APPLIED').length;
  const changed = undo.length - left.length - restored;
  await render();
  notice(
    [
      `Restored ${entries(restored)}.`,
      changed ? `${entries(changed)} changed elsewhere and stayed as they are.` : '',
      error ? `Stopped before the rest, so check them. ${error.message}` : '',
    ]
      .filter(Boolean)
      .join(' '),
    Boolean(error || changed),
  );
}

/** Fields shared by the add form and the in-row editor. `read` returns the described entry. */
function entryFields(prefix, item, original) {
  const currency = original?.currency ?? 'PHP';
  const digits = digitsOf(currency);
  const unit = currency === 'PHP' ? '₱' : currency;
  const controls = {};
  const field = (name, label, props) => {
    controls[name] = el('input', { id: `${prefix}-${name}`, name, type: 'text', ...props });
    return el('div', {}, el('label', { for: `${prefix}-${name}` }, label), controls[name]);
  };
  const amountProps = { inputmode: 'decimal', autocomplete: 'off' };
  controls.type = el(
    'select',
    { id: `${prefix}-type`, name: 'type' },
    TYPES.map((type) =>
      el('option', { value: type, selected: type === item?.type }, typeLabel(type)),
    ),
  );
  const node = el(
    'div',
    { class: 'form-grid' },
    field('title', 'Title', { required: true, maxlength: 1000, value: item?.title }),
    field('amount', `Amount (${unit})`, {
      ...amountProps,
      required: true,
      placeholder: digits === 2 ? '1,250.50' : undefined,
      value: item && formatAmount(item.amountMinor, digits),
    }),
    el('div', {}, el('label', { for: `${prefix}-type` }, 'Type'), controls.type),
    field('category', 'Category', {
      required: true,
      maxlength: 200,
      list: 'ledger-categories',
      value: item?.category,
    }),
    field('when', 'Date and time', {
      type: 'datetime-local',
      required: true,
      value: localTime(original?.occurredAtMillis ?? Date.now()),
    }),
    field('fee', `Transfer fee (${unit})`, {
      ...amountProps,
      value: item?.feeMinor ? formatAmount(item.feeMinor, digits) : '',
    }),
    field('accountName', 'Account (optional)', {
      maxlength: 200,
      list: 'ledger-accounts',
      value: item?.accountName ?? '',
    }),
    field('toAccountName', 'To account (transfers)', {
      maxlength: 200,
      list: 'ledger-accounts',
      value: item?.toAccountName ?? '',
    }),
  );
  const check = () => {
    const { title, category, amount, fee, type, accountName, toAccountName } = controls;
    const transfer = type.value === 'TRANSFER';
    fee.disabled = toAccountName.disabled = !transfer;
    for (const text of [title, category])
      text.setCustomValidity(text.value && !text.value.trim() ? 'Enter some text.' : '');
    amount.setCustomValidity(
      parseAmount(amount.value, digits)
        ? ''
        : `Enter an amount above zero, for example ${formatAmount(125050, digits)}.`,
    );
    fee.setCustomValidity(
      parseAmount(fee.value || '0', digits) === null
        ? `Enter a fee such as ${formatAmount(1500, digits)}, or leave it empty.`
        : '',
    );
    toAccountName.setCustomValidity(
      transfer &&
        toAccountName.value.trim() &&
        toAccountName.value.trim() === accountName.value.trim()
        ? 'Choose a different account from the one the money left.'
        : '',
    );
  };
  node.addEventListener('input', check);
  check();
  const read = () =>
    readEntry(
      Object.fromEntries(Object.entries(controls).map(([name, { value }]) => [name, value])),
      original,
    );
  return { node, read };
}
/** Runs `save` on submit, with the button disabled meanwhile. */
const entryForm = (save, ...children) =>
  el(
    'form',
    {
      onsubmit: async (event) => {
        event.preventDefault();
        const button = event.currentTarget.querySelector('button[type=submit]');
        button.disabled = true;
        try {
          await save(event.currentTarget);
        } catch (error) {
          fail(error);
        } finally {
          button.disabled = false;
        }
      },
    },
    children,
  );
/** `item` fills the form with a copy of an entry. */
function addPanel(item) {
  const fields = entryFields('add', item);
  const form = entryForm(
    async (node) => {
      const eventId = (node.dataset.eventId ??= crypto.randomUUID());
      await api('ledger', { method: 'POST', body: { eventId, ...fields.read() } });
      sent('manual', node);
      await render();
      notice('Entry added.');
    },
    fields.node,
    el(
      'p',
      { class: 'hint' },
      'Pesos only. Account names appear here and in Cash flow; your phone does not show them.',
    ),
    el(
      'div',
      { class: 'form-footer' },
      el('button', { type: 'submit' }, 'Add entry'),
      action(
        'Clear form',
        () => {
          sent('manual', form);
          return render();
        },
        'secondary',
      ),
    ),
  );
  return el(
    'details',
    { class: 'panel', id: 'add-entry', open: Boolean(item) },
    el('summary', {}, 'Add a transaction'),
    form,
  );
}
function duplicate(item) {
  if (state.drafts.manual && !confirm('Replace what you typed in the add form?')) return;
  const panel = addPanel(item);
  state.drafts.manual = panel;
  $('#add-entry').replaceWith(panel);
  panel.scrollIntoView({ block: 'start' });
  $('#add-title').focus({ preventScroll: true });
}
const describe = (item) =>
  [
    item.title,
    `${typeLabel(item.type)} of ${money(item.amountMinor, item.currency)}`,
    item.feeMinor ? `fee ${money(item.feeMinor, item.currency)}` : '',
    item.category,
    accountCell(item),
    date(item.occurredAtMillis),
  ]
    .filter(Boolean)
    .join(' · ');

function openEditor(item) {
  const chosen = ledgerState();
  if (chosen.editor?.dirty && !confirm('Discard your unsaved changes to the other entry?')) return;
  let base = item;
  const fields = entryFields('edit', item, item);
  const conflict = el('div', { role: 'status' });
  // The owner may have moved on to another entry before a save is answered.
  const isOpen = () => chosen.editor?.node === form;
  const close = () => {
    chosen.editor = null;
    chosen.show();
    document.getElementById(`edit-${item.id}`)?.focus({ preventScroll: true });
  };
  const save = async () => {
    const { results, error } = await sendEdits([
      { id: item.id, revision: base.revision, entry: fields.read() },
    ]);
    if (error) throw error;
    const [{ outcome }] = results;
    const open = isOpen();
    if (open && outcome === 'APPLIED') chosen.editor = null;
    await render();
    if (outcome === 'APPLIED') {
      notice('Changes saved.');
      if (open) document.getElementById(`edit-${item.id}`)?.focus({ preventScroll: true });
      return;
    }
    const current = chosen.items.find((other) => other.id === item.id);
    if (!current) {
      notice(`Not saved. “${item.title}” was deleted elsewhere.`, true);
      return;
    }
    if (!isOpen()) {
      notice(`Your changes to “${item.title}” were not saved. It changed elsewhere.`, true);
      return;
    }
    if (current.locked) {
      chosen.editor = null;
      chosen.show();
      notice('Not saved. This entry is locked until its phone syncs both ways.', true);
      return;
    }
    conflict.replaceChildren(
      el(
        'div',
        { class: 'match' },
        el('strong', {}, 'Not saved yet. This entry changed elsewhere while you were editing.'),
        el('p', {}, `It is now: ${describe(current)}`),
        el(
          'div',
          { class: 'actions' },
          action(
            'Keep the current version',
            () => {
              chosen.editor = null;
              openEditor(current);
            },
            'secondary',
          ),
          action(
            'Save my version',
            () => {
              if (!form.reportValidity()) return;
              base = current;
              return save();
            },
            'secondary',
          ),
        ),
      ),
    );
  };
  const form = entryForm(
    save,
    conflict,
    fields.node,
    el(
      'div',
      { class: 'form-footer' },
      el('button', { type: 'submit' }, 'Save changes'),
      action('Cancel', close, 'secondary'),
      // The row above the editor shows the latest version, so that is the one to delete.
      action(
        'Delete',
        () => deleteEntries([chosen.items.find((other) => other.id === item.id) ?? base]),
        'danger',
      ),
    ),
  );
  const editor = { id: item.id, title: item.title, node: form, dirty: false };
  form.addEventListener('input', () => {
    editor.dirty = true;
  });
  chosen.editor = editor;
  chosen.show();
  $('#edit-title').focus();
}

const bulkField = (name, label, list, run) => {
  const input = el('input', {
    id: `bulk-${name}`,
    list,
    maxlength: 200,
    required: true,
    autocomplete: 'off',
    placeholder: `New ${name}`,
    'aria-label': `New ${name}`,
  });
  return entryForm(
    async () => {
      const value = input.value.trim();
      if (!value) throw new Error(`Enter ${label}.`);
      await run(value);
    },
    input,
    el('button', { type: 'submit', class: 'secondary' }, `Set ${name}`),
  );
};
const setOnAll = async (items, patch, done, note) => {
  const { report } = await changeEntries(items, (item) => toLedgerEntry(item, patch), done, note);
  await render();
  report();
};
/** Acts on the ticked entries. Hidden while there are none. */
function bulkBar(chosen) {
  const picked = () => chosen.items.filter((item) => chosen.selected.has(item.id));
  const count = el('strong', { role: 'status' });
  const node = el(
    'section',
    { class: 'panel bulk', 'aria-label': 'Change selected entries' },
    el(
      'div',
      { class: 'bulk-row' },
      count,
      action(
        'Clear selection',
        () => {
          chosen.selected.clear();
          chosen.show();
        },
        'quiet',
      ),
      action('Delete', () => deleteEntries(picked()), 'danger'),
    ),
    el(
      'div',
      { class: 'bulk-row' },
      bulkField('category', 'a category', 'ledger-categories', (category) =>
        setOnAll(picked(), { category }, `Set the category to “${category}” on`),
      ),
      bulkField('account', 'an account', 'ledger-accounts', (accountName) => {
        const all = picked();
        const items = all.filter((item) => item.type !== 'TRANSFER');
        const transfers = all.length - items.length;
        if (!items.length) throw new Error('Transfers need two accounts. Edit them one at a time.');
        return setOnAll(
          items,
          { accountName },
          `Set the account to “${accountName}” on`,
          transfers ? `Left out ${transfers} transfer${transfers === 1 ? '' : 's'}.` : '',
        );
      }),
    ),
    el(
      'p',
      { class: 'hint' },
      'Phones ask you to approve each edited or deleted entry, one at a time. They ignore account names.',
    ),
  );
  return {
    node,
    update() {
      node.hidden = !chosen.selected.size;
      count.textContent = `${entries(chosen.selected.size)} selected`;
    },
  };
}
function ledgerTable(chosen, items, onSelect) {
  const rows = items.map((item) => {
    const tick = el('input', {
      type: 'checkbox',
      'aria-label': `Select ${item.title}`,
      disabled: item.locked,
      onchange: () => {
        chosen.selected[tick.checked ? 'add' : 'delete'](item.id);
        onSelect();
      },
    });
    tick.checked = chosen.selected.has(item.id);
    const button = (label, run) => {
      const node = action(label, run, 'secondary');
      node.setAttribute('aria-label', `${label} ${item.title}`);
      return node;
    };
    const edit = item.locked ? badge('Locked') : button('Edit', () => openEditor(item));
    edit.id = `edit-${item.id}`;
    return el(
      'tr',
      {},
      el('td', {}, el('label', { class: 'tick' }, tick)),
      ...entryCells(item),
      el('td', {}, accountCell(item)),
      el('td', {}, item.source),
      el('td', {}, date(item.occurredAtMillis)),
      el(
        'td',
        {},
        el(
          'div',
          { class: 'actions' },
          edit,
          item.currency === 'PHP' ? button('Duplicate', () => duplicate(item)) : null,
        ),
      ),
    );
  });
  const node = table(['Select', 'Entry', 'Amount', 'Account', 'Source', 'Date', 'Actions'], rows);
  node.classList.add('ledger');
  const { editor } = chosen;
  if (editor)
    rows[items.findIndex((item) => item.id === editor.id)]?.after(
      el('tr', { class: 'editor' }, el('td', { colspan: 7 }, editor.node)),
    );
  return node;
}
const sorted = (values) => [...new Set(values)].sort((a, b) => a.localeCompare(b));
const suggestions = (id, values) =>
  el(
    'datalist',
    { id },
    values.map((value) => el('option', { value })),
  );
const filterField = (name, label, node) =>
  el('div', { class: `filter-${name}` }, el('label', { for: node.id }, label), node);
globalThis.ledgerPage = async (view) => {
  const { items } = await api('ledger?all=true');
  const chosen = ledgerState();
  const { filters } = chosen;
  chosen.items = items;
  const present = new Set(items.map((item) => item.id));
  chosen.undo = chosen.undo.filter(({ item }) => !present.has(item.id));
  if (chosen.editor && !present.has(chosen.editor.id)) {
    const { title, dirty } = chosen.editor;
    chosen.editor = null;
    notice(
      `“${title}” was deleted elsewhere.${dirty ? ' Your unsaved changes to it are gone.' : ''}`,
      true,
    );
  }
  const categories = sorted(items.map((item) => item.category));
  const accounts = sorted(items.flatMap(accountsOf).filter(Boolean));
  const locked = items.filter((item) => item.locked).length;
  view.append(
    draft('manual', () => addPanel()),
    suggestions('ledger-categories', categories),
    suggestions('ledger-accounts', accounts),
    heading('Your ledger', `${entries(items.length)} in total.`),
  );
  if (chosen.undo.length)
    view.append(
      el(
        'div',
        { class: 'attention' },
        el(
          'div',
          {},
          el('strong', {}, `${entries(chosen.undo.length)} deleted.`),
          el(
            'p',
            {},
            'You can undo this until you delete something else, reload the page or sign out.',
          ),
        ),
        action('Undo delete', undoDelete, 'secondary'),
      ),
    );
  if (!items.length) {
    view.append(transactionsTable([]));
    return;
  }
  if (locked)
    view.append(
      el(
        'p',
        { class: 'hint' },
        `${entries(locked)} locked. The phone that sent ${locked === 1 ? 'it' : 'them'} still syncs one way, so it would not receive your changes. Update Notifly on that phone and sync once to unlock.`,
      ),
    );

  const change = (name, value) => {
    filters[name] = value;
    chosen.limit = LEDGER_PAGE;
    chosen.selected.clear();
    chosen.show();
  };
  const input = (name, label, props) => {
    const node = el('input', { id: `ledger-${name}`, value: filters[name], ...props });
    node.addEventListener('input', () => change(name, node.value));
    return filterField(name, label, node);
  };
  const select = (name, label, any, options) => {
    // A choice that no longer matches anything stays visible, so the empty list explains itself.
    if (filters[name] && !options.some(([value]) => value === filters[name]))
      options.push([
        filters[name],
        name === 'account' ? accountLabel(JSON.parse(filters[name])) : filters[name],
      ]);
    const node = el(
      'select',
      { id: `ledger-${name}`, onchange: () => change(name, node.value) },
      [['', any], ...options].map(([value, text]) =>
        el('option', { value, selected: value === filters[name] }, text),
      ),
    );
    return filterField(name, label, node);
  };
  const unknown = items.some((item) => accountsOf(item).includes(null)) ? [null] : [];
  const clear = action(
    'Clear filters',
    () => {
      chosen.filters = noFilters();
      chosen.limit = LEDGER_PAGE;
      chosen.selected.clear();
      return render();
    },
    'secondary',
  );
  clear.id = 'ledger-clear';
  const summary = el('p', { role: 'status', class: 'ledger-summary' });
  const all = el('input', { type: 'checkbox', id: 'ledger-select-all' });
  const allText = el('span');
  const allLabel = el('label', { class: 'checkbox' }, all, allText);
  const exporter = action(
    'Export CSV',
    () => {
      const today = localTime(Date.now()).slice(0, 10);
      downloadFile(`notifly-ledger-${today}.csv`, ledgerCsv(matching), 'text/csv');
    },
    'secondary',
  );
  const bulk = bulkBar(chosen);
  const results = el('div');
  let matching = [];
  const update = () => {
    const open = matching.filter((item) => !item.locked);
    const picked = open.filter((item) => chosen.selected.has(item.id)).length;
    all.checked = open.length > 0 && picked === open.length;
    all.indeterminate = picked > 0 && picked < open.length;
    all.disabled = !open.length;
    allText.textContent = `Select all ${open.length}`;
    bulk.update();
  };
  all.addEventListener('change', () => {
    chosen.selected = new Set(
      all.checked ? matching.filter((item) => !item.locked).map((item) => item.id) : [],
    );
    chosen.show();
  });
  chosen.show = () => {
    matching = items.filter((item) => matchesFilters(item, filters));
    // Nothing the filters hide may be changed.
    const open = new Set(matching.filter((item) => !item.locked).map((item) => item.id));
    chosen.selected = new Set([...chosen.selected].filter((id) => open.has(id)));
    const filtered = Object.values(filters).some(Boolean);
    clear.hidden = !filtered;
    allLabel.hidden = exporter.hidden = !matching.length;
    summary.replaceChildren(
      filtered ? `${matching.length} of ${entries(items.length)}` : entries(matching.length),
      ...ledgerTotals(matching).flatMap((total) => [
        el('span', {}, 'In ', el('strong', {}, money(total.in, total.currency))),
        el('span', {}, 'Out ', el('strong', {}, money(total.out, total.currency))),
      ]),
    );
    const shown = new Set(matching.slice(0, chosen.limit));
    // The entry being edited stays, so its unsaved changes are never out of sight.
    const rows = items.filter((item) => shown.has(item) || item.id === chosen.editor?.id);
    results.replaceChildren(
      rows.length
        ? ledgerTable(chosen, rows, update)
        : empty(
            'No entries match these filters.',
            filters.from && filters.to && filters.from > filters.to
              ? 'The end date is before the start date.'
              : 'Change a filter, or clear them all.',
          ),
    );
    if (matching.length > shown.size) {
      const more = action(
        'Show more',
        () => {
          const added = matching[chosen.limit];
          chosen.limit += LEDGER_PAGE;
          chosen.show();
          // The button may be gone, so the focus moves to the first added entry.
          const row = document.getElementById(`edit-${added.id}`).closest('tr');
          row.tabIndex = -1;
          row.focus({ preventScroll: true });
        },
        'secondary',
      );
      results.append(
        el(
          'div',
          { class: 'form-footer' },
          el('span', { class: 'muted' }, `Showing ${shown.size} of ${matching.length}.`),
          more,
        ),
      );
    }
    update();
  };
  view.append(
    el(
      'div',
      { class: 'filters' },
      input('text', 'Search', { type: 'search', placeholder: 'Title or account' }),
      input('from', 'From', { type: 'date' }),
      input('to', 'To', { type: 'date' }),
      select(
        'type',
        'Type',
        'Any type',
        TYPES.map((type) => [type, typeLabel(type)]),
      ),
      select(
        'account',
        'Account',
        'Any account',
        [...accounts, ...unknown].map((name) => [JSON.stringify(name), accountLabel(name)]),
      ),
      select(
        'category',
        'Category',
        'Any category',
        categories.map((name) => [name, name]),
      ),
      clear,
    ),
    el('div', { class: 'ledger-bar' }, allLabel, summary, exporter),
    el('div', { class: 'ledger-results' }, bulk.node, results),
  );
  // Moving the editor drops its focus, which render() restores.
  if (chosen.editor?.node.contains(document.activeElement))
    state.focused = document.activeElement.id;
  chosen.show();
};
