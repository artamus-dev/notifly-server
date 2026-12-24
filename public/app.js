const $ = (selector) => document.querySelector(selector);
const page = $('#page');
const state = {
  token: '',
  overview: null,
  selected: null,
  period: '30',
  year: new Date().getFullYear(),
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  messages: [],
  imports: null,
  importSection: null,
  request: 0,
};
const titles = {
  overview: ['Your ledger, in good hands.', 'Review access. Keep incoming entries in view.'],
  devices: ['Devices you trust.', 'Approve access and see which devices have checked in recently.'],
  webhooks: ['A clear path in.', 'Manage the integrations allowed to create ledger entries.'],
  ledger: ['Every entry, together.', 'Synced devices, manual entries, and incoming webhooks.'],
  insights: [
    'See the shape of your spending.',
    'The same confirmed-transaction calculations as the Notifly app.',
  ],
  chat: ['Ask your ledger.', 'Turn period summaries into answers and custom reports.'],
};

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'class') node.className = value;
    else if (value !== undefined && value !== false)
      node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat())
    if (child !== null && child !== undefined)
      node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  return node;
}
function notice(message, error = false) {
  const node = $('#notice');
  node.hidden = !message;
  node.className = error ? 'error' : '';
  node.textContent = message;
}
/** Models on a home computer answer slowly. This is just above the server's own limit. */
const MODEL_TIMEOUT = 290_000;
/** `background` requests outlive page changes, but never a sign-out. */
async function api(path, { method = 'GET', body, background = false } = {}) {
  const { token } = state;
  const generation = state.request;
  const options = {
    method,
    headers: { Authorization: `Bearer ${state.token}` },
    signal: AbortSignal.timeout(
      ['ai/chat', 'imports/read'].includes(path) ? MODEL_TIMEOUT : 15_000,
    ),
  };
  if (body) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  const response = await fetch(`/api/v2/admin${path ? `/${path}` : ''}`, options);
  const data = await response.json();
  if (background ? token !== state.token : generation !== state.request)
    throw new DOMException('Navigation changed.', 'AbortError');
  if (!response.ok) {
    if (response.status === 401) signOut();
    throw new Error(
      Array.isArray(data.message)
        ? data.message.join('. ')
        : (data.message ?? 'Request failed. Try again.'),
    );
  }
  return data;
}
function action(label, run, className = '') {
  return el(
    'button',
    {
      type: 'button',
      class: className,
      onclick: async (event) => {
        const button = event.currentTarget;
        button.disabled = true;
        try {
          notice('');
          await run();
        } catch (error) {
          notice(error.message, true);
        } finally {
          button.disabled = false;
        }
      },
    },
    label,
  );
}
function money(amount, currency = 'PHP') {
  const minor = BigInt(amount);
  const absolute = minor < 0n ? -minor : minor;
  const formatter = new Intl.NumberFormat(undefined, { style: 'currency', currency });
  const digits = formatter.resolvedOptions().maximumFractionDigits;
  const scale = 10n ** BigInt(digits);
  const fraction = String(absolute % scale).padStart(digits, '0');
  const formatted = formatter
    .formatToParts(absolute / scale)
    .map((part) => (part.type === 'fraction' ? fraction : part.value))
    .join('');
  return `${minor < 0n ? '−' : ''}${formatted}`;
}
function date(value) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(value),
  );
}
function seen(device) {
  if (device.status === 'revoked') return 'Access revoked';
  if (!device.lastSeenAt) return 'No contact yet';
  if (device.recentlySeen) return 'Seen just now';
  const minutes = Math.max(1, Math.floor((Date.now() - Date.parse(device.lastSeenAt)) / 60000));
  return minutes < 60
    ? `Seen ${minutes} min ago`
    : minutes < 1440
      ? `Seen ${Math.floor(minutes / 60)} hr ago`
      : `Seen ${Math.floor(minutes / 1440)} days ago`;
}
const badge = (text) => el('span', { class: 'badge' }, text);
function empty(title, description) {
  return el('div', { class: 'empty' }, el('h3', {}, title), el('p', {}, description));
}
function heading(title, description, control) {
  return el(
    'div',
    { class: 'section-heading' },
    el('div', {}, el('h2', {}, title), description && el('p', {}, description)),
    control,
  );
}
function table(headers, rows) {
  for (const row of rows)
    [...row.children].forEach((cell, index) => cell.setAttribute('data-label', headers[index]));
  return el(
    'div',
    { class: 'table-wrap' },
    el(
      'table',
      {},
      el(
        'thead',
        {},
        el(
          'tr',
          {},
          headers.map((h) => el('th', { scope: 'col', class: h === 'Amount' ? 'money' : '' }, h)),
        ),
      ),
      el('tbody', {}, rows),
    ),
  );
}
function transactionsTable(items) {
  if (!items.length)
    return empty(
      'Your ledger starts here.',
      'Sync from your primary device, create a manual entry, or connect a webhook.',
    );
  return table(
    ['Entry', 'Amount', 'Source', 'Date'],
    items.map((item) =>
      el(
        'tr',
        {},
        el('td', {}, item.title, el('small', {}, `${item.category} / ${item.type.toLowerCase()}`)),
        el(
          'td',
          { class: `money ${item.type === 'INCOME' ? 'income' : ''}` },
          `${item.type === 'INCOME' ? '+' : item.type === 'EXPENSE' ? '−' : ''}${money(item.amountMinor, item.currency)}`,
          item.feeMinor ? el('small', {}, `Fee ${money(item.feeMinor, item.currency)}`) : null,
        ),
        el('td', {}, item.source),
        el('td', {}, date(item.occurredAtMillis)),
      ),
    ),
  );
}
async function approve(device, access = 'LEDGER') {
  if (
    access === 'LEDGER' &&
    !state.overview.devices.some((d) => d.primary) &&
    !confirm(`Make ${device.name} the primary device? The primary device cannot be revoked.`)
  )
    return;
  await api(`devices/${device.id}/approve`, { method: 'POST', body: { access } });
  notice(
    access === 'HOUSEHOLD'
      ? `${device.name} approved for household ledgers only.`
      : `${device.name} approved.`,
  );
  await render();
}
function revokeControl(device) {
  if (device.primary) return el('span', { class: 'muted' }, 'Primary device');
  if (device.status === 'revoked') return el('span', { class: 'muted' }, 'Revoked');
  return action(
    device.status === 'pending' ? 'Reject' : 'Revoke',
    async () => {
      if (
        !confirm(
          `${device.status === 'pending' ? 'Reject' : 'Revoke access for'} ${device.name}? Stored ledger entries will be kept.`,
        )
      )
        return;
      await api(`devices/${device.id}`, { method: 'DELETE' });
      await render();
    },
    'danger',
  );
}
function permissionLabel(device) {
  return { sync: 'Two-way sync', household: 'Household only' }[device.permission] ?? 'No access';
}
function deviceActions(device) {
  return el(
    'div',
    { class: 'actions' },
    device.status === 'pending' ? action('Approve', () => approve(device)) : null,
    device.status === 'pending'
      ? action('Approve for household only', () => approve(device, 'HOUSEHOLD'), 'secondary')
      : null,
    device.status === 'linked' && device.permission === 'manual'
      ? action(
          'Limit to household only',
          async () => {
            if (confirm(`Stop ${device.name} reading and adding to your ledger?`))
              await approve(device, 'HOUSEHOLD');
          },
          'secondary',
        )
      : null,
    revokeControl(device),
  );
}
async function overview() {
  const ledger = await api('ledger');
  const devices = state.overview.devices;
  const pending = devices.filter((d) => d.status === 'pending');
  if (pending.length)
    page.append(
      el(
        'div',
        { class: 'attention' },
        el(
          'div',
          {},
          el('h2', {}, `${pending[0].name} wants to link`),
          el(
            'p',
            {},
            pending.length > 1
              ? `${pending.length} devices are waiting. Approve lets one read, add, edit and delete every ledger entry. Household only does not.`
              : 'Approve lets it read, add, edit and delete every ledger entry. Household only keeps your ledger private.',
          ),
        ),
        el(
          'div',
          { class: 'actions' },
          deviceActions(pending[0]),
          el('a', { href: '#devices' }, 'Review devices'),
        ),
      ),
    );
  page.append(
    heading(
      'Linked devices',
      'Presence is based on contact within the last two minutes.',
      el('a', { href: '#devices' }, 'Manage devices'),
    ),
  );
  const linked = devices.filter((d) => d.status === 'linked');
  page.append(
    linked.length
      ? table(
          ['Device', 'Permission', 'Last contact'],
          linked.map((device) =>
            el(
              'tr',
              {},
              el(
                'td',
                {},
                device.name,
                el('small', {}, device.primary ? 'Primary' : 'Approved device'),
              ),
              el('td', {}, permissionLabel(device)),
              el('td', {}, seen(device)),
            ),
          ),
        )
      : empty(
          'Choose the device that keeps you in sync.',
          'Create a pairing code on the Devices page, then approve your first device as primary.',
        ),
  );
  page.append(
    heading('Recent ledger entries', null, el('a', { href: '#ledger' }, 'View ledger')),
    transactionsTable(ledger.items.slice(0, 6)),
  );
}
async function devicesPage() {
  const devices = state.overview.devices;
  page.append(
    heading(
      'Device access',
      'The first device you approve for your ledger becomes your protected primary device.',
      action('Create pairing code', async () => {
        const issued = await api('pairing-code', { method: 'POST' });
        const box = el(
          'div',
          { class: 'one-time', role: 'status' },
          el('strong', {}, 'Enter this code in the Notifly app'),
          el('code', {}, issued.code),
          el(
            'p',
            {},
            `Expires ${date(issued.expiresAt)}. Creating another code invalidates this one.`,
          ),
          ...(issued.fingerprint
            ? [
                el('p', {}, 'Fingerprint: ', el('code', {}, issued.fingerprint)),
                el('p', {}, 'The app shows this before pairing — they must match.'),
              ]
            : []),
        );
        page.prepend(box);
      }),
    ),
  );
  if (!devices.length) {
    page.append(
      empty(
        'No devices have linked yet.',
        'Create a pairing code, enter it in your app, then return here to approve access.',
      ),
    );
    return;
  }
  const selected =
    devices.find((d) => d.id === state.selected) ??
    devices.find((d) => d.status === 'pending') ??
    devices[0];
  const list = el('div', { class: 'device-list', 'aria-label': 'Linked and pending devices' });
  const ordered = [...devices].sort(
    (a, b) => Number(b.status === 'pending') - Number(a.status === 'pending'),
  );
  let currentGroup;
  for (const device of ordered) {
    const group =
      device.status === 'pending'
        ? 'Needs approval'
        : device.status === 'revoked'
          ? 'Revoked devices'
          : 'Linked devices';
    if (group !== currentGroup) {
      list.append(el('h3', { class: 'device-group-title' }, group));
      currentGroup = group;
    }
    list.append(
      el(
        'button',
        {
          class: `device-row ${selected.id === device.id ? 'selected' : ''}`,
          'aria-pressed': selected.id === device.id,
          onclick: () => {
            state.selected = device.id;
            render();
          },
        },
        el(
          'div',
          { class: 'row-top' },
          el('strong', {}, device.name),
          el(
            'span',
            { class: `state ${device.status}` },
            device.status === 'pending' ? 'Needs approval' : device.status,
          ),
        ),
        el(
          'p',
          {},
          device.status === 'pending'
            ? 'No access yet'
            : `${device.primary ? 'Primary / ' : ''}${permissionLabel(device)}`,
        ),
        el('p', {}, seen(device)),
      ),
    );
    if (device.status === 'pending') list.append(deviceActions(device));
  }
  const detail = el(
    'section',
    { class: 'panel detail', 'aria-label': 'Selected device details' },
    el('h2', {}, selected.name),
    selected.primary
      ? badge('Primary / protected')
      : badge(selected.status === 'pending' ? 'Waiting for approval' : selected.status),
    el(
      'dl',
      {},
      el('dt', {}, 'Last contact'),
      el('dd', {}, seen(selected)),
      el('dt', {}, 'Model'),
      el('dd', {}, selected.model ?? 'Not supplied'),
      el('dt', {}, 'App version'),
      el('dd', {}, selected.appVersion),
      el('dt', {}, 'Paired'),
      el('dd', {}, date(selected.pairedAt)),
    ),
    el('h3', {}, 'Permissions'),
    el(
      'p',
      {},
      selected.status === 'pending'
        ? 'Approve lets this device read, add, edit and delete every transaction in your ledger. Approve for household only limits it to household ledgers its user joins, which suits another person’s phone.'
        : selected.status !== 'linked'
          ? 'This device can no longer sync. It keeps what it already downloaded.'
          : selected.permission === 'household'
            ? 'Use household ledgers it joins. It cannot read or add to your ledger.'
            : 'Read, add, edit and delete every transaction in the shared ledger.',
    ),
    selected.primary
      ? el(
          'p',
          { class: 'hint' },
          'This is the primary device. Its access cannot be revoked through the dashboard, API, or CLI.',
        )
      : selected.status === 'pending'
        ? el(
            'p',
            { class: 'hint' },
            'Review this device using the approval actions in the device list.',
          )
        : deviceActions(selected),
  );
  page.append(el('div', { class: 'split' }, list, detail));
}
async function webhooksPage() {
  const hooks = await api('webhooks');
  const form = el(
    'form',
    {
      class: 'panel',
      onsubmit: async (event) => {
        event.preventDefault();
        const button = event.currentTarget.querySelector('button');
        button.disabled = true;
        try {
          const created = await api('webhooks', {
            method: 'POST',
            body: { name: $('#webhook-name').value },
          });
          await render();
          page.prepend(
            el(
              'div',
              { class: 'one-time', role: 'status' },
              el('h2', {}, 'Save this credential now'),
              el(
                'p',
                {},
                'It is shown once. Keep it private and send it as an Authorization bearer token.',
              ),
              el('code', {}, created.token),
              el('p', {}, 'Endpoint'),
              el('code', {}, `${location.origin}${created.endpoint}`),
              action('Dismiss credential', () => render(), 'secondary'),
            ),
          );
        } catch (error) {
          notice(error.message, true);
        } finally {
          button.disabled = false;
        }
      },
    },
    el('h2', {}, 'Create a webhook'),
    el('label', { for: 'webhook-name' }, 'Connection name'),
    el('input', {
      id: 'webhook-name',
      required: true,
      maxlength: 80,
      placeholder: 'For example, Home automation',
    }),
    el('div', { class: 'form-footer' }, el('button', { type: 'submit' }, 'Create webhook')),
  );
  page.append(
    form,
    heading(
      'Your connections',
      'Credentials can create entries only. They cannot read your ledger or manage devices.',
    ),
  );
  page.append(
    hooks.length
      ? table(
          ['Connection', 'Last received', 'Access'],
          hooks.map((hook) =>
            el(
              'tr',
              {},
              el('td', {}, hook.name, el('small', {}, hook.revokedAt ? 'Revoked' : 'Active')),
              el('td', {}, hook.lastSeenAt ? date(hook.lastSeenAt) : 'No events received'),
              el(
                'td',
                {},
                hook.revokedAt
                  ? 'Revoked'
                  : action(
                      'Revoke',
                      async () => {
                        if (confirm(`Revoke ${hook.name}? Future events will be rejected.`)) {
                          await api(`webhooks/${hook.id}`, { method: 'DELETE' });
                          await render();
                        }
                      },
                      'danger',
                    ),
              ),
            ),
          ),
        )
      : empty(
          'Nothing connected yet.',
          'Create a credential above to let an integration send transactions.',
        ),
  );
  page.append(
    el(
      'details',
      { class: 'panel', style: undefined },
      el('summary', {}, 'Webhook request format'),
      el(
        'p',
        {},
        'POST JSON to the endpoint with Authorization: Bearer <credential>. Use a stable eventId for retries. Changed data with the same eventId is rejected. LAN access only.',
      ),
      el(
        'pre',
        {},
        JSON.stringify(
          {
            eventId: 'your-unique-event-123',
            title: 'Example entry',
            amountMinor: 12500,
            currency: 'PHP',
            type: 'EXPENSE',
            category: 'Food',
            occurredAtMillis: Date.now(),
            feeMinor: 0,
          },
          null,
          2,
        ),
      ),
    ),
  );
}
function manualForm() {
  const form = el('form', {
    onsubmit: async (event) => {
      event.preventDefault();
      const button = event.currentTarget.querySelector('button[type=submit]');
      button.disabled = true;
      try {
        const fields = new FormData(event.currentTarget);
        const body = {
          eventId: (event.currentTarget.dataset.eventId ??= crypto.randomUUID()),
          title: fields.get('title'),
          amountMinor: Number(fields.get('amountMinor')),
          currency: 'PHP',
          type: fields.get('type'),
          category: fields.get('category'),
          occurredAtMillis: new Date(fields.get('occurredAt')).getTime(),
          feeMinor: Number(fields.get('feeMinor')),
        };
        await api('ledger', { method: 'POST', body });
        notice('Manual entry added.');
        await render();
      } catch (error) {
        notice(error.message, true);
      } finally {
        button.disabled = false;
      }
    },
  });
  const grid = el('div', { class: 'form-grid' });
  for (const [name, label, type, extra] of [
    ['title', 'Title', 'text', { maxlength: 1000 }],
    [
      'amountMinor',
      'Amount in centavos',
      'number',
      { min: 1, max: Number.MAX_SAFE_INTEGER, step: 1 },
    ],
    ['category', 'Category', 'text', { maxlength: 200 }],
    ['occurredAt', 'Date and time', 'datetime-local', {}],
    [
      'feeMinor',
      'Transfer fee in centavos',
      'number',
      { min: 0, max: Number.MAX_SAFE_INTEGER, step: 1, value: 0 },
    ],
  ])
    grid.append(
      el(
        'div',
        {},
        el('label', { for: name }, label),
        el('input', { id: name, name, type, required: true, ...extra }),
      ),
    );
  grid.append(
    el(
      'div',
      {},
      el('label', { for: 'type' }, 'Type'),
      el(
        'select',
        { id: 'type', name: 'type' },
        ['EXPENSE', 'INCOME', 'TRANSFER'].map((type) =>
          el('option', { value: type }, type.toLowerCase()),
        ),
      ),
    ),
  );
  form.append(
    grid,
    el(
      'p',
      { class: 'hint' },
      'PHP only. 100 centavos = ₱1.00. Fees apply to transfers only. Entries become part of the shared ledger.',
    ),
    el('button', { type: 'submit' }, 'Add entry'),
  );
  return el('details', { class: 'panel' }, el('summary', {}, 'Add a manual transaction'), form);
}
async function ledgerPage() {
  const ledger = await api('ledger');
  page.append(
    manualForm(),
    heading(
      'Shared ledger',
      `${ledger.total} ${ledger.total === 1 ? 'entry' : 'entries'}. Showing the latest ${Math.min(ledger.total, ledger.limit)}.`,
    ),
  );
  const search = el('input', {
    type: 'search',
    placeholder: 'Search title or category',
    'aria-label': 'Search displayed ledger entries',
  });
  const results = el('div');
  const show = () => {
    const query = search.value.toLowerCase();
    results.replaceChildren(
      transactionsTable(
        ledger.items.filter((r) => `${r.title} ${r.category}`.toLowerCase().includes(query)),
      ),
    );
  };
  search.addEventListener('input', show);
  page.append(el('div', { class: 'filters' }, search), results);
  show();
}
function filters(onChange) {
  const select = el(
    'select',
    {
      id: 'period',
      onchange: () => {
        state.period = select.value;
        onChange();
      },
    },
    Object.entries({
      7: 'Last 7 days',
      15: 'Last 15 days',
      30: 'Last 30 days',
      month: 'Month to date',
      year: 'Year review',
    }).map(([value, label]) => el('option', { value, selected: state.period === value }, label)),
  );
  return el(
    'div',
    { class: 'filters' },
    el('div', {}, el('label', { for: 'period' }, 'Period'), select),
    state.period === 'year'
      ? el(
          'div',
          {},
          el('label', { for: 'report-year' }, 'Year'),
          el('input', {
            id: 'report-year',
            type: 'number',
            min: 1970,
            max: new Date().getFullYear(),
            value: state.year,
            onchange: (event) => {
              if (event.target.checkValidity()) {
                state.year = Number(event.target.value);
                onChange();
              }
            },
          }),
        )
      : null,
    el('p', { class: 'hint tz' }, `Time zone: ${state.timeZone}`),
  );
}
function chart(series) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 680 210');
  svg.setAttribute('class', 'chart');
  svg.setAttribute('role', 'img');
  svg.setAttribute(
    'aria-label',
    'Spending per day or month. Exact amounts are available in the data table below.',
  );
  const max = Math.max(1, ...series.map((s) => s.spendingMinor));
  const width = 620 / series.length;
  series.forEach((day, i) => {
    const rect = document.createElementNS(ns, 'rect');
    rect.setAttribute('x', String(40 + i * width));
    rect.setAttribute('y', String(170 - (day.spendingMinor / max) * 140));
    rect.setAttribute('width', String(Math.max(1, width * 0.65)));
    rect.setAttribute('height', String((day.spendingMinor / max) * 140));
    rect.setAttribute('rx', '2');
    const title = document.createElementNS(ns, 'title');
    title.textContent = `${day.date ?? day.month}: ${money(day.spendingMinor)}`;
    rect.append(title);
    svg.append(rect);
  });
  return el(
    'div',
    {},
    svg,
    el(
      'div',
      { class: 'chart-labels' },
      el('span', {}, series[0]?.date ?? series[0]?.month),
      el('span', {}, series.at(-1)?.date ?? series.at(-1)?.month),
    ),
  );
}
const query = () =>
  `period=${state.period}&timeZone=${encodeURIComponent(state.timeZone)}&year=${state.year}`;
async function insightsPage() {
  const data = await api(`insights?${query()}`);
  page.append(filters(render));
  const stats = el('div', { class: 'stats' });
  for (const [label, value, note] of [
    ['Income', data.incomeMinor, 'Confirmed incoming money'],
    ['Spending', data.spendingMinor, `Previous period: ${money(data.previous.spendingMinor)}`],
    ['Net flow', data.netMinor, 'Income less spending'],
    ['Daily average', data.averageDailyMinor, `${data.noSpendDays} no-spend days`],
  ])
    stats.append(
      el(
        'div',
        { class: 'stat' },
        el('p', {}, label),
        el('strong', {}, money(value)),
        el('small', {}, note),
      ),
    );
  page.append(stats);
  if (data.otherCurrencies.length) {
    const counts = data.otherCurrencies.map((o) => `${o.count} ${o.currency}`);
    const single = counts.length === 1 && data.otherCurrencies[0].count === 1;
    page.append(
      el(
        'p',
        { class: 'report-note' },
        `Not included: ${new Intl.ListFormat('en').format(counts)} transaction${single ? '' : 's'}. Totals are in pesos only.`,
      ),
    );
  }
  const series = state.period === 'year' ? data.monthly : data.daily;
  const spending = el(
    'section',
    { class: 'panel' },
    el('h2', {}, state.period === 'year' ? 'Monthly spending' : 'Daily spending'),
    chart(series),
    el(
      'details',
      {},
      el('summary', {}, 'View chart data'),
      table(
        ['Date', 'Spending', 'Income'],
        series.map((d) =>
          el(
            'tr',
            {},
            el('td', {}, d.date ?? d.month),
            el('td', { class: 'money' }, money(d.spendingMinor)),
            el('td', { class: 'money' }, money(d.incomeMinor)),
          ),
        ),
      ),
    ),
  );
  const categories = el('section', { class: 'panel' }, el('h2', {}, 'Spending by category'));
  if (!data.categories.length)
    categories.append(
      empty(
        'No spending in this period.',
        'Confirmed expenses and transfer fees will appear here.',
      ),
    );
  for (const category of data.categories)
    categories.append(
      el(
        'div',
        { class: 'category' },
        el('span', {}, category.category),
        el('span', {}, money(category.amountMinor)),
      ),
    );
  page.append(
    el('div', { class: 'insight-grid' }, spending, categories),
    heading('Largest expenses', 'Transfer principal is excluded. Transfer fees count as spending.'),
  );
  page.append(
    data.largestExpenses.length
      ? table(
          ['Entry', 'Amount', 'Date'],
          data.largestExpenses.map((r) =>
            el(
              'tr',
              {},
              el('td', {}, r.title),
              el('td', { class: 'money' }, money(r.amountMinor)),
              el('td', {}, r.date),
            ),
          ),
        )
      : empty(
          'A clean slate for this period.',
          'Try a different date range to see earlier entries.',
        ),
  );
  page.append(
    heading('Income by category'),
    data.incomeCategories.length
      ? el(
          'div',
          { class: 'panel' },
          data.incomeCategories.map((r) =>
            el('div', { class: 'category' }, r.category, el('span', {}, money(r.amountMinor))),
          ),
        )
      : el('p', {}, 'No income in this period.'),
  );
  if (state.period === 'year')
    page.append(
      heading('Your year, at a glance'),
      el(
        'div',
        { class: 'panel' },
        el('p', {}, `Busiest spending day: ${data.busiestWeekday ?? 'No spending yet'}.`),
        el(
          'p',
          {},
          data.frequentExpense
            ? `Most frequent expense: ${data.frequentExpense.title} (${data.frequentExpense.count} entries).`
            : 'No repeated expenses yet.',
        ),
        el('p', {}, `Transfer fees: ${money(data.transferFeesMinor)}.`),
      ),
    );
  page.append(
    el(
      'p',
      { class: 'report-note' },
      `${data.from} to ${data.to}. Comparison: ${data.previous.from} to ${data.previous.to}. Only data received by this server is included. Account balances, budgets, and category hierarchy remain on-device.`,
    ),
  );
}
async function chatPage() {
  const config = await api('ai');
  page.append(filters(render));
  if (!config.enabled) {
    page.append(
      el(
        'section',
        { class: 'panel' },
        el('h2', {}, 'Connect your preferred model'),
        el(
          'p',
          {},
          'Set NOTIFLY_AI_PROVIDER, NOTIFLY_AI_MODEL, and NOTIFLY_AI_API_KEY in the server environment, then recreate the container. Use NOTIFLY_AI_BASE_URL for a compatible endpoint. A model on the server’s own computer needs no key. Keys are never shown in the dashboard.',
        ),
        el(
          'pre',
          {},
          'NOTIFLY_AI_PROVIDER=openai\nNOTIFLY_AI_MODEL=your-model-id\nNOTIFLY_AI_API_KEY=<your-key>\n# Or use provider: anthropic',
        ),
        el(
          'p',
          { class: 'hint' },
          'HTTPS is required for remote providers. HTTP is accepted only for a model on the server’s own computer.',
        ),
      ),
    );
    return;
  }
  const conversation = el('div', { class: 'conversation' });
  for (const message of state.messages) {
    const content = el('div', { class: 'markdown' });
    content.innerHTML = globalThis.renderMarkdown(message.content);
    conversation.append(
      el(
        'article',
        { class: `message ${message.role}` },
        el('header', {}, message.role === 'user' ? 'You' : `Notifly / ${config.model}`),
        content,
      ),
    );
  }
  if (!state.messages.length)
    conversation.append(
      empty(
        'What would you like to understand?',
        'Ask why spending changed, compare categories, or request a written report for the selected period.',
      ),
    );
  const question = el('textarea', {
    id: 'question',
    required: true,
    maxlength: 4000,
    placeholder: 'Compare my spending with the previous period and write a short report.',
  });
  const form = el(
    'form',
    {
      class: 'panel',
      onsubmit: async (event) => {
        event.preventDefault();
        const button = event.currentTarget.querySelector('button[type=submit]');
        button.disabled = true;
        const message = question.value.trim();
        try {
          const result = await api('ai/chat', {
            method: 'POST',
            body: {
              message,
              period: state.period,
              year: state.year,
              timeZone: state.timeZone,
              history: state.messages
                .slice(-8)
                .map((m) => ({ role: m.role, content: m.content.slice(0, 6000) })),
            },
          });
          state.messages.push(
            { role: 'user', content: message },
            { role: 'assistant', content: result.answer },
          );
          await render();
        } catch (error) {
          notice(error.message, true);
        } finally {
          button.disabled = false;
        }
      },
    },
    el('label', { for: 'question' }, 'Your question or report request'),
    question,
    el(
      'p',
      { class: 'chat-disclosure' },
      `Sending shares the selected period’s aggregate amounts, category names, dates, your question, and recent chat with ${config.local ? `${config.model} on the server’s own computer` : `${config.host} (${config.model})`}. Individual entries and transaction titles are not attached automatically. Chat stays in this tab’s memory.`,
    ),
    el(
      'label',
      { class: 'checkbox' },
      el('input', { type: 'checkbox', required: true }),
      'I agree to send this information to the configured model.',
    ),
    el(
      'div',
      { class: 'form-footer' },
      el('button', { type: 'submit' }, 'Send question'),
      action(
        'Clear chat',
        async () => {
          state.messages = [];
          await render();
        },
        'secondary',
      ),
    ),
  );
  page.append(
    el('div', { class: 'chat-layout' }, conversation, form),
    el(
      'p',
      { class: 'report-note' },
      'AI can make mistakes. Check amounts against Insights. It cannot modify your ledger or device access.',
    ),
    config.imports ? importPanel(config) : '',
  );
  if (state.messages.length)
    page.append(
      action(
        'Download report',
        async () => {
          const text = state.messages
            .map((m) => `${m.role === 'user' ? 'You' : 'Notifly'}\n\n${m.content}`)
            .join('\n\n---\n\n');
          const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
          const link = el('a', { href: url, download: 'notifly-report.txt' });
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        },
        'secondary',
      ),
    );
}
async function render() {
  if (!state.token) return;
  const current = ++state.request;
  const route = titles[location.hash.slice(1)] ? location.hash.slice(1) : 'overview';
  $('#page-title').textContent = titles[route][0];
  $('#page-description').textContent = titles[route][1];
  document
    .querySelectorAll('nav a')
    .forEach((link) =>
      link.setAttribute('aria-current', link.hash === `#${route}` ? 'page' : 'false'),
    );
  page.replaceChildren(el('div', { class: 'loading', role: 'status' }, 'Loading your ledger…'));
  try {
    const result = await api('');
    if (current !== state.request || !state.token) return;
    state.overview = result;
    $('#server-name').textContent = result.server.name;
    $('#connection').textContent = 'Connected to your server';
    page.replaceChildren();
    await {
      overview,
      devices: devicesPage,
      webhooks: webhooksPage,
      ledger: ledgerPage,
      insights: insightsPage,
      chat: chatPage,
    }[route]();
  } catch (error) {
    if (current === state.request) {
      page.replaceChildren(
        empty('Couldn’t load this page.', 'Check the connection and use Refresh to try again.'),
      );
      notice(error.message, true);
      $('#connection').textContent = 'Connection needs attention';
    }
  }
}
function signOut() {
  state.token = '';
  state.messages = [];
  state.imports = null;
  state.importSection = null;
  state.overview = null;
  state.request++;
  $('#login').hidden = false;
  $('#workspace').hidden = true;
  $('#logout').hidden = true;
  $('#connection').textContent = 'Not connected';
  page.replaceChildren();
}
$('#login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button');
  button.disabled = true;
  state.token = $('#admin-token').value.trim();
  try {
    state.overview = await api('');
    $('#admin-token').value = '';
    $('#login').hidden = true;
    $('#workspace').hidden = false;
    $('#logout').hidden = false;
    notice('');
    await render();
  } catch (error) {
    state.token = '';
    notice(error.message, true);
  } finally {
    button.disabled = false;
  }
});
$('#logout').addEventListener('click', () => {
  signOut();
  notice('Signed out.');
});
$('#refresh').addEventListener('click', render);
window.addEventListener('beforeunload', (event) => {
  if (state.imports) event.preventDefault();
});
window.addEventListener('hashchange', () => {
  notice('');
  render();
});
const theme = localStorage.getItem('notifly-theme') ?? 'dark';
document.documentElement.dataset.theme = theme;
$('#theme').addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  localStorage.setItem('notifly-theme', next);
});
setInterval(() => {
  if (
    state.token &&
    !document.hidden &&
    ['#overview', '#devices', ''].includes(location.hash) &&
    !['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(document.activeElement.tagName)
  )
    render();
}, 30_000);
