export async function api(path, options = {}) {
  const { body, headers = {}, ...rest } = options;
  const apiBase = window.__API_BASE__ || '';
  const requestHeaders = { ...headers };
  const request = {
    credentials: 'include',
    ...rest,
    headers: requestHeaders,
  };

  if (body instanceof FormData) {
    request.body = body;
  } else if (body !== undefined) {
    requestHeaders['Content-Type'] = requestHeaders['Content-Type'] || 'application/json';
    request.body = JSON.stringify(body);
  }

  const response = await fetch(`${apiBase}${path}`, request);
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    throw new Error(data?.message || 'Request failed');
  }

  return data;
}

export function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function formatDate(value) {
  if (!value) return '-';
  return new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium' }).format(new Date(value));
}

export function formatDateTime(value) {
  if (!value) return '-';
  return new Intl.DateTimeFormat('vi-VN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value));
}

export async function downloadBlob(url, fileName) {
  const response = await fetch(url, { credentials: 'include' });
  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 5000);
}

export function setNotice(element, message, tone = 'info') {
  element.textContent = message;
  element.dataset.tone = tone;
}

export function makeOption(label, value, selected = false) {
  const option = document.createElement('option');
  option.value = value;
  option.textContent = label;
  option.selected = selected;
  return option;
}
