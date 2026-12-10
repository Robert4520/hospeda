const paymentSafe = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const paymentMoney = value => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN', maximumFractionDigits: 0 }).format(Number(value) || 0);
const paymentStatus = { pending: 'Pendiente de comprobante', approved: 'Aprobado · membresía activa', rejected: 'Rechazado' };

async function loadManualPayments() {
  const user = window.hospedaUser;
  if (!user) return;
  const api = await window.hospedaFirebaseReady;
  if (user.role === 'admin') {
    const form = document.getElementById('manualPaymentSettingsForm');
    if (!form) return;
    const settings = await api.getManualPaymentSettings();
    form.elements.whatsapp.value = settings.whatsapp || '';
    form.elements.instructions.value = settings.instructions || '';
    await renderAdminPaymentRequests(api);
  } else if (user.role === 'hotel') {
    const [settings, requests] = await Promise.all([api.getManualPaymentSettings(), api.listManualPaymentRequests(user.hotelId)]);
    document.getElementById('manualPaymentInstructions').textContent = settings.instructions || 'El administrador aún no agregó instrucciones de pago.';
    document.getElementById('manualHotelPaymentList').innerHTML = requests.length ? requests.slice(0, 5).map(request => `<div class="billing-notification"><b>${paymentSafe(request.planName)} · ${paymentMoney(request.amount)}</b><span>${paymentStatus[request.status] || 'Solicitud registrada'}${request.periodEndsAt ? ` · Vigente hasta ${request.periodEndsAt.toDate().toLocaleDateString('es-MX')}` : ''}</span><small>Folio ${paymentSafe(request.id)}</small></div>`).join('') : '<p class="empty-notifications">Aquí aparecerá el estado de tus solicitudes.</p>';
  }
}

async function renderAdminPaymentRequests(api) {
  const container = document.getElementById('manualPaymentRequestList');
  if (!container) return;
  try {
    const rows = await api.listManualPaymentRequests();
    container.innerHTML = rows.length ? rows.map(row => `<article class="billing-notification"><b>${paymentSafe(row.hotelName)} · ${paymentSafe(row.planName)} · ${paymentMoney(row.amount)}</b><span>${paymentStatus[row.status] || paymentSafe(row.status)} · ${paymentSafe(row.email || 'Sin correo')}</span><small>Folio ${paymentSafe(row.id)} · ${row.createdAt?.toDate ? row.createdAt.toDate().toLocaleString('es-MX') : 'Fecha reciente'}</small>${row.reviewNote ? `<small>${paymentSafe(row.reviewNote)}</small>` : ''}${row.status === 'pending' ? `<div class="manual-payment-actions"><button class="button button-primary" data-review-payment="approved" data-hotel="${paymentSafe(row.hotelId)}" data-request="${paymentSafe(row.id)}">Aprobar pago</button><button class="button button-quiet" data-review-payment="rejected" data-hotel="${paymentSafe(row.hotelId)}" data-request="${paymentSafe(row.id)}">Rechazar</button></div>` : ''}</article>`).join('') : '<p class="empty-notifications">No hay solicitudes de membresía.</p>';
  } catch (error) { container.innerHTML = `<p class="form-feedback">${paymentSafe(error.message || 'No se pudieron cargar los pagos.')}</p>`; }
}

document.getElementById('manualPaymentSettingsForm')?.addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget, feedback = document.getElementById('manualPaymentSettingsFeedback');
  try {
    const api = await window.hospedaFirebaseReady;
    await api.saveManualPaymentSettings({ whatsapp: form.elements.whatsapp.value, instructions: form.elements.instructions.value });
    feedback.textContent = 'Datos de pago guardados. Ya aparecen en la sección de suscripción de los hoteles.';
    await loadManualPayments();
  } catch (error) { feedback.textContent = error.message || 'No se pudieron guardar los datos.'; }
});

document.getElementById('manualPaymentRequestList')?.addEventListener('click', async event => {
  const button = event.target.closest('[data-review-payment]');
  if (!button) return;
  let note = '';
  if (button.dataset.reviewPayment === 'rejected') {
    note = prompt('Motivo del rechazo (opcional):') || '';
    if (!confirm('¿Confirmas que el pago no se recibió o no coincide?')) return;
  } else if (!confirm('Confirma que verificaste el depósito y deseas activar 30 días de membresía.')) return;
  button.disabled = true;
  try {
    const api = await window.hospedaFirebaseReady;
    await api.reviewManualPaymentRequest(button.dataset.hotel, button.dataset.request, button.dataset.reviewPayment, note);
    await renderAdminPaymentRequests(api);
  } catch (error) { alert(error.message || 'No se pudo actualizar la solicitud.'); button.disabled = false; }
});

document.getElementById('refreshManualPayments')?.addEventListener('click', loadManualPayments);
window.addEventListener('hospeda:login', loadManualPayments);
window.addEventListener('hospeda:hotel-switched', loadManualPayments);
window.addEventListener('hospeda:payment-request-created', loadManualPayments);
window.addEventListener('hashchange', () => { if (['#pagos', '#suscripcion'].includes(location.hash)) loadManualPayments(); });
window.hospedaFirebaseReady?.then(() => { if (window.hospedaUser) loadManualPayments(); }).catch(() => {});
