const LEGACY_USERS_KEY = 'hospeda-legacy-users-v1';
const LEGACY_DATA_KEY = 'hospeda-legacy-data-v1';
let firebaseApi = null;
let googleSignupUser = null;

function cleanEmail(value = '') { return String(value).trim().toLowerCase(); }
function archiveLegacyData() {
  try {
    if (!localStorage.getItem(LEGACY_USERS_KEY)) {
      const users = JSON.parse(localStorage.getItem('hospeda-users-v1') || '[]');
      if (Array.isArray(users) && users.some(user => user.passwordHash)) localStorage.setItem(LEGACY_USERS_KEY, JSON.stringify(users));
    }
    if (!localStorage.getItem(LEGACY_DATA_KEY)) localStorage.setItem(LEGACY_DATA_KEY, JSON.stringify({
      data: JSON.parse(localStorage.getItem('hospeda-data-v1') || '{"hotels":[]}'),
      bookings: JSON.parse(localStorage.getItem('hospeda-bookings-v1') || '[]'),
      roomMap: JSON.parse(localStorage.getItem('hospeda-rooms-v1') || '{}')
    }));
  } catch {}
}
function readLegacyUsers() { try { return JSON.parse(localStorage.getItem(LEGACY_USERS_KEY) || localStorage.getItem('hospeda-users-v1') || '[]'); } catch { return []; } }
function legacyData() {
  try { const archived = JSON.parse(localStorage.getItem(LEGACY_DATA_KEY) || 'null'); if (archived) return archived; } catch {}
  let data = { hotels: [] }, bookings = [], roomMap = {};
  try { data = JSON.parse(localStorage.getItem('hospeda-data-v1') || '{"hotels":[]}'); } catch {}
  try { bookings = JSON.parse(localStorage.getItem('hospeda-bookings-v1') || '[]'); } catch {}
  try { roomMap = JSON.parse(localStorage.getItem('hospeda-rooms-v1') || '{}'); } catch {}
  return { data, bookings: Array.isArray(bookings) ? bookings : [], roomMap: roomMap || {} };
}
function defaultRooms(count) {
  const total = Math.min(200, Math.max(0, Number(count) || 0));
  return Array.from({ length: total }, (_, index) => ({ id: crypto.randomUUID(), number: String(101 + index), type: 'Estándar', capacity: 2, rate: 0, status: 'Disponible', notes: '' }));
}
async function passwordDigest(password) {
  const bytes = new TextEncoder().encode(password), hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}
function showAuth(mode) {
  const screen = document.getElementById('authScreen'), app = document.querySelector('.app-shell');
  const forms = { login: document.getElementById('loginForm'), signup: document.getElementById('signupForm'), setup: document.getElementById('setupForm') };
  screen.hidden = false; app.hidden = true;
  Object.entries(forms).forEach(([key, form]) => form.hidden = key !== mode);
  const config = {
    login: ['TU ESPACIO DE TRABAJO', 'Bienvenido a Hospeda', 'Administra tus alojamientos desde un solo lugar.'],
    signup: ['NUEVO ALOJAMIENTO', 'Registra tu hotel', 'Crea el perfil y el acceso para administrar este hotel.'],
    setup: ['PRIMER ACCESO', 'Configura administración', 'Crea la cuenta principal que gestiona la plataforma.']
  }[mode];
  document.getElementById('authEyebrow').textContent = config[0];
  document.getElementById('authTitle').textContent = config[1];
  document.getElementById('authSubtitle').textContent = config[2];
  document.getElementById('showSignup').hidden = mode !== 'login';
  document.getElementById('showSetup').hidden = mode !== 'login';
  if (mode !== 'signup') googleSignupUser = null;
}
function friendlyAuthError(error) {
  const messages = {
    'auth/invalid-credential': 'Correo o contraseña incorrectos.',
    'auth/email-already-in-use': 'Ese correo ya tiene una cuenta. Inicia sesión.',
    'auth/weak-password': 'La contraseña debe tener al menos 8 caracteres.',
    'auth/popup-closed-by-user': 'Se cerró la ventana de Google antes de terminar.',
    'auth/unauthorized-domain': 'Agrega el dominio de esta app en Firebase Authentication → Configuración → Dominios autorizados.',
    'permission-denied': 'Firebase rechazó la operación. Revisa que hayas publicado firestore.rules en la consola.',
    'auth/network-request-failed': 'No hay conexión con Firebase. Revisa internet e inténtalo de nuevo.'
  };
  return messages[error?.code] || error?.message || 'No se pudo completar el acceso.';
}
function showAdminBootstrap(uid, email) {
  const instruction = `La cuenta se creó. Para activar el administrador, en Firebase Console abre Firestore y crea:\n\nColección: platformAdmins\nID del documento: ${uid}\nCampos:\nname (string): Administrador\nemail (string): ${email}\n\nDespués inicia sesión normalmente.`;
  navigator.clipboard?.writeText(uid).catch(() => {});
  alert(instruction);
}
async function enterFirebaseUser(firebaseUser, legacy = null) {
  let profile;
  try { profile = await firebaseApi.readProfile(firebaseUser); }
  catch (error) { console.error('Hospeda: error al leer perfil de Firestore', error.code, error); if (error?.code === 'permission-denied') throw new Error('La sesión se validó, pero Firestore negó la lectura del perfil (users/platformAdmins). Publica las reglas actuales de firestore.rules.'); throw error; }
  if (!profile && legacy?.role === 'hotel') {
    const all = legacyData(), hotel = all.data.hotels?.find(item => item.id === legacy.hotelId);
    if (!hotel) throw new Error('Tu cuenta antigua existe, pero no encontramos el hotel en este dispositivo. Restaura su respaldo local antes de migrarla.');
    const rooms = Array.isArray(all.roomMap?.[legacy.hotelId]) ? all.roomMap[legacy.hotelId] : defaultRooms(hotel.rooms);
    const bookings = all.bookings.filter(item => item.hotelId === legacy.hotelId);
    await firebaseApi.createHotel(firebaseUser, hotel, rooms, bookings);
    profile = { id: firebaseUser.uid, email: firebaseUser.email, name: legacy.name || hotel.name, role: 'hotel', hotelId: legacy.hotelId, active: true };
  }
  if (!profile && legacy?.role === 'admin') {
    await firebaseApi.signOut();
    showAdminBootstrap(firebaseUser.uid, firebaseUser.email);
    showAuth('login');
    return;
  }
  if (!profile) { await firebaseApi.signOut(); throw new Error('Esta cuenta aún no está asociada a un hotel. Registra el hotel o pide al administrador que la habilite.'); }
  if (profile.active === false) { await firebaseApi.signOut(); throw new Error('El acceso está suspendido. Contacta al administrador de Hospeda.'); }
  if (profile.role === 'hotel') profile.hotelId = localStorage.getItem(`hospeda-active-hotel-${profile.id}`) || profile.hotelId;
  let cloudData;
  try { cloudData = await firebaseApi.loadForUser(profile); }
  catch (error) { console.error(`Hospeda: error al cargar datos de ${profile.role}`, error.code, error); if (error?.code === 'permission-denied') throw new Error(`La sesión se validó, pero Firestore negó la carga de datos del perfil ${profile.role}. Revisa reglas publicadas y el documento platformAdmins/${profile.id} si esta es la cuenta administradora.`); throw error; }
  if (profile.role === 'hotel') {
    profile.hotelIds = cloudData.hotelIds;
    if (!profile.hotelIds.includes(profile.hotelId)) profile.hotelId = profile.hotelIds[0];
    localStorage.setItem(`hospeda-active-hotel-${profile.id}`, profile.hotelId);
  }
  localStorage.setItem('hospeda-session-v1', JSON.stringify({ userId: profile.id }));
  window.hospedaUser = profile;
  document.getElementById('authScreen').hidden = true;
  document.querySelector('.app-shell').hidden = false;
  document.getElementById('signedUser').textContent = profile.name;
  document.querySelector('[data-view="hoteles"]').hidden = false;
  document.querySelector('[data-view="perfil"]').hidden = profile.role !== 'hotel';
  document.getElementById('hotelSwitcher').hidden = profile.role !== 'hotel' || (profile.hotelIds || []).length < 2;
  document.querySelectorAll('[data-action="add-hotel"]').forEach(el => el.hidden = false);
  document.getElementById('reservationsNav').hidden = profile.role !== 'hotel';
  document.getElementById('view-reservas').hidden = profile.role !== 'hotel';
  document.getElementById('roomsNav').hidden = profile.role !== 'hotel';
  document.getElementById('view-habitaciones').hidden = profile.role !== 'hotel';
  document.getElementById('calendarNav').hidden = profile.role !== 'hotel';
  document.getElementById('view-calendario').hidden = profile.role !== 'hotel';
  document.getElementById('adminProfileNav').hidden = profile.role !== 'admin';
  document.getElementById('view-admin-perfil').hidden = profile.role !== 'admin';
  document.getElementById('logoutButton').hidden = false;
  window.dispatchEvent(new Event('hospeda:login'));
}
function createHotelProfile(formData, firebaseUser) {
  return {
    id: crypto.randomUUID(), name: String(formData.get('name')).trim(), city: String(formData.get('city')).trim(),
    country: String(formData.get('country')).trim(), rooms: Number(formData.get('rooms')), category: formData.get('category'),
    description: '', amenities: '', contact: firebaseUser.email || '', logo: '', cover: '', menu: { bookings: true, rooms: true, calendar: true, profile: true }
  };
}
function setSignupGoogleMode(user) {
  googleSignupUser = user;
  showAuth('signup');
  const form = document.getElementById('signupForm');
  form.elements.email.value = user.email || '';
  form.elements.email.disabled = true;
  form.elements.password.required = false;
  document.getElementById('signupPasswordLabel').hidden = true;
}
function resetSignupMode() {
  const form = document.getElementById('signupForm');
  form.elements.email.disabled = false;
  form.elements.password.required = true;
  document.getElementById('signupPasswordLabel').hidden = false;
}

async function initializeFirebaseAuth() {
  try {
    firebaseApi = await window.hospedaFirebaseReady;
    const currentUser = firebaseApi.authUser;
    if (currentUser) {
      const legacy = readLegacyUsers().find(item => item.email === cleanEmail(currentUser.email));
      await enterFirebaseUser(currentUser, legacy);
    } else showAuth('login');
  } catch (error) {
    showAuth('login');
    alert(`No se pudo conectar con Firebase: ${friendlyAuthError(error)}`);
  }
}

document.getElementById('showSignup').addEventListener('click', () => { resetSignupMode(); showAuth('signup'); });
document.getElementById('showSetup').addEventListener('click', () => showAuth('setup'));
document.getElementById('setupBack').addEventListener('click', () => showAuth('login'));
document.getElementById('showLogin').addEventListener('click', () => { resetSignupMode(); showAuth('login'); });

document.getElementById('loginForm').addEventListener('submit', async event => {
  event.preventDefault();
  try {
    firebaseApi ||= await window.hospedaFirebaseReady;
    const form = new FormData(event.currentTarget), email = cleanEmail(form.get('email')), password = form.get('password');
    const legacy = readLegacyUsers().find(item => item.email === email);
    let credential;
    try { credential = await firebaseApi.signIn(email, password); }
    catch (error) {
      if (!legacy || !['auth/invalid-credential', 'auth/user-not-found', 'auth/invalid-login-credentials'].includes(error.code) || await passwordDigest(password) !== legacy.passwordHash) throw error;
      credential = await firebaseApi.signUp(email, password);
    }
    await enterFirebaseUser(credential.user, legacy);
  } catch (error) { alert(friendlyAuthError(error)); }
});

document.getElementById('googleLogin').addEventListener('click', async () => {
  try {
    firebaseApi ||= await window.hospedaFirebaseReady;
    const credential = await firebaseApi.googleSignIn();
    const profile = await firebaseApi.readProfile(credential.user);
    if (!profile) setSignupGoogleMode(credential.user);
    else await enterFirebaseUser(credential.user);
  } catch (error) { alert(friendlyAuthError(error)); }
});

document.getElementById('signupForm').addEventListener('submit', async event => {
  event.preventDefault();
  try {
    firebaseApi ||= await window.hospedaFirebaseReady;
    const data = new FormData(event.currentTarget), email = googleSignupUser?.email || cleanEmail(data.get('email'));
    const credential = googleSignupUser ? { user: googleSignupUser } : await firebaseApi.signUp(email, data.get('password'));
    const hotel = createHotelProfile(data, credential.user);
    const rooms = defaultRooms(hotel.rooms);
    hotel.rooms = rooms.length;
    await firebaseApi.createHotel(credential.user, hotel, rooms);
    googleSignupUser = null;
    await enterFirebaseUser(credential.user);
  } catch (error) { alert(friendlyAuthError(error)); }
});

document.getElementById('setupForm').addEventListener('submit', async event => {
  event.preventDefault();
  try {
    firebaseApi ||= await window.hospedaFirebaseReady;
    const form = new FormData(event.currentTarget), credential = await firebaseApi.signUp(cleanEmail(form.get('email')), form.get('password'));
    await firebaseApi.authSdk.updateProfile(credential.user, { displayName: String(form.get('name')).trim() });
    await firebaseApi.signOut();
    showAdminBootstrap(credential.user.uid, credential.user.email);
    showAuth('login');
  } catch (error) { alert(friendlyAuthError(error)); }
});

document.getElementById('logoutButton').addEventListener('click', async () => {
  try { firebaseApi ||= await window.hospedaFirebaseReady; await firebaseApi.signOut(); } catch {}
  localStorage.removeItem('hospeda-session-v1');
  window.hospedaUser = null;
  window.dispatchEvent(new Event('hospeda:logout'));
  document.querySelector('.app-shell').hidden = true;
  showAuth('login');
});

window.hospedaCreateHotelUser = async function(hotel, email, password) {
  const account = await firebaseApi.provisionHotelAccount(hotel, cleanEmail(email), password);
  let users = []; try { users = JSON.parse(localStorage.getItem('hospeda-users-v1') || '[]'); } catch {}
  users = users.filter(user => user.id !== account.id);
  users.push({ ...users.find(user => user.id === account.id), ...account });
  localStorage.setItem('hospeda-users-v1', JSON.stringify(users));
  return account;
};
window.hospedaAddOwnedHotel = async hotel => {
  await firebaseApi.addOwnedHotel(window.hospedaUser, hotel);
  const loaded = await firebaseApi.loadForUser(window.hospedaUser);
  window.hospedaUser.hotelIds = loaded.hotelIds;
  window.hospedaUser.hotelId = hotel.id;
  localStorage.setItem(`hospeda-active-hotel-${window.hospedaUser.id}`, hotel.id);
};
window.hospedaUpdateAdminProfile = async data => {
  const updated = await firebaseApi.updateAdminProfile(window.hospedaUser, { ...data, email: cleanEmail(data.email) });
  window.hospedaUser = updated;
  return updated;
};

archiveLegacyData();
initializeFirebaseAuth();
