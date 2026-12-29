/**
 * boilerplate-pages.js — the brick's remote page chunk, HAND-AUTHORED vanilla
 * ESM (no build pipeline, no vendor imports — the deps manifest is empty by
 * construction). Served at `/api/v1/module-assets/boilerplate-pages.js` and
 * mounted by the launcher's RemotePageMount through the `/svc/py_boilerplate`
 * gateway path declared in the nav leaf.
 *
 * The teaching example for module-owned custom pages (clone and adapt):
 *
 *   export function mountPage(el, ctx) — the host calls this with the mount
 *     element and the host ctx:
 *       ctx.api(path, init)   — authenticated fetch already bound to
 *                               `/svc/<code>`: the page invokes its OWN brick
 *                               RPCs through the gateway with the user's
 *                               session, never hand-assembled tokens
 *       ctx.i18n.t(key)       — host translations, evaluated per call (the
 *                               locale switch propagates without remounting)
 *       ctx.notify(input)     — host notification channel
 *     Returns a dispose function — the host calls it when the page unmounts.
 *     Listeners wired through an AbortController die with one abort() call.
 *
 * The page exercises the brick's demo RPC surface: server-info roundtrip,
 * real DB stats, and the RFC-7807 guarded-error surface (a business error
 * rendered as content, never a crashed page).
 */

const css = `
  .bp-rpc-demo { font-family: inherit; display: flex; flex-direction: column; gap: 16px; max-width: 640px; }
  .bp-rpc-demo h2 { margin: 0; font-size: 1.1rem; }
  .bp-rpc-demo section { border: 1px solid var(--border, #d0d0d0); border-radius: 8px; padding: 12px 16px; }
  .bp-rpc-demo section h3 { margin: 0 0 8px; font-size: 0.95rem; }
  .bp-rpc-demo button { padding: 6px 14px; border-radius: 6px; border: 1px solid var(--border, #b0b0b0); background: var(--primary, #3b6fd4); color: #fff; cursor: pointer; }
  .bp-rpc-demo button:disabled { opacity: 0.6; cursor: wait; }
  .bp-rpc-demo pre { margin: 8px 0 0; padding: 8px; border-radius: 6px; background: var(--muted, #f3f3f3); font-size: 0.8rem; white-space: pre-wrap; word-break: break-all; }
  .bp-rpc-demo .bp-error { border-color: #c0392b; background: #fdf0ef; color: #7b241c; }
  .bp-rpc-demo [hidden] { display: none; }
`;

function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k === 'hidden') node.hidden = Boolean(v);
    else node.setAttribute(k, v);
  }
  for (const child of children) node.append(child);
  return node;
}

/**
 * @param {HTMLElement} el mount target owned by the host
 * @param {object} ctx host ctx — api/i18n/notify (see header)
 * @returns {() => void} dispose — aborts every listener the page wired
 */
export function mountPage(el, ctx) {
  const ac = new AbortController();
  const t = (key) => ctx.i18n.t(key);

  const style = document.createElement('style');
  style.textContent = css;

  const root = h('div', { class: 'bp-rpc-demo', 'data-testid': 'rpc-demo-page' });
  root.append(h('h2', {}, t('py_boilerplate.rpc_demo.title')));

  /** Wire one demo section: button invokes rpc(), result renders into pre. */
  function section(testid, titleKey, buttonKey, rpc) {
    const pre = h('pre', { hidden: true, 'data-testid': `${testid}-result` });
    const btn = h('button', { type: 'button', 'data-testid': `${testid}-invoke` }, t(buttonKey));
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      pre.hidden = false;
      pre.classList.remove('bp-error');
      pre.textContent = '…';
      try {
        pre.textContent = await rpc();
      } catch (err) {
        pre.textContent = String(err && err.message ? err.message : err);
      } finally {
        btn.disabled = false;
      }
    }, { signal: ac.signal });
    const sec = h('section', {}, h('h3', {}, t(titleKey)), btn, pre);
    root.append(sec);
    return { btn, pre };
  }

  /** Authenticated JSON fetch through the host — never throws on 4xx/5xx
   *  silently: business errors surface their RFC-7807 detail as content. */
  async function apiJson(path, init) {
    const res = await ctx.api(path, init);
    const body = await res.json().catch(() => null);
    return { status: res.status, body };
  }

  section('server-info', 'py_boilerplate.rpc_demo.server_info', 'py_boilerplate.rpc_demo.invoke', async () => {
    const { status, body } = await apiJson('/api/v1/actions/server-info');
    if (status !== 200) throw new Error(`server-info answered HTTP ${status}`);
    return `service: ${body.service}\nversion: ${body.version}\nat: ${body.at}`;
  });

  section('stats', 'py_boilerplate.rpc_demo.stats', 'py_boilerplate.rpc_demo.invoke', async () => {
    const { status, body } = await apiJson('/api/v1/actions/test-items-stats');
    if (status !== 200) throw new Error(`test-items-stats answered HTTP ${status}`);
    return `test_items count: ${body.count}`;
  });

  section('guarded-error', 'py_boilerplate.rpc_demo.guarded_error', 'py_boilerplate.rpc_demo.trigger', async () => {
    const { status, body } = await apiJson('/api/v1/actions/guarded-error', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    // The teaching moment: a guarded business error is a 4xx RFC-7807
    // document — rendered as content exactly like a success, never thrown.
    const pre = root.querySelector('[data-testid="guarded-error-result"]');
    if (body && body.type && body.detail) {
      if (pre) pre.classList.add('bp-error');
      return `HTTP ${status} — ${body.title}\n${body.detail}\ninternal_code: ${body.internal_code ?? '(none)'}`;
    }
    return `HTTP ${status} — unexpected shape: ${JSON.stringify(body)}`;
  });

  el.append(style, root);

  return () => {
    ac.abort();
    root.remove();
    style.remove();
  };
}
