const byId = id => document.getElementById(id);
let billingPlans = [], activeBilling = null, stopNotifications = null, billingHotelId = null;
const money = amount => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN', maximumFractionDigits: 0 }).format(Number(amount) || 0);
const safe = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function billingHotel() { return window.hospedaUser?.role === 'hotel' ? window.hospedaUser.hotelId : null; }
async function billingApi() { return window.hospedaFirebaseReady; }
function displayBilling(billing) {
  activeBilling = billing;
  const plan = billingPlans.find(item => item.id === billing?.planId);
  const statusNames = { active: 'Suscripción activa', trialing: 'Periodo de prueba', past_due: 'Pago pendiente', unpaid: 'Pago vencido', canceled: 'Suscripción cancelada', incomplete: 'Pago en proceso', pending_checkout: 'Checkout pendiente' };
  byId('billingStatusTitle').textContent = billing ? (statusNames[billing.status] || 'Sin suscripción activa') : 'Este hotel aún no tiene un plan';
  byId('billingStatusDetail').textContent = billing ? `${plan?.name || 'Plan'}${billing.currentPeriodEnd ? ` · Próxima renovación: ${new Date(billing.currentPeriodEnd * 1000).toLocaleDateString('es-MX')}` : ''}${billing.cancelAtPeriodEnd ? ' · Se cancelará al terminar el periodo' : ''}` : 'Selecciona un plan mensual para habilitar la suscripción.';
  byId('billingPortalButton').hidden = !billing?.stripeCustomerId;
  const available = billingPlans.filter(item => item.active);
  byId('availablePlans').innerHTML = available.length ? available.map(plan => { const current = billing?.planId === plan.id && ['active', 'trialing'].includes(billing?.status); return `<article class="panel subscription-plan-card"><div class="eyebrow">HOSPEDA</div><h2>${safe(plan.name)}</h2><div class="plan-price">${money(plan.amount)}<small> / mes</small></div><p>${safe(plan.description || '')}</p><ul>${(plan.features || []).map(feature => `<li>${safe(feature)}</li>`).join('')}</ul><button class="button ${current ? 'button-quiet' : 'button-primary'}" data-manual-plan="${safe(plan.id)}" ${current ? 'disabled' : ''}>${current ? 'Membresía activa' : 'Solicitar por WhatsApp'}</button></article>`; }).join('') : '<div class="empty-state"><h3>Aún no hay planes publicados</h3><p>El administrador de Hospeda puede configurarlos en “Planes Hospeda”.</p></div>';
}
async function refreshHotelBilling() {
  const user = window.hospedaUser;
  if (user?.role !== 'hotel') return;
  const hotelId = billingHotel(); billingHotelId = hotelId;
  try {
    const api = await billingApi();
    billingPlans = await api.listSubscriptionPlans();
    const stripeBilling = await api.getHotelBilling(hotelId);
    const approvedPayments = (await api.listManualPaymentRequests(hotelId)).filter(row => row.status === 'approved' && row.periodEndsAt?.toDate && row.periodEndsAt.toDate().getTime() > Date.now()).sort((a, b) => b.periodEndsAt.toMillis() - a.periodEndsAt.toMillis());
    const manualBilling = approvedPayments[0] ? { status: 'active', planId: approvedPayments[0].planId, currentPeriodEnd: Math.floor(approvedPayments[0].periodEndsAt.toDate().getTime() / 1000), manualPayment: true } : null;
    displayBilling(['active', 'trialing'].includes(stripeBilling?.status) ? stripeBilling : (manualBilling || stripeBilling));
    window.hospedaBillingStop?.();
    window.hospedaBillingStop = api.listenHotelBilling(hotelId, displayBilling);
    if (stopNotifications) stopNotifications();
    stopNotifications = api.listenBillingNotifications(user.id, rows => {
      byId('billingNotificationList').innerHTML = rows.length ? rows.map(row => `<button type="button" class="billing-notification${row.read ? '' : ' unread'}" data-read-notification="${safe(row.id)}" data-notification-path="${safe(row.ref.path)}"><b>${safe(row.title || 'Aviso de Hospeda')}</b><span>${safe(row.body || '')}</span><small>${row.createdAt?.toDate ? row.createdAt.toDate().toLocaleString('es-MX') : 'Reciente'}</small></button>`).join('') : '<p class="empty-notifications">Aquí aparecerán tus avisos de pago y renovación.</p>';
    });
    const state = await navigator.serviceWorker?.ready;
    const permission = window.Notification ? Notification.permission : 'unsupported';
    byId('notificationPermission').textContent = permission === 'granted' ? 'Notificaciones activadas en este dispositivo.' : permission === 'denied' ? 'El navegador bloqueó las notificaciones. Actívalas desde sus permisos del sitio.' : permission === 'unsupported' ? 'Este navegador no admite notificaciones push.' : 'Aún no has activado los avisos.';
  } catch (error) { byId('billingStatusTitle').textContent = 'No se pudo cargar la suscripción'; byId('billingStatusDetail').textContent = error.message || 'Revisa la conexión.'; }
}
async function refreshAdminPlans() {
  if (window.hospedaUser?.role !== 'admin') return;
  try {
    const api = await billingApi(); billingPlans = await api.listSubscriptionPlans();
    byId('subscriptionPlanAdminList').innerHTML = billingPlans.length ? billingPlans.map(plan => `<article class="panel subscription-plan-card"><div class="eyebrow">${plan.active ? 'PUBLICADO' : 'ARCHIVADO'}</div><h2>${safe(plan.name)}</h2><div class="plan-price">${money(plan.amount)}<small> / mes</small></div><p>${safe(plan.description || '')}</p><small class="stripe-price-id">${safe(plan.stripePriceId || 'Sin Stripe Price ID')}</small><button type="button" class="button button-quiet" data-edit-plan="${safe(plan.id)}">Editar</button></article>`).join('') : '<div class="empty-state"><h3>Configura el primer plan</h3><p>Se requiere crear el precio recurrente en Stripe y copiar su Price ID aquí.</p></div>';
  } catch (error) { byId('subscriptionPlanAdminList').innerHTML = `<p class="form-feedback">${safe(error.message)}</p>`; }
}
byId('subscriptionPlanForm').addEventListener('submit', async event => {
  event.preventDefault(); if (window.hospedaUser?.role !== 'admin') return;
  const form = event.currentTarget, data = new FormData(form), id = data.get('id') || `${String(data.get('name')).toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${crypto.randomUUID().slice(0, 6)}`;
  const plan = { id, name: String(data.get('name')).trim(), amount: Number(data.get('amount')), currency: 'mxn', stripePriceId: String(data.get('stripePriceId')).trim(), description: String(data.get('description') || '').trim(), features: String(data.get('features') || '').split('\n').map(x => x.trim()).filter(Boolean).slice(0, 12), active: data.get('active') === 'on' };
  try { await (await billingApi()).saveSubscriptionPlan(plan); form.reset(); form.elements.id.value = ''; form.elements.active.checked = true; await refreshAdminPlans(); if (window.showToast) window.showToast('Plan guardado.'); }
  catch (error) { alert(`No se guardó el plan: ${error.message}`); }
});
byId('subscriptionPlanAdminList').addEventListener('click', event => {
  const button = event.target.closest('[data-edit-plan]'); if (!button) return;
  const plan = billingPlans.find(item => item.id === button.dataset.editPlan); if (!plan) return;
  const form = byId('subscriptionPlanForm'); form.elements.id.value = plan.id; form.elements.name.value = plan.name; form.elements.amount.value = plan.amount; form.elements.stripePriceId.value = plan.stripePriceId || ''; form.elements.description.value = plan.description || ''; form.elements.features.value = (plan.features || []).join('\n'); form.elements.active.checked = !!plan.active; form.scrollIntoView({ behavior: 'smooth', block: 'center' });
});
byId('resetPlanForm').addEventListener('click', () => { setTimeout(() => { byId('subscriptionPlanForm').elements.id.value = ''; byId('subscriptionPlanForm').elements.active.checked = true; }, 0); });
byId('choosePlanButton').addEventListener('click', () => byId('availablePlans').scrollIntoView({ behavior: 'smooth', block: 'center' }));
byId('availablePlans').addEventListener('click', async event => {
  const button = event.target.closest('[data-manual-plan]'); if (!button || !billingHotelId) return;
  button.disabled = true; button.textContent = 'Preparando WhatsApp…';
  try {
    const request = await (await billingApi()).createManualPaymentRequest(billingHotelId, button.dataset.manualPlan);
    window.dispatchEvent(new Event('hospeda:payment-request-created'));
    const text = `Hola, quiero pagar la membresía de Hospeda.\nHotel: ${request.hotelName}\nPlan: ${request.planName}\nMonto: ${money(request.amount)} MXN\nFolio: ${request.id}\nEnviaré aquí la captura del comprobante.`;
    location.href = `https://wa.me/${request.whatsapp}?text=${encodeURIComponent(text)}`;
  } catch (error) { alert(`No se pudo crear la solicitud: ${error.message || error}`); button.disabled = false; button.textContent = 'Solicitar por WhatsApp'; }
});
byId('billingPortalButton').addEventListener('click', async event => {
  const button = event.currentTarget; button.disabled = true;
  try { location.assign(await (await billingApi()).openHotelBillingPortal(billingHotelId)); }
  catch (error) { alert(`No se pudo abrir la administración de cobros: ${error.message || error}`); button.disabled = false; }
});
byId('enableBillingNotifications').addEventListener('click', async event => {
  const button = event.currentTarget, user = window.hospedaUser;
  if (user?.role !== 'hotel') return;
  if (!window.Notification || !('serviceWorker' in navigator)) { alert('Este navegador no admite notificaciones push.'); return; }
  if (!window.HOSPEDA_FIREBASE_CONFIG.messagingVapidKey) { alert('Falta configurar la clave pública VAPID de Firebase Console → Configuración del proyecto → Cloud Messaging.'); return; }
  button.disabled = true;
  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') throw new Error('No se concedió permiso para notificaciones.');
    const api = await billingApi(), sdk = await api.messagingSdk();
    if (!await sdk.isSupported()) throw new Error('Este navegador no admite Firebase Cloud Messaging.');
    const serviceWorkerRegistration = await navigator.serviceWorker.ready, messaging = sdk.getMessaging(api.auth.app);
    const token = await sdk.getToken(messaging, { vapidKey: window.HOSPEDA_FIREBASE_CONFIG.messagingVapidKey, serviceWorkerRegistration });
    if (!token) throw new Error('Firebase no generó el token del dispositivo.');
    let installationId = localStorage.getItem('hospeda-fcm-installation'); if (!installationId) { installationId = crypto.randomUUID(); localStorage.setItem('hospeda-fcm-installation', installationId); }
    await api.registerFcmDevice(user.id, installationId, token);
    await window.hospedaStartForegroundNotifications?.(api);
    byId('notificationPermission').textContent = 'Notificaciones activadas en este dispositivo.';
  } catch (error) { alert(error.message || String(error)); }
  finally { button.disabled = false; }
});
byId('billingNotificationList').addEventListener('click', async event => {
  const button = event.target.closest('[data-read-notification]'); if (!button) return;
  try { const api = await billingApi(); await api.markBillingNotificationRead(window.hospedaUser.id, button.dataset.readNotification); } catch {}
});
window.addEventListener('hospeda:login', () => window.hospedaUser?.role === 'hotel' ? refreshHotelBilling() : refreshAdminPlans());
window.addEventListener('hospeda:hotel-switched', refreshHotelBilling);
window.addEventListener('hashchange', () => { if (location.hash === '#suscripcion') refreshHotelBilling(); if (location.hash === '#planes') refreshAdminPlans(); });
window.hospedaFirebaseReady?.then(() => { if (window.hospedaUser?.role === 'hotel') refreshHotelBilling(); else if (window.hospedaUser?.role === 'admin') refreshAdminPlans(); }).catch(() => {});
