# Hospeda · Gestión hotelera

PWA para registrar varios hoteles y administrar su operación. Usa Firebase Authentication para las cuentas y Cloud Firestore para sincronizar los datos por hotel; localStorage conserva una copia de trabajo y los respaldos descargables.

Incluye acceso por correo/contraseña y Google. El administrador de Hospeda gestiona su perfil, registros y accesos de hoteles; cada hotel gestiona su perfil, habitaciones, amenidades y reservas. El administrador no consulta habitaciones ni reservas.

## Descripción breve para la entrega

Hospeda es una aplicación para organizar la gestión de varios hoteles desde espacios separados.
Permite registrar hoteles y cuentas, administrar habitaciones por piso, gestionar reservas y consultar un calendario de ocupación.
Cada dueño puede gestionar varios hoteles desde una cuenta y cada hotel puede personalizar su perfil con imágenes, color de marca, servicios con tarifa y horario de recepción.
La app se implementó como PWA con un manifiesto que define nombre, iconos, colores y modo de instalación.
El service worker registra la aplicación, guarda los recursos estáticos y ofrece una pantalla básica sin conexión.
Los formularios guardan perfiles, habitaciones y reservas por hotel en Firestore, con una copia local para trabajo reciente y exportación de respaldos.

## Ejecutar

Sirve esta carpeta desde `localhost` o publícala en un sitio con HTTPS. Las PWA y los service workers no se activan al abrir `index.html` directamente como archivo.

Por ejemplo, si tienes Python instalado, abre una terminal en esta carpeta y ejecuta:

```sh
python -m http.server 8000
```

Después visita `http://localhost:8000`. En un teléfono, publícala en HTTPS y abre esa dirección desde el navegador para instalarla.

## Firebase y permisos

- La configuración web del proyecto `hospeda-e421e` vive en `firebase-config.js`. Esa configuración identifica la app web; no contiene credenciales de servicio. Las reglas de Firestore son las que protegen el acceso.
- Publica el contenido de `firestore.rules` desde Firebase Console → Firestore Database → Reglas. Las reglas permiten a los dueños acceder solo a `hotels/{hotelId}` y sus subcolecciones `rooms` y `bookings`. El panel de Hospeda solo lee los perfiles y las cuentas asociadas.
- Para activar el primer administrador, crea su cuenta desde “Configurar administrador de Hospeda”. Después copia el UID que muestra Hospeda y crea en Firestore un documento `platformAdmins/{UID}` con campos `name` y `email` (ambos texto). Este paso se hace una sola vez desde la consola para que nadie pueda autoasignarse permisos de administrador.
- Los registros de hoteles que existían en la demo local se copian a Firestore al entrar el administrador por primera vez. Cada dueño puede migrar su perfil, habitaciones y reservas al iniciar sesión con el mismo correo y contraseña usados en ese navegador.
- Los logotipos y portadas pequeños se guardan con el perfil en Firestore. Si exceden el tamaño seguro del documento, se omiten de la copia en nube; para sincronizar imágenes grandes se deberá activar Cloud Storage y subir el proyecto al plan que requiera ese servicio.
- Firestore mantiene una caché local para uso sin conexión después de haber iniciado sesión con conexión. La PWA sigue guardando su interfaz para abrirse offline.

## Uso y datos

- **Administrador de Hospeda:** registra hoteles con acceso, consulta el estado de sus cuentas y puede suspender o reactivar accesos.
- **Habitaciones:** cada hotel registra nombre, piso o zona, tipo, capacidad, tarifa y estado; las habitaciones se agrupan por piso y se ordenan por número. El inventario se guarda localmente por hotel. El perfil muestra el total de habitaciones registrado.
- **Perfil del hotel:** cada hotel edita su ficha con logo, portada, descripción, servicios y amenidades, servicios adicionales con precio y duración, correo, teléfono, sitio web, color principal y horario de recepción.
- **Reservas:** cada hotel registra estancias en una habitación, con contacto, huéspedes, fechas, tarifa, anticipo, notas y estado. Se valida la capacidad y no permite cruces de fechas en la misma habitación. Los estados incluyen pendiente, confirmada, hospedado, finalizada y cancelada.
- **Calendario:** vista mensual de ocupación con cambios de mes, acceso a hoy, filtro por habitación y acceso directo a edición de cada reserva. El hotel puede ocultar esta sección desde la personalización de su menú.
- **Respaldo:** exporta e importa archivos JSON locales. Cada dueño respalda su propio perfil, habitaciones y reservas. El administrador respalda perfiles y metadatos de cuentas; Firebase Authentication administra las contraseñas y no se incluyen en el archivo.
- `users/{uid}` vincula una cuenta de hotel con su `hotelId` principal y la lista `hotelIds`; un mismo dueño puede tener varios hoteles. `platformAdmins/{uid}` identifica administradores; `hotels/{hotelId}` guarda cada perfil y las subcolecciones `rooms` y `bookings` sus registros.
- Las reservas se guardan solo bajo el hotel correspondiente. El panel administrador de Hospeda no carga ni muestra esas subcolecciones.
- Los respaldos son archivos JSON que descarga el usuario; Firestore es la fuente sincronizada entre dispositivos. Cada hotel puede tener una suscripción mensual independiente a Hospeda. Para la etapa inicial, el hotel solicita el pago por WhatsApp y el administrador verifica el depósito antes de aprobar 30 días de membresía.
- Para usar Google en un dominio publicado, agrega ese dominio en Firebase Authentication → Configuración → Dominios autorizados.


## Suscripciones, Stripe y avisos push

El panel administrador tiene **Planes Hospeda** para publicar planes con precio mensual en MXN, beneficios y Stripe Price ID. Cada hotel administra la suscripción de su propiedad desde **Suscripción**; si ya está activa, el botón abre el portal de facturación de Stripe. El webhook actualiza el estado en `hotels/{hotelId}/billing/current`; las reglas prohíben que un cliente lo escriba. Los avisos de pago se guardan en `users/{uid}/notifications` y se mandan a los dispositivos que el dueño autorizó.

Para activar cobros reales:

1. Crea en Stripe los productos y precios recurrentes **mensuales en MXN**. En **Planes Hospeda**, guarda el importe equivalente y el `price_...` correspondiente.
2. Habilita la facturación de Firebase en el proyecto para desplegar Cloud Functions. Configura límites/alertas de gasto antes de producción.
3. Instala Firebase CLI, inicia sesión con la cuenta del proyecto y ejecuta `npm --prefix functions install` y `firebase deploy --only functions,firestore:rules`.
4. Configura el portal de clientes de Stripe para permitir actualizar tarjetas y cancelar suscripciones. Al desplegar, configura `HOSPEDA_SITE_URL` con la URL pública exacta de Hospeda. Guarda los secretos con `firebase functions:secrets:set STRIPE_SECRET_KEY` usando primero una clave de prueba `sk_test_...`.
5. En Stripe crea un webhook para `https://us-central1-hospeda-e421e.cloudfunctions.net/stripeWebhook` y suscribe los eventos `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.payment_succeeded` e `invoice.payment_failed`. Guarda el secreto `whsec_...` como `STRIPE_WEBHOOK_SECRET` y vuelve a desplegar funciones.
6. En Firebase Console → Configuración del proyecto → Cloud Messaging genera la clave Web Push VAPID y colócala en `messagingVapidKey` de `firebase-config.js`. Prueba el checkout y los avisos con claves de prueba antes de activar claves reales.

El servidor guarda las claves secretas fuera del navegador. Las funciones requieren el plan Blaze de Firebase para publicarse; aunque puede haber cuotas sin costo, es un plan de pago por uso. No habilites cobros reales hasta revisar precios, cancelación, impuestos y datos fiscales de tu cuenta Stripe.

## Cobro temporal por WhatsApp

Para salir del paso sin Stripe ni Firebase Storage, publica las reglas de `firestore.rules`. En Hospeda, inicia sesión como administrador, abre **Pagos por WhatsApp** y configura el número receptor con lada y las instrucciones de transferencia. Luego publica al menos un plan desde **Planes Hospeda**; el Stripe Price ID es opcional para este flujo. El dueño solicita el plan, Hospeda genera un folio y abre WhatsApp con los datos para que adjunte su captura. El administrador compara el comprobante recibido por WhatsApp y aprueba o rechaza la solicitud en **Pagos por WhatsApp**. La aprobación activa 30 días desde la revisión o desde el vencimiento vigente, si la membresía aún tiene tiempo. La captura no se almacena en Hospeda y hay que verificar el depósito en la cuenta antes de aprobar.

## Centro de notificaciones

El botón de campana muestra avisos en tiempo real para reservas creadas, editadas o eliminadas; check-outs que liberan habitaciones; recordatorios de salida al abrir la app; habitaciones añadidas o con cambio de estado a disponible; cambios de perfil; accesos suspendidos o reactivados; solicitudes de pago; y membresías aprobadas o rechazadas. Cuando un dueño registra un nuevo hotel, el administrador recibe un aviso en el centro de Hospeda. Los avisos personales se guardan en `users/{uid}/notifications` y los registros de hoteles nuevos en `platformNotifications`; el administrador y cada dueño ven únicamente sus avisos correspondientes. El centro funciona con Firestore en Spark. Los avisos push del navegador son opcionales y requieren configurar VAPID y desplegar Cloud Functions con Blaze.
