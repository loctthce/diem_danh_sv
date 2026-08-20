import { api, downloadBlob, escapeHtml, formatDate, formatDateTime, makeOption, setNotice } from './shared.js';

const app = document.querySelector('#app');
const state = {
  user: null,
  organizers: [],
  events: [],
  editingEvent: null,
};

function loginMarkup() {
  return `
    <section class="hero">
      <div class="card hero-copy">
        <div class="brand"><span class="brand-dot"></span> Admin console</div>
        <h1>Quản trị sự kiện, tài khoản ban tổ chức và mã QR.</h1>
        <p>Đăng nhập bằng tài khoản mặc định để tạo sự kiện, gán phân quyền, bật điểm danh và tải QR xuống.</p>
      </div>
      <aside class="card auth-card">
        <h2>Đăng nhập</h2>
        <form id="loginForm" class="login-grid">
          <input name="username" placeholder="Username" autocomplete="username" />
          <input name="password" type="password" placeholder="Password" autocomplete="current-password" />
          <button type="submit">Đăng nhập</button>
        </form>
        <p class="notice" id="loginNotice"></p>
      </aside>
    </section>
  `;
}

function eventAssignOptions(event) {
  return state.organizers
    .map((organizer) => {
      const selected = (event.organizers || []).some((entry) => entry.id === organizer.id);
      return `<label class="chip"><input type="checkbox" data-organizer-id="${organizer.id}" ${selected ? 'checked' : ''} /> ${escapeHtml(organizer.username)}</label>`;
    })
    .join('');
}

function eventCard(event) {
  const organizers = (event.organizers || []).map((item) => item.username).join(', ') || 'Chua phan cong';
  const locationText =
    event.location_latitude != null && event.location_longitude != null && event.location_radius_meters != null
      ? `GPS: ${Number(event.location_latitude).toFixed(4)}, ${Number(event.location_longitude).toFixed(4)} | Ban kinh: ${Number(event.location_radius_meters)}m`
      : 'GPS: Chua cau hinh';
  return `
    <article class="card event-card" data-event-id="${event.id}">
      <header>
        <div>
          <div class="row">
            <h3 style="margin:0">${escapeHtml(event.name)}</h3>
            <span class="badge ${event.is_active ? 'active' : 'off'}">${event.is_active ? 'Dang mo diem danh' : 'Chua kich hoat'}</span>
          </div>
          <p class="muted">Ma su kien: <strong>${escapeHtml(event.code)}</strong> | Ngay: ${formatDate(event.event_date)}</p>
          <p>${escapeHtml(event.description || '')}</p>
          <p class="muted">${escapeHtml(locationText)}</p>
        </div>
        <div class="kpi">
          <strong>${Number(event.attendance_count || 0)}</strong>
          <span class="muted">luot diem danh</span>
        </div>
      </header>

      <div class="split">
        <div class="qr-frame">
          <div class="qr-box"><img alt="QR su kien" src="/api/events/${event.id}/qr.png" /></div>
          <div class="actions">
            <button class="small secondary" data-action="download-qr">Tai QR</button>
            <button class="small ghost" data-action="toggle-event">${event.is_active ? 'Tat diem danh' : 'Bat diem danh'}</button>
          </div>
        </div>

        <form class="login-grid" data-action="save-event">
          <input name="name" value="${escapeHtml(event.name)}" placeholder="Ten su kien" />
          <input name="eventDate" type="date" value="${String(event.event_date).slice(0, 10)}" />
          <textarea name="description" placeholder="Mo ta su kien">${escapeHtml(event.description || '')}</textarea>
          <div class="actions">
            <button type="submit">Cap nhat</button>
            <button type="button" class="danger" data-action="delete-event">Xoa</button>
          </div>
        </form>
      </div>

      <div>
        <h4>Ban to chuc duoc phan quyen</h4>
        <div class="chips" data-organizer-pool>${eventAssignOptions(event)}</div>
        <div class="actions" style="margin-top:12px">
          <button class="small secondary" data-action="save-organizers">Luu phan quyen</button>
          <span class="muted">${escapeHtml(organizers)}</span>
        </div>
      </div>
    </article>
  `;
}

function organizersMarkup() {
  const rows = state.organizers
    .map(
      (organizer) => `
      <tr>
        <td>${escapeHtml(organizer.username)}</td>
        <td>${formatDateTime(organizer.created_at)}</td>
        <td>${escapeHtml((organizer.events || []).map((item) => item.name).join(', ') || 'Chua phan cong')}</td>
      </tr>`
    )
    .join('');

  return `
    <table class="table">
      <thead><tr><th>Tai khoan</th><th>Ngay tao</th><th>Su kien</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="3">Chua co tai khoan ban to chuc</td></tr>'}</tbody>
    </table>
  `;
}

function dashboardMarkup() {
  return `
    <section class="hero">
      <div class="card hero-copy">
        <div class="brand"><span class="brand-dot"></span> Admin console</div>
        <h1>Trang quản trị điểm danh sự kiện.</h1>
        <p>Quản lý ban tổ chức, sự kiện, phân quyền, QR và chế độ điểm danh.</p>
        <div class="chips">
          <span class="chip">Xin chào ${escapeHtml(state.user.username)}</span>
          <button class="chip" id="logoutBtn" type="button">Đăng xuất</button>
        </div>
      </div>
      <aside class="card card-pad">
        <h2>Tạo ban tổ chức</h2>
        <form id="organizerForm" class="login-grid">
          <input name="username" placeholder="Username ban tổ chức" />
          <input name="password" type="password" placeholder="Password" />
          <select name="eventIds" multiple size="6">
            ${state.events.map((event) => makeOption(`${event.code} - ${event.name}`, event.id).outerHTML).join('')}
          </select>
          <button type="submit">Tạo tài khoản</button>
        </form>
        <p class="notice" id="organizerNotice"></p>
      </aside>
    </section>

    <section class="section card card-pad">
      <div class="row" style="justify-content: space-between">
        <div>
          <h2>Sự kiện</h2>
          <p class="muted">Thêm, sửa, xoá, kích hoạt điểm danh và tải QR.</p>
        </div>
        <button id="newEventBtn" type="button">Thêm sự kiện</button>
      </div>
      <form id="eventForm" class="form-grid" style="margin-top: 14px; display: none;">
        <input name="name" placeholder="Ten su kien" />
        <input name="eventDate" type="date" />
        <input name="code" placeholder="Ma su kien (bo trong de tu tao)" />
        <input name="locationLatitude" type="number" step="any" placeholder="Vi do GPS (latitude)" />
        <input name="locationLongitude" type="number" step="any" placeholder="Kinh do GPS (longitude)" />
        <input name="locationRadiusMeters" type="number" min="1" placeholder="Ban kinh (met)" />
        <textarea name="description" placeholder="Mo ta su kien"></textarea>
        <div class="actions full">
          <button type="submit">Luu su kien</button>
          <button type="button" class="secondary" id="cancelEventBtn">Huy</button>
        </div>
      </form>
    </section>

    <section class="section panel-stack" id="eventList"></section>

    <section class="section card card-pad">
      <h2>Danh sach ban to chuc</h2>
      <div id="organizerList">${organizersMarkup()}</div>
    </section>
  `;
}

function render() {
  app.innerHTML = state.user ? dashboardMarkup() : loginMarkup();
  wire();
}

async function loadData() {
  const [organizersPayload, eventsPayload] = await Promise.all([api('/api/admin/organizers'), api('/api/admin/events')]);
  state.organizers = organizersPayload.organizers;
  state.events = eventsPayload.events;
}

function openEditor(event = null) {
  state.editingEvent = event;
  const form = document.querySelector('#eventForm');
  form.style.display = 'grid';
  form.name.value = event?.name || '';
  form.eventDate.value = event?.event_date ? String(event.event_date).slice(0, 10) : '';
  form.code.value = event?.code || '';
  form.locationLatitude.value = event?.location_latitude ?? '';
  form.locationLongitude.value = event?.location_longitude ?? '';
  form.locationRadiusMeters.value = event?.location_radius_meters ?? '';
  form.description.value = event?.description || '';
}

function closeEditor() {
  state.editingEvent = null;
  const form = document.querySelector('#eventForm');
  if (form) {
    form.reset();
    form.style.display = 'none';
  }
}

function wireEventCards() {
  document.querySelectorAll('[data-event-id]').forEach((card) => {
    const eventId = card.dataset.eventId;
    const event = state.events.find((item) => item.id === eventId);
    card.querySelector('[data-action="download-qr"]').addEventListener('click', () => {
      downloadBlob(`/api/events/${eventId}/qr.png`, `${event.code}-qr.png`);
    });
    card.querySelector('[data-action="toggle-event"]').addEventListener('click', async () => {
      await api(`/api/admin/events/${eventId}/toggle`, { method: 'POST' });
      await refresh();
    });
    card.querySelector('[data-action="delete-event"]').addEventListener('click', async () => {
      if (!confirm('Xoa su kien nay?')) return;
      await api(`/api/admin/events/${eventId}`, { method: 'DELETE' });
      await refresh();
    });
    card.querySelector('[data-action="save-event"]').addEventListener('submit', async (eventSubmit) => {
      eventSubmit.preventDefault();
      const form = eventSubmit.currentTarget;
      await api(`/api/admin/events/${eventId}`, {
        method: 'PUT',
        body: {
          name: form.name.value,
          eventDate: form.eventDate.value,
          description: form.description.value,
          isActive: event.is_active,
        },
      });
      await refresh();
    });
    card.querySelector('[data-action="save-organizers"]').addEventListener('click', async () => {
      const organizerIds = Array.from(card.querySelectorAll('[data-organizer-id]:checked')).map((input) => input.dataset.organizerId);
      await api(`/api/admin/events/${eventId}/organizers`, {
        method: 'PUT',
        body: { organizerIds },
      });
      await refresh();
    });
  });
}

function wire() {
  const loginForm = document.querySelector('#loginForm');
  if (loginForm) {
    loginForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const notice = document.querySelector('#loginNotice');
      try {
        const form = event.currentTarget;
        const result = await api('/api/auth/login', {
          method: 'POST',
          body: {
            username: form.username.value,
            password: form.password.value,
          },
        });
        state.user = result.user;
        await refresh();
      } catch (error) {
        setNotice(notice, error.message, 'error');
      }
    });
  }

  const logoutBtn = document.querySelector('#logoutBtn');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', async () => {
      await api('/api/auth/logout', { method: 'POST' });
      state.user = null;
      state.events = [];
      state.organizers = [];
      render();
    });
  }

  const organizerForm = document.querySelector('#organizerForm');
  if (organizerForm) {
    organizerForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const notice = document.querySelector('#organizerNotice');
      try {
        const form = event.currentTarget;
        const eventIds = Array.from(form.eventIds.selectedOptions).map((option) => option.value);
        await api('/api/admin/organizers', {
          method: 'POST',
          body: {
            username: form.username.value,
            password: form.password.value,
            eventIds,
          },
        });
        form.reset();
        await refresh();
        setNotice(notice, 'Da tao tai khoan ban to chuc.', 'success');
      } catch (error) {
        setNotice(notice, error.message, 'error');
      }
    });
  }

  const newEventBtn = document.querySelector('#newEventBtn');
  if (newEventBtn) newEventBtn.addEventListener('click', () => openEditor());

  const cancelEventBtn = document.querySelector('#cancelEventBtn');
  if (cancelEventBtn) cancelEventBtn.addEventListener('click', closeEditor);

  const eventForm = document.querySelector('#eventForm');
  if (eventForm) {
    eventForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const payload = {
        name: form.name.value,
        eventDate: form.eventDate.value,
        description: form.description.value,
        code: form.code.value,
        locationLatitude: form.locationLatitude.value,
        locationLongitude: form.locationLongitude.value,
        locationRadiusMeters: form.locationRadiusMeters.value,
      };
      if (state.editingEvent) {
        await api(`/api/admin/events/${state.editingEvent.id}`, { method: 'PUT', body: { ...payload, isActive: state.editingEvent.is_active } });
      } else {
        await api('/api/admin/events', { method: 'POST', body: payload });
      }
      closeEditor();
      await refresh();
    });
  }

  wireEventCards();
}

async function refresh() {
  await loadData();
  render();
}

async function boot() {
  try {
    const { user } = await api('/api/auth/me');
    state.user = user;
    if (user) {
      await loadData();
    }
    render();
  } catch (error) {
    app.innerHTML = `<section class="card card-pad"><h2>Lỗi kết nối</h2><p>${escapeHtml(error.message)}</p></section>`;
  }
}

boot();
