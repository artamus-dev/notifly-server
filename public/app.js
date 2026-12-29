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
  /** The question being answered. Its answer survives page changes. */
  asking: null,
  /** Typed but unsent text, kept because every refresh redraws the page. */
  question: '',
  ledgerSearch: '',
  /** Shown once by the server, so a redraw must not lose them. */
  pairing: null,
  credentials: [],
  /** Forms someone typed in, by name. */
  drafts: {},
  focused: '',
  imports: null,
  importSection: null,
  cashFlow: null,
  route: null,
  failed: false,
  rendering: false,
  /** Grows with each sign-out, so an earlier session's answers are dropped. */
  session: 0,
  request: 0,
};
const titles = {
  overview: [
    'Your ledger, in good hands.',
    'Review access. Keep incoming entries in view.',
    'Overview',
  ],
  devices: [
    'Devices you trust.',
    'Approve access and see which devices have checked in recently.',
    'Devices',
  ],
  webhooks: [
    'A clear path in.',
    'Manage the integrations allowed to create ledger entries.',
    'Webhooks',
  ],
  ledger: [
    'Every entry, together.',
    'Synced devices, manual entries, and incoming webhooks.',
    'Ledger',
  ],
  insights: [
    'See the shape of your spending.',
    'The same confirmed-transaction calculations as the Notifly app.',
    'Insights',
  ],
  'cash-flow': [
    'Follow your money.',
    'See what moved between your accounts, and every entry in the same dates.',
    'Cash flow',
  ],
  chat: [
    'Ask your ledger.',
    'Turn period summaries into answers and custom reports.',
    'Ask your ledger',
  ],
};
const STATUS = { pending: 'Needs approval', linked: 'Linked', revoked: 'Revoked' };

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
  node.firstElementChild.textContent = message;
  // Screen readers can miss text in a region that appears together with it.
  $('#announcement').textContent = message;
}
/** A request dropped by a page change is nothing the person can act on. */
function fail(error) {
  if (error.name !== 'AbortError') notice(error.message, true);
}
/** Models on a home computer answer slowly. This is just above the server's own limit. */
const MODEL_TIMEOUT = 290_000;
/** `background` requests outlive page changes, but never a sign-out. Changes always report back. */
async function api(path, { method = 'GET', body, background = method !== 'GET' } = {}) {
  const { session } = state;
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
  let response;
  let data;
  let failure;
  try {
    response = await fetch(`/api/v2/admin${path ? `/${path}` : ''}`, options);
    data = await response.json();
  } catch (error) {
    failure = error;
  }
  if (background ? session !== state.session : generation !== state.request)
    throw new DOMException('Navigation changed.', 'AbortError');
  if (failure)
    throw new Error(
      {
        TimeoutError:
          'The server took too long to answer. Refresh to see the current state, then try again.',
        SyntaxError: 'The server sent an unexpected answer. Refresh, then try again.',
      }[failure.name] ?? 'Can’t reach the server. Check that it is running, then try again.',
      { cause: failure },
    );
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
          fail(error);
        } finally {
          button.disabled = false;
          // Disabling dropped the focus, and a redraw may have replaced the button.
          if (document.activeElement === document.body)
            (button.isConnected ? button : document.getElementById(button.id))?.focus({
              preventScroll: true,
            });
        }
      },
    },
    label,
  );
}
/** Browsers offer the clipboard on HTTPS and localhost only. */
function copyButton(name, text, id) {
  if (!navigator.clipboard) return null;
  const button = action(
    `Copy ${name}`,
    async () => {
      await navigator.clipboard.writeText(text);
      notice(`Copied the ${name}.`);
    },
    'secondary',
  );
  button.id = `copy-${name}-${id}`;
  return button;
}
/** Keeps a form someone typed in through redraws, until it is sent or cleared. */
function draft(name, build) {
  const kept = state.drafts[name];
  if (kept) {
    // Moving the form drops its focus, which render() restores.
    if (kept.contains(document.activeElement)) state.focused = document.activeElement.id;
    return kept;
  }
  const node = build();
  node.addEventListener('input', () => {
    state.drafts[name] = node;
  });
  return node;
}
function sent(name, form) {
  if (state.drafts[name]?.contains(form)) delete state.drafts[name];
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
/** Calendar dates from the server, "2026-11-05" or "2026-11", which carry no time zone. */
function day(value) {
  const options =
    value.length === 7 ? { month: 'short', year: 'numeric' } : { dateStyle: 'medium' };
  return new Intl.DateTimeFormat(undefined, { ...options, timeZone: 'UTC' }).format(
    new Date(value),
  );
}
const typeLabel = (type) => type[0] + type.slice(1).toLowerCase();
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
const accountLabel = (name) => name ?? 'Unknown account';
const accountCell = ({ type, accountName, toAccountName }) =>
  accountLabel(accountName) + (type === 'TRANSFER' ? ` → ${accountLabel(toAccountName)}` : '');
/** `accounts` shows where the money moved instead of which source sent the entry. */
function transactionsTable(items, accounts = false) {
  if (!items.length)
    return empty(
      'Your ledger starts here.',
      'Sync from your primary device, create a manual entry, or connect a webhook.',
    );
  return table(
    ['Entry', 'Amount', accounts ? 'Account' : 'Source', 'Date'],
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
        el('td', {}, accounts ? accountCell(item) : item.source),
        el('td', {}, date(item.occurredAtMillis)),
      ),
    ),
  );
}
async function approve(device, access = 'LEDGER') {
  if (
    access === 'LEDGER' &&
    !state.overview.devices.some((d) => d.primary) &&
    !confirm(
      `Make ${device.name} the primary device? It cannot be revoked until you make another device primary.`,
    )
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
    device.permission === 'sync' && device.status === 'linked' && !device.primary
      ? action(
          'Make primary',
          async () => {
            if (
              !confirm(
                `Make ${device.name} the primary device? The current primary keeps its access until you revoke it.`,
              )
            )
              return;
            await api(`devices/${device.id}/primary`, { method: 'POST' });
            notice(`${device.name} is now the primary device.`);
            await render();
          },
          'secondary',
        )
      : null,
    device.permission === 'sync' && device.status === 'linked' && !device.primary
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
async function overview(view) {
  const ledger = await api('ledger');
  const devices = state.overview.devices;
  const pending = devices.filter((d) => d.status === 'pending');
  if (pending.length)
    view.append(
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
  view.append(
    heading(
      'Linked devices',
      'Presence is based on contact within the last two minutes.',
      el('a', { href: '#devices' }, 'Manage devices'),
    ),
  );
  const linked = devices.filter((d) => d.status === 'linked');
  view.append(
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
  view.append(
    heading('Recent ledger entries', null, el('a', { href: '#ledger' }, 'View ledger')),
    transactionsTable(ledger.items.slice(0, 6)),
  );
}
function pairingBox(devices) {
  const issued = state.pairing;
  if (!issued) return null;
  // Nobody can use the code before it is first shown, so a device missing from that list did.
  issued.known ??= devices.map((device) => device.id);
  if (devices.some((device) => !issued.known.includes(device.id))) {
    state.pairing = null;
    return null;
  }
  return el(
    'div',
    { class: 'one-time' },
    el('strong', {}, 'Enter this code in the Notifly app'),
    el('code', { class: 'pairing-code' }, issued.code),
    el(
      'p',
      {},
      Date.parse(issued.expiresAt) < Date.now()
        ? `Expired ${date(issued.expiresAt)}. Create another code.`
        : `Expires ${date(issued.expiresAt)}. Creating another code invalidates this one. Your phone appears here once it connects.`,
    ),
    issued.fingerprint
      ? [
          el('p', {}, 'Fingerprint: ', el('code', {}, issued.fingerprint)),
          el('p', {}, 'The app shows this before pairing — they must match.'),
        ]
      : [],
  );
}
async function devicesPage(view) {
  const devices = state.overview.devices;
  const createCode = action('Create pairing code', async () => {
    state.pairing = await api('pairing-code', { method: 'POST' });
    notice('Pairing code created.');
    await render();
  });
  createCode.id = 'create-pairing-code';
  view.append(
    heading(
      'Device access',
      'The first device you approve for your ledger becomes your protected primary device.',
      createCode,
    ),
    pairingBox(devices) ?? '',
  );
  if (!devices.length) {
    view.append(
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
          id: `device-${device.id}`,
          type: 'button',
          class: `device-row ${selected.id === device.id ? 'selected' : ''}`,
          'aria-pressed': selected.id === device.id,
          onclick: async () => {
            state.selected = device.id;
            await render();
            // On a narrow screen the details follow the whole list.
            const details = $('.detail');
            if (details?.getBoundingClientRect().top > innerHeight - 120) details.scrollIntoView();
          },
        },
        el(
          'div',
          { class: 'row-top' },
          el('strong', {}, device.name),
          el('span', { class: `state ${device.status}` }, STATUS[device.status]),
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
      : badge(selected.status === 'pending' ? 'Waiting for approval' : STATUS[selected.status]),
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
          'This is the primary device. To revoke it, first make another approved device primary.',
        )
      : selected.status === 'pending'
        ? el(
            'p',
            { class: 'hint' },
            'Review this device using the approval actions in the device list.',
          )
        : deviceActions(selected),
  );
  view.append(el('div', { class: 'split' }, list, detail));
}
async function webhooksPage(view) {
  const hooks = await api('webhooks');
  // Active connections first; each group stays newest first.
  hooks.sort((a, b) => Number(Boolean(a.revokedAt)) - Number(Boolean(b.revokedAt)));
  for (const credential of state.credentials) {
    const { id, name, token, endpoint } = credential;
    const url = `${location.origin}${endpoint}`;
    view.append(
      el(
        'div',
        { class: 'one-time' },
        el('h2', {}, `Save the credential for ${name} now`),
        el(
          'p',
          {},
          'It is shown once. Keep it private and send it as an Authorization bearer token.',
        ),
        el('code', {}, token),
        el('p', {}, 'Endpoint'),
        el('code', {}, url),
        el(
          'div',
          { class: 'actions' },
          copyButton('credential', token, id),
          copyButton('endpoint', url, id),
          action(
            'Dismiss credential',
            () => {
              state.credentials = state.credentials.filter((other) => other !== credential);
              return render();
            },
            'secondary',
          ),
        ),
      ),
    );
  }
  const buildForm = () =>
    el(
      'form',
      {
        class: 'panel',
        onsubmit: async (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const name = form.querySelector('input').value;
          const button = form.querySelector('button');
          button.disabled = true;
          try {
            const created = await api('webhooks', { method: 'POST', body: { name } });
            state.credentials.unshift({ ...created, name });
            sent('webhook', form);
            notice('Webhook created. Save its credential now.');
            await render();
            if (state.route === 'webhooks') scrollTo(0, 0);
          } catch (error) {
            fail(error);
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
  view.append(
    draft('webhook', buildForm),
    heading(
      'Your connections',
      'Credentials can create entries only. They cannot read your ledger or manage devices.',
    ),
  );
  view.append(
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
                          state.credentials = state.credentials.filter(({ id }) => id !== hook.id);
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
  view.append(
    el(
      'details',
      { class: 'panel' },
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
function manualForm(categories) {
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
          amountMinor: parseAmount(fields.get('amount')),
          currency: 'PHP',
          type: fields.get('type'),
          category: fields.get('category'),
          occurredAtMillis: new Date(fields.get('occurredAt')).getTime(),
          feeMinor: parseAmount(fields.get('fee') || '0'),
        };
        await api('ledger', { method: 'POST', body });
        sent('manual', form);
        notice('Manual entry added.');
        await render();
      } catch (error) {
        fail(error);
      } finally {
        button.disabled = false;
      }
    },
  });
  const now = new Date(Date.now() - new Date().getTimezoneOffset() * 60_000);
  const grid = el('div', { class: 'form-grid' });
  for (const [name, label, type, extra] of [
    ['title', 'Title', 'text', { maxlength: 1000 }],
    ['amount', 'Amount (₱)', 'text', { inputmode: 'decimal', placeholder: '1,250.50' }],
    ['category', 'Category', 'text', { maxlength: 200, list: 'categories' }],
    ['occurredAt', 'Date and time', 'datetime-local', { value: now.toISOString().slice(0, 16) }],
    ['fee', 'Transfer fee (₱)', 'text', { inputmode: 'decimal', required: false }],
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
          el('option', { value: type }, typeLabel(type)),
        ),
      ),
    ),
  );
  const { amount, fee, type } = Object.fromEntries(
    [...grid.querySelectorAll('input, select')].map((control) => [control.name, control]),
  );
  const check = () => {
    amount.setCustomValidity(
      parseAmount(amount.value) ? '' : 'Enter an amount above zero, for example 1,250.50.',
    );
    fee.disabled = type.value !== 'TRANSFER';
    fee.setCustomValidity(
      parseAmount(fee.value || '0') === null ? 'Enter a fee such as 15.00, or leave it empty.' : '',
    );
  };
  form.addEventListener('input', check);
  check();
  form.append(
    grid,
    el(
      'datalist',
      { id: 'categories' },
      categories.map((value) => el('option', { value })),
    ),
    el(
      'p',
      { class: 'hint' },
      'PHP only. Fees apply to transfers only. Entries become part of the shared ledger.',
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
  return el('details', { class: 'panel' }, el('summary', {}, 'Add a manual transaction'), form);
}
async function ledgerPage(view) {
  const ledger = await api('ledger');
  const latest = ledger.total > ledger.limit ? ` Showing the latest ${ledger.limit}.` : '';
  view.append(
    draft('manual', () =>
      manualForm([...new Set(ledger.items.map((item) => item.category))].sort()),
    ),
    heading(
      'Shared ledger',
      `${ledger.total} ${ledger.total === 1 ? 'entry' : 'entries'}.${latest}`,
    ),
  );
  if (!ledger.items.length) {
    view.append(transactionsTable([]));
    return;
  }
  const search = el('input', {
    id: 'ledger-search',
    type: 'search',
    value: state.ledgerSearch,
    placeholder: 'Search title or category',
    'aria-label': 'Search displayed ledger entries',
  });
  const matching = el('span', { class: 'muted', role: 'status' });
  const results = el('div');
  const show = () => {
    state.ledgerSearch = search.value;
    const query = search.value.trim().toLowerCase();
    const items = ledger.items.filter((r) =>
      `${r.title} ${r.category}`.toLowerCase().includes(query),
    );
    matching.textContent = query ? `${items.length} of ${ledger.items.length} match` : '';
    results.replaceChildren(
      items.length
        ? transactionsTable(items)
        : empty(
            `No entries match “${search.value.trim()}”.`,
            latest
              ? `Only the latest ${ledger.limit} entries are searched.`
              : 'Check the spelling, or search for a category.',
          ),
    );
  };
  search.addEventListener('input', show);
  view.append(el('div', { class: 'toolbar' }, search, matching), results);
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
const seriesDate = (item) => day(item.date ?? item.month);
function chart(series) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 680 170');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('class', 'chart');
  svg.setAttribute('role', 'img');
  svg.setAttribute(
    'aria-label',
    'Spending per day or month. Exact amounts are available in the data table below.',
  );
  const highest = series.reduce((a, b) => (b.spendingMinor > a.spendingMinor ? b : a));
  if (!highest.spendingMinor) return el('p', { class: 'hint' }, 'No spending in this period.');
  const readout = el('p', { class: 'chart-readout' });
  const show = (item, prefix = '') => {
    readout.textContent = `${prefix}${seriesDate(item)}, ${money(item.spendingMinor)}`;
  };
  const showHighest = () => show(highest, 'Highest: ');
  const width = 680 / series.length;
  const rect = (name, x, height, w) => {
    const node = document.createElementNS(ns, 'rect');
    for (const [key, value] of Object.entries({
      class: name,
      x,
      y: 170 - height,
      width: w,
      height,
    }))
      node.setAttribute(key, String(value));
    return node;
  };
  series.forEach((item, i) => {
    const column = document.createElementNS(ns, 'g');
    const height = (item.spendingMinor / highest.spendingMinor) * 170;
    // The full-height area makes short bars and empty days easy to point at.
    column.append(
      rect('hit', i * width, 170, width),
      rect('bar', (i + 0.175) * width, item.spendingMinor ? Math.max(2, height) : 0, width * 0.65),
    );
    column.addEventListener('pointerenter', () => show(item));
    svg.append(column);
  });
  svg.addEventListener('pointerleave', ({ pointerType }) => {
    // Lifting a finger also leaves the chart, and a tapped value must stay readable.
    if (pointerType !== 'touch') showHighest();
  });
  showHighest();
  return el(
    'div',
    {},
    readout,
    svg,
    el(
      'div',
      { class: 'chart-labels' },
      el('span', {}, seriesDate(series[0])),
      el('span', {}, seriesDate(series.at(-1))),
    ),
  );
}
const query = () =>
  `period=${state.period}&timeZone=${encodeURIComponent(state.timeZone)}&year=${state.year}`;
function categoryRows(items) {
  const largest = Math.max(1, ...items.map((item) => item.amountMinor));
  return items.map((item) => {
    const bar = el('span', { class: 'share', 'aria-hidden': 'true' });
    bar.style.width = `${(item.amountMinor / largest) * 100}%`;
    return el(
      'div',
      { class: 'category' },
      el('span', {}, item.category),
      el('strong', {}, money(item.amountMinor)),
      bar,
    );
  });
}
async function insightsPage(view) {
  const data = await api(`insights?${query()}`);
  view.append(filters(render));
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
  view.append(stats);
  if (data.otherCurrencies.length) {
    const counts = data.otherCurrencies.map((o) => `${o.count} ${o.currency}`);
    const single = counts.length === 1 && data.otherCurrencies[0].count === 1;
    view.append(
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
            el('td', {}, seriesDate(d)),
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
  categories.append(...categoryRows(data.categories));
  view.append(
    el('div', { class: 'insight-grid' }, spending, categories),
    heading('Largest expenses', 'Transfer principal is excluded. Transfer fees count as spending.'),
  );
  view.append(
    data.largestExpenses.length
      ? table(
          ['Entry', 'Amount', 'Date'],
          data.largestExpenses.map((r) =>
            el(
              'tr',
              {},
              el('td', {}, r.title),
              el('td', { class: 'money' }, money(r.amountMinor)),
              el('td', {}, day(r.date)),
            ),
          ),
        )
      : empty(
          'A clean slate for this period.',
          'Try a different date range to see earlier entries.',
        ),
  );
  view.append(
    heading('Income by category'),
    data.incomeCategories.length
      ? el('div', { class: 'panel' }, categoryRows(data.incomeCategories))
      : el('p', {}, 'No income in this period.'),
  );
  if (state.period === 'year')
    view.append(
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
  view.append(
    el(
      'p',
      { class: 'report-note' },
      `${day(data.from)} to ${day(data.to)}. Comparison: ${day(data.previous.from)} to ${day(data.previous.to)}. Only data received by this server is included. Account balances, budgets, and category hierarchy remain on-device.`,
    ),
  );
}
function conversationView(config) {
  const conversation = el('div', { class: 'conversation' });
  const asked = state.asking ? [{ role: 'user', content: state.asking.message }] : [];
  for (const message of [...state.messages, ...asked]) {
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
  if (state.asking)
    conversation.append(
      el(
        'div',
        { class: 'loading' },
        `Waiting for ${config.model}. ${config.local ? 'A model on a home computer can take a few minutes. ' : ''}You can use other pages meanwhile.`,
      ),
    );
  else if (!state.messages.length)
    conversation.append(
      empty(
        'What would you like to understand?',
        'Ask why spending changed, compare categories, or request a written report for the selected period.',
      ),
    );
  return conversation;
}
async function ask(message, config) {
  const asking = { message };
  const history = state.messages
    .slice(-8)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 6000) }));
  state.asking = asking;
  state.question = '';
  notice('');
  $('#announcement').textContent = 'Waiting for an answer.';
  const answer = api('ai/chat', {
    method: 'POST',
    body: { message, period: state.period, year: state.year, timeZone: state.timeZone, history },
  });
  $('.conversation').replaceWith(conversationView(config));
  render();
  try {
    const result = await answer;
    // Clearing the chat or signing out drops the answer.
    if (state.asking !== asking) return;
    state.messages.push(
      { role: 'user', content: message },
      { role: 'assistant', content: result.answer },
    );
    if (state.route === 'chat') $('#announcement').textContent = 'Your answer is ready.';
    else notice('Your answer is ready in Ask your ledger.');
  } catch (error) {
    if (state.asking !== asking) {
      // A rejected token signs out, which needs an explanation.
      if (!state.token) fail(error);
      return;
    }
    state.question ||= message;
    fail(error);
  }
  state.asking = null;
  if (state.route !== 'chat') return;
  await render();
  $('.message.assistant:last-child')?.scrollIntoView();
}
async function chatPage(view) {
  const config = await api('ai');
  view.append(filters(render));
  if (!config.enabled) {
    view.append(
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
  const conversation = conversationView(config);
  const question = el('textarea', {
    id: 'question',
    required: true,
    maxlength: 4000,
    placeholder: 'Compare my spending with the previous period and write a short report.',
    oninput: () => {
      state.question = question.value;
    },
  });
  question.value = state.question;
  const downloadReport = action(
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
  );
  const form = el(
    'form',
    {
      class: 'panel',
      onsubmit: (event) => {
        event.preventDefault();
        if (state.asking) return;
        event.currentTarget.querySelector('button[type=submit]').disabled = true;
        ask(question.value.trim(), config);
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
      el('button', { type: 'submit', disabled: Boolean(state.asking) }, 'Send question'),
      state.messages.length ? downloadReport : null,
      state.messages.length || state.asking
        ? action(
            'Clear chat',
            async () => {
              state.messages = [];
              state.asking = null;
              await render();
            },
            'secondary',
          )
        : null,
    ),
  );
  view.append(
    el('div', { class: 'chat-layout' }, conversation, form),
    el(
      'p',
      { class: 'report-note' },
      'AI can make mistakes. Check amounts against Insights. It cannot modify your ledger or device access.',
    ),
    config.imports ? importPanel(config) : '',
  );
}
async function render() {
  if (!state.token) return;
  const current = ++state.request;
  state.rendering = true;
  const route = titles[location.hash.slice(1)] ? location.hash.slice(1) : 'overview';
  $('#page-title').textContent = titles[route][0];
  $('#page-description').textContent = titles[route][1];
  document
    .querySelectorAll('nav a')
    .forEach((link) =>
      link.setAttribute('aria-current', link.hash === `#${route}` ? 'page' : 'false'),
    );
  document.title = `${titles[route][2]} · Notifly`;
  // A refresh keeps the current content in place until the new content is ready.
  if (state.route !== route) {
    state.route = route;
    page.replaceChildren(el('div', { class: 'loading', role: 'status' }, 'Loading your ledger…'));
    $('nav a[aria-current=page]').scrollIntoView({ block: 'nearest', inline: 'center' });
    scrollTo(0, 0);
  }
  try {
    const result = await api('');
    if (current !== state.request || !state.token) return;
    state.overview = result;
    $('#server-name').textContent = result.server.name;
    $('#connection').textContent = 'Connected to your server';
    $('#updated').textContent =
      `Updated ${new Intl.DateTimeFormat(undefined, { timeStyle: 'short' }).format(new Date())}`;
    const pending = result.devices.filter((device) => device.status === 'pending').length;
    $('#pending-count').hidden = !pending;
    $('#pending-count').textContent = `${pending} new`;
    const view = document.createDocumentFragment();
    await {
      overview,
      devices: devicesPage,
      webhooks: webhooksPage,
      ledger: ledgerPage,
      insights: insightsPage,
      'cash-flow': cashFlowPage,
      chat: chatPage,
    }[route](view);
    if (current !== state.request) return;
    const focused =
      state.focused || (page.contains(document.activeElement) && document.activeElement.id);
    state.focused = '';
    page.replaceChildren(view);
    if (focused) document.getElementById(focused)?.focus({ preventScroll: true });
    if (state.failed) notice('');
    state.failed = false;
  } catch (error) {
    if (current === state.request) {
      state.failed = true;
      page.replaceChildren(
        empty('Couldn’t load this page.', 'Check the connection and use Refresh to try again.'),
      );
      notice(error.message, true);
      $('#connection').textContent = 'Connection needs attention';
    }
  } finally {
    if (current === state.request) state.rendering = false;
  }
}
function signOut() {
  state.token = '';
  state.session++;
  state.messages = [];
  state.asking = null;
  state.question = '';
  state.ledgerSearch = '';
  state.pairing = null;
  state.credentials = [];
  state.drafts = {};
  state.focused = '';
  state.imports = null;
  state.importSection = null;
  state.cashFlow = null;
  state.overview = null;
  state.route = null;
  state.failed = false;
  state.rendering = false;
  state.request++;
  $('#login').hidden = false;
  $('#workspace').hidden = true;
  $('#logout').hidden = true;
  $('nav').hidden = true;
  $('#connection').textContent = 'Not connected';
  $('#updated').textContent = 'Notifly server';
  document.title = 'Notifly · Your ledger';
  page.replaceChildren();
  $('#admin-token').focus();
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
    $('nav').hidden = false;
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
$('#refresh').addEventListener('click', async ({ currentTarget: button }) => {
  button.textContent = 'Refreshing…';
  await render();
  button.textContent = 'Refresh';
});
$('#notice button').addEventListener('click', () => notice(''));
$('.skip').addEventListener('click', (event) => {
  // The hash selects the page, so following the link would open Overview.
  event.preventDefault();
  $('#content').focus();
});
window.addEventListener('beforeunload', (event) => {
  if (state.imports) event.preventDefault();
});
window.addEventListener('hashchange', () => {
  notice('');
  render();
  $('#page-title').focus({ preventScroll: true });
});
const theme = localStorage.getItem('notifly-theme') ?? 'dark';
document.documentElement.dataset.theme = theme;
$('#theme').addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  localStorage.setItem('notifly-theme', next);
});
let ticks = 0;
setInterval(() => {
  // Someone waiting for a phone to pair should not wait half a minute more.
  if (++ticks % 6 && !(Date.parse(state.pairing?.expiresAt) > Date.now())) return;
  const { activeElement } = document;
  if (
    state.token &&
    !document.hidden &&
    ['overview', 'devices'].includes(state.route) &&
    // A slow server would never finish if each refresh replaced the one before it.
    !state.rendering &&
    // A redraw would cancel a text selection, or focus it cannot restore.
    !page.querySelector('button:disabled') &&
    getSelection().isCollapsed &&
    !(page.contains(activeElement) && !activeElement.id)
  )
    render();
}, 5_000);
