export function mountRoomDemo(api, { federation = false } = {}) {
  const { document, sessionStorage } = globalThis;
  const byId = (id) => document.getElementById(id);
  const STORAGE_KEY = federation ? 'backyard-federation-session' : 'backyard-rooms-session';
  let session;
  let owner = false;
  let busy = false;

  const descriptions = {
    'invalid-invite': 'That invitation is invalid or has expired.',
    occupied: 'This room already has a guest.',
    incompatible: 'This room requires a compatible application version.',
    'untrusted-origin': 'This instance does not trust the invitation origin.',
    unauthorized: 'The credentials are invalid or the session has ended.',
    'rate-limited': 'Too many requests. Wait briefly and try again.',
    'network-error': 'The Rooms server could not be reached. Try again.',
    unavailable: 'The Rooms service is temporarily unavailable.',
    'not-found': 'This room has ended.',
    'room-expired': 'This room has expired.',
    'signaling-window-expired': 'Connection setup expired. Select Reconnect to try again.',
    'turn-unavailable': 'TURN is temporarily unavailable. Trying a direct connection.',
  };
  const notice = (message) => { byId('notice').textContent = message; };

  function render() {
    byId('create').disabled = !owner || Boolean(session) || busy;
    byId('logout').disabled = !owner || busy;
    byId('session').hidden = !session;
    if (!session) return;
    const room = session.room;
    byId('state').textContent = session.state;
    byId('guests').textContent = room.guestPresent ? 'Guest joined' : 'Waiting for a guest';
    byId('readiness').textContent = room.allReady ? 'Both ready' : 'Waiting for readiness';
    const ready = session.seat === 'owner' ? room.ownerReady : room.guestReady;
    byId('ready').textContent = ready ? 'Mark unready' : 'Mark ready';
    byId('share').hidden = session.seat !== 'owner';
    byId('renew').disabled = room.guestPresent || busy;
    for (const name of ['ready', 'reconnect']) byId(name).disabled = busy || !room.guestPresent;
    byId('leave').disabled = busy;
    for (const name of ['send-text', 'send-binary', 'ping']) byId(name).disabled = session.state !== 'connected' || busy;
  }

  function forget() {
    sessionStorage.removeItem(STORAGE_KEY);
    byId('share-code').value = '';
    const previous = session;
    session = undefined;
    previous?.disconnect();
  }

  function attach(active, access) {
    forget();
    session = active;
    if (active.seat === 'owner') owner = true;
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(access));
    byId('messages').replaceChildren();
    const showIcePath = async (state) => {
      const output = byId('ice-path');
      output.textContent = '';
      if (state !== 'connected') return;
      const path = await active.getIcePath().catch(() => undefined);
      if (path && session === active && active.state === 'connected') {
        output.textContent = [path.localCandidateType, path.remoteCandidateType].includes('relay') ? 'TURN relay' : 'Direct WebRTC';
      }
    };
    active.onStateChange((state) => {
      if (session !== active) return;
      if (state === 'closed') forget();
      void showIcePath(state);
      render();
    });
    active.onRoomChange(render);
    active.onError(({ message }) => notice(descriptions[message] ?? message));
    active.onMessage((message) => {
      const item = document.createElement('li');
      item.textContent = message.kind === 'binary'
        ? 'Bytes ' + [...message.value].join(', ')
        : message.kind === 'text' ? message.value : JSON.stringify(message.value);
      const list = byId('messages');
      list.append(item);
      if (list.childElementCount > 30) list.firstElementChild.remove();
    });
    void showIcePath(active.state);
    render();
  }

  function run(work) {
    return async (event) => {
      event?.preventDefault();
      if (busy) return;
      busy = true;
      render();
      try { await work(); }
      catch (error) { notice(descriptions[error.code] ?? 'Unable to complete the request.'); }
      finally { busy = false; render(); }
    };
  }

  byId('login').addEventListener('submit', run(async () => {
    const field = byId('passphrase');
    const passphrase = field.value;
    field.value = '';
    notice('');
    await api.login(passphrase);
    owner = true;
    notice('Signed in.');
  }));
  byId('logout').addEventListener('click', run(async () => {
    await api.logout();
    if (federation || session?.seat === 'owner') forget();
    owner = false;
    notice('Signed out.');
  }));
  byId('create').addEventListener('click', run(async () => {
    const { session: active, invitation } = await api.createRoom();
    attach(active, { seat: 'owner', roomId: active.room.roomId });
    byId('share-code').value = invitation.code;
    notice('Room created. Share the invitation with your guest.');
  }));
  byId('join').addEventListener('submit', run(async () => {
    const field = byId('invite');
    const { session: active, access } = await api.joinRoom(field.value);
    field.value = '';
    attach(active, { ...access, seat: 'guest' });
    notice(federation ? 'Joined remote room.' : 'Joined room.');
  }));
  byId('renew').addEventListener('click', run(async () => {
    const invitation = await api.renewInvitation(session.room.roomId);
    byId('share-code').value = invitation.code;
    notice('New invitation created.');
  }));
  byId('ready').addEventListener('click', run(async () => {
    const { room, seat } = session;
    await session.setReady(!(seat === 'owner' ? room.ownerReady : room.guestReady));
  }));
  byId('reconnect').addEventListener('click', run(async () => {
    await session.reconnect();
    notice('Restarting the connection.');
  }));
  byId('leave').addEventListener('click', run(async () => {
    await session.leave();
    notice('Left room.');
  }));
  byId('send').addEventListener('submit', run(() => {
    const field = byId('message');
    const sent = session.send({ kind: 'text', value: field.value });
    if (sent.ok) field.value = '';
    else notice(sent.reason);
  }));
  byId('send-binary').addEventListener('click', run(() => {
    const sent = session.send({ kind: 'binary', value: Uint8Array.of(0, 128, 255) });
    if (!sent.ok) notice(sent.reason);
  }));
  byId('ping').addEventListener('click', run(async () => notice('Round trip ' + (await session.ping()).toFixed(1) + ' ms')));

  const restore = run(async () => {
    const value = sessionStorage.getItem(STORAGE_KEY);
    if (!value) return;
    try {
      const access = JSON.parse(value);
      const active = access.seat === 'guest' ? await api.resumeGuest(access) : await api.resumeOwner(access.roomId);
      attach(active, access);
    } catch (error) {
      if (error.status === 401 || error.status === 404 || error instanceof SyntaxError) forget();
      throw error;
    }
  });
  void restore();
  globalThis.addEventListener('pageshow', (event) => { if (event.persisted) void restore(); });
  globalThis.addEventListener('pagehide', () => {
    const active = session;
    session = undefined;
    active?.disconnect();
  });
}
