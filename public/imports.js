// The "Add transactions from files" part of the chat page. Shares its helpers with app.js.
const PDFJS = './pdfjs/';
const MAX_FILES = 20;
const MAX_PDF_PAGES = 30;
/** Enough to read a dense statement page, and small enough for the upload limit. */
const MAX_PIXELS = 3_000_000;
const KINDS = {
  RECEIPT: 'receipt',
  BANK_STATEMENT: 'bank statement',
  CARD_STATEMENT: 'credit card statement',
  OTHER: 'other',
};

/** Exact minor units from a typed amount such as "1,250.50", or null. Pesos have 2 decimals. */
function parseAmount(text, digits = 2) {
  const match = /^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?$/.exec(text.trim());
  const fraction = match?.[2] ?? '';
  if (!match || fraction.length > digits) return null;
  const minor = Number(match[1].replaceAll(',', '') + fraction.padEnd(digits, '0'));
  return Number.isSafeInteger(minor) ? minor : null;
}
function formatAmount(minor, digits = 2) {
  if (minor === null) return '';
  if (!digits) return String(minor);
  const text = String(minor).padStart(digits + 1, '0');
  return `${text.slice(0, -digits)}.${text.slice(-digits)}`;
}
/** Form values for a candidate. Rows without a printed time are placed at noon. */
function toValues(candidate) {
  return {
    when: candidate.date ? `${candidate.date}T${candidate.time || '12:00'}` : '',
    title: candidate.title,
    amount: formatAmount(candidate.amountMinor),
    fee: formatAmount(candidate.feeMinor),
    type: candidate.type,
    category: candidate.category,
  };
}
/** The fields a person corrected. Setting a time the document does not print is no correction. */
function fixedFields({ read, values }) {
  if (!read) return [];
  const before = toValues(read);
  const when = (value) => (read.time ? value : value.slice(0, 10));
  const fee = (row) => (row.type === 'INCOME' ? 0 : parseAmount(row.fee || '0'));
  return Object.entries({
    date: when(before.when) !== when(values.when),
    title: before.title !== values.title.trim(),
    amount: parseAmount(before.amount) !== parseAmount(values.amount),
    fee: fee(before) !== fee(values),
    type: before.type !== values.type,
    category: before.category !== values.category.trim(),
  })
    .filter(([, changed]) => changed)
    .map(([name]) => name);
}
/** The transaction a row would add, or null while something is missing. */
function toEntry({ values }) {
  const amount = parseAmount(values.amount);
  const fee = values.type === 'INCOME' ? 0 : parseAmount(values.fee || '0');
  const occurredAtMillis = new Date(values.when).getTime();
  if (!amount || fee === null || Number.isNaN(occurredAtMillis)) return null;
  // Only transfers hold a separate fee in the ledger, so the fee of an expense is part of it.
  const transfer = values.type === 'TRANSFER';
  const amountMinor = transfer ? amount : amount + fee;
  const feeMinor = transfer ? fee : 0;
  return {
    title: values.title.trim(),
    amountMinor,
    currency: 'PHP',
    type: values.type,
    category: values.category.trim(),
    occurredAtMillis,
    feeMinor,
  };
}

function toCanvas(width, height, scale) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  return { canvas, context };
}
/** Pages are kept as compressed images: one canvas takes 12 MB, and an upload can hold hundreds. */
function toImage(canvas) {
  const image = canvas.toDataURL('image/jpeg', 0.88);
  canvas.width = 0;
  return image;
}
async function imagePages(blob) {
  const image = await createImageBitmap(blob).catch(() => {
    throw new Error('This image could not be opened. Use a PNG, JPEG or WebP file.');
  });
  // Models misspell small screenshot text less often when it is enlarged.
  const scale = Math.min(2, Math.sqrt(MAX_PIXELS / (image.width * image.height)));
  const { canvas, context } = toCanvas(image.width, image.height, scale);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return [toImage(canvas)];
}
async function pdfPages(blob, askPassword) {
  // The legacy build brings its own polyfills; the modern one fails on browsers a year old.
  const pdfjs = await import(`${PDFJS}legacy/build/pdf.min.mjs`);
  const base = new URL(PDFJS, document.baseURI);
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('legacy/build/pdf.worker.min.mjs', base).href;
  const task = pdfjs.getDocument({
    data: await blob.arrayBuffer(),
    cMapUrl: new URL('cmaps/', base).href,
    standardFontDataUrl: new URL('standard_fonts/', base).href,
    wasmUrl: new URL('wasm/', base).href,
    // The dashboard's content security policy does not allow WebAssembly.
    useWasm: false,
  });
  let skipped = false;
  task.onPassword = async (submit, reason) => {
    const password = await askPassword(reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD);
    if (password !== null) return submit(password);
    skipped = true;
    await task.destroy();
  };
  try {
    const pdf = await task.promise;
    if (pdf.numPages > MAX_PDF_PAGES)
      throw new Error(`This PDF has more than ${MAX_PDF_PAGES} pages. Split it first.`);
    const pages = [];
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number);
      const size = page.getViewport({ scale: 1 });
      const scale = Math.sqrt(MAX_PIXELS / (size.width * size.height));
      const { canvas } = toCanvas(size.width, size.height, scale);
      await page.render({ canvas, viewport: page.getViewport({ scale }) }).promise;
      pages.push(toImage(canvas));
    }
    return pages;
  } catch (error) {
    if (skipped) throw new Error('Skipped: no password was given.', { cause: error });
    if (error.name === 'InvalidPDFException')
      throw new Error('This PDF is damaged and could not be opened.', { cause: error });
    throw error;
  } finally {
    await task.destroy();
  }
}

/** Whether saving uses the row. One typed by hand and then dropped says nothing about the model. */
const counts = (row) => row.status === 'ADD' || (row.status === 'INVENTED' && Boolean(row.read));
function newRow(file, page, read) {
  return {
    id: file.nextRow++,
    page,
    read,
    values: toValues(
      read ?? {
        date: '',
        time: '',
        title: '',
        amountMinor: null,
        feeMinor: 0,
        type: 'EXPENSE',
        category: '',
      },
    ),
    status: 'ADD',
    /** Set once a person ticks or unticks the row; matches no longer change it. */
    decided: false,
    match: null,
  };
}
async function readPage(job, file, index) {
  file.failed = file.failed.filter((failure) => failure.index !== index);
  try {
    const now = new Date();
    const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
      .map((part) => String(part).padStart(2, '0'))
      .join('-');
    const result = await api('imports/read', {
      method: 'POST',
      background: true,
      body: {
        image: file.pages[index],
        today,
        source: file.source,
        period: file.period,
        holder: file.holder,
        kind: file.kind.endsWith('STATEMENT') ? file.kind : undefined,
      },
    });
    if (state.imports !== job) return;
    file.source ||= result.source;
    // A cover page says little about the pages after it.
    if (file.kind === 'OTHER') file.kind = result.kind;
    file.period ||= result.period;
    file.holder ||= result.holder;
    file.rows.push(...result.candidates.map((candidate) => newRow(file, index, candidate)));
    file.rows.sort((a, b) => a.page - b.page || a.id - b.id);
  } catch (error) {
    file.failed.push({ index, message: error.message });
  }
}
async function readFiles(blobs) {
  const job = {
    files: [],
    reading: true,
    progress: 'Opening files…',
    password: null,
    saving: false,
    /** Failed pages being read again. Saving waits for them. */
    retrying: 0,
    matchRun: 0,
  };
  state.imports = job;
  const active = () => state.imports === job;
  for (const [position, blob] of blobs.entries()) {
    const file = {
      id: crypto.randomUUID(),
      position,
      name: blob.name,
      format: /\.pdf$/i.test(blob.name) || blob.type === 'application/pdf' ? 'PDF' : 'IMAGE',
      source: '',
      kind: 'OTHER',
      period: '',
      holder: '',
      pages: [],
      rows: [],
      nextRow: 0,
      failed: [],
      error: '',
    };
    const askPassword = (wrong) =>
      new Promise((resolve) => {
        job.password = {
          name: file.name,
          wrong,
          answer(value) {
            job.password = null;
            drawImports();
            resolve(value);
          },
        };
        drawImports();
      });
    job.progress = `Opening ${file.name}…`;
    drawImports();
    try {
      file.pages = await (file.format === 'PDF' ? pdfPages(blob, askPassword) : imagePages(blob));
    } catch (error) {
      file.error = error.message;
    }
    if (!active()) return;
    job.files.push(file);
    for (let index = 0; index < file.pages.length; index++) {
      job.progress = `Reading ${file.name}, page ${index + 1} of ${file.pages.length}. A dense page can take over a minute.`;
      drawImports();
      // Often only the first page prints the year, and a guessed year is easy to miss in review.
      if (file.failed.length && !file.period) {
        file.failed.push({
          index,
          message: 'Read the pages before it first; they may hold the year.',
        });
        continue;
      }
      await readPage(job, file, index);
      if (!active()) return;
    }
  }
  job.reading = false;
  await refreshMatches(job).catch(fail);
  if (active()) drawImports();
}

/** Looks for duplicates again. Returns whether that changed what a person has to check. */
async function refreshMatches(job) {
  const run = ++job.matchRun;
  const rows = job.files.flatMap((file) =>
    file.rows
      // A row dropped by hand explains nothing, unless it stands for a ledger entry.
      .filter((row) => row.status === 'ADD' || (row.status === 'SKIP' && row.match))
      .map((row) => ({ file, row, entry: toEntry(row) }))
      .filter(({ entry }) => entry),
  );
  const { matches } = await api('imports/matches', {
    method: 'POST',
    background: true,
    body: {
      candidates: rows.map(({ file, row, entry }) => ({
        file: file.position,
        title: entry.title || `Row ${row.id + 1}`,
        amountMinor: entry.amountMinor,
        feeMinor: entry.feeMinor,
        currency: entry.currency,
        type: entry.type,
        occurredAtMillis: entry.occurredAtMillis,
      })),
    },
  });
  // A newer request holds the current values.
  if (run !== job.matchRun) return false;
  let changed = false;
  rows.forEach(({ row }, index) => {
    const { match: before, status } = row;
    row.match = matches[index];
    if (!row.decided && Boolean(row.match) !== Boolean(before))
      row.status = row.match ? 'SKIP' : 'ADD';
    if (row.status !== status || (row.match && !before && status === 'ADD')) changed = true;
    row.update?.();
  });
  job.update?.();
  return changed;
}
let matchTimer;
function matchSoon(job) {
  clearTimeout(matchTimer);
  matchTimer = setTimeout(() => {
    if (state.imports === job) refreshMatches(job).catch(fail);
  }, 400);
}

async function saveImports(job) {
  clearTimeout(matchTimer);
  const changed = await refreshMatches(job);
  if (state.imports !== job) return;
  if (changed) {
    notice('The duplicate check changed some rows. Check them, then add again.', true);
    return;
  }
  const files = job.files
    .map((file) => ({
      id: file.id,
      source: file.source.trim(),
      kind: file.kind,
      format: file.format,
      rows: file.rows.filter(counts).map((row) =>
        row.status === 'INVENTED'
          ? { row: row.id, outcome: 'INVENTED', fixed: [] }
          : {
              row: row.id,
              outcome: row.read ? 'READ' : 'MISSED',
              fixed: fixedFields(row),
              entry: toEntry(row),
            },
      ),
    }))
    .filter((file) => file.rows.length);
  const added = files.length
    ? (await api('imports', { method: 'POST', background: true, body: { files } })).added
    : 0;
  if (state.imports === job) state.imports = null;
  notice(`${added} ${added === 1 ? 'entry' : 'entries'} added to the ledger.`);
  drawImports();
}

function field(label, control, className = '') {
  return el('label', { class: `field ${className}` }, el('span', {}, label), control);
}
function rowView(job, row) {
  const { values } = row;
  const input = (name, props = {}) => {
    const node = el('input', { value: values[name], ...props });
    node.addEventListener('input', () => {
      values[name] = node.value;
      if (['when', 'amount', 'fee'].includes(name)) matchSoon(job);
    });
    return node;
  };
  const amountProps = {
    inputmode: 'decimal',
    pattern: '(\\d{1,3}(,\\d{3})+|\\d+)(\\.\\d{1,2})?',
    title: 'Pesos, for example 1,250.50',
  };
  const tick = el('input', {
    type: 'checkbox',
    onchange: () => {
      row.status = tick.checked ? 'ADD' : 'SKIP';
      row.decided = true;
      row.update();
      job.update();
      matchSoon(job);
    },
  });
  const when = input('when', { type: 'datetime-local' });
  const title = input('title', { maxlength: 1000 });
  const amount = input('amount', amountProps);
  const fee = input('fee', amountProps);
  const feeLabel = el('span');
  const category = input('category', { maxlength: 200 });
  const type = el(
    'select',
    {
      onchange: () => {
        values.type = type.value;
        row.update();
        matchSoon(job);
      },
    },
    ['EXPENSE', 'INCOME', 'TRANSFER'].map((name) =>
      el('option', { value: name, selected: name === values.type }, typeLabel(name)),
    ),
  );
  const invented = el(
    'button',
    {
      type: 'button',
      class: 'quiet',
      onclick: () => {
        if (row.status === 'INVENTED') row.status = row.before;
        else {
          row.before = row.status;
          row.status = 'INVENTED';
        }
        row.decided = true;
        row.update();
        job.update();
        matchSoon(job);
      },
    },
    '',
  );
  const note = el('p', { class: 'match', hidden: true });
  const node = el(
    'li',
    { class: 'candidate' },
    field('Add', tick, 'tick'),
    el(
      'div',
      { class: 'candidate-fields' },
      field('Date and time', when, 'when'),
      field('Title', title, 'title'),
      field('Amount (₱)', amount),
      field('Type', type),
      el('label', { class: 'field' }, feeLabel, fee),
      field('Category', category),
      invented,
      note,
    ),
  );
  row.update = () => {
    const add = row.status === 'ADD';
    tick.checked = add;
    tick.disabled = row.status === 'INVENTED';
    node.classList.toggle('skipped', !add);
    for (const control of [when, title, amount, category]) control.required = add;
    amount.setCustomValidity(
      add && parseAmount(amount.value) === 0 ? 'Enter an amount above zero.' : '',
    );
    fee.disabled = values.type === 'INCOME';
    feeLabel.textContent = values.type === 'EXPENSE' ? 'Fee, added (₱)' : 'Fee (₱)';
    invented.textContent =
      row.status === 'INVENTED' ? 'Undo' : row.read ? 'Not a transaction' : 'Remove';
    note.hidden = !row.match || row.status === 'INVENTED';
    if (row.match)
      note.textContent = `Possible duplicate of “${row.match.title}”, ${money(row.match.amountMinor)} on ${date(row.match.occurredAtMillis)}, ${row.match.in === 'LEDGER' ? 'already in your ledger' : 'also in this upload'}.`;
  };
  amount.addEventListener('input', row.update);
  row.update();
  return node;
}
function fileView(job, file) {
  const source = el('input', {
    value: file.source,
    maxlength: 60,
    placeholder: 'For example GCash',
    oninput: () => {
      file.source = source.value;
    },
  });
  file.sourceInput = source;
  const kind = el(
    'select',
    {
      onchange: () => {
        file.kind = kind.value;
      },
    },
    Object.entries(KINDS).map(([value, label]) =>
      el('option', { value, selected: value === file.kind }, label),
    ),
  );
  const pages = el(
    'div',
    { class: 'pages', tabindex: 0, role: 'group', 'aria-label': `Pages of ${file.name}` },
    file.pages.map((src, index) => el('img', { src, alt: `Page ${index + 1}` })),
  );
  const zoom = el(
    'button',
    {
      type: 'button',
      class: 'secondary',
      'aria-pressed': 'false',
      onclick: () => zoom.setAttribute('aria-pressed', String(pages.classList.toggle('full-size'))),
    },
    'Full size',
  );
  return el(
    'section',
    { class: 'panel import-file' },
    heading(
      file.name,
      file.error ||
        `${file.rows.length} ${file.rows.length === 1 ? 'transaction' : 'transactions'} read.`,
      file.pages.length ? zoom : null,
    ),
    file.failed.map(({ index, message }) =>
      el(
        'div',
        { class: 'page-error' },
        el('p', {}, `Page ${index + 1} was not read. ${message}`),
        // Without the year from an earlier page, the model would guess it.
        job.retrying || (!file.period && file.failed.some((other) => other.index < index))
          ? null
          : action(
              'Try again',
              async () => {
                job.retrying++;
                job.update();
                try {
                  await readPage(job, file, index);
                  if (state.imports === job) await refreshMatches(job);
                } finally {
                  job.retrying--;
                  if (state.imports === job) drawImports();
                }
              },
              'secondary',
            ),
      ),
    ),
    file.pages.length
      ? el(
          'div',
          { class: 'import-review' },
          pages,
          el(
            'div',
            {},
            el(
              'div',
              { class: 'document-type' },
              field('Bank, app or shop', source),
              field('Document', kind),
            ),
            el(
              'ol',
              { class: 'candidates' },
              file.rows.map((row) => rowView(job, row)),
            ),
            action(
              'Add a missed transaction',
              async () => {
                file.rows.push(newRow(file, file.pages.length, null));
                drawImports();
              },
              'secondary',
            ),
          ),
        )
      : null,
  );
}
function passwordView({ name, wrong, answer }) {
  const input = el('input', { type: 'password', autocomplete: 'off', required: true });
  return el(
    'form',
    {
      class: 'panel',
      onsubmit: (event) => {
        event.preventDefault();
        answer(input.value);
      },
    },
    el('h2', {}, `${name} is locked`),
    field('PDF password', input),
    el(
      'p',
      { class: 'hint' },
      wrong ? 'That password did not work. Try again.' : 'The password stays in this browser.',
    ),
    el(
      'div',
      { class: 'form-footer' },
      el('button', { type: 'submit' }, 'Unlock'),
      action('Skip this file', async () => answer(null), 'secondary'),
    ),
  );
}
function reviewView(job) {
  const submit = el('button', { type: 'submit' }, '');
  const discard = action(
    'Discard',
    async () => {
      state.imports = null;
      drawImports();
    },
    'secondary',
  );
  const form = el(
    'form',
    {
      class: 'import-form',
      // Checked below instead: a row that will not be added may hold anything.
      noValidate: true,
      onsubmit: async (event) => {
        event.preventDefault();
        const wrong = [...form.elements].find(
          (control) => !control.closest('.skipped') && !control.checkValidity(),
        );
        if (wrong) {
          wrong.reportValidity();
          return;
        }
        // Nothing may change between the duplicate check and the save, Discard included.
        job.saving = true;
        form.inert = true;
        try {
          notice('');
          await saveImports(job);
        } catch (error) {
          fail(error);
        } finally {
          job.saving = false;
          job.form.inert = false;
        }
      },
    },
    job.files.map((file) => fileView(job, file)),
    el('div', { class: 'form-footer' }, submit, discard),
  );
  job.form = form;
  form.inert = job.saving;
  job.update = () => {
    submit.disabled = job.retrying > 0;
    const rows = job.files.flatMap((file) => file.rows);
    const count = rows.filter((row) => row.status === 'ADD').length;
    const duplicates = rows.filter((row) => row.match && row.status === 'SKIP').length;
    submit.textContent = count ? `Add ${count} selected` : 'Finish without adding';
    form.querySelector('.review-summary')?.remove();
    form.prepend(
      el(
        'p',
        { class: 'review-summary' },
        `Check every row against its page. ${duplicates ? `${duplicates} possible ${duplicates === 1 ? 'duplicate is' : 'duplicates are'} not selected.` : 'No duplicates are being skipped.'} Nothing is saved yet.`,
      ),
    );
    for (const file of job.files)
      if (file.sourceInput) file.sourceInput.required = file.rows.some(counts);
  };
  job.update();
  return form;
}
function pickerView(config) {
  const picker = el('input', {
    id: 'import-files',
    type: 'file',
    multiple: true,
    required: true,
    accept: 'image/png,image/jpeg,image/webp,application/pdf',
  });
  return el(
    'form',
    {
      class: 'panel',
      onsubmit: async (event) => {
        event.preventDefault();
        if (picker.files.length > MAX_FILES) {
          notice(`Choose at most ${MAX_FILES} files at a time.`, true);
          return;
        }
        notice('');
        await readFiles([...picker.files]);
      },
    },
    el('label', { for: 'import-files' }, 'Statements, screenshots or receipts'),
    picker,
    el(
      'p',
      { class: 'chat-disclosure' },
      config.local
        ? `Pages are read by ${config.model} on the server’s own computer. Files are not stored.`
        : `Full page images, including names, account numbers and balances, are sent to ${config.host} (${config.model}). Notifly does not store them.`,
    ),
    config.local
      ? null
      : el(
          'label',
          { class: 'checkbox' },
          el('input', { type: 'checkbox', required: true }),
          'I agree to send these pages to the configured provider.',
        ),
    el('div', { class: 'form-footer' }, el('button', { type: 'submit' }, 'Read files')),
  );
}
function accuracyView(types) {
  if (!types.length) return null;
  return el(
    'div',
    { class: 'reading-accuracy' },
    heading(
      'Reading accuracy',
      'Rows added without a correction, out of all rows checked. Skipped rows and category changes do not count, and a mistake you did not notice counts as correct.',
    ),
    table(
      ['Type', 'Files', 'Rows', 'Read correctly', 'Most corrected', 'Model'],
      types.map((type) => {
        const [most, times] = Object.entries({
          ...type.fixed,
          'missed rows': type.missed,
          'false rows': type.invented,
        }).sort((a, b) => b[1] - a[1])[0];
        return el(
          'tr',
          {},
          el(
            'td',
            {},
            `${type.source} · ${KINDS[type.kind]} (${type.format === 'PDF' ? 'PDF' : 'image'})`,
          ),
          el('td', {}, type.files),
          el('td', {}, type.rows),
          el(
            'td',
            {},
            type.accuracyPercent === null ? 'Needs 20 rows' : `${type.accuracyPercent}%`,
          ),
          el('td', {}, times ? `${most} (${times})` : 'None'),
          el('td', {}, type.model),
        );
      }),
    ),
  );
}

let importConfig;
/** Redraws only this section, so a chat answer or a slow page never discards the other's input. */
function drawImports() {
  if (!state.importSection?.isConnected) return;
  const job = state.imports;
  const parts = [
    heading(
      'Add transactions from files',
      'Upload PDFs, screenshots or receipts, check what was read, then add it to your ledger.',
    ),
  ];
  if (job?.password) parts.push(passwordView(job.password));
  else if (job?.reading)
    parts.push(
      el(
        'div',
        { class: 'loading import-progress' },
        el('span', { role: 'status' }, job.progress),
        action(
          'Cancel',
          async () => {
            state.imports = null;
            drawImports();
          },
          'secondary',
        ),
      ),
    );
  else if (job) parts.push(reviewView(job));
  else {
    const accuracy = el('div');
    parts.push(
      state.overview.devices.some((device) => device.primary)
        ? pickerView(importConfig)
        : empty('Approve a phone first.', 'Entries are added to the ledger of your primary phone.'),
      accuracy,
    );
    api('imports/accuracy')
      .then(({ types }) => accuracy.replaceChildren(accuracyView(types) ?? ''))
      .catch(fail);
  }
  state.importSection.replaceChildren(...parts);
}
globalThis.importPanel = (config) => {
  // A new recipient needs a new notice and consent.
  const sameModel = JSON.stringify(config) === JSON.stringify(importConfig);
  importConfig = config;
  // A chat answer redraws the page. Chosen files and a typed password live only in their inputs.
  const typing = state.imports
    ? state.importSection?.querySelector('input[type=password]')
    : state.importSection?.querySelector('#import-files')?.files.length;
  if (typing && sameModel) return state.importSection;
  state.importSection = el('section', { class: 'imports' });
  // Drawing needs the section on the page, where render() puts it after this task.
  setTimeout(drawImports);
  return state.importSection;
};
