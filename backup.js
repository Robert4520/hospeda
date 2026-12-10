const BACKUP_FORMAT = 'hospeda-backup';
const BACKUP_VERSION = 1;
const BACKUP_KEYS = ['hospeda-data-v1', 'hospeda-bookings-v1', 'hospeda-rooms-v1', 'hospeda-users-v1'];

function backupRead(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback; }
  catch { return fallback; }
}
function backupWriteFile(value, name) {
  const blob = new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob), link = document.createElement('a');
  link.href = url; link.download = name; document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function backupSafeName(value) { return String(value || 'hospeda').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'hospeda'; }
function backupHotelPayload(user) {
  const hotels = backupRead('hospeda-data-v1', { hotels: [] }).hotels || [];
  if (user.role === 'admin') {
    const accounts = backupRead('hospeda-users-v1', []).filter(account => account.role === 'hotel').map(({ passwordHash, ...account }) => account);
    return { format: BACKUP_FORMAT, version: BACKUP_VERSION, scope: 'admin', exportedAt: new Date().toISOString(), data: { hotels, hotelAccounts: accounts } };
  }
  const hotel = hotels.find(item => item.id === user.hotelId);
  if (!hotel) throw new Error('No se encontró el perfil de tu hotel para respaldar.');
  const roomData = backupRead('hospeda-rooms-v1', {});
  const bookings = backupRead('hospeda-bookings-v1', []).filter(item => item.hotelId === user.hotelId);
  return { format: BACKUP_FORMAT, version: BACKUP_VERSION, scope: 'hotel', hotelId: user.hotelId, exportedAt: new Date().toISOString(), data: { hotel, rooms: roomData[user.hotelId] || [], bookings } };
}
function backupIsText(value, max = 500) { return typeof value === 'string' && value.trim().length > 0 && value.length <= max; }
function backupIsId(value) { return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(value); }
function backupIsDate(value) { return /^\d{4}-\d{2}-\d{2}$/.test(value || '') && Number.isFinite(new Date(value).getTime()) && new Date(value).toISOString().slice(0, 10) === value; }
function backupValidateHotel(hotel) {
  if (!hotel || typeof hotel !== 'object' || !backupIsId(hotel.id) || !backupIsText(hotel.name, 120) || !backupIsText(hotel.city, 100) || !backupIsText(hotel.country, 100)) throw new Error('El archivo contiene un perfil de hotel incompleto.');
  for (const key of ['category', 'description', 'amenities', 'contact', 'phone', 'website']) if (hotel[key] != null && (typeof hotel[key] !== 'string' || hotel[key].length > 3000)) throw new Error('El perfil tiene un campo de texto inválido o demasiado largo.');
  for (const key of ['logo', 'cover']) if (hotel[key] != null && (typeof hotel[key] !== 'string' || hotel[key].length > 8_000_000 || (hotel[key] && !/^data:image\/(?:jpeg|png|webp);base64,[a-z0-9+/=]+$/i.test(hotel[key])))) throw new Error('El archivo contiene una imagen no válida.');
}
function backupValidateHotelData(payload, user) {
  if (payload.scope !== 'hotel' || payload.hotelId !== user.hotelId) throw new Error('Este respaldo pertenece a otro hotel o a otro tipo de cuenta.');
  const { hotel, rooms, bookings } = payload.data || {};
  backupValidateHotel(hotel);
  if (hotel.id !== user.hotelId) throw new Error('El hotel del respaldo no coincide con esta cuenta.');
  if (!Array.isArray(rooms) || rooms.length > 5000 || !Array.isArray(bookings) || bookings.length > 50000) throw new Error('El respaldo tiene listas de habitaciones o reservas no válidas.');
  const roomIds = new Set(), roomNumbers = new Set();
  for (const room of rooms) {
    if (!room || !backupIsId(room.id) || !backupIsText(room.number, 40) || !backupIsText(room.type, 80) || !Number.isFinite(Number(room.capacity)) || Number(room.capacity) < 1 || Number(room.capacity) > 30 || !Number.isFinite(Number(room.rate)) || Number(room.rate) < 0 || !['Disponible','Ocupada','Limpieza','Mantenimiento'].includes(room.status)) throw new Error('Hay una habitación con datos inválidos.');
    if (roomIds.has(room.id) || roomNumbers.has(room.number.toLowerCase())) throw new Error('El respaldo repite una habitación.');
    roomIds.add(room.id); roomNumbers.add(room.number.toLowerCase());
  }
  const bookingIds = new Set();
  for (const booking of bookings) {
    if (!booking || !backupIsId(booking.id) || booking.hotelId !== user.hotelId || !backupIsText(booking.guest, 120) || !backupIsDate(booking.checkIn) || !backupIsDate(booking.checkOut) || booking.checkOut <= booking.checkIn) throw new Error('Hay una reserva con datos inválidos o asociada a otro hotel.');
    if (bookingIds.has(booking.id)) throw new Error('El respaldo repite una reserva.');
    bookingIds.add(booking.id);
  }
}
function currentAdminIds(user) { return backupRead('hospeda-users-v1', []).filter(account => account.role === 'admin').map(account => account.id); }
function backupValidateAdminData(payload, user) {
  if (payload.scope !== 'admin') throw new Error('Este archivo no es un respaldo de administración.');
  const { hotels, hotelAccounts } = payload.data || {};
  if (!Array.isArray(hotels) || hotels.length > 10000 || !Array.isArray(hotelAccounts) || hotelAccounts.length > 10000) throw new Error('El respaldo de administración no tiene listas válidas.');
  const hotelIds = new Set();
  hotels.forEach(hotel => { backupValidateHotel(hotel); if (hotelIds.has(hotel.id)) throw new Error('El archivo repite un hotel.'); hotelIds.add(hotel.id); });
  const emails = new Set(backupRead('hospeda-users-v1', []).filter(account => account.role === 'admin').map(account => account.email.toLowerCase()));
  const accountIds = new Set(currentAdminIds(user));
  hotelAccounts.forEach(account => {
    if (!account || account.role !== 'hotel' || !backupIsId(account.id) || !hotelIds.has(account.hotelId) || !backupIsText(account.email, 200) || (account.passwordHash && !/^[a-f0-9]{64}$/i.test(account.passwordHash))) throw new Error('Hay una cuenta de hotel incompleta o inválida en el archivo.');
    const email = account.email.trim().toLowerCase();
    if (emails.has(email) || accountIds.has(account.id)) throw new Error('El respaldo tiene un correo o identificador de cuenta duplicado.');
    emails.add(email); accountIds.add(account.id);
  });
}
function backupCommit(changes) {
  const before = Object.fromEntries(BACKUP_KEYS.map(key => [key, localStorage.getItem(key)]));
  try { for (const [key, value] of Object.entries(changes)) localStorage.setItem(key, JSON.stringify(value)); }
  catch (error) {
    for (const key of Object.keys(changes)) localStorage.removeItem(key);
    for (const key of Object.keys(changes)) if (before[key] != null) localStorage.setItem(key, before[key]);
    throw error;
  }
}
function backupImportAdmin(payload, user) {
  backupValidateAdminData(payload, user);
  const currentUsers = backupRead('hospeda-users-v1', []), admins = currentUsers.filter(account => account.role === 'admin');
  const data = { hotels: payload.data.hotels };
  backupCommit({ 'hospeda-data-v1': data, 'hospeda-users-v1': [...admins, ...payload.data.hotelAccounts] });
}
function backupImportHotel(payload, user) {
  backupValidateHotelData(payload, user);
  const data = backupRead('hospeda-data-v1', { hotels: [] }), hotels = Array.isArray(data.hotels) ? data.hotels : [];
  const nextHotels = hotels.some(hotel => hotel.id === user.hotelId) ? hotels.map(hotel => hotel.id === user.hotelId ? payload.data.hotel : hotel) : [payload.data.hotel, ...hotels];
  const allBookings = backupRead('hospeda-bookings-v1', []), nextBookings = [...allBookings.filter(booking => booking.hotelId !== user.hotelId), ...payload.data.bookings];
  const rooms = backupRead('hospeda-rooms-v1', {}); rooms[user.hotelId] = payload.data.rooms;
  backupCommit({ 'hospeda-data-v1': { hotels: nextHotels }, 'hospeda-bookings-v1': nextBookings, 'hospeda-rooms-v1': rooms });
}
function backupSetFeedback(message, isError = false) { const feedback = document.getElementById('backupFeedback'); feedback.textContent = message; feedback.classList.toggle('error', isError); }
function backupRefreshCopy() {
  const user = window.hospedaUser, title = document.getElementById('backupScopeTitle'), description = document.getElementById('backupScopeDescription'), includes = document.getElementById('backupIncludes');
  if (!user) return;
  if (user.role === 'admin') {
    title.textContent = 'Respaldo de Hospeda'; description.textContent = 'Guarda los hoteles y la lista de cuentas. Las contraseñas se administran en Firebase.';
    includes.innerHTML = '<span>Hoteles</span><span>Cuentas asociadas</span><span>Sin contraseñas</span>';
  } else {
    title.textContent = 'Respaldo de tu hotel'; description.textContent = 'Copia solo la información de este hotel. No incluye ni mezcla datos de otros alojamientos.';
    includes.innerHTML = '<span>Perfil e imágenes</span><span>Habitaciones</span><span>Reservas</span>';
  }
}
document.getElementById('exportBackupButton').addEventListener('click', () => {
  try { const user = window.hospedaUser; if (!user) throw new Error('Inicia sesión para crear un respaldo.'); const payload = backupHotelPayload(user); const identity = user.role === 'hotel' ? backupSafeName(payload.data.hotel.name) : 'hospeda-admin'; const date = new Date().toISOString().slice(0, 10); backupWriteFile(payload, `${identity}-respaldo-${date}.json`); backupSetFeedback(`Respaldo descargado · ${new Date().toLocaleString('es-MX')}`); }
  catch (error) { backupSetFeedback(error.message || 'No se pudo crear el respaldo.', true); }
});
document.getElementById('importBackupInput').addEventListener('change', async event => {
  const file = event.target.files?.[0]; if (!file) return;
  try {
    if (file.size > 40 * 1024 * 1024) throw new Error('El archivo supera el límite de 40 MB.');
    const payload = JSON.parse(await file.text()), user = window.hospedaUser;
    if (!user || payload.format !== BACKUP_FORMAT || payload.version !== BACKUP_VERSION || !payload.data) throw new Error('No reconozco este formato de respaldo de Hospeda.');
    if (user.role === 'admin') {
      backupValidateAdminData(payload, user);
      if (!confirm('Se reemplazarán los hoteles registrados y las cuentas de hotel de este navegador por los del respaldo. Las habitaciones y reservas no se incluirán ni modificarán. ¿Continuar?')) return;
      backupImportAdmin(payload, user);
    } else {
      backupValidateHotelData(payload, user);
      if (!confirm('Se reemplazarán el perfil, las habitaciones y las reservas de este hotel por los datos del respaldo. La cuenta y los demás hoteles no cambiarán. ¿Continuar?')) return;
      backupImportHotel(payload, user);
    }
    window.dispatchEvent(new Event('hospeda:backup-imported'));
    backupSetFeedback(`Respaldo importado · ${new Date().toLocaleString('es-MX')}`);
  } catch (error) { backupSetFeedback(error.message || 'No se pudo importar el archivo.', true); }
  finally { event.target.value = ''; }
});
window.addEventListener('hospeda:login', backupRefreshCopy);
window.addEventListener('hospeda:backup-imported', backupRefreshCopy);
backupRefreshCopy();
