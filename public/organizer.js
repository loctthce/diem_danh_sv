import { api, escapeHtml, formatDate, formatDateTime, setNotice } from './shared.js';

const app = document.querySelector('#app');
const state = {
  user: null,
  events: [],
  selectedEventId: '',
  attendance: [],
  scanner: null,
  gateQrTimer: null,
};

function getSelectedEvent() {
  return state.events.find((event) => event.id === state.selectedEventId) || null;
}

function loginMarkup() {
  return `
    <section class="hero">
      <div class="card hero-copy">
        <div class="brand"><span class="brand-dot"></span> Ban tổ chức</div>
        <h1>Quét QR sinh viên để xác nhận tham gia sự kiện.</h1>
        <p>Đăng nhập bằng tài khoản ban tổ chức được admin gán quyền cho một hoặc nhiều sự kiện.</p>
      </div>
      <aside class="card auth-card">
        <h2>Đăng nhập</h2>
        <form id="loginForm" class="login-grid">
          <input name="username" placeholder="Username" />
          <input name="password" type="password" placeholder="Password" />
          <button type="submit">Đăng nhập</button>
        </form>
        <p class="notice" id="loginNotice"></p>
      </aside>
    </section>
  `;
}

function dashboardMarkup() {
  const options = state.events
    .map((event) => `<option value="${event.id}" ${event.id === state.selectedEventId ? 'selected' : ''}>${escapeHtml(event.code)} - ${escapeHtml(event.name)}</option>`)
    .join('');

  return `
    <section class="hero">
      <div class="card hero-copy">
        <div class="brand"><span class="brand-dot"></span> Ban tổ chức</div>
        <h1>Điểm danh sự kiện bằng QR.</h1>
        <p>Tải danh sách Excel theo sự kiện, đổi sự kiện từ menu và quét mã QR sinh viên ngay trên trang này.</p>
        <div class="chips">
          <span class="chip">Xin chào ${escapeHtml(state.user.username)}</span>
          <button class="chip" id="logoutBtn" type="button">Đăng xuất</button>
        </div>
      </div>
      <aside class="card card-pad">
        <h2>Chọn sự kiện</h2>
        <select id="eventSelect">${options}</select>
        <div class="actions" style="margin-top:12px">
          <button type="button" class="secondary" id="reloadBtn">Tải lại danh sách</button>
          <a class="button secondary" id="exportBtn" href="#">Xuất Excel</a>
        </div>
        <p class="notice" id="eventNotice"></p>
        <hr />
        <h3 style="margin: 0 0 10px; font-size: 1rem;">Mã QR tại cửa vào</h3>
        <div class="qr-frame">
          <div class="qr-box"><img id="gateQrImg" alt="QR cửa vào" /></div>
          <div class="muted" id="gateQrCaption">Chọn sự kiện để hiển thị mã QR cổng vào.</div>
        </div>
      </aside>
    </section>

    <section class="section split">
      <div class="card scanner-card">
        <h2>Quét mã QR sinh viên</h2>
        <div id="scannerBox" class="canvas-shell"></div>
        <p class="notice" id="scanNotice"></p>
        <div class="actions">
          <button type="button" class="secondary" id="startScanBtn">Bắt đầu quét</button>
          <button type="button" class="ghost" id="stopScanBtn">Dừng quét</button>
        </div>
        <hr />
        <label class="muted">Hoặc dán token QR</label>
        <div class="toolbar" style="margin-top:10px">
          <input id="manualToken" placeholder="Dán chuỗi token QR" />
          <button type="button" id="checkInBtn">Xác nhận</button>
        </div>
      </div>
      <div class="card card-pad">
        <h2>Danh sách điểm danh gần nhất</h2>
        <div id="attendanceList" class="list"></div>
      </div>
    </section>
  `;
}

function renderAttendance() {
  const list = document.querySelector('#attendanceList');
  if (!list) {
    return;
  }
  if (!state.attendance.length) {
    list.innerHTML = '<div class="list-item">Chưa có lượt điểm danh nào.</div>';
    return;
  }
  list.innerHTML = state.attendance
    .map(
      (item) => `
      <div class="list-item">
        <strong>${escapeHtml(item.student_id)}</strong>
        <div class="muted">${escapeHtml(item.event_code)} - ${escapeHtml(item.event_name)}</div>
        <div class="muted">${formatDateTime(item.checked_in_at)}</div>
      </div>`
    )
    .join('');
}

async function loadEvents() {
  const response = await api('/api/organizer/events');
  state.events = response.events;
  if (!state.selectedEventId && state.events[0]) {
    state.selectedEventId = state.events[0].id;
  }
}

async function loadAttendance() {
  if (!state.selectedEventId) return;
  const response = await api(`/api/organizer/events/${state.selectedEventId}/attendance`);
  state.attendance = response.attendance;
}

function stopScanner() {
  if (state.scanner) {
    state.scanner.clear().catch(() => {});
    state.scanner = null;
  }
}

async function submitCheckIn(token) {
  const notice = document.querySelector('#scanNotice');
  if (!state.selectedEventId) {
    setNotice(notice, 'Vui lòng chọn sự kiện trước.', 'warn');
    return;
  }
  try {
    const response = await api('/api/organizer/check-in', {
      method: 'POST',
      body: {
        eventId: state.selectedEventId,
        token,
      },
    });
    await loadAttendance();
    renderAttendance();
    setNotice(notice, response.alreadyCheckedIn ? `Sinh viên ${response.studentId} đã được điểm danh trước đó.` : `Đã điểm danh ${response.studentId}.`, 'success');
  } catch (error) {
    setNotice(notice, error.message, 'error');
  }
}

async function startScanner() {
  const notice = document.querySelector('#scanNotice');
  if (!window.Html5QrcodeScanner) {
    setNotice(notice, 'Trình duyệt không hỗ trợ camera. Dùng ô dán token QR.', 'warn');
    return;
  }
  try {
    stopScanner();
    state.scanner = new Html5QrcodeScanner('scannerBox', { fps: 10, qrbox: { width: 220, height: 220 } }, false);
    state.scanner.render(async (decodedText) => {
      await submitCheckIn(decodedText);
    });
    setNotice(notice, 'Đang quét QR sinh viên.', 'success');
  } catch (error) {
    setNotice(notice, error.message, 'error');
  }
}

function stopGateQrTimer() {
  if (state.gateQrTimer) {
    clearInterval(state.gateQrTimer);
    state.gateQrTimer = null;
  }
}

function syncGateQrImage() {
  const image = document.querySelector('#gateQrImg');
  const caption = document.querySelector('#gateQrCaption');
  const selected = getSelectedEvent();

  if (!image || !caption) {
    return;
  }

  if (!selected) {
    image.removeAttribute('src');
    caption.textContent = 'Chọn sự kiện để hiển thị mã QR cổng vào.';
    return;
  }

  image.src = `/api/events/${selected.id}/qr.png?mode=gate&t=${Date.now()}`;
  caption.textContent = `Mã QR cổng vào cho ${selected.code} sẽ tự đổi sau 30 giây.`;
}

function ensureGateQrTimer() {
  stopGateQrTimer();
  if (!state.user || !state.selectedEventId) {
    return;
  }
  state.gateQrTimer = setInterval(syncGateQrImage, 25000);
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
      state.attendance = [];
      state.selectedEventId = '';
      render();
    });
  }

  const eventSelect = document.querySelector('#eventSelect');
  if (eventSelect) {
    eventSelect.addEventListener('change', async (event) => {
      state.selectedEventId = event.currentTarget.value;
      await loadAttendance();
      renderAttendance();
      const selected = getSelectedEvent();
      const exportBtn = document.querySelector('#exportBtn');
      if (exportBtn) {
        exportBtn.href = state.selectedEventId ? `/api/organizer/events/${state.selectedEventId}/attendance.xlsx` : '#';
      }
      setNotice(document.querySelector('#eventNotice'), selected ? `Đã chọn sự kiện ${selected.code}.` : '', 'success');
      syncGateQrImage();
      ensureGateQrTimer();
    });
  }

  const reloadBtn = document.querySelector('#reloadBtn');
  if (reloadBtn) {
    reloadBtn.addEventListener('click', refresh);
  }

  const exportBtn = document.querySelector('#exportBtn');
  if (exportBtn) {
    exportBtn.href = state.selectedEventId ? `/api/organizer/events/${state.selectedEventId}/attendance.xlsx` : '#';
  }

  const startScanBtn = document.querySelector('#startScanBtn');
  if (startScanBtn) {
    startScanBtn.addEventListener('click', () => startScanner());
  }

  const stopScanBtn = document.querySelector('#stopScanBtn');
  if (stopScanBtn) {
    stopScanBtn.addEventListener('click', () => stopScanner());
  }

  const checkInBtn = document.querySelector('#checkInBtn');
  if (checkInBtn) {
    checkInBtn.addEventListener('click', () => {
      const token = document.querySelector('#manualToken').value.trim();
      if (token) submitCheckIn(token);
    });
  }
}

function render() {
  app.innerHTML = state.user ? dashboardMarkup() : loginMarkup();
  wire();
  if (state.user) {
    syncGateQrImage();
    ensureGateQrTimer();
  } else {
    stopGateQrTimer();
  }
}

async function refresh() {
  await loadEvents();
  if (state.selectedEventId && !state.events.some((item) => item.id === state.selectedEventId)) {
    state.selectedEventId = state.events[0]?.id || '';
  }
  if (state.selectedEventId) {
    await loadAttendance();
  } else {
    state.attendance = [];
  }
  render();
  renderAttendance();
  syncGateQrImage();
}

async function boot() {
  try {
    const { user } = await api('/api/auth/me');
    state.user = user;
    if (user) {
      await refresh();
    } else {
      render();
    }
  } catch (error) {
    app.innerHTML = `<section class="card card-pad"><h2>Lỗi kết nối</h2><p>${escapeHtml(error.message)}</p></section>`;
  }
}

boot();
