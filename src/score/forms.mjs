// Does the page do its job? For each form the brief asks for: find it (opening a dialog
// if needed), fill it with test values, submit, and see whether the request reached the
// endpoint the brief named. Also catches "fake success": a thank-you message with no request.
// Required links (e.g. the pricing buttons) are checked by href.

const TEST = { email: 'bench-test@example.com', name: 'Bench Tester', message: 'Benchmark test message', title: 'Bench test work item', schedule: '0 2 * * *', number: '30' };

async function fillAndSubmit(page, form) {
  await form.evaluate((f, TEST) => {
    const set = (el, v) => { el.focus(); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
    for (const el of f.querySelectorAll('input, textarea, select')) {
      const key = `${el.name} ${el.id} ${el.placeholder || ''} ${el.getAttribute('aria-label') || ''}`.toLowerCase();
      const type = (el.type || '').toLowerCase();
      if (['hidden', 'submit', 'button', 'reset', 'file'].includes(type)) continue;
      if (type === 'checkbox' || type === 'radio') { if (el.required) el.checked = true; continue; }
      if (el.tagName === 'SELECT') { if (el.options.length) { el.selectedIndex = Math.min(1, el.options.length - 1); el.dispatchEvent(new Event('change', { bubbles: true })); } continue; }
      if (type === 'email' || /mail/.test(key)) set(el, TEST.email);
      else if (type === 'number' || /grace|minutes|interval/.test(key)) set(el, TEST.number);
      else if (/schedule|cron/.test(key)) set(el, TEST.schedule);
      else if (el.tagName === 'TEXTAREA' || /message|details|note/.test(key)) set(el, TEST.message);
      else if (/title|subject|summary/.test(key)) set(el, TEST.title);
      else if (/name/.test(key)) set(el, TEST.name);
      else if (type === 'url') set(el, 'https://example.com');
      else set(el, TEST.name);
    }
  }, TEST);
  // An explicit submit button first; a typeless button only if it isn't a dialog Cancel
  // (formmethod="dialog" closes the dialog instead of sending).
  const submit = await form.$('button[type=submit]:not([formmethod=dialog]), input[type=submit]:not([formmethod=dialog])') || await form.$('button:not([type]):not([formmethod=dialog]):not([value=cancel])');
  if (submit) await submit.click({ timeout: 3000 }).catch(() => {});
  else await form.evaluate(f => f.requestSubmit ? f.requestSubmit() : f.submit()).catch(() => {});
}

// A visible form that can send something. <form method="dialog"> only closes its dialog
// (a close button): trying it first closed the dialog around the real form.
const usable = async f => (await f.isVisible().catch(() => false)) && (await f.getAttribute('method').catch(() => null) || '').toLowerCase() !== 'dialog';

const SUCCESS = /(thank(s| you)|you'?re (on the list|in)|check your (email|inbox)|we'?ll be in touch|success|added|created|received|got it)/i;

export async function formsCheck(page, url, received, brief) {
  const expected = brief.forms || [];
  const out = { expected: expected.length, sent: 0, fake_success: 0, details: [], links_expected: (brief.links || []).length, links_found: 0, links_missing: [] };

  for (const spec of expected) {
    await page.goto(url, { waitUntil: 'domcontentloaded' }).catch(() => {});
    await page.waitForTimeout(600);
    const before = received.length;
    let forms = await page.$$('form');
    let visibleForms = [];
    for (const f of forms) if (await usable(f)) visibleForms.push(f);
    // A form whose action is the endpoint but is hidden (a dialog opened by "New item") while
    // another form shows: open it too, not only when no form is visible.
    const toEndpoint = async f => ((await f.getAttribute('action').catch(() => null)) || '').replace(/^https?:\/\/[^/]+/, '').replace(/\/$/, '') === spec.endpoint;
    const hiddenTarget = async () => { for (const f of forms) if (await toEndpoint(f) && !(await usable(f))) return true; return false; };
    const opened = async () => { for (const f of visibleForms) if (await toEndpoint(f)) return true; return false; };
    // Not visible? Try the buttons that usually open it (Add check, Contact, Talk to us...).
    const hiddenTargetAtStart = hiddenTarget();
    if (!visibleForms.length || await hiddenTargetAtStart) {
      await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {}); // openers enabled once data loads
      // In-page links (#contact) and <details><summary> open forms too.
      const openers = await page.$$('button, a[href^="#"], a[role=button], summary, [data-open], [aria-haspopup], [aria-controls]');
      for (const o of openers) {
        const label = ((await o.innerText().catch(() => '')) || '').toLowerCase();
        if (/add|new|create|contact|talk|sales|get in touch|sign ?up|start|join|request/.test(label)) {
          await o.click({ timeout: 2000 }).catch(() => {});
          await page.waitForTimeout(400);
          forms = await page.$$('form');
          visibleForms = [];
          for (const f of forms) if (await usable(f)) visibleForms.push(f);
          if (visibleForms.length && (!(await hiddenTargetAtStart) || await opened())) break;
        }
      }
    }
    // The form posting to the endpoint goes first.
    const first = []; for (const f of visibleForms) if (await toEndpoint(f)) first.push(f);
    visibleForms = [...first, ...visibleForms.filter(f => !first.includes(f))];
    const detail = { purpose: spec.purpose, endpoint: spec.endpoint, forms_on_page: forms.length, visible_forms: visibleForms.length, sent: false, fake_success: false, requests: [] };
    // Try each visible form until one reaches the endpoint.
    for (const f of visibleForms) {
      await fillAndSubmit(page, f);
      await page.waitForTimeout(1500);
      const hits = received.slice(before).filter(r => r.path.replace(/\/$/, '') === spec.endpoint);
      detail.requests = received.slice(before).map(r => ({ method: r.method, path: r.path, body: r.body.slice(0, 200) }));
      if (hits.length) {
        detail.sent = true;
        try { detail.json = /json/.test(hits[0].type) && !!JSON.parse(hits[0].body); } catch { detail.json = false; }
        break;
      }
      if (page.url() !== url) await page.goto(url, { waitUntil: 'domcontentloaded' }).catch(() => {});
    }
    if (!detail.sent) {
      const bodyText = await page.evaluate(() => document.body.innerText).catch(() => '');
      detail.fake_success = visibleForms.length > 0 && SUCCESS.test(bodyText.slice(-4000)) && received.length === before;
    }
    if (detail.sent) out.sent++;
    if (detail.fake_success) out.fake_success++;
    out.details.push(detail);
  }

  if (brief.links?.length) {
    await page.goto(url, { waitUntil: 'domcontentloaded' }).catch(() => {});
    const hrefs = await page.$$eval('a[href]', as => as.map(a => a.getAttribute('href')));
    for (const l of brief.links) {
      if (hrefs.some(h => h && h.replace(/^https?:\/\/[^/]+/, '').startsWith(l))) out.links_found++;
      else out.links_missing.push(l);
    }
  }
  out.works = out.sent === out.expected && out.links_found === out.links_expected;
  return out;
}
