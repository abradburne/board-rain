import {api, newWriteKey, isLiveChange} from '/assets/rain.js';
(() => {
  const STATUS_META = {
    open: { label: 'Open', next: 'in_progress', nextLabel: 'Start' },
    in_progress: { label: 'In Progress', next: 'done', nextLabel: 'Complete' },
    done: { label: 'Done', next: 'open', nextLabel: 'Reopen' },
  };
  const state = {
    user: (window.Rain && Rain.page && Rain.page.props) || null,
    workspaces: [],
    activeWsId: null,
    tickets: [],
    viewMode: 'board',
    statusFilter: '',
    sort: '-id',
    search: '',
    activeTicket: null,
    comments: [],
    ws: null,
    wsTimer: null,
    dragId: null,
  };

  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };
  let drawerGeneration = 0, ticketRequest = 0, commentRequest = 0, workspaceRequest = 0;
  const pending = new Map();
  async function submitOnce(form, identity, send) {
    const fingerprint = JSON.stringify(identity);
    const previous = pending.get(form);
    if (previous?.busy) throw new Error('Saving…');
    const key = previous?.fingerprint === fingerprint ? previous.key : newWriteKey();
    const button = form.querySelector('[type=submit]');
    pending.set(form, {fingerprint, key, busy:true});
    button.disabled = true;
    try {
      const result = await send(key);
      pending.delete(form);
      return result;
    } finally {
      button.disabled = false;
      if (pending.has(form)) pending.get(form).busy = false;
    }
  }

  async function pages(fetchPage, query, current) {
    const rows = new Map(), visited = new Set();
    while (current()) {
      const page = await fetchPage(query);
      if (!current()) return null;
      for (const item of page.items) rows.set(item.id, item);
      const next = page.meta.next;
      if (!next) return [...rows.values()];
      if (visited.has(next)) throw new Error('Repeated page cursor');
      visited.add(next);
      query = Object.fromEntries(new URL(next, location.origin).searchParams);
    }
    return null;
  }
  const authorLabel = (authorId) => {
    if (state.user && state.user.id === authorId && state.user.name) return state.user.name;
    return 'Account #' + authorId;
  };
  const toast = (msg) => {
    if (window.Rain && Rain.announce) { Rain.announce(msg); return; }
    const f = $('rain-flash');
    if (f) { f.textContent = msg; setTimeout(() => { if (f.textContent === msg) f.textContent = ''; }, 3200); }
  };

  function setLive(connected) {
    const pill = $('live-pill');
    const txt = $('live-text');
    if (!pill || !txt) return;
    pill.classList.toggle('off', !connected);
    txt.textContent = connected ? 'Live' : 'Offline';
  }

  function connectLive() {
    if (state.wsTimer) { clearTimeout(state.wsTimer); state.wsTimer = null; }
    if (state.ws) { try { state.ws.close(); } catch (_) {} state.ws = null; }
    const workspace = state.activeWsId;
    let initialSync;
    const sock = api.subscribe(workspace ? ['me', workspace] : ['me']);
    state.ws = sock;
    if (!state.workspaces.length) initialSync = setTimeout(refresh,400);
    // One in-flight refresh and one trailing refresh per subscription.
    let loading = false, changed = false;
    async function refresh() {
      if (state.ws !== sock) return;
      if (loading) { changed = true; return; }
      loading = true;
      try {
        do {
          changed = false;
          const ticket = state.activeTicket;
          await Promise.all([
            loadWorkspaces().catch(e => { if (state.ws === sock) toast(e.message); }),
            ticket && loadComments(ticket.id)
          ]);
        } while (changed && state.ws === sock);
      } finally { loading = false; }
    }
    sock.addEventListener('open', () => {
      if (state.ws !== sock) return;
      clearTimeout(initialSync);
      setLive(true);
      refresh();
    });
    sock.addEventListener('message', ev => {
      if (isLiveChange(ev.data)) refresh();
    });
    sock.addEventListener('close', () => {
      if (state.ws !== sock) return;
      setLive(false);
      state.wsTimer = setTimeout(connectLive, 2000);
    });
  }

  function openModal(id) {
    const m = $(id);
    if (!m) return;
    m.returnFocus = document.activeElement;
    m.classList.add('open');
    const first = m.querySelector('input,textarea,select');
    first?.focus();
  }
  function closeModal(id) {
    const m = $(id);
    if (m?.classList.contains('open')) {
      m.classList.remove('open');
      if (m.returnFocus?.isConnected) m.returnFocus.focus();
      else if (m.ticketId) focusTicket(m.ticketId);
      m.returnFocus = null;
    }
  }

  function renderWorkspaces() {
    const list = $('ws-list');
    list.textContent = '';
    $('ws-count-label').textContent = String(state.workspaces.length);
    if (!state.workspaces.length) {
      list.appendChild(el('div', 'ws-empty', 'No workspaces yet'));
    } else {
      for (const ws of state.workspaces) {
        const btn = el('button', 'nav-item' + (ws.id === state.activeWsId ? ' active' : ''));
        btn.setAttribute('data-ws-id', String(ws.id));
        const dot = el('span', 'nav-dot ' + (ws.id === state.activeWsId ? 'dot-active' : 'dot-idle'));
        btn.appendChild(dot);
        btn.appendChild(el('span', '', ws.name));
        btn.appendChild(el('span', 'nav-count', '#' + ws.id));
        btn.addEventListener('click', () => selectWorkspace(ws.id));
        list.appendChild(btn);
      }
    }
    const active = state.workspaces.find((w) => w.id === state.activeWsId);
    $('active-ws-name').textContent = active ? active.name : 'No workspace yet';
  }

  function updateCounts() {
    const all = state.tickets.length;
    const open = state.tickets.filter((t) => t.status === 'open').length;
    const prog = state.tickets.filter((t) => t.status === 'in_progress').length;
    const done = state.tickets.filter((t) => t.status === 'done').length;
    $('cnt-all').textContent = String(all);
    $('cnt-open').textContent = String(open);
    $('cnt-progress').textContent = String(prog);
    $('cnt-done').textContent = String(done);
    $('active-ws-meta').textContent = all + (all === 1 ? ' ticket' : ' tickets');
  }

  async function moveTicket(ticket, nextStatus) {
    if (ticket.status === nextStatus) return;
    const prev = ticket.status;
    ticket.status = nextStatus;
    renderBoard();
    try {
      const updated = await api.updateTicket(ticket.id, {
        previous_title: ticket.title, previous_body: ticket.body, previous_status: prev,
        title: ticket.title,
        body: ticket.body,
        status: nextStatus,
      });
      Object.assign(ticket, updated);
      if (state.activeTicket && state.activeTicket.id === ticket.id) {
        state.activeTicket = ticket;
        $('edit-status').value = ticket.status;
      }
      renderBoard();
      toast('Moved #' + ticket.id + ' to ' + STATUS_META[nextStatus].label);
    } catch (e) {
      ticket.status = prev;
      renderBoard();
      toast(e.message);
    }
  }

  function focusTicket(id, quick = false) {
    const row = document.querySelector('[data-ticket-id="' + id + '"]');
    const target = quick ? row?.querySelector('.quick-move') : row;
    (target || $('search-input')).focus({preventScroll:true});
  }

  function ticketRow(tag, cls, ticket) {
    const row = el(tag, cls);
    row.dataset.ticketId = ticket.id;
    row.tabIndex = 0;
    row.addEventListener('keydown', e => {
      if (e.target === row && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        openDrawer(ticket);
      }
    });
    row.addEventListener('click', e => {
      if (!e.target.closest('button')) openDrawer(ticket);
    });
    return row;
  }

  function buildCard(ticket) {
    const card = ticketRow('article', 'card', ticket);
    card.draggable = true;
    card.addEventListener('dragstart', () => { state.dragId = ticket.id; card.classList.add('dragging'); });
    card.addEventListener('dragend', () => { state.dragId = null; card.classList.remove('dragging'); });

    const top = el('div', 'card-top');
    top.appendChild(el('span', 'card-id', 'ISS-' + ticket.id));
    const meta = STATUS_META[ticket.status] || STATUS_META.open;
    const quick = el('button', 'quick-move', meta.nextLabel + ' \u2192');
    quick.title = 'Move to ' + STATUS_META[meta.next].label;
    quick.addEventListener('click', (e) => { e.stopPropagation(); moveTicket(ticket, meta.next); });
    top.appendChild(quick);
    card.appendChild(top);

    card.appendChild(el('div', 'card-title', ticket.title));
    if (ticket.body) card.appendChild(el('div', 'card-body', ticket.body));

    const foot = el('div', 'card-foot');
    foot.appendChild(el('span', 'pill pill-' + ticket.status, meta.label));
    foot.appendChild(el('span', '', authorLabel(ticket.author_id)));
    card.appendChild(foot);
    return card;
  }

  function renderBoard() {
    const focused = document.activeElement;
    const id = focused?.closest('[data-ticket-id]')?.dataset.ticketId;
    paintBoard();
    if (id) focusTicket(id, focused.classList.contains('quick-move'));
  }

  function paintBoard() {
    updateCounts();
    const wrap = $('board-content');
    wrap.textContent = '';

    if (!state.activeWsId) {
      const empty = el('div', 'empty-state');
      empty.appendChild(el('h2', '', 'Create your first workspace'));
      empty.appendChild(el('p', '', 'Workspaces isolate tickets, comments, and live updates for your team.'));
      const btn = el('button', 'btn-primary', '+ Create workspace');
      btn.addEventListener('click', () => openModal('modal-ws'));
      empty.appendChild(btn);
      wrap.appendChild(empty);
      return;
    }

    const visible = state.statusFilter
      ? state.tickets.filter((t) => t.status === state.statusFilter)
      : state.tickets;

    if (state.statusFilter) $('active-ws-meta').textContent = visible.length + ' of ' + state.tickets.length + ' tickets';
    if (state.viewMode === 'list') {
      if (!visible.length) {
        const empty = el('div', 'empty-state');
        empty.appendChild(el('h2', '', 'No matching tickets'));
        empty.appendChild(el('p', '', 'Create a ticket or clear your active search and status filters.'));
        const btn = el('button', 'btn-primary', '+ New Ticket');
        btn.addEventListener('click', () => openModal('modal-ticket'));
        empty.appendChild(btn);
        wrap.appendChild(empty);
        return;
      }
      const list = el('div', 'list-view');
      for (const t of visible) {
        const meta = STATUS_META[t.status] || STATUS_META.open;
        const row = ticketRow('div', 'list-row', t);
        row.appendChild(el('span', 'card-id', 'ISS-' + t.id));
        const main = el('div');
        main.appendChild(el('div', 'list-row-title', t.title));
        main.appendChild(el('div', 'list-row-sub', t.body || ''));
        row.appendChild(main);
        row.appendChild(el('span', 'pill pill-' + t.status, meta.label));
        const quick = el('button', 'quick-move hide-sm', meta.nextLabel + ' \u2192');
        quick.addEventListener('click', (e) => { e.stopPropagation(); moveTicket(t, meta.next); });
        row.appendChild(quick);
        list.appendChild(row);
      }
      wrap.appendChild(list);
      return;
    }

    const kanban = el('div', 'kanban');
    const cols = state.statusFilter ? [state.statusFilter] : ['open', 'in_progress', 'done'];

    for (const status of cols) {
      const col = el('div', 'col');
      col.addEventListener('dragover', (e) => { e.preventDefault(); col.classList.add('drag-over'); });
      col.addEventListener('dragleave', () => col.classList.remove('drag-over'));
      col.addEventListener('drop', (e) => {
        e.preventDefault();
        col.classList.remove('drag-over');
        const dragged = state.tickets.find((t) => t.id === state.dragId);
        if (dragged) moveTicket(dragged, status);
      });

      const items = visible.filter((t) => t.status === status);
      const head = el('div', 'col-head');
      head.appendChild(el('span', 'nav-dot dot-' + status));
      head.appendChild(el('span', 'col-title', STATUS_META[status].label));
      head.appendChild(el('span', 'col-count', String(items.length)));
      const add = el('button', 'icon-btn col-add', '+');
      add.title = 'New ' + STATUS_META[status].label + ' ticket';
      add.addEventListener('click', () => { $('t-status').value = status; openModal('modal-ticket'); });
      head.appendChild(add);
      col.appendChild(head);

      if (!items.length) {
        col.appendChild(el('div', 'empty-col', 'Drop a ticket here or click +'));
      } else {
        for (const t of items) col.appendChild(buildCard(t));
      }
      kanban.appendChild(col);
    }
    wrap.appendChild(kanban);
  }

  // Hydrate initial workspace list from SSR-rendered DOM before API sync
  function hydrateWorkspacesFromDom() {
    const buttons = document.querySelectorAll('#ws-list [data-ws-id]');
    buttons.forEach((btn) => {
      const id = Number(btn.getAttribute('data-ws-id'));
      if (!id) return;
      btn.addEventListener('click', () => selectWorkspace(id));
      if (!state.activeWsId) state.activeWsId = id;
    });
  }

  async function loadWorkspaces() {
    const serial = ++workspaceRequest;
    const workspaces = await pages(api.listWorkspaces, {size:100, sort:'-id'}, () => serial === workspaceRequest);
    if (!workspaces) return;
    state.workspaces = workspaces;
    const active = workspaces.some(w => w.id === state.activeWsId) ? state.activeWsId : workspaces[0]?.id ?? null;
    if (active !== state.activeWsId) return selectWorkspace(active);
    renderWorkspaces();
    if (active) await loadTickets(true);
    else renderBoard();
  }

  async function selectWorkspace(id) {
    ++workspaceRequest;
    ++ticketRequest;
    state.activeWsId = id;
    state.tickets = [];
    closeDrawer();
    renderWorkspaces();
    renderBoard();
    connectLive();
    await loadTickets(true);
  }

  async function loadTickets(showErr = false) {
    const id = state.activeWsId;
    if (!id) return;
    const serial = ++ticketRequest;
    const query = {size:100, sort:state.sort, contains_title:state.search.trim() || undefined};
    try {
      const tickets = await pages(q => api.listTickets(id, q), query, () => serial === ticketRequest);
      if (!tickets) return;
      state.tickets = tickets;
      renderBoard();
    } catch (e) {
      if (serial !== ticketRequest) return;
      if (showErr) toast(e.message);
      const wrap = $('board-content');
      wrap.textContent = 'Could not load tickets. ';
      const retry = el('button','btn-primary','Retry');
      retry.onclick = () => loadTickets(true);
      wrap.appendChild(retry);
    }
  }

  function renderComments() {
    $('comments-count').textContent = String(state.comments.length);
    const list = $('comments-list');
    list.textContent = '';
    if (!state.comments.length) {
      list.appendChild(el('div', 'empty-col', 'No comments yet. Start the thread below.'));
      return;
    }
    for (const c of state.comments) {
      const item = el('div', 'comment-item');
      const meta = el('div', 'comment-meta');
      meta.appendChild(el('span', '', authorLabel(c.author_id)));
      meta.appendChild(el('span', '', '#' + c.id));
      item.appendChild(meta);
      item.appendChild(el('div', 'comment-text', c.body));
      list.appendChild(item);
    }
  }

  async function loadComments(ticketId) {
    const serial = ++commentRequest;
    try {
      const comments = await pages(q => api.listComments(ticketId, q), {size:100, sort:'id'}, () => serial === commentRequest && state.activeTicket?.id === ticketId);
      if (!comments) return;
      state.comments = comments;
      renderComments();
    } catch (e) {
      if (serial === commentRequest) toast(e.message);
    }
  }

  function openDrawer(ticket) {
    ++drawerGeneration;
    $('drawer-wrap').ticketId = ticket.id;
    state.comments = [];
    renderComments();
    state.activeTicket = ticket;
    $('drawer-id').textContent = 'ISS-' + ticket.id;
    $('drawer-title').textContent = ticket.title;
    $('edit-title').value = ticket.title;
    $('edit-status').value = ticket.status;
    $('edit-body').value = ticket.body;
    $('edit-err').textContent = '';
    $('drawer-wrap').returnFocus = document.activeElement;
    $('drawer-wrap').classList.add('open');
    $('edit-title').focus();
    loadComments(ticket.id);
  }

  function closeDrawer() {
    ++drawerGeneration;
    ++commentRequest;
    state.activeTicket = null;
    $('comment-input').value = '';
    closeModal('drawer-wrap');
  }

  // Hydrate user profile immediately from SSR DOM, then enrich with /auth/me
  const ssrName = ($('user-name').textContent || '').trim();
  if (ssrName) $('user-avatar').textContent = ssrName.slice(0, 1).toUpperCase();
  state.user = {id:Number($('board-root').dataset.accountId), name:ssrName};

  // Wire controls
  $('btn-new-ws').addEventListener('click', () => { $('ws-err').textContent = ''; openModal('modal-ws'); });
  $('btn-new-ticket').addEventListener('click', () => {
    if (!state.activeWsId) { openModal('modal-ws'); return; }
    $('ticket-err').textContent = '';
    openModal('modal-ticket');
  });
  $('btn-add-member').addEventListener('click', () => {
    if (!state.activeWsId) { openModal('modal-ws'); return; }
    $('member-err').textContent = '';
    openModal('modal-member');
  });
  $('btn-close-drawer').addEventListener('click', closeDrawer);
  $('drawer-wrap').addEventListener('click', (e) => { if (e.target === $('drawer-wrap')) closeDrawer(); });

  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.getAttribute('data-close')));
  });
  document.querySelectorAll('.backdrop').forEach((bg) => {
    bg.addEventListener('click', (e) => { if (e.target === bg) closeModal(bg.id); });
  });

  $('mode-board').addEventListener('click', () => {
    state.viewMode = 'board';
    $('mode-board').classList.add('active');
    $('mode-list').classList.remove('active');
    renderBoard();
  });
  $('mode-list').addEventListener('click', () => {
    state.viewMode = 'list';
    $('mode-list').classList.add('active');
    $('mode-board').classList.remove('active');
    renderBoard();
  });

  $('sort-select').addEventListener('change', (e) => {
    state.sort = e.target.value;
    loadTickets(true);
  });

  let searchTimer = null;
  $('search-input').addEventListener('input', (e) => {
    ++ticketRequest;
    state.search = e.target.value;
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => loadTickets(false), 180);
  });

  document.querySelectorAll('#status-filters .nav-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#status-filters .nav-item').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.statusFilter = btn.getAttribute('data-status') || '';
      renderBoard();
    });
  });

  $('form-ws').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('ws-err').textContent = '';
    try {
      const body = { name: $('ws-name-input').value.trim() };
      const ws = await submitOnce(e.target, body, key => api.createWorkspace(body, key));
      $('ws-name-input').value = '';
      closeModal('modal-ws');
      if (!state.workspaces.some(w => w.id === ws.id)) state.workspaces.unshift(ws);
      await selectWorkspace(ws.id);
      toast('Created workspace "' + ws.name + '"');
    } catch (err) {
      $('ws-err').textContent = err.message;
    }
  });

  $('form-ticket').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('ticket-err').textContent = '';
    try {
      const ws = state.activeWsId;
      const body = {
        title: $('t-title').value.trim(),
        body: $('t-body').value.trim(),
        status: $('t-status').value,
      };
      const t = await submitOnce(e.target, [ws,body], key => api.createTicket(ws,body,key));
      if (state.activeWsId !== ws) return;
      $('t-title').value = '';
      $('t-body').value = '';
      closeModal('modal-ticket');
      await loadTickets(true);
      toast('Created ISS-' + t.id);
    } catch (err) {
      $('ticket-err').textContent = err.message;
    }
  });

  $('form-member').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('member-err').textContent = '';
    try {
      const accountId = Number($('m-account').value);
      await api.addMember(state.activeWsId, {
        account_id: accountId,
        role: $('m-role').value,
      });
      $('m-account').value = '';
      closeModal('modal-member');
      toast('Added account #' + accountId + ' to workspace');
    } catch (err) {
      $('member-err').textContent = err.message;
    }
  });

  $('form-edit-ticket').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.activeTicket) return;
    $('edit-err').textContent = '';
    const generation = drawerGeneration;
    try {
      const id = state.activeTicket.id;
      const updated = await api.updateTicket(id, {
        previous_title: state.activeTicket.title, previous_body: state.activeTicket.body,
        previous_status: state.activeTicket.status,
        title: $('edit-title').value.trim(),
        body: $('edit-body').value.trim(),
        status: $('edit-status').value,
      });
      if (generation !== drawerGeneration) return;
      Object.assign(state.activeTicket, updated);
      await loadTickets(true);
      if (generation !== drawerGeneration) return;
      $('drawer-title').textContent = updated.title;
      renderBoard();
      toast('Saved ISS-' + updated.id);
    } catch (err) {
      if (generation === drawerGeneration) $('edit-err').textContent = err.message;
    }
  });

  $('form-comment').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.activeTicket) return;
    const generation = drawerGeneration;
    const draft = $('comment-input').value;
    const body = draft.trim();
    if (!body) return;
    try {
      const id = state.activeTicket.id;
      await submitOnce(e.target, [id,body], key => api.createComment(id,{body},key));
      if (generation !== drawerGeneration) return;
      if ($('comment-input').value === draft) $('comment-input').value = '';
      await loadComments(id);
      if (generation === drawerGeneration) toast('Comment posted');
    } catch (err) {
      if (generation === drawerGeneration) toast(err.message);
    }
  });

  document.addEventListener('keydown', (e) => {
    const tag = (e.target && e.target.tagName) || '';
    const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    if (e.key === 'Escape') {
      closeModal('modal-ws');
      closeModal('modal-ticket');
      closeModal('modal-member');
      closeDrawer();
      return;
    }
    const modal = document.querySelector('.backdrop.open,.drawer-wrap.open');
    if (modal && e.key === 'Tab') {
      const fields = modal.querySelectorAll('button:not(:disabled),input,select,textarea');
      const first = fields[0], last = fields[fields.length-1];
      if (e.shiftKey && e.target === first) { e.preventDefault(); last.focus(); }
      if (!e.shiftKey && e.target === last) { e.preventDefault(); first.focus(); }
    }
    if (typing || modal || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === '/') { e.preventDefault(); $('search-input').focus(); }
    if (e.key === 'n' || e.key === 'N') {
      e.preventDefault();
      if (state.activeWsId) openModal('modal-ticket'); else openModal('modal-ws');
    }
  });

  hydrateWorkspacesFromDom();
  connectLive();
})();
