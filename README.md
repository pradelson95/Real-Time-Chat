# Chat privado en tiempo real
Aplicación web de chat privado por departamentos, con backend FastAPI y frontend en HTML, CSS y JavaScript sin framework.

## Arquitectura inicial

- `backend/app/api`: rutas HTTP y composición de endpoints.
- `backend/app/core`: configuración y seguridad transversal.
- `backend/app/db`: conexión, sesiones y migraciones de base de datos.
- `backend/app/models`: entidades persistidas.
- `backend/app/schemas`: contratos de entrada y salida.
- `backend/app/repositories`: acceso a datos.
- `backend/app/services`: reglas de negocio.
- `backend/app/websockets`: conexiones, eventos y mensajería en tiempo real.
- `backend/tests`: pruebas con Pytest.
- `frontend`: interfaz estática y sus recursos.

El backend implementa modelos relacionales, roles agente/administrador, sesiones JWT revocables, disponibilidad, cola FIFO, transferencia, historial, auditoría, panel administrativo, métricas CSAT y chat WebSocket. El frontend incluye solicitud, acceso/registro, espera, conversación privada, encuesta posterior al chat, historial, administración y una página de métricas.

## Contrato esperado del frontend

- `GET /api/v1/departments/{slug}/availability`: devuelve `available_count` y `busy_count`.
- `POST /api/v1/conversations`: recibe `department`, `full_name` y `reason`; devuelve `conversation_id`, `participant_token` y `agent.full_name`. Responde `409` si no queda nadie disponible.
- `POST /api/v1/auth/register`: recibe `full_name`, `email`, `department` y `password`.
- `POST /api/v1/auth/login`: devuelve `access_token` y `user` con nombre, departamento y disponibilidad.
- `POST /api/v1/auth/refresh` y `POST /api/v1/auth/logout`: rotan refresh tokens y revocan sesiones.
- `PATCH /api/v1/users/me/availability`: recibe `status` (`available` o `busy`).
- `GET /api/v1/conversations/active` y `GET /api/v1/conversations/history`: restauran conversación/historial del agente.
- `POST /api/v1/conversations/{id}/close`, `/reject` y `/transfer`: finalizan, rechazan/reencolan o transfieren a otro agente disponible del departamento.
- `POST /api/v1/conversations/{id}/feedback`: registra una encuesta de 1 a 5 estrellas y comentario opcional; el token de participante se envía en `X-Participant-Token` y cada conversación admite una respuesta.
- `GET /api/v1/conversations/history/requester` y `X-Participant-Token`: historial privado del solicitante.
- `GET /api/v1/admin/overview`, `/users`, `/queue`, `/conversations`, `/departments`, `/audit`: dashboard y mantenimiento requieren rol admin.
- `GET /api/v1/admin/metrics`: resumen CSAT (4–5 positivas, 3 neutral, 1–2 negativas), comentarios asociados a su agente y tiempo promedio hasta la primera respuesta por departamento.
- `GET /api/v1/admin/alerts`: consulta pausas excedidas; el supervisor recibe avisos emergentes en cualquier página del panel mientras permanezca autenticado.
- `WS /api/v1/ws/agents`: autentica con un primer mensaje JSON `{"type":"authenticate","token":"<JWT>"}` y publica `conversation_assigned`.
- `WS /api/v1/ws/queue/{id}`: actualiza posición, informa asignación o acepta `cancel_queue` con token de participante.
- `WS /api/v1/ws/conversations/{id}`: autentica con JWT del agente o token de participante; usa eventos `message`, `typing`, `read`, `presence` y `conversation_closed`.

La selección de agentes usa bloqueos de fila `SKIP LOCKED` en PostgreSQL para evitar dobles asignaciones. SQLite y los rate limits se dejan para desarrollo de un solo proceso; el gestor WebSocket también vive en memoria. En despliegue multiinstancia hacen falta Redis para rate limiting/pub-sub y configuración de Alembic. La creación del administrador inicial es opcional y requiere `BOOTSTRAP_ADMIN_EMAIL` y `BOOTSTRAP_ADMIN_PASSWORD` en `.env`; cambia las credenciales de ejemplo antes de iniciar el servicio.

## Fases de implementación

1. Arquitectura y estructura del proyecto: completada.
2. Diseño de base de datos: completado con usuarios, departamentos, disponibilidad, conversaciones y mensajes.
3. Autenticación JWT: registro, login, hash Argon2, refresh rotativo y revocación completados.
4. Usuarios y departamentos: roles agente/admin, departamento obligatorio y departamentos administrables completados.
5. Disponibilidad: Disponible/Ocupado/Ausente, conteos y exclusión de no disponibles completados.
6. Formulario y búsqueda de agentes: conteos y selección aleatoria completados.
7. Conversaciones: asignación, cola FIFO, rechazo, transferencia e historial implementados.
8. WebSockets: mensajes, notificaciones, presencia, lectura y escritura implementados.
9. Panel administrativo: presencia, métricas, chats, cola, usuarios, departamentos y auditoría implementados.
10. Seguridad: permisos por rol, expiración/renovación/revocación JWT y límites HTTP implementados.
11. Pruebas con Pytest: cobertura HTTP y WebSocket escrita; falta ejecución de validación runtime.

## Desarrollo local

Requiere Python 3.11 o posterior. Crea un entorno virtual, instala el proyecto en modo editable y copia `.env.example` a `.env`.

Antes del primer inicio, configura `BOOTSTRAP_ADMIN_EMAIL` y una contraseña segura en `.env` para crear la cuenta administradora inicial. El registro público crea cuentas con rol de agente; solo una cuenta administradora puede promover otras cuentas.

```powershell
py -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -e ".[dev]"
uvicorn app.main:app --reload --app-dir backend
```

En otra terminal, inicia el frontend React con Vite:

```powershell
cd frontend
npm install
npm run dev
```

Abre `http://127.0.0.1:5173`. Vite reenvía `/api` y WebSocket al backend local en el puerto `8001`; si el backend usa otro puerto, define `VITE_BACKEND_URL` antes de iniciar Vite.

La base local se crea y siembra al iniciar; la documentación interactiva de FastAPI estará disponible en `/docs`. Para producción configura PostgreSQL y una `SECRET_KEY` aleatoria de al menos 32 caracteres.

Ejecuta las pruebas desde la raíz del proyecto:

```powershell
python -m pytest -q
```
