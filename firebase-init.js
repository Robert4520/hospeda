const FIREBASE_SDK = 'https://www.gstatic.com/firebasejs/13.4.0/';

// Se publica una promesa global para que los scripts clásicos de la app esperen
// a que terminen de cargar los módulos de Firebase.
const adapter = await (async () => {
  const [appSdk, authSdk, dbSdk, functionsSdk] = await Promise.all([
    import(`${FIREBASE_SDK}firebase-app.js`),
    import(`${FIREBASE_SDK}firebase-auth.js`),
    import(`${FIREBASE_SDK}firebase-firestore.js`),
    import(`${FIREBASE_SDK}firebase-functions.js`)
  ]);
  const app = appSdk.initializeApp(window.HOSPEDA_FIREBASE_CONFIG);
  const auth = authSdk.getAuth(app);
  let db;
  try { db = dbSdk.initializeFirestore(app, { localCache: dbSdk.persistentLocalCache({ tabManager: dbSdk.persistentMultipleTabManager() }) }); }
  catch { db = dbSdk.getFirestore(app); }
  const authUser = await new Promise(resolve => {
    const stop = authSdk.onAuthStateChanged(auth, user => { stop(); resolve(user); });
  });

  const userRef = uid => dbSdk.doc(db, 'users', uid);
  const adminRef = uid => dbSdk.doc(db, 'platformAdmins', uid);
  const hotelRef = id => dbSdk.doc(db, 'hotels', id);

  async function readProfile(firebaseUser) {
    const [hotelUser, platformAdmin] = await Promise.all([
      dbSdk.getDoc(userRef(firebaseUser.uid)),
      dbSdk.getDoc(adminRef(firebaseUser.uid))
    ]);
    if (platformAdmin.exists()) return { id: firebaseUser.uid, email: firebaseUser.email || '', name: platformAdmin.data().name || firebaseUser.displayName || firebaseUser.email, role: 'admin', active: true, provider: firebaseUser.providerData?.[0]?.providerId || 'password' };
    if (hotelUser.exists()) return { id: firebaseUser.uid, email: firebaseUser.email || '', name: hotelUser.data().name || firebaseUser.displayName || firebaseUser.email, role: hotelUser.data().role, hotelId: hotelUser.data().hotelId, hotelIds: hotelUser.data().hotelIds || [], active: hotelUser.data().active !== false, provider: firebaseUser.providerData?.[0]?.providerId || 'password' };
    return null;
  }

  async function listRows(hotelId, collectionName) {
    const result = await dbSdk.getDocs(dbSdk.collection(db, 'hotels', hotelId, collectionName));
    return result.docs.map(item => ({ ...item.data(), id: item.id }));
  }

  async function readHotel(hotelId) {
    const result = await dbSdk.getDoc(hotelRef(hotelId));
    if (!result.exists()) throw new Error('No encontramos el perfil del hotel en Firestore.');
    const [rooms, bookings] = await Promise.all([listRows(hotelId, 'rooms'), listRows(hotelId, 'bookings')]);
    return { hotel: { ...result.data(), id: result.id }, rooms, bookings };
  }

  async function readAdmin() {
    let legacy = JSON.parse(localStorage.getItem('hospeda-data-v1') || '{"hotels":[]}');
    try { legacy = JSON.parse(localStorage.getItem('hospeda-legacy-data-v1') || 'null')?.data || legacy; } catch {}
    let hotelsSnap = await dbSdk.getDocs(dbSdk.collection(db, 'hotels'));
    // Conserva los perfiles de la antigua demo. Los dueños podrán reclamar su
    // hotel al entrar por primera vez con sus credenciales antiguas.
    if (hotelsSnap.empty && Array.isArray(legacy.hotels) && legacy.hotels.length) {
      for (const hotel of legacy.hotels) {
        const { id, ...profile } = hotel;
        if (new TextEncoder().encode(JSON.stringify(profile)).length > 800000) { profile.logo = ''; profile.cover = ''; }
        await dbSdk.setDoc(hotelRef(id), { ...profile, ownerUid: null, migratedFromLocal: true });
      }
      hotelsSnap = await dbSdk.getDocs(dbSdk.collection(db, 'hotels'));
    }
    const usersSnap = await dbSdk.getDocs(dbSdk.query(dbSdk.collection(db, 'users'), dbSdk.where('role', '==', 'hotel')));
    const hotels = hotelsSnap.docs.map(item => ({ ...item.data(), id: item.id }));
    const cloudUsers = usersSnap.docs.map(item => ({ ...item.data(), id: item.id }));
    let localUsers = JSON.parse(localStorage.getItem('hospeda-users-v1') || '[]');
    try { localUsers = JSON.parse(localStorage.getItem('hospeda-legacy-users-v1') || 'null') || localUsers; } catch {}
    const users = [...cloudUsers, ...localUsers.filter(old => old.role === 'hotel' && !cloudUsers.some(current => current.email?.toLowerCase() === old.email?.toLowerCase()))];
    localStorage.setItem('hospeda-users-v1', JSON.stringify(users));
    localStorage.setItem('hospeda-data-v1', JSON.stringify({ hotels }));
    localStorage.setItem('hospeda-bookings-v1', '[]');
    localStorage.setItem('hospeda-rooms-v1', '{}');
      return { hotels, users };
  }

  async function loadForUser(user) {
    if (user.role === 'admin') return readAdmin();
    const owned = await dbSdk.getDocs(dbSdk.query(dbSdk.collection(db, 'hotels'), dbSdk.where('ownerUid', '==', user.id)));
    let hotels = owned.docs.map(item => ({ ...item.data(), id: item.id }));
    if (!hotels.length && user.hotelId) { const legacy = await readHotel(user.hotelId); hotels = [legacy.hotel]; }
    if (!hotels.length) throw new Error('Esta cuenta aún no tiene hoteles vinculados. Pide al administrador que la asocie.');
    const activeId = hotels.some(item => item.id === user.hotelId) ? user.hotelId : hotels[0].id;
    const hotelData = await Promise.all(hotels.map(async hotel => {
      const [rooms, bookings] = await Promise.all([listRows(hotel.id, 'rooms'), listRows(hotel.id, 'bookings')]);
      hotel.rooms = rooms.length;
      return { hotel, rooms, bookings };
    }));
    const allRooms = Object.fromEntries(hotelData.map(item => [item.hotel.id, item.rooms]));
    const allBookings = hotelData.flatMap(item => item.bookings);
    user.hotelIds = hotels.map(item => item.id);
    user.hotelId = activeId;
    localStorage.setItem('hospeda-data-v1', JSON.stringify({ hotels }));
    localStorage.setItem('hospeda-bookings-v1', JSON.stringify(allBookings));
    localStorage.setItem('hospeda-rooms-v1', JSON.stringify(allRooms));
    const account = { id: user.id, email: user.email, name: user.name, role: user.role, hotelId: activeId, hotelIds: user.hotelIds, active: user.active };
    localStorage.setItem('hospeda-users-v1', JSON.stringify([account]));
    return { hotels, rooms: allRooms, bookings: allBookings, hotelIds: user.hotelIds };
  }

  async function replaceRows(hotelId, collectionName, rows) {
    const collection = dbSdk.collection(db, 'hotels', hotelId, collectionName);
    let previous = [];
    try { previous = (await dbSdk.getDocsFromCache(collection)).docs; } catch {}
    const wanted = new Map(rows.map(row => [String(row.id), row]));
    const writes = [];
    for (const row of rows) {
      const { id, ...data } = row;
      writes.push(dbSdk.setDoc(dbSdk.doc(collection, String(id)), data));
    }
    for (const old of previous) if (!wanted.has(old.id)) writes.push(dbSdk.deleteDoc(old.ref));
    for (let index = 0; index < writes.length; index += 350) await Promise.all(writes.slice(index, index + 350));
  }

  async function saveHotelState(user, state) {
    if (user?.role !== 'hotel') return;
    const hotel = state.hotels.find(item => item.id === user.hotelId);
    if (!hotel) throw new Error('No se encontró el hotel de esta sesión.');
    const profile = { ...hotel }; delete profile.id; delete profile.ownerUid;
    if (new TextEncoder().encode(JSON.stringify(profile)).length > 800000) throw new Error('Las imágenes hacen demasiado grande el perfil para Firestore. Reduce su tamaño e inténtalo de nuevo.');
    await dbSdk.setDoc(hotelRef(user.hotelId), profile, { merge: true });
    await Promise.all([
      replaceRows(user.hotelId, 'rooms', state.rooms || []),
      replaceRows(user.hotelId, 'bookings', (state.bookings || []).filter(row => row.hotelId === user.hotelId))
    ]);
  }

  async function saveAdminHotels(hotels) {
    let existing = null;
    try { existing = await dbSdk.getDocsFromCache(dbSdk.collection(db, 'hotels')); } catch {}
    const keep = new Set(hotels.map(hotel => hotel.id));
    for (const old of existing?.docs || []) {
      if (keep.has(old.id)) continue;
      const ownerUid = old.data().ownerUid;
      const ownerKeepsAnotherHotel = ownerUid && hotels.some(hotel => hotel.ownerUid === ownerUid);
      if (ownerUid && !ownerKeepsAnotherHotel) {
        const owner = await dbSdk.getDoc(userRef(ownerUid));
        if (owner.exists()) await dbSdk.updateDoc(userRef(ownerUid), { active: false });
      }
      await dbSdk.deleteDoc(old.ref);
    }
    for (const hotel of hotels) {
      const profile = { ...hotel }; delete profile.id; delete profile.ownerUid;
      if (new TextEncoder().encode(JSON.stringify(profile)).length > 800000) { profile.logo = ''; profile.cover = ''; }
      await dbSdk.setDoc(hotelRef(hotel.id), profile, { merge: true });
    }
  }

  async function createHotel(firebaseUser, hotel, rooms = [], bookings = []) {
    const hotelProfile = { ...hotel };
    if (new TextEncoder().encode(JSON.stringify(hotelProfile)).length > 800000) { hotelProfile.logo = ''; hotelProfile.cover = ''; }
    const batch = dbSdk.writeBatch(db);
    batch.set(userRef(firebaseUser.uid), { name: hotel.name, email: firebaseUser.email, role: 'hotel', hotelId: hotel.id, hotelIds: [hotel.id], active: true, createdAt: dbSdk.serverTimestamp() });
    batch.set(hotelRef(hotel.id), { ...hotelProfile, ownerUid: firebaseUser.uid, createdAt: dbSdk.serverTimestamp() });
    const alertRef = dbSdk.doc(dbSdk.collection(db, 'platformNotifications'));
    batch.set(alertRef, { type: 'hotel_registered', hotelId: hotel.id, hotelName: hotel.name, city: hotel.city || '', country: hotel.country || '', ownerUid: firebaseUser.uid, ownerEmail: firebaseUser.email || '', readBy: [], createdAt: dbSdk.serverTimestamp() });
    await batch.commit();
    if (rooms.length || bookings.length) await saveHotelState({ id: firebaseUser.uid, role: 'hotel', hotelId: hotel.id }, { hotels: [hotel], rooms, bookings });
  }

  async function provisionHotelAccount(hotel, email, password) {
    const matches = await dbSdk.getDocs(dbSdk.query(dbSdk.collection(db, 'users'), dbSdk.where('email', '==', email)));
    const existing = matches.docs.find(item => item.data().role === 'hotel');
    if (existing) {
      const owner = { ...existing.data(), id: existing.id };
      if (owner.active === false) throw new Error('Esa cuenta de hotel está suspendida. Reactívala antes de agregarle otra propiedad.');
      const batch = dbSdk.writeBatch(db);
      batch.update(existing.ref, { hotelIds: dbSdk.arrayUnion(hotel.id) });
      batch.set(hotelRef(hotel.id), { ...hotel, ownerUid: existing.id, createdAt: dbSdk.serverTimestamp() });
      await batch.commit();
      return { ...owner, id: existing.id, hotelId: owner.hotelId || hotel.id, hotelIds: [...new Set([...(owner.hotelIds || [owner.hotelId].filter(Boolean)), hotel.id])], active: true };
    }
    if (!password || password.length < 8) throw new Error('Para una cuenta nueva escribe una contraseña inicial de al menos 8 caracteres. Si el dueño ya tiene cuenta, deja este campo vacío.');
    const secondaryApp = appSdk.initializeApp(window.HOSPEDA_FIREBASE_CONFIG, `hospeda-provision-${crypto.randomUUID()}`);
    const secondaryAuth = authSdk.getAuth(secondaryApp);
    try {
      const credential = await authSdk.createUserWithEmailAndPassword(secondaryAuth, email, password);
      const batch = dbSdk.writeBatch(db), uid = credential.user.uid;
      batch.set(userRef(uid), { name: hotel.name, email: credential.user.email, role: 'hotel', hotelId: hotel.id, hotelIds: [hotel.id], active: true, createdAt: dbSdk.serverTimestamp() });
      batch.set(hotelRef(hotel.id), { ...hotel, ownerUid: uid, createdAt: dbSdk.serverTimestamp() });
      await batch.commit();
      await appSdk.deleteApp(secondaryApp);
      return { id: uid, email: credential.user.email, role: 'hotel', hotelId: hotel.id, name: hotel.name, active: true };
    } catch (error) { try { await appSdk.deleteApp(secondaryApp); } catch {} throw error; }
  }

  async function addOwnedHotel(user, hotel) {
    const profile = { ...hotel }; delete profile.id;
    const batch = dbSdk.writeBatch(db);
    batch.set(hotelRef(hotel.id), { ...profile, ownerUid: user.id, createdAt: dbSdk.serverTimestamp() });
    batch.update(userRef(user.id), { hotelIds: dbSdk.arrayUnion(hotel.id) });
    const alertRef = dbSdk.doc(dbSdk.collection(db, 'platformNotifications'));
    batch.set(alertRef, { type: 'hotel_registered', hotelId: hotel.id, hotelName: hotel.name, city: hotel.city || '', country: hotel.country || '', ownerUid: user.id, ownerEmail: user.email || '', readBy: [], createdAt: dbSdk.serverTimestamp() });
    await batch.commit();
  }

  const functions = functionsSdk.getFunctions(app, 'us-central1');
  async function listSubscriptionPlans() {
    const snapshot = await dbSdk.getDocs(dbSdk.collection(db, 'subscriptionPlans'));
    return snapshot.docs.map(item => ({ ...item.data(), id: item.id })).sort((a, b) => Number(a.amount) - Number(b.amount));
  }
  async function saveSubscriptionPlan(plan) {
    const { id, ...data } = plan;
    await dbSdk.setDoc(dbSdk.doc(db, 'subscriptionPlans', id), { ...data, updatedAt: dbSdk.serverTimestamp() }, { merge: true });
  }
  const paymentSettingsRef = () => dbSdk.doc(db, 'platformSettings', 'manualPayments');
  async function getManualPaymentSettings() {
    const snapshot = await dbSdk.getDoc(paymentSettingsRef());
    return snapshot.exists() ? snapshot.data() : { whatsapp: '', instructions: '' };
  }
  async function saveManualPaymentSettings(data) {
    if (!auth.currentUser || !(await dbSdk.getDoc(adminRef(auth.currentUser.uid))).exists()) throw new Error('Solo el administrador puede configurar los pagos.');
    const whatsapp = String(data.whatsapp || '').replace(/\D/g, '').slice(0, 15);
    if (whatsapp.length < 10) throw new Error('Escribe el número con código de país, por ejemplo 525512345678.');
    await dbSdk.setDoc(paymentSettingsRef(), { whatsapp, instructions: String(data.instructions || '').trim().slice(0, 600), updatedAt: dbSdk.serverTimestamp() }, { merge: true });
  }
  async function createManualPaymentRequest(hotelId, planId) {
    const current = auth.currentUser;
    if (!current) throw new Error('Inicia sesión para continuar.');
    const [ownerSnap, hotelSnap, planSnap, settings] = await Promise.all([
      dbSdk.getDoc(userRef(current.uid)), dbSdk.getDoc(hotelRef(hotelId)), dbSdk.getDoc(dbSdk.doc(db, 'subscriptionPlans', planId)), getManualPaymentSettings()
    ]);
    if (!ownerSnap.exists() || ownerSnap.data().role !== 'hotel' || ownerSnap.data().active === false || !hotelSnap.exists() || hotelSnap.data().ownerUid !== current.uid) throw new Error('No tienes acceso a este hotel.');
    if (!planSnap.exists() || planSnap.data().active !== true) throw new Error('Este plan ya no está disponible.');
    if (!settings.whatsapp) throw new Error('Hospeda aún no configuró su WhatsApp para recibir comprobantes.');
    const plan = planSnap.data(), requests = dbSdk.collection(db, 'hotels', hotelId, 'paymentRequests');
    const previous = await dbSdk.getDocs(requests), pending = previous.docs.find(item => item.data().userId === current.uid && item.data().status === 'pending');
    if (pending) return { id: pending.id, whatsapp: settings.whatsapp, instructions: settings.instructions || '', ...pending.data() };
    const ref = dbSdk.doc(requests);
    const data = { hotelId, hotelName: hotelSnap.data().name || 'Hotel', userId: current.uid, email: current.email || '', planId, planName: plan.name, amount: Number(plan.amount) || 0, status: 'pending', createdAt: dbSdk.serverTimestamp() };
    await dbSdk.setDoc(ref, data);
    return { id: ref.id, whatsapp: settings.whatsapp, instructions: settings.instructions || '', ...data };
  }
  async function listManualPaymentRequests(hotelId = '') {
    const current = auth.currentUser;
    if (!current) throw new Error('Inicia sesión para consultar pagos.');
    if (hotelId) {
      const userSnap = await dbSdk.getDoc(userRef(current.uid));
      if (!userSnap.exists() || userSnap.data().role !== 'hotel' || userSnap.data().active === false || userSnap.data().hotelId !== hotelId && !(userSnap.data().hotelIds || []).includes(hotelId)) throw new Error('No tienes acceso a este hotel.');
      const snapshot = await dbSdk.getDocs(dbSdk.query(dbSdk.collection(db, 'hotels', hotelId, 'paymentRequests'), dbSdk.orderBy('createdAt', 'desc')));
      return snapshot.docs.map(item => ({ ...item.data(), id: item.id }));
    }
    if (!(await dbSdk.getDoc(adminRef(current.uid))).exists()) throw new Error('Solo el administrador puede consultar todas las solicitudes.');
    const hotels = await dbSdk.getDocs(dbSdk.collection(db, 'hotels'));
    const groups = await Promise.all(hotels.docs.map(async hotel => {
      const snapshot = await dbSdk.getDocs(dbSdk.query(dbSdk.collection(db, 'hotels', hotel.id, 'paymentRequests'), dbSdk.orderBy('createdAt', 'desc')));
      return snapshot.docs.map(item => ({ ...item.data(), id: item.id }));
    }));
    return groups.flat().sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
  }
  async function reviewManualPaymentRequest(hotelId, requestId, status, note = '') {
    const current = auth.currentUser;
    if (!current || !(await dbSdk.getDoc(adminRef(current.uid))).exists()) throw new Error('Solo el administrador puede revisar pagos.');
    if (!['approved', 'rejected'].includes(status)) throw new Error('Estado de revisión inválido.');
    const ref = dbSdk.doc(db, 'hotels', hotelId, 'paymentRequests', requestId), request = await dbSdk.getDoc(ref);
    if (!request.exists() || request.data().status !== 'pending') throw new Error('La solicitud ya fue revisada o no existe.');
    const requestData = request.data(), update = { status, reviewNote: String(note || '').trim().slice(0, 240), reviewedBy: current.uid, reviewedAt: dbSdk.serverTimestamp() };
    let periodEnd = null;
    if (status === 'approved') {
      const previous = await dbSdk.getDocs(dbSdk.collection(db, 'hotels', hotelId, 'paymentRequests'));
      const lastPeriodEnd = previous.docs.reduce((latest, item) => Math.max(latest, item.data().periodEndsAt?.toMillis?.() || 0), Date.now());
      periodEnd = new Date(lastPeriodEnd + 30 * 24 * 60 * 60 * 1000);
      update.periodEndsAt = dbSdk.Timestamp.fromDate(periodEnd);
    }
    const batch = dbSdk.writeBatch(db), notificationRef = dbSdk.doc(dbSdk.collection(db, 'users', requestData.userId, 'notifications'));
    batch.update(ref, update);
    batch.set(notificationRef, { type: 'membership', title: status === 'approved' ? 'Membresía activada' : 'Pago rechazado', body: status === 'approved' ? `${requestData.planName}: membresía activa hasta ${periodEnd.toLocaleDateString('es-MX')}.` : `Revisa tu solicitud ${requestData.planName}.${note ? ` Motivo: ${String(note).trim().slice(0, 140)}` : ''}`, hotelId, url: '/#suscripcion', read: false, createdAt: dbSdk.serverTimestamp() });
    await batch.commit();
  }
  async function getHotelBilling(hotelId) {
    const snapshot = await dbSdk.getDoc(dbSdk.doc(db, 'hotels', hotelId, 'billing', 'current'));
    return snapshot.exists() ? { ...snapshot.data(), id: snapshot.id } : null;
  }
  function listenHotelBilling(hotelId, callback) {
    return dbSdk.onSnapshot(dbSdk.doc(db, 'hotels', hotelId, 'billing', 'current'), snapshot => callback(snapshot.exists() ? { ...snapshot.data(), id: snapshot.id } : null));
  }
  async function startHotelCheckout(hotelId, planId) {
    const result = await functionsSdk.httpsCallable(functions, 'createHotelCheckout')({ hotelId, planId });
    return result.data.url;
  }
  async function openHotelBillingPortal(hotelId) {
    const result = await functionsSdk.httpsCallable(functions, 'createHotelBillingPortal')({ hotelId });
    return result.data.url;
  }
  function listenBillingNotifications(uid, callback) {
    const q = dbSdk.query(dbSdk.collection(db, 'users', uid, 'notifications'), dbSdk.orderBy('createdAt', 'desc'), dbSdk.limit(12));
    return dbSdk.onSnapshot(q, snapshot => callback(snapshot.docs.map(item => ({ ...item.data(), id: item.id, ref: item.ref }))));
  }
  async function markBillingNotificationRead(uid, notificationId) { await dbSdk.updateDoc(dbSdk.doc(db, 'users', uid, 'notifications', notificationId), { read: true }); }
  function listenPlatformNotifications(callback) {
    if (!auth.currentUser) throw new Error('Inicia sesión para consultar los avisos de Hospeda.');
    const uid = auth.currentUser.uid;
    const q = dbSdk.query(dbSdk.collection(db, 'platformNotifications'), dbSdk.orderBy('createdAt', 'desc'), dbSdk.limit(30));
    return dbSdk.onSnapshot(q, snapshot => callback(snapshot.docs.map(item => {
      const data = item.data();
      return { ...data, id: item.id, platform: true, title: 'Nuevo hotel registrado', body: `${data.hotelName || 'Hotel'}${data.city ? ` · ${data.city}` : ''}${data.country ? `, ${data.country}` : ''} · ${data.ownerEmail || 'sin correo'}`, read: (data.readBy || []).includes(uid), url: '/#hoteles' };
    })));
  }
  async function markPlatformNotificationRead(notificationId) {
    if (!auth.currentUser) throw new Error('Inicia sesión para actualizar el aviso.');
    await dbSdk.updateDoc(dbSdk.doc(db, 'platformNotifications', notificationId), { readBy: dbSdk.arrayUnion(auth.currentUser.uid) });
  }
  async function createUserNotification(uid, notification) {
    const current = auth.currentUser;
    if (!current || !uid) throw new Error('La sesión ya no está activa.');
    const admin = (await dbSdk.getDoc(adminRef(current.uid))).exists();
    if (uid !== current.uid && !admin) throw new Error('Solo puedes generar avisos para tu cuenta.');
    const title = String(notification?.title || 'Aviso de Hospeda').trim().slice(0, 90);
    const body = String(notification?.body || '').trim().slice(0, 260);
    if (!body) return;
    const url = /^\/#(inicio|reservas|habitaciones|perfil|suscripcion|pagos)$/.test(notification?.url || '') ? notification.url : '/#inicio';
    const collectionRef = dbSdk.collection(db, 'users', uid, 'notifications');
    const ref = notification?.id ? dbSdk.doc(collectionRef, String(notification.id).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 140)) : dbSdk.doc(collectionRef);
    if (notification?.id && (await dbSdk.getDoc(ref)).exists()) return;
    await dbSdk.setDoc(ref, { type: String(notification?.type || 'activity').slice(0, 30), title, body, url, hotelId: notification?.hotelId || null, read: false, createdAt: dbSdk.serverTimestamp() });
  }
  async function registerFcmDevice(uid, installationId, token) {
    await dbSdk.setDoc(dbSdk.doc(db, 'users', uid, 'devices', installationId), { token, updatedAt: dbSdk.serverTimestamp(), platform: 'web' }, { merge: true });
  }
  async function messagingSdk() { return import(`${FIREBASE_SDK}firebase-messaging.js`); }

  async function updateAdminProfile(user, { name, email, currentPassword, newPassword }) {
    const current = auth.currentUser;
    if (!current || current.uid !== user.id) throw new Error('La sesión de administrador expiró.');
    const providers = current.providerData.map(item => item.providerId);
    if (email !== current.email || newPassword) {
      if (providers.includes('password')) {
        if (!currentPassword) throw new Error('Escribe tu contraseña actual para cambiar correo o contraseña.');
        await authSdk.reauthenticateWithCredential(current, authSdk.EmailAuthProvider.credential(current.email, currentPassword));
      } else {
        await authSdk.reauthenticateWithPopup(current, new authSdk.GoogleAuthProvider());
      }
      if (email !== current.email) await authSdk.updateEmail(current, email);
      if (newPassword) await authSdk.updatePassword(current, newPassword);
    }
    await authSdk.updateProfile(current, { displayName: name });
    await dbSdk.updateDoc(adminRef(user.id), { name, email });
    return { ...user, name, email };
  }

  return {
    auth, db, authSdk, authUser,
    signIn: (email, password) => authSdk.signInWithEmailAndPassword(auth, email, password),
    signUp: (email, password) => authSdk.createUserWithEmailAndPassword(auth, email, password),
    googleSignIn: () => authSdk.signInWithPopup(auth, new authSdk.GoogleAuthProvider()),
    signOut: () => authSdk.signOut(auth),
    readProfile, readHotel, loadForUser, createHotel, addOwnedHotel, provisionHotelAccount,
    saveHotelState, saveAdminHotels, updateAdminProfile, listSubscriptionPlans, saveSubscriptionPlan, getHotelBilling, listenHotelBilling, startHotelCheckout, openHotelBillingPortal, getManualPaymentSettings, saveManualPaymentSettings, createManualPaymentRequest, listManualPaymentRequests, reviewManualPaymentRequest, listenBillingNotifications, markBillingNotificationRead, listenPlatformNotifications, markPlatformNotificationRead, createUserNotification, registerFcmDevice, messagingSdk,
    setHotelActive: (uid, active) => dbSdk.updateDoc(userRef(uid), { active: !!active })
  };
})();

export default adapter;
