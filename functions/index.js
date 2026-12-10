const { initializeApp } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { getMessaging } = require('firebase-admin/messaging');
const { onCall, onRequest, HttpsError } = require('firebase-functions/v2/https');
const { onDocumentCreated } = require('firebase-functions/v2/firestore');
const { defineSecret, defineString } = require('firebase-functions/params');
const Stripe = require('stripe');

initializeApp();
const db = getFirestore();
const stripeSecret = defineSecret('STRIPE_SECRET_KEY');
const stripeWebhookSecret = defineSecret('STRIPE_WEBHOOK_SECRET');
const siteUrl = defineString('HOSPEDA_SITE_URL');
const stripeClient = () => new Stripe(stripeSecret.value());
const hotelRef = id => db.collection('hotels').doc(id);
const billingRef = id => hotelRef(id).collection('billing').doc('current');

exports.createHotelCheckout = onCall({ region: 'us-central1', secrets: [stripeSecret] }, async request => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Inicia sesión para contratar un plan.');
  const { hotelId, planId } = request.data || {};
  if (typeof hotelId !== 'string' || typeof planId !== 'string') throw new HttpsError('invalid-argument', 'Hotel o plan no válido.');
  const uid = request.auth.uid;
  const [userSnap, hotelSnap, planSnap, billingSnap] = await Promise.all([
    db.collection('users').doc(uid).get(), hotelRef(hotelId).get(), db.collection('subscriptionPlans').doc(planId).get(), billingRef(hotelId).get()
  ]);
  if (!userSnap.exists || userSnap.data().role !== 'hotel' || userSnap.data().active === false || !hotelSnap.exists || hotelSnap.data().ownerUid !== uid) throw new HttpsError('permission-denied', 'No tienes acceso de dueño a este hotel.');
  if (!planSnap.exists || planSnap.data().active !== true || !planSnap.data().stripePriceId) throw new HttpsError('not-found', 'El plan ya no está disponible.');
  const billing = billingSnap.exists ? billingSnap.data() : {};
  if (['active', 'trialing'].includes(billing.status)) throw new HttpsError('failed-precondition', 'Este hotel ya tiene una suscripción activa. Usa Administrar cobro para cambiarla.');
  if (billing.stripeSubscriptionId && billing.status !== 'canceled') throw new HttpsError('failed-precondition', 'Este hotel ya tiene una suscripción en curso. Usa Administrar cobro para actualizar el método de pago.');

  const stripe = stripeClient(), plan = planSnap.data();
  const price = await stripe.prices.retrieve(plan.stripePriceId);
  if (!price.active || price.currency !== 'mxn' || price.unit_amount !== Math.round(Number(plan.amount) * 100) || price.recurring?.interval !== 'month') throw new HttpsError('failed-precondition', 'El precio de Stripe debe ser mensual, activo y coincidir con el importe del plan en MXN.');
  let customerId = billing.stripeCustomerId;
  if (customerId) {
    await stripe.customers.update(customerId, { metadata: { hospedaUid: uid, hospedaHotelId: hotelId } });
  } else {
    const customer = await stripe.customers.create({ email: request.auth.token.email, name: hotelSnap.data().name, metadata: { hospedaUid: uid, hospedaHotelId: hotelId } });
    customerId = customer.id;
    await billingRef(hotelId).set({ stripeCustomerId: customerId }, { merge: true });
  }
  const origin = siteUrl.value().replace(/\/+$/, '');
  const session = await stripe.checkout.sessions.create({
    mode: 'subscription', customer: customerId,
    line_items: [{ price: plan.stripePriceId, quantity: 1 }],
    client_reference_id: uid,
    metadata: { hospedaUid: uid, hospedaHotelId: hotelId, planId },
    subscription_data: { metadata: { hospedaUid: uid, hospedaHotelId: hotelId, planId } },
    success_url: `${origin}/?billing=success#suscripcion`,
    cancel_url: `${origin}/?billing=cancelled#suscripcion`
  });
  await billingRef(hotelId).set({ status: 'pending_checkout', planId, checkoutSessionId: session.id, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return { url: session.url };
});

exports.createHotelBillingPortal = onCall({ region: 'us-central1', secrets: [stripeSecret] }, async request => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Inicia sesión para administrar la suscripción.');
  const hotelId = request.data?.hotelId;
  const [userSnap, hotelSnap, billingSnap] = await Promise.all([
    db.collection('users').doc(request.auth.uid).get(), hotelRef(hotelId || '_').get(), hotelId ? billingRef(hotelId).get() : Promise.resolve(null)
  ]);
  if (!userSnap.exists || userSnap.data().role !== 'hotel' || !hotelSnap.exists || hotelSnap.data().ownerUid !== request.auth.uid) throw new HttpsError('permission-denied', 'No tienes acceso de dueño a este hotel.');
  const customerId = billingSnap?.exists ? billingSnap.data().stripeCustomerId : null;
  if (!customerId) throw new HttpsError('failed-precondition', 'Este hotel aún no tiene un cliente de Stripe.');
  const origin = siteUrl.value().replace(/\/+$/, '');
  const portal = await stripeClient().billingPortal.sessions.create({ customer: customerId, return_url: `${origin}/#suscripcion` });
  return { url: portal.url };
});

async function createNotification(uid, eventId, title, body, hotelId, url = '/#suscripcion') {
  if (!uid || !eventId) return;
  const ref = db.collection('users').doc(uid).collection('notifications').doc(eventId.replace(/[^a-zA-Z0-9_-]/g, '_'));
  try { await ref.create({ type: 'membership', title, body, hotelId: hotelId || null, read: false, createdAt: FieldValue.serverTimestamp(), url }); } catch (error) { if (error.code !== 6 && error.code !== 'already-exists') throw error; }
}

exports.sendBillingPush = onDocumentCreated({ document: 'users/{uid}/notifications/{notificationId}', region: 'us-central1' }, async event => {
  const notification = event.data?.data(); if (!notification) return;
  const devices = await db.collection('users').doc(event.params.uid).collection('devices').get();
  const rows = devices.docs.filter(doc => doc.data().token).slice(0, 500);
  if (!rows.length) return;
  const notificationUrl = notification.url || '/#inicio';
  const result = await getMessaging().sendEachForMulticast({
    tokens: rows.map(doc => doc.data().token),
    notification: { title: notification.title || 'Hospeda', body: notification.body || 'Tienes una notificación nueva.' },
    data: { url: notificationUrl },
    webpush: { fcmOptions: { link: `${siteUrl.value().replace(/\/+$/, '')}${notificationUrl}` } }
  });
  const stale = [];
  result.responses.forEach((response, index) => { if (!response.success && ['messaging/registration-token-not-registered', 'messaging/invalid-registration-token'].includes(response.error?.code)) stale.push(rows[index].ref.delete()); });
  await Promise.all(stale);
});

exports.notifyAdminsOfPaymentRequest = onDocumentCreated({ document: 'hotels/{hotelId}/paymentRequests/{requestId}', region: 'us-central1' }, async event => {
  const payment = event.data?.data();
  if (!payment) return;
  const admins = await db.collection('platformAdmins').get();
  await Promise.all(admins.docs.map(admin => db.collection('users').doc(admin.id).collection('notifications').doc(`manual_payment_${event.params.hotelId}_${event.params.requestId}`).set({
    type: 'payment', title: 'Nueva solicitud de membresía', body: `${payment.hotelName || 'Un hotel'} solicita el plan ${payment.planName || ''} por $${Number(payment.amount || 0).toLocaleString('es-MX')} MXN. Verifica el comprobante por WhatsApp.`, hotelId: event.params.hotelId, read: false, createdAt: FieldValue.serverTimestamp(), url: '/#pagos'
  })));
});

exports.stripeWebhook = onRequest({ region: 'us-central1', secrets: [stripeSecret, stripeWebhookSecret] }, async (request, response) => {
  let event;
  try { event = stripeClient().webhooks.constructEvent(request.rawBody, request.headers['stripe-signature'], stripeWebhookSecret.value()); }
  catch (error) { response.status(400).send(`Webhook inválido: ${error.message}`); return; }
  try {
    const object = event.data.object;
    if (event.type.startsWith('customer.subscription.')) {
      const metadata = object.metadata || {}, hotelId = metadata.hospedaHotelId, uid = metadata.hospedaUid;
      if (hotelId && uid) {
        const status = event.type === 'customer.subscription.deleted' ? 'canceled' : object.status;
        const periodEnd = object.current_period_end || object.items?.data?.[0]?.current_period_end || null;
        await billingRef(hotelId).set({
          status, planId: metadata.planId || null, stripeCustomerId: typeof object.customer === 'string' ? object.customer : object.customer?.id,
          stripeSubscriptionId: object.id, currentPeriodEnd: periodEnd, cancelAtPeriodEnd: !!object.cancel_at_period_end,
          updatedAt: FieldValue.serverTimestamp(), lastStripeEventId: event.id
        }, { merge: true });
        if (event.type === 'customer.subscription.deleted') await createNotification(uid, event.id, 'Suscripción cancelada', 'La suscripción de este hotel terminó. Puedes contratar un plan desde Hospeda.', hotelId);
        else if (status === 'past_due' || status === 'unpaid') await createNotification(uid, event.id, 'Problema con el cobro', 'Stripe no pudo confirmar el pago de Hospeda. Revisa tu método de pago.', hotelId);
        else if (status === 'active') await createNotification(uid, event.id, 'Suscripción activa', 'El plan de este hotel ya está activo en Hospeda.', hotelId);
      }
    }
    if (event.type === 'invoice.payment_succeeded' || event.type === 'invoice.payment_failed') {
      const subscriptionId = object.subscription || object.parent?.subscription_details?.subscription;
      if (subscriptionId) {
        const subscription = await stripeClient().subscriptions.retrieve(typeof subscriptionId === 'string' ? subscriptionId : subscriptionId.id);
        const uid = subscription.metadata?.hospedaUid;
        if (uid) await createNotification(uid, event.id, event.type === 'invoice.payment_succeeded' ? 'Pago recibido' : 'Pago rechazado', event.type === 'invoice.payment_succeeded' ? 'Stripe confirmó el pago de tu suscripción a Hospeda.' : 'No se pudo procesar el pago de tu suscripción. Actualiza tu método de pago.', subscription.metadata?.hospedaHotelId);
      }
    }
    response.status(200).json({ received: true });
  } catch (error) { console.error('stripeWebhook', error); response.status(500).send('No se pudo procesar el evento.'); }
});
