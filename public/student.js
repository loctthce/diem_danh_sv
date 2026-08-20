import { api, escapeHtml, formatDate, setNotice } from './shared.js';

const app = document.querySelector('#app');
const state = {
  event: null,
  token: null,
  qrDataUrl: null,
  refreshTimer: null,
  countdownTimer: null,
  secondsLeft: 30,
  scanner: null,
};

function pageMarkup() {
  return `
    <section class="hero">
      <div class="card hero-copy">
        <div class="brand"><span class="brand-dot"></span> Sinh viên</div>
        <h1>Quét QR cổng vào, nhập MSSV và tạo QR cá nhân 30 giây.</h1>
        <p>Chỉ cần quét mã QR được chiếu ở cửa, nhập MSSV và hệ thống sẽ tạo QR cá nhân để ban tổ chức quét lại khi điểm danh.</p>
      </div>
      <aside class="card card-pad">
        <h2>Quét mã QR cổng vào</h2>
        <div id="scannerBox" class="canvas-shell"></div>
        <p class="notice" id="scanNotice"></p>
        <div class="actions">
          <button type="button" class="secondary" id="startScanBtn">Bắt đầu quét</button>
          <button type="button" class="ghost" id="stopScanBtn">Dừng quét</button>
        </div>
        <hr />
        <label class="muted">Hoặc nhập mã QR / mã sự kiện</label>
        <div class="toolbar" style="margin-top:10px">
          <input id="manualCode" placeholder="Quét QR hoặc nhập EVT-..." />
          <button type="button" id="resolveBtn">Xác nhận</button>
        </div>
      </aside>
    </section>

    <section class="section split">
      <div class="card card-pad">
        <h2>Thông tin sự kiện</h2>
        <div id="eventInfo" class="list-card">Chưa chọn sự kiện.</div>
      </div>
      <div class="card card-pad">
        <h2>Tạo QR cá nhân</h2>
        <form id="studentForm" class="login-grid">
          <input name="studentId" placeholder="Mã số sinh viên" />
          <button type="submit">Tạo mã QR</button>
        </form>
        <p class="notice" id="studentNotice"></p>
        <div class="qr-frame" style="margin-top:14px">
          <div class="qr-box"><img id="studentQrImg" alt="QR sinh viên" /></div>
          <div class="row">
            <span id="countdown" class="badge">30s</span>
            <span class="muted" id="tokenHint">QR sẽ tự đổi sau 30 giây.</span>
          </div>
        </div>
      </div>
    </section>
  `;
}

function renderEventInfo() {
  const element = document.querySelector('#eventInfo');
  if (!state.event) {
    element.textContent = 'Chưa chọn sự kiện.';
    return;
  }
  const locationText =
    state.event.locationLatitude != null && state.event.locationLongitude != null && state.event.locationRadiusMeters != null
      ? `Khu vực: ${state.event.locationRadiusMeters}m quanh (${Number(state.event.locationLatitude).toFixed(4)}, ${Number(state.event.locationLongitude).toFixed(4)})`
      : 'Khu vực: Chưa cấu hình';
  element.innerHTML = `
    <div class="list">
      <div class="list-item"><strong>${escapeHtml(state.event.name)}</strong><div class="muted">Mã: ${escapeHtml(state.event.code)}</div></div>
      <div class="list-item"><strong>${formatDate(state.event.eventDate)}</strong><div class="muted">Trạng thái: ${state.event.isActive ? 'Đang mở điểm danh' : 'Chưa kích hoạt'}</div></div>
      <div class="list-item"><strong>Vị trí xác nhận</strong><div class="muted">${escapeHtml(locationText)}</div></div>
    </div>
  `;
}

function clearTimers() {
  if (state.refreshTimer) clearInterval(state.refreshTimer);
  if (state.countdownTimer) clearInterval(state.countdownTimer);
  state.refreshTimer = null;
  state.countdownTimer = null;
}

async function startCameraScanner() {
  const notice = document.querySelector('#scanNotice');
  if (!window.Html5QrcodeScanner) {
    setNotice(notice, 'Trình duyệt không hỗ trợ quét camera. Hãy nhập mã sự kiện thủ công.', 'warn');
    return;
  }
  try {
    if (state.scanner) {
      await state.scanner.clear();
      state.scanner = null;
    }
    state.scanner = new Html5QrcodeScanner('scannerBox', { fps: 10, qrbox: { width: 220, height: 220 } }, false);
    state.scanner.render(async (decodedText) => {
      await resolveEvent(decodedText);
    });
    setNotice(notice, 'Đang mở camera quét QR sự kiện.', 'success');
  } catch (error) {
    setNotice(notice, error.message, 'error');
  }
}

async function stopCameraScanner() {
  const notice = document.querySelector('#scanNotice');
  try {
    if (state.scanner) {
      await state.scanner.clear();
      state.scanner = null;
      setNotice(notice, 'Đã dừng quét camera.', 'success');
    }
  } catch (error) {
    setNotice(notice, error.message, 'error');
  }
}

function getCurrentPosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('Trinh duyet khong ho tro vi tri hien tai.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        resolve({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
        });
      },
      (error) => {
        if (error.code === 1) {
          reject(new Error('Can cap quyen vi tri de xac nhan diem danh.'));
          return;
        }
        reject(new Error('Khong the lay vi tri hien tai.'));
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  });
}

async function resolveEvent(code) {
  const notice = document.querySelector('#scanNotice');
  try {
    const location = await getCurrentPosition();
    const response = await api('/api/student/resolve-event', {
      method: 'POST',
      body: {
        code,
        latitude: location.latitude,
        longitude: location.longitude,
      },
    });
    state.event = response.event;
    renderEventInfo();
    setNotice(notice, `Đã nhận sự kiện ${response.event.code}.`, 'success');
  } catch (error) {
    setNotice(notice, error.message, 'error');
  }
}

async function refreshStudentQr(studentId) {
  if (!state.event || !studentId) return;
  const response = await api('/api/student/tokens', {
    method: 'POST',
    body: { eventCode: state.event.code, studentId },
  });
  state.token = response.token;
  state.qrDataUrl = response.qrDataUrl;
  state.secondsLeft = 30;
  document.querySelector('#studentQrImg').src = state.qrDataUrl;
  document.querySelector('#tokenHint').textContent = `Mã hiện tại sẽ hết hạn lúc ${new Date(response.expiresAt).toLocaleTimeString('vi-VN')}.`;
}

function startTokenCycle(studentId) {
  clearTimers();
  refreshStudentQr(studentId).catch((error) => {
    setNotice(document.querySelector('#studentNotice'), error.message, 'error');
  });
  state.refreshTimer = setInterval(() => refreshStudentQr(studentId).catch(() => {}), 25000);
  state.countdownTimer = setInterval(() => {
    state.secondsLeft -= 1;
    if (state.secondsLeft <= 0) state.secondsLeft = 30;
    document.querySelector('#countdown').textContent = `${state.secondsLeft}s`;
  }, 1000);
}

function wire() {
  document.querySelector('#resolveBtn').addEventListener('click', () => {
    const manualCode = document.querySelector('#manualCode').value.trim();
    if (manualCode) resolveEvent(manualCode);
  });

  document.querySelector('#startScanBtn').addEventListener('click', () => startCameraScanner());
  document.querySelector('#stopScanBtn').addEventListener('click', () => stopCameraScanner());

  document.querySelector('#studentForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const notice = document.querySelector('#studentNotice');
    if (!state.event) {
      setNotice(notice, 'Vui lòng quét hoặc nhập mã sự kiện trước.', 'warn');
      return;
    }
    try {
      const form = event.currentTarget;
      startTokenCycle(form.studentId.value.trim());
      setNotice(notice, 'Đã tạo QR sinh viên và đang tự động làm mới.', 'success');
    } catch (error) {
      setNotice(notice, error.message, 'error');
    }
  });
}

function render() {
  app.innerHTML = pageMarkup();
  renderEventInfo();
  wire();
}

render();
