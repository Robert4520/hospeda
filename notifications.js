let stopNotificationCenter = null, stopPlatformNotificationCenter = null, notificationRows = [], userNotificationRows = [], platformNotificationRows = [], foregroundListenerRegistered = false;
const notificationSafe = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

window.hospedaNotifyCurrentUser = (notice, uid = window.hospedaUser?.id) => {
  if (!uid) return Promise.resolve();
  return window.hospedaFirebaseReady.then(api => api.createUserNotification(uid, notice)).catch(error => console.warn('Hospeda: no se guardó el aviso', error));
};

function renderNotificationCenter(rows) {
  notificationRows = rows;
  const unread = rows.filter(row => !row.read).length, badge = document.getElementById('notificationCount');
  badge.hidden = unread === 0; badge.textContent = unread > 9 ? '9+' : String(unread);
  document.getElementById('notificationSummary').textContent = unread ? `${unread} aviso${unread === 1 ? '' : 's'} sin leer` : 'Todo al día';
  document.getElementById('notificationCenterList').innerHTML = rows.length ? rows.map(row => `<button type="button" class="notification-card${row.read ? '' : ' unread'}" data-open-notification="${notificationSafe(row.id)}" data-platform-notification="${row.platform ? 'true' : 'false'}"><span class="notification-card-icon">${row.type === 'booking' ? '▤' : row.type === 'membership' || row.type === 'payment' ? '◈' : row.type === 'room' || row.type === 'hotel_registered' ? '▦' : '•'}</span><span class="notification-card-copy"><b>${notificationSafe(row.title || 'Aviso de Hospeda')}</b><span>${notificationSafe(row.body || '')}</span><small>${row.createdAt?.toDate ? row.createdAt.toDate().toLocaleString('es-MX') : 'Reciente'}</small></span><span class="notification-unread-dot" aria-hidden="true"></span></button>`).join('') : '<div class="empty-state"><h3>No tienes avisos</h3><p>Los cambios importantes de tu cuenta e inventario aparecerán aquí.</p></div>';
}
function renderMergedNotificationCenter() {
  renderNotificationCenter([...userNotificationRows, ...platformNotificationRows].sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0)));
}

async function registerForegroundNotifications(api) {
  if (foregroundListenerRegistered) return;
  if (!window.Notification || Notification.permission !== 'granted' || !window.HOSPEDA_FIREBASE_CONFIG?.messagingVapidKey || !('serviceWorker' in navigator)) return;
  try {
    const sdk = await api.messagingSdk();
    if (!await sdk.isSupported()) return;
    const messaging = sdk.getMessaging(api.auth.app);
    sdk.onMessage(messaging, payload => {
      const title = payload.notification?.title || 'Hospeda', body = payload.notification?.body || 'Tienes una notificación nueva.';
      if (Notification.permission === 'granted') new Notification(title, { body, icon: './icons/icon-192.png', data: { url: payload.data?.url || '/#inicio' } });
    });
    foregroundListenerRegistered = true;
  } catch (error) { console.info('Hospeda: avisos del navegador no disponibles', error); }
}
window.hospedaStartForegroundNotifications = registerForegroundNotifications;

async function refreshPushNotificationStatus() {
  const line = document.getElementById('pushNotificationStatus'), button = document.getElementById('enablePushNotifications');
  if (!window.Notification || !('serviceWorker' in navigator)) { line.textContent = 'Este navegador no admite avisos push; el centro de avisos sigue disponible.'; button.hidden = true; return; }
  if (!window.HOSPEDA_FIREBASE_CONFIG?.messagingVapidKey) { line.textContent = 'Para avisos del navegador falta la clave Web Push VAPID de Firebase. Los avisos dentro de Hospeda están activos.'; button.hidden = true; return; }
  button.hidden = Notification.permission === 'denied';
  line.textContent = Notification.permission === 'granted' ? 'Este dispositivo puede recibir avisos del navegador.' : Notification.permission === 'denied' ? 'Activa los permisos de notificación desde el navegador.' : 'Activa los avisos para recibirlos fuera de Hospeda.';
}

async function startNotificationCenter() {
  stopNotificationCenter?.(); stopPlatformNotificationCenter?.(); stopNotificationCenter = null; stopPlatformNotificationCenter = null; notificationRows = []; userNotificationRows = []; platformNotificationRows = [];
  const user = window.hospedaUser;
  if (!user) { renderNotificationCenter([]); return; }
  try {
    const api = await window.hospedaFirebaseReady;
    stopNotificationCenter = api.listenBillingNotifications(user.id, rows => { userNotificationRows = rows; renderMergedNotificationCenter(); });
    if (user.role === 'admin') stopPlatformNotificationCenter = api.listenPlatformNotifications(rows => { platformNotificationRows = rows; renderMergedNotificationCenter(); });
    await registerForegroundNotifications(api);
    await refreshPushNotificationStatus();
  } catch (error) { document.getElementById('notificationCenterList').innerHTML = `<p class="form-feedback">No se pudieron cargar las notificaciones: ${notificationSafe(error.message)}</p>`; }
}

document.getElementById('notificationBell').addEventListener('click', () => document.getElementById('notificationsDialog').showModal());
document.getElementById('markAllNotifications').addEventListener('click', async () => {
  const user = window.hospedaUser, unread = notificationRows.filter(row => !row.read);
  if (!user || !unread.length) return;
  try { const api = await window.hospedaFirebaseReady; await Promise.all(unread.map(row => row.platform ? api.markPlatformNotificationRead(row.id) : api.markBillingNotificationRead(user.id, row.id))); }
  catch (error) { if (window.showToast) window.showToast(`No se actualizaron los avisos: ${error.message}`); }
});
document.getElementById('enablePushNotifications').addEventListener('click', async event => {
  const button = event.currentTarget, user = window.hospedaUser;
  if (!user) return;
  button.disabled = true;
  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') throw new Error('No se concedió permiso para notificaciones.');
    const api = await window.hospedaFirebaseReady, sdk = await api.messagingSdk();
    if (!await sdk.isSupported()) throw new Error('Este navegador no admite Firebase Cloud Messaging.');
    const serviceWorkerRegistration = await navigator.serviceWorker.ready, messaging = sdk.getMessaging(api.auth.app);
    const token = await sdk.getToken(messaging, { vapidKey: window.HOSPEDA_FIREBASE_CONFIG.messagingVapidKey, serviceWorkerRegistration });
    if (!token) throw new Error('Firebase no generó el token de este dispositivo.');
    let installationId = localStorage.getItem('hospeda-fcm-installation');
    if (!installationId) { installationId = crypto.randomUUID(); localStorage.setItem('hospeda-fcm-installation', installationId); }
    await api.registerFcmDevice(user.id, installationId, token);
    await registerForegroundNotifications(api);
    document.getElementById('pushNotificationStatus').textContent = 'Avisos del navegador activados en este dispositivo.';
    button.hidden = true;
  } catch (error) { document.getElementById('pushNotificationStatus').textContent = error.message || 'No se pudieron activar los avisos.'; }
  finally { button.disabled = false; }
});
document.getElementById('notificationCenterList').addEventListener('click', async event => {
  const card = event.target.closest('[data-open-notification]'); if (!card) return;
  const row = notificationRows.find(item => item.id === card.dataset.openNotification); if (!row) return;
  if (!row.read) { try { const api = await window.hospedaFirebaseReady; if (row.platform) await api.markPlatformNotificationRead(row.id); else await api.markBillingNotificationRead(window.hospedaUser.id, row.id); } catch {} }
  document.getElementById('notificationsDialog').close();
  const allowed = new Set(['inicio', 'hoteles', 'reservas', 'habitaciones', 'perfil', 'suscripcion', 'pagos']);
  const view = String(row.url || '/#inicio').split('#')[1];
  if (allowed.has(view) && typeof navigate === 'function') navigate(view);
});
window.addEventListener('hospeda:login', startNotificationCenter);
window.addEventListener('hospeda:logout', () => { stopNotificationCenter?.(); stopPlatformNotificationCenter?.(); stopNotificationCenter = null; stopPlatformNotificationCenter = null; notificationRows = []; userNotificationRows = []; platformNotificationRows = []; renderNotificationCenter([]); });
window.hospedaFirebaseReady?.then(() => { if (window.hospedaUser) startNotificationCenter(); }).catch(() => {});
