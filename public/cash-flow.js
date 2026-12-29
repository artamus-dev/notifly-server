/** Dates and the chosen account pair, kept through refreshes and dropped on sign-out. */
function cashFlowState() {
  const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 10);
  return (state.cashFlow ??= { from: `${today.slice(0, 7)}-01`, to: today, pair: '' });
}
const pairKey = (from, to) => JSON.stringify([from, to]);
const pairLabel = (from, to) => `${accountLabel(from)} → ${accountLabel(to)}`;
const transferCount = (count) => `${count} ${count === 1 ? 'transfer' : 'transfers'}`;

/** Heights in CSS pixels: a node grows with its amount but always has room for its label. */
const FLOW = { height: 240, label: 44, gap: 10, thinnest: 1.5 };
function flowLayout(flows) {
  const total = flows.reduce((sum, flow) => sum + flow.amountMinor, 0);
  const bands = flows.map((flow) => ({
    ...flow,
    size: Math.max(FLOW.thinnest, (flow.amountMinor / total) * FLOW.height),
  }));
  const column = (side) => {
    const nodes = new Map();
    for (const band of bands) {
      const node = nodes.get(band[side]) ?? { name: band[side], amount: 0n, size: 0 };
      node.amount += BigInt(band.amountMinor);
      node.size += band.size;
      nodes.set(band[side], node);
    }
    const ordered = [...nodes.values()].sort((a, b) => b.size - a.size);
    let y = 0;
    for (const node of ordered) {
      node.height = Math.max(FLOW.label, node.size);
      node.y = y;
      y += node.height + FLOW.gap;
    }
    return { nodes: ordered, height: y - FLOW.gap };
  };
  const left = column('fromAccount');
  const right = column('toAccount');
  const height = Math.max(left.height, right.height);
  for (const [{ nodes, height: used }, side, other, start] of [
    [left, 'fromAccount', right, 'fromY'],
    [right, 'toAccount', left, 'toY'],
  ])
    for (const node of nodes) {
      node.y += (height - used) / 2;
      // Bands leave a node in the order of their other ends, so they cross as little as possible.
      const far = side === 'fromAccount' ? 'toAccount' : 'fromAccount';
      const position = (band) => other.nodes.findIndex((n) => n.name === band[far]);
      let y = node.y + (node.height - node.size) / 2;
      for (const band of bands
        .filter((b) => b[side] === node.name)
        .sort((a, b) => position(a) - position(b))) {
        band[start] = y;
        y += band.size;
      }
    }
  return { height, left: left.nodes, right: right.nodes, bands };
}
function flowDiagram(flows, onSelect) {
  const { height, left, right, bands } = flowLayout(flows);
  const ns = 'http://www.w3.org/2000/svg';
  const shape = (tag, attributes) => {
    const node = document.createElementNS(ns, tag);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
    return node;
  };
  const svg = shape('svg', {
    viewBox: `0 0 400 ${height}`,
    preserveAspectRatio: 'none',
    class: 'flow-bands',
    role: 'img',
    'aria-label':
      'Transfers between accounts; wider bands carry more money. Exact amounts are in the table below.',
  });
  svg.style.height = `${height}px`;
  const readout = el('p', { class: 'chart-readout' });
  const show = (flow, prefix = '') => {
    readout.textContent = `${prefix}${pairLabel(flow.fromAccount, flow.toAccount)}, ${money(flow.amountMinor)}, ${transferCount(flow.transfers)}`;
  };
  const paths = new Map();
  let selected = '';
  const rest = () => {
    const flow = flows.find((f) => pairKey(f.fromAccount, f.toAccount) === selected);
    show(flow ?? flows[0], flow ? 'Selected: ' : 'Largest: ');
  };
  for (const band of bands) {
    // Leaves a 2px gap between neighbours without erasing thin bands.
    const inset = band.size > 4 ? 1 : 0;
    const size = band.size - 2 * inset;
    const fromY = band.fromY + inset;
    const toY = band.toY + inset;
    const path = shape('path', {
      class: 'flow-band',
      d: `M6 ${fromY}C200 ${fromY} 200 ${toY} 394 ${toY}V${toY + size}C200 ${toY + size} 200 ${fromY + size} 6 ${fromY + size}Z`,
    });
    const key = pairKey(band.fromAccount, band.toAccount);
    path.addEventListener('pointerenter', () => show(band));
    path.addEventListener('click', () => onSelect(key === selected ? '' : key));
    paths.set(key, path);
    svg.append(path);
  }
  for (const [nodes, x] of [
    [left, 0],
    [right, 394],
  ])
    for (const node of nodes)
      svg.append(
        shape('rect', {
          class: 'flow-node',
          x,
          y: node.y + (node.height - node.size) / 2,
          width: 6,
          height: node.size,
        }),
      );
  svg.addEventListener('pointerleave', ({ pointerType }) => {
    // Lifting a finger also leaves the diagram, and a tapped value must stay readable.
    if (pointerType !== 'touch') rest();
  });
  const labels = (nodes, side) => {
    const column = el('div', { class: `flow-labels ${side}` });
    column.style.height = `${height}px`;
    for (const node of nodes) {
      const label = el(
        'div',
        {},
        el('span', { title: accountLabel(node.name) }, accountLabel(node.name)),
        el('small', {}, money(node.amount)),
      );
      label.style.top = `${node.y}px`;
      label.style.height = `${node.height}px`;
      column.append(label);
    }
    return column;
  };
  return {
    node: el(
      'div',
      {},
      readout,
      el('div', { class: 'flow-heads' }, el('span', {}, 'From'), el('span', {}, 'To')),
      el('div', { class: 'flow' }, labels(left, 'from'), svg, labels(right, 'to')),
    ),
    select(key) {
      selected = key;
      for (const [other, path] of paths)
        path.setAttribute(
          'class',
          `flow-band ${key ? (other === key ? 'selected' : 'faded') : ''}`.trim(),
        );
      rest();
    },
  };
}
const FLOW_PAGE = 200;
function flowTransactions(items, limit, onMore) {
  const more = action('Show more', onMore, 'secondary');
  more.id = 'flow-more';
  return el(
    'div',
    {},
    transactionsTable(items.slice(0, limit), true),
    items.length > limit
      ? el(
          'div',
          { class: 'form-footer' },
          el('span', { class: 'muted' }, `Showing ${limit} of ${items.length}.`),
          more,
        )
      : null,
  );
}
function cashFlowResults(data) {
  const chosen = cashFlowState();
  const pairs = data.flows.map((flow) => pairKey(flow.fromAccount, flow.toAccount));
  if (!pairs.includes(chosen.pair)) chosen.pair = '';
  const results = document.createDocumentFragment();
  let limit = FLOW_PAGE;
  const list = el('div');
  const count = el('span', { class: 'muted', role: 'status' });
  const select = el(
    'select',
    { id: 'flow-pair', onchange: () => choose(select.value) },
    el('option', { value: '' }, 'All transactions'),
    data.flows.map((flow, i) =>
      el('option', { value: pairs[i] }, pairLabel(flow.fromAccount, flow.toAccount)),
    ),
  );
  const diagram = data.flows.length ? flowDiagram(data.flows, (key) => choose(key)) : null;
  const show = () => {
    // The diagram covers pesos only, so a pair lists the transfers its band adds up.
    const items = chosen.pair
      ? data.items.filter(
          (item) =>
            item.type === 'TRANSFER' &&
            item.currency === data.currency &&
            pairKey(item.accountName, item.toAccountName) === chosen.pair,
        )
      : data.items;
    count.textContent = `${items.length} ${items.length === 1 ? 'entry' : 'entries'}`;
    list.replaceChildren(
      items.length
        ? flowTransactions(items, limit, () => {
            limit += FLOW_PAGE;
            show();
            // The button may be gone, so the focus moves to the first added entry.
            const added = list.querySelectorAll('tbody tr')[limit - FLOW_PAGE];
            added.tabIndex = -1;
            added.focus({ preventScroll: true });
          })
        : empty('No transactions in these dates.', 'Choose an earlier start date to see more.'),
    );
  };
  function choose(key) {
    chosen.pair = key;
    select.value = key;
    limit = FLOW_PAGE;
    diagram?.select(key);
    show();
  }
  const panel = el('section', { class: 'panel' }, el('h2', {}, 'Transfers between accounts'));
  if (diagram)
    panel.append(
      diagram.node,
      data.flows.some((flow) => flow.fromAccount === null || flow.toAccount === null)
        ? el(
            'p',
            { class: 'hint' },
            'Unknown account means the entry has no account name. Entries added here or by a webhook never have one, and a phone sends names only if its Notifly app supports them.',
          )
        : '',
      el(
        'details',
        {},
        el('summary', {}, 'View chart data'),
        table(
          ['From', 'To', 'Amount', 'Transfers'],
          data.flows.map((flow) =>
            el(
              'tr',
              {},
              el('td', {}, accountLabel(flow.fromAccount)),
              el('td', {}, accountLabel(flow.toAccount)),
              el(
                'td',
                { class: 'money' },
                money(flow.amountMinor),
                flow.feeMinor ? el('small', {}, `Fees ${money(flow.feeMinor)}`) : null,
              ),
              el('td', {}, flow.transfers),
            ),
          ),
        ),
      ),
    );
  else
    panel.append(
      empty('No peso transfers in these dates.', 'Money moved between accounts appears here.'),
    );
  if (data.otherCurrencies.length) {
    const counts = data.otherCurrencies.map((o) => `${o.count} ${o.currency}`);
    const single = counts.length === 1 && data.otherCurrencies[0].count === 1;
    panel.append(
      el(
        'p',
        { class: 'hint' },
        `Not in the diagram: ${new Intl.ListFormat('en').format(counts)} transfer${single ? '' : 's'}. It covers pesos only.`,
      ),
    );
  }
  results.append(
    panel,
    heading('Transactions', `${day(data.from)} to ${day(data.to)}`),
    data.flows.length
      ? el('div', { class: 'toolbar' }, el('label', { for: 'flow-pair' }, 'Show'), select, count)
      : '',
    list,
  );
  choose(chosen.pair);
  return results;
}
globalThis.cashFlowPage = async (view) => {
  const chosen = cashFlowState();
  const results = el('div');
  const problem = el('p', { class: 'hint', role: 'status' });
  let latest = 0;
  const load = async () => {
    const mine = ++latest;
    const data = await api(
      `cash-flow?from=${chosen.from}&to=${chosen.to}&timeZone=${encodeURIComponent(state.timeZone)}`,
    );
    if (mine === latest) results.replaceChildren(cashFlowResults(data));
  };
  // Only the results are replaced, so typing a date part by part keeps its focus.
  const change = async () => {
    if (!from.checkValidity() || !to.checkValidity()) return;
    problem.textContent = from.value > to.value ? 'The end date is before the start date.' : '';
    if (problem.textContent) return;
    Object.assign(chosen, { from: from.value, to: to.value });
    // A refresh in progress would put the old dates back, so start it again.
    if (state.rendering) return render();
    const mine = latest + 1;
    try {
      notice('');
      await load();
    } catch (error) {
      if (mine !== latest || error.name === 'AbortError') return;
      results.replaceChildren(
        empty('Couldn’t load these dates.', 'Check the connection and use Refresh to try again.'),
      );
      fail(error);
    }
  };
  const input = (id, value) =>
    el('input', { id, type: 'date', value, min: '1970-01-01', required: true, onchange: change });
  const from = input('flow-from', chosen.from);
  const to = input('flow-to', chosen.to);
  view.append(
    el(
      'div',
      { class: 'filters' },
      el('div', {}, el('label', { for: 'flow-from' }, 'From'), from),
      el('div', {}, el('label', { for: 'flow-to' }, 'To'), to),
      el('p', { class: 'hint tz' }, `Time zone: ${state.timeZone}`),
      problem,
    ),
    results,
  );
  await load();
};
