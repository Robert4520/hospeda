# Hospeda · Gestión hotelera

PWA para registrar varios hoteles y administrar su operación. La estructura separa HTML, estilos, autenticación de demostración, panel principal, inventario de habitaciones, manifiesto y service worker.

Incluye accesos de demostración: primer inicio para crear la cuenta administradora, registro/inicio de sesión de un hotel y dos espacios separados. El administrador de Hospeda gestiona su propio nombre, correo y contraseña, además de los registros y accesos de hoteles; cada hotel gestiona su perfil, habitaciones, amenidades y reservas.

## Descripción breve para la entrega

Hospeda es una aplicación para organizar la gestión de varios hoteles desde espacios separados.
Permite registrar hoteles y cuentas, administrar habitaciones por piso, gestionar reservas y consultar un calendario de ocupación.
Cada hotel puede personalizar su perfil con imágenes, servicios y medios de contacto.
La app se implementó como PWA con un manifiesto que define nombre, iconos, colores y modo de instalación.
El service worker registra la aplicación, guarda los recursos estáticos y ofrece una pantalla básica sin conexión.
Los formularios y datos de demostración se almacenan localmente en el navegador y permiten exportar e importar respaldos.

## Ejecutar

Sirve esta carpeta desde `localhost` o publícala en un sitio con HTTPS. Las PWA y los service workers no se activan al abrir `index.html` directamente como archivo.

Por ejemplo, si tienes Python instalado, abre una terminal en esta carpeta y ejecuta:

```sh
python -m http.server 8000
```

Después visita `http://localhost:8000`. En un teléfono, publícala en HTTPS y abre esa dirección desde el navegador para instalarla.

## Uso y datos

- **Administrador de Hospeda:** registra hoteles con acceso, consulta el estado de sus cuentas y puede suspender o reactivar accesos.
- **Habitaciones:** cada hotel registra nombre, piso o zona, tipo, capacidad, tarifa y estado; las habitaciones se agrupan por piso y se ordenan por número. El inventario se guarda localmente por hotel. El perfil muestra el total de habitaciones registrado.
- **Perfil del hotel:** cada hotel edita su propia ficha con logo, portada, descripción, servicios, correo, teléfono y sitio web. Las imágenes se optimizan antes de guardarse; la ficha muestra una vista previa y datos de contacto.
- **Reservas:** cada hotel registra estancias en una habitación, con contacto, huéspedes, fechas, tarifa, anticipo, notas y estado. Se valida la capacidad y no permite cruces de fechas en la misma habitación. Los estados incluyen pendiente, confirmada, hospedado, finalizada y cancelada.
- **Calendario:** vista mensual de ocupación con cambios de mes, acceso a hoy, filtro por habitación y acceso directo a edición de cada reserva. El hotel puede ocultar esta sección desde la personalización de su menú.
- **Respaldo:** exporta e importa archivos JSON locales. El administrador respalda hoteles y cuentas de acceso; cada hotel respalda únicamente su perfil, habitaciones y reservas. El respaldo no sincroniza datos entre dispositivos.
- Los registros de hoteles viven en `localStorage` del dispositivo. Las reservas se guardan aparte por hotel; el panel administrador no carga ni muestra reservas y no las modifica. Sigue siendo una demo local, sin sincronización entre dispositivos.
- Los accesos también son de demostración local. El navegador conserva cuentas y sesiones; el hash de contraseña no vuelve seguro un sistema sin servidor. No uses contraseñas reales ni datos privados.
- La separación de roles en esta versión es de interfaz y almacenamiento local, no una barrera de seguridad contra otras personas que tengan acceso al navegador.
- Las imágenes se reducen en el navegador y se guardan junto con los datos locales; manténlas ligeras para no llenar el almacenamiento del navegador.
- Al cargar la app una vez con conexión, el service worker guarda los archivos de la interfaz para volver a abrirla sin conexión. Los cambios siguen guardándose localmente.

Para un despliegue real, cambia este acceso de demostración por un servicio de autenticación con base de datos y permisos por hotel.
