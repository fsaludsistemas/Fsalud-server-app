# AppSaludServer

API REST con Express + Firebase Firestore para gestionar dependencias, profesores, credenciales académicas y usuarios de la Universidad del Valle. Protegida con autenticación Firebase (Google) y lista blanca por colección `usuarios`.

---

## Estructura del proyecto

```
index.js                        → Punto de entrada y registro de rutas
src/
  config/
    firebase.js                 → Inicialización Firestore (SDK cliente)
    firebaseAdmin.js            → Cliente JWKS para verificar tokens sin service account
  models/                       → Schemas de validación Zod por entidad
  controllers/                  → Lógica CRUD y validaciones relacionales
  routes/                       → Rutas REST por recurso
  Middlewares/
    verificarToken.js           → Middleware de autenticación Firebase + lista blanca
```

---

## Autenticación

Todos los endpoints bajo `/api/*` requieren un **Firebase ID Token** válido en el header:

```
Authorization: Bearer <idToken>
```

### Cómo obtener el token (front-end)

El login se hace **directamente con Firebase Auth en el cliente** — el servidor no expone ningún endpoint de login. El flujo es:

1. El usuario hace clic en "Iniciar sesión con Google"
2. Firebase Auth abre el popup de Google (solo permite el dominio `@correounivalle.edu.co`)
3. El cliente verifica que el email esté en la colección `usuarios` con `estado == "ACTIVO"`
4. Si está autorizado, obtiene el `idToken` y lo adjunta a todas las peticiones al servidor

```js
// authService.js (cliente)
import { loginConGoogle, logout, getIdToken } from "./auth/authService";

// Login
const { email, permiso, dependencia_actual, idToken } = await loginConGoogle();

// Obtener token fresco para una request (se renueva automáticamente)
const token = await getIdToken();

// Logout
await logout();
```

```js
// apiClient.js (cliente) — usar en vez de fetch directamente
import { apiFetch } from "./api/apiClient";

const profesores = await apiFetch("/profesores");           // GET
const nuevo = await apiFetch("/profesores", {              // POST
  method: "POST",
  body: JSON.stringify({ ... })
});
```

### Respuestas de error de autenticación

| Código | Causa                                                               |
| ------ | ------------------------------------------------------------------- |
| `401`  | No se envió token, o está expirado / malformado                     |
| `403`  | Email no está en la colección `usuarios` o tiene `estado != ACTIVO` |

---

## Endpoints CRUD

**Base URL:** `http://localhost:3000/api`

> Todos los endpoints requieren el header `Authorization: Bearer <idToken>`

---

### Archivos en Firebase Cloud Storage

El backend no usa `service account` ni `firebase-admin` para Storage. Los archivos se suben directamente desde el frontend a la API REST de Firebase Storage usando el mismo Firebase ID Token del usuario autenticado.

Regla esperada del bucket:

```js
allow read, write: if request.auth != null;
```

### Acceso del backend a Firestore sin `firebase-admin`

El backend usa la API REST de Firestore y reenvía el mismo Firebase ID Token
que recibe en `Authorization: Bearer <idToken>`. Por eso las rutas `/api/*`
siguen requiriendo exactamente el mismo encabezado; no cambia el contrato para
el frontend. Las operaciones REST se centralizan en
`src/config/firestoreRest.js`.

`syncSheets.js` no recibe una solicitud HTTP, así que necesita un token válido
en la variable de entorno `FIREBASE_ID_TOKEN` antes de ejecutarse. Ese token
debe pertenecer a un usuario autenticado y autorizado en Firestore. Ejemplo:

```powershell
$env:FIREBASE_ID_TOKEN = '<firebase-id-token>'
node src/Script/syncSheets.js
```

`scriptAsignaciones.js` obtiene un token OAuth temporal usando
`GOOGLE_SERVICE_ACCOUNT_EMAIL` y `GOOGLE_PRIVATE_KEY`; no requiere
`FIREBASE_ID_TOKEN`. La cuenta de servicio debe tener acceso de lectura y
escritura a Firestore (por ejemplo, el rol `roles/datastore.user`) y acceso de
lectura a la hoja de Google Sheets.

El frontend no necesita cambios si ya envía el ID Token en las llamadas a la
API y en las cargas directas a Storage. Debe continuar renovando el token con
`currentUser.getIdToken()` cuando sea necesario.

Flujo recomendado:

1. El frontend obtiene un `idToken` fresco con Firebase Auth.
2. El frontend pide al backend un destino de subida con `POST /api/storage/upload-target`.
3. El frontend sube el archivo a `uploadUrl` con `Authorization: Bearer <idToken>`.
4. Si Storage responde OK, el frontend guarda `downloadUrl` en el campo del modelo que corresponda.

#### `POST /api/storage/upload-target`

Genera una ruta segura dentro del bucket y devuelve las URLs REST para subir y leer el archivo. Este endpoint no recibe el archivo; solo prepara el destino.

**Body:**

```json
{
  "profesor_id": "prof_123",
  "nombre_archivo": "soporte.pdf",
  "content_type": "application/pdf",
  "tipo": "SOPORTE_CREDENCIAL",
  "factor": "premios_y_patentes",
  "referencia_id": "prem_1"
}
```

**Valores validos de `tipo`:** `FOTO_PROFESOR`, `SOPORTE_CREDENCIAL`, `ACTA_CCS`, `FIRMA_PRESIDENTE`

**Valores validos de `factor`:** `titulos_universitarios`, `historial_categoria`, `experiencia_calificada`, `productividad_academica`, `premios_y_patentes`, `docencia_destacada`, `extension_destacada`, `eventos_credenciales`

`factor` aplica principalmente para `SOPORTE_CREDENCIAL`. `referencia_id` puede ser el `id` del factor, el numero de evento o cualquier referencia estable que use el frontend.

**Respuesta `200`:**

```json
{
  "bucket": "fsalud-server.firebasestorage.app",
  "path": "credenciales/prof_123/soportes/premios_y_patentes/prem_1/2026-09-22T10-15-20-000Z_ab12cd34.pdf",
  "uploadUrl": "https://firebasestorage.googleapis.com/v0/b/fsalud-server.firebasestorage.app/o?uploadType=media&name=credenciales%2Fprof_123%2F...",
  "downloadUrl": "https://firebasestorage.googleapis.com/v0/b/fsalud-server.firebasestorage.app/o/credenciales%2Fprof_123%2F...?alt=media",
  "method": "POST",
  "headers": {
    "Authorization": "Bearer <idToken>",
    "Content-Type": "application/pdf"
  },
  "guardar_en": "campo url_* correspondiente"
}
```

**Subida desde el frontend:**

```js
const token = await getIdToken();

const target = await apiFetch("/storage/upload-target", {
  method: "POST",
  body: JSON.stringify({
    profesor_id: profesorId,
    nombre_archivo: file.name,
    content_type: file.type,
    tipo: "SOPORTE_CREDENCIAL",
    factor: "premios_y_patentes",
    referencia_id: "prem_1"
  })
});

const uploadResponse = await fetch(target.uploadUrl, {
  method: target.method,
  headers: {
    Authorization: `Bearer ${token}`,
    "Content-Type": file.type
  },
  body: file
});

if (!uploadResponse.ok) {
  throw new Error("No se pudo subir el archivo");
}

// Luego guardar target.downloadUrl en el documento correspondiente.
```

Campos donde se guardan URLs:

- Foto del profesor: `profesores.foto_url`
- Soporte de acta del evento: `eventos_credenciales[].soporte.url_documento_acta`
- Firma del presidente: `eventos_credenciales[].soporte.firma_presidente_url`
- Soportes de factores: `url_soporte` en pregrado, posgrado, historial de categoria, experiencia, productividad, premios y patentes, docencia destacada y extension destacada

#### `GET /api/storage/file`

Este endpoint funciona como proxy para leer archivos sin que el frontend tenga que hacer una petición directa al bucket. De esta forma no es necesario modificar el CORS de Firebase Storage. Requiere el mismo `Authorization: Bearer <idToken>` de los demás endpoints.

El parámetro `path` debe ser la ruta retornada por `upload-target`, por ejemplo:

```text
GET /api/storage/file?path=profesores%2Fprof_123%2Ffoto%2Farchivo.jpeg
```

Ejemplo para mostrar una imagen o PDF desde el frontend:

```js
const token = await getIdToken();
const filePath = encodeURIComponent(path);
const response = await fetch(
  `${API_URL}/api/storage/file?path=${filePath}`,
  { headers: { Authorization: `Bearer ${token}` } }
);

if (!response.ok) throw new Error('No se pudo cargar el archivo');

const blob = await response.blob();
const localUrl = URL.createObjectURL(blob);
window.open(localUrl, '_blank');
// Para imágenes: imageElement.src = localUrl;
```

El backend conserva el `Content-Type` del archivo y lo entrega como `inline`. El frontend debe guardar preferiblemente el `path` además de `downloadUrl`, ya que el proxy recibe `path`.

---

### 🔐 Usuarios (lista blanca)

> Los usuarios **no se crean desde el login** — se registran manualmente en Firestore o vía este CRUD por un administrador.

#### Acceso al módulo de usuarios

Todas las rutas de `/api/usuarios` requieren un Firebase ID token y además el usuario autenticado debe tener permiso `ADMINISTRADOR` o `SISTEMAS`. Los demás permisos reciben `403 Forbidden`.

Todas las rutas requieren `Authorization: Bearer <firebase_id_token>`. Solo los permisos `ADMINISTRADOR` y `SISTEMAS` pueden usar este mÃ³dulo; los demÃ¡s reciben `403`.

#### Campos del usuario

| Campo | Tipo | Requerido | DescripciÃ³n |
|---|---|---:|---|
| `id` | `string` | Respuesta | ID del documento en Firestore. |
| `email` | `string` | POST | Correo vÃ¡lido; se guarda en minÃºsculas y sin espacios. |
| `permiso` | `string` | POST | `ADMINISTRADOR`, `LECTURA`, `SISTEMAS`, `EDITOR`, `DIRECTOR ESCUELA`, `DIRECTOR OFICINA` o `PRESIDENTE`. |
| `estado` | `string` | No | `ACTIVO` o `INACTIVO`; por defecto `ACTIVO`. Solo los activos pueden autenticarse. |
| `dependencia_actual` | `object` | Condicional | Obligatoria para directores. |
| `dependencia_actual.escuela_o_oficina_id` | `string` | SÃ­ | ID de dependencia existente. |
| `dependencia_actual.departamento_id` | `string` | No | ID de departamento existente. |
| `dependencia_actual.seccion_id` | `string` | No | ID de secciÃ³n existente. |
| `dependencia_actual.ancestros` | `string[]` | No | IDs de dependencias superiores; por defecto `[]`. |
| `createdAt` | ISO 8601 | Respuesta | Fecha de creaciÃ³n, generada por el backend. |
| `updatedAt` | ISO 8601 | Respuesta | Fecha de Ãºltima actualizaciÃ³n. |
| `lastLoginAt` | ISO 8601 | Respuesta | Fecha inicial de registro. |

`dependencia_actual` es obligatoria para `DIRECTOR ESCUELA` y `DIRECTOR OFICINA`. Todos sus IDs deben existir en `dependencias`.

#### `POST /api/usuarios`

Crea un usuario en la lista blanca.

**Body:**

```json
{
  "email": "juan.perez@correounivalle.edu.co",
  "permiso": "LECTURA",
  "estado": "ACTIVO",
  "dependencia_actual": {
    "escuela_o_oficina_id": "<id_firestore>",
    "departamento_id": "<id_firestore>",
    "seccion_id": "<id_firestore>",
    "ancestros": ["<id1>", "<id2>"]
  }
}
```

> `dependencia_actual` es **obligatorio** solo si `permiso` es `"DIRECTOR ESCUELA"` o `"DIRECTOR OFICINA"`. Para los demás permisos es opcional.

**Permisos válidos:** `ADMINISTRADOR`, `LECTURA`, `SISTEMAS`, `EDITOR`, `DIRECTOR ESCUELA`, `DIRECTOR OFICINA`, `PRESIDENTE`

**Respuesta `201`:**

```json
{
  "id": "abc123xyz",
  "email": "juan.perez@correounivalle.edu.co",
  "permiso": "LECTURA",
  "estado": "ACTIVO",
  "dependencia_actual": { ... },
  "createdAt": "2026-08-25T15:00:00.000Z",
  "updatedAt": "2026-08-25T15:00:00.000Z",
  "lastLoginAt": "2026-08-25T15:00:00.000Z"
}
```

---

#### `GET /api/usuarios`

Retorna todos los usuarios registrados.

**Respuesta `200`:**

```json
[
  {
    "id": "abc123xyz",
    "email": "juan.perez@correounivalle.edu.co",
    "permiso": "LECTURA",
    "estado": "ACTIVO",
    ...
  }
]
```

---

#### `GET /api/usuarios/:id`

Retorna un usuario por su ID de Firestore.

Ejemplo: `GET /api/usuarios/abc123xyz`. La respuesta contiene todos los campos descritos arriba. Devuelve `404` si no existe.

**Respuesta `200`:** objeto de usuario. **`404`** si no existe.

---

#### `PUT /api/usuarios/:id`

Actualiza parcialmente un usuario. Todos los campos son opcionales.

**Body (ejemplo):**

```json
{
  "permiso": "EDITOR",
  "estado": "INACTIVO"
}
```

**Respuesta `200`:** objeto actualizado. **`404`** si no existe.

El body es parcial: se puede enviar uno o varios campos. Ejemplo:

```json
{
  "permiso": "DIRECTOR ESCUELA",
  "estado": "ACTIVO",
  "dependencia_actual": {
    "escuela_o_oficina_id": "escuela123",
    "departamento_id": "departamento456",
    "seccion_id": "seccion789",
    "ancestros": ["facultad001"]
  }
}
```

---

#### `DELETE /api/usuarios/:id`

Elimina un usuario de la lista blanca.

**Respuesta `200`:**

```json
{ "message": "Usuario eliminado correctamente" }
```

Para conservar el registro, se recomienda usar `PUT` con `estado: "INACTIVO"`; un usuario inactivo no puede autenticarse. `DELETE` elimina permanentemente el documento.

#### Control temporal de edición de credenciales

La ventana de 24 horas queda desactivada actualmente. Se controla mediante la variable de entorno:

```env
CREDENCIALES_RESTRINGIR_EDICION_24H=false
```

Con `false`, las credenciales pueden editarse sin límite de tiempo. Para reactivar la restricción, cambiar a `true` y reiniciar el servidor:

```env
CREDENCIALES_RESTRINGIR_EDICION_24H=true
```

Cuando está activa, la API rechaza con `403` las ediciones posteriores a las primeras 24 horas desde `createdAt`.

#### Nombre del presidente en el correo

Al crear un evento, el backend consulta el correo del presidente y genera su nombre a partir de la parte anterior a `@`. Por ejemplo, `ana.garcia@univalle.edu.co` se muestra como `Ana Garcia` después de “Estimado/a”. También se limpian puntos, guiones y números.

---

### 🏛️ Dependencias

Las dependencias tienen jerarquía: `ESCUELA/OFICINA → DEPARTAMENTO → SECCION`. El campo `padre_id` define el nodo padre; el servidor calcula `ancestros` automáticamente.

#### `POST /api/dependencias`

Crea una dependencia.

**Body:**

```json
{
  "nombre": "Escuela de Ingeniería de Sistemas",
  "tipo": "ESCUELA",
  "padre_id": null
}
```

```json
{
  "nombre": "Departamento de Redes",
  "tipo": "DEPARTAMENTO",
  "padre_id": "<id_escuela>"
}
```

**Tipos válidos:** `ESCUELA`, `OFICINA`, `DEPARTAMENTO`, `SECCION`

> `padre_id` es `null` para raíces (ESCUELA u OFICINA). El campo `ancestros` **no se envía** — el servidor lo calcula solo.

**Respuesta `201`:**

```json
{
  "id": "dep789",
  "nombre": "Departamento de Redes",
  "tipo": "DEPARTAMENTO",
  "padre_id": "esc001",
  "ancestros": ["esc001"],
  "createdAt": "2026-08-25T15:00:00.000Z"
}
```

---

#### `GET /api/dependencias`

Retorna todas las dependencias.

**Respuesta `200`:** array de dependencias.

---

#### `GET /api/dependencias/:id`

Retorna una dependencia por ID.

**Respuesta `200`:** objeto. **`404`** si no existe.

---

#### `PUT /api/dependencias/:id`

Actualiza parcialmente una dependencia. Si se actualiza `padre_id`, el servidor recalcula `ancestros`.

**Body (ejemplo):**

```json
{
  "nombre": "Departamento de Redes y Comunicaciones"
}
```

**Respuesta `200`:** objeto actualizado.

---

#### `DELETE /api/dependencias/:id`

Elimina una dependencia.

> ⚠️ **Falla con `409`** si:
>
> - Tiene dependencias hijas (`padre_id` apunta a esta)
> - Hay profesores adscritos a ella

**Respuesta `200`:**

```json
{ "message": "Dependencia eliminada correctamente" }
```

**Respuesta `409`:**

```json
{ "message": "No se puede eliminar: existen dependencias hijas asociadas" }
```

---

### 👨‍🏫 Profesores

#### `POST /api/profesores`

Crea un profesor. El `numero_identificacion` debe ser único.

**Body:**

```json
{
  "tipo_identificacion": "CEDULA",
  "numero_identificacion": "1234567890",
  "nombres": "Juan Carlos",
  "apellidos": "Pérez Gómez",
  "email_institucional": "juan.perez@correounivalle.edu.co",
  "lugar_nacimiento": "Cali",
  "fecha_nacimiento": "1985-03-15",
  "telefono": "3001234567",
  "fecha_vinculacion": "2010-01-01",
  "foto_url": "https://...",
  "dependencia_actual": {
    "escuela_o_oficina_id": "<id_escuela>",
    "departamento_id": "<id_departamento>",
    "seccion_id": "<id_seccion>",
    "ancestros": ["<id1>", "<id2>"]
  },
  "estado": "ACTIVO"
}
```

> Campos opcionales: `lugar_nacimiento`, `fecha_nacimiento`, `telefono`, `fecha_vinculacion`, `foto_url`, `dependencia_actual.departamento_id`, `dependencia_actual.seccion_id`

> **Tipos de identificación válidos:** `CEDULA`, `PASAPORTE`, `TARJETA_IDENTIDAD`

**Respuesta `201`:** objeto del profesor creado con su `id` de Firestore.

**Respuesta `409`:**

```json
{ "message": "Ya existe un profesor con ese numero de identificacion" }
```

---

#### `GET /api/profesores`

Retorna una página de profesores. La consulta usa un cursor de Firestore, por lo que no carga todos los registros en cada solicitud.

**Query params:**

- `limit` (opcional): cantidad solicitada por página. Por defecto `10`; máximo `100`.
- `pageToken` (opcional): token devuelto por la página anterior en `pagination.nextPageToken`.

**Ejemplos:**

```http
GET /api/profesores
GET /api/profesores?limit=10&pageToken=TOKEN_DEVUELTO
```

**Respuesta `200`:**

```json
{
  "data": [
    {
      "id": "prof_123",
      "tipo_identificacion": "CEDULA",
      "numero_identificacion": "1234567890",
      "nombres": "Juan Carlos",
      "apellidos": "Pérez Gómez",
      "email_institucional": "juan.perez@correounivalle.edu.co"
    }
  ],
  "pagination": {
    "pageSize": 10,
    "hasMore": true,
    "nextPageToken": "TOKEN_PARA_LA_SIGUIENTE_PAGINA"
  }
}
```

Cuando no haya más registros, `hasMore` será `false` y `nextPageToken` será `null`.

**Respuesta `400`:** si el `pageToken` no corresponde a un profesor existente.

---

#### `GET /api/profesores/buscar?search=<texto>`

Busca profesores por coincidencia parcial en el nombre completo o en el número de identificación.

**Ejemplos:**

```http
GET /api/profesores/buscar?search=juan
GET /api/profesores/buscar?search=123456
```

El parámetro `search` es obligatorio. La búsqueda no distingue entre mayúsculas y minúsculas.

**Respuesta `200`:**

```json
[
  {
    "id": "prof_123",
    "tipo_identificacion": "CEDULA",
    "numero_identificacion": "1234567890",
    "nombres": "Juan Carlos",
    "apellidos": "Pérez Gómez",
    "email_institucional": "juan.perez@correounivalle.edu.co"
  }
]
```

**Respuesta `400`:**

```json
{ "message": "El parametro search es obligatorio" }
```

---

#### `GET /api/profesores/:id`

Retorna un profesor por su ID de Firestore.

**Respuesta `200`:** objeto. **`404`** si no existe.

> Esta respuesta incluye `docente_periodos`, que es un array con los periodos docentes asociados al profesor.

**Ejemplo de respuesta `200`:**

```json
{
  "id": "prof_123",
  "tipo_identificacion": "CEDULA",
  "numero_identificacion": "1234567890",
  "nombres": "Juan Carlos",
  "apellidos": "Pérez Gómez",
  "email_institucional": "juan.perez@correounivalle.edu.co",
  "estado": "ACTIVO",
  "docente_periodos": [
    {
      "id": "prof_123_2026-1",
      "profesor_id": "prof_123",
      "periodo_id": "2026-1",
      "tipo_vinculacion": "NOMBRADO",
      "dedicacion": "COMPLETO",
      "categoria_docente": "ASOCIADO",
      "estado": "ACTIVO",
      "nivel": "MAESTRIA",
      "periodo": {
        "id": "2026-1",
        "periodo": "2026-1",
        "createdAt": "2026-08-25T15:00:00.000Z"
      }
    }
  ]
}
```

---

#### `PUT /api/profesores/:id`

Actualiza parcialmente un profesor. Todos los campos son opcionales.

**Body (ejemplo):**

```json
{
  "telefono": "3109876543",
  "estado": "INACTIVO"
}
```

**Respuesta `200`:** objeto actualizado con `updatedAt` renovado.

---

#### `DELETE /api/profesores/:id`

Elimina un profesor.

> ⚠️ **Falla con `409`** si tiene periodos docentes asociados o credenciales asociadas.

**Respuesta `200`:**

```json
{ "message": "Profesor eliminado correctamente" }
```

---

### 📅 Periodos

La colección `periodos` se usa como catálogo oficial para los periodos académicos. El `id` del documento es el mismo valor del periodo, por ejemplo `2026-1`.

#### `POST /api/periodos`

Crea un periodo.

**Body:**

```json
{
  "periodo": "2026-1"
}
```

**Formato válido:** `YYYY-1` o `YYYY-2`

**Respuesta `201`:**

```json
{
  "id": "2026-1",
  "periodo": "2026-1",
  "createdAt": "2026-08-25T15:00:00.000Z"
}
```

**Respuesta `409`:**

```json
{ "message": "Ya existe ese periodo" }
```

---

#### `GET /api/periodos`

Retorna todos los periodos registrados.

**Respuesta `200`:**

```json
[
  {
    "id": "2026-1",
    "periodo": "2026-1",
    "createdAt": "2026-08-25T15:00:00.000Z"
  }
]
```

---

#### `GET /api/periodos/:id`

Retorna un periodo por su ID.

**Ejemplo:** `GET /api/periodos/2026-1`

**Respuesta `200`:** objeto de periodo. **`404`** si no existe.

---

#### `PUT /api/periodos/:id`

Actualiza parcialmente un periodo. En la práctica no se permite cambiar el `periodo` porque ese valor es el ID del documento.

**Body:** puede venir vacío solo si realmente no se desea cambiar nada, pero el backend responderá `400`.

**Respuesta `200`:** objeto actualizado.

**Respuesta `400`:**

```json
{
  "message": "No se permite actualizar el id del periodo. Elimina y crea un nuevo registro."
}
```

---

#### `DELETE /api/periodos/:id`

Elimina un periodo.

> ⚠️ Falla con `409` si existen registros en `docente_periodos` que apunten a ese `periodo_id`.

**Respuesta `200`:**

```json
{ "message": "Periodo eliminado correctamente" }
```

**Respuesta `409`:**

```json
{ "message": "No se puede eliminar: el periodo tiene docentes asociados" }
```

---

### 👩‍🏫 Docente Periodos

Esta colección representa la relación entre un profesor y un periodo académico.

#### `POST /api/docente-periodos`

Crea un registro de docente por periodo.

**Body:**

```json
{
  "profesor_id": "prof_123",
  "periodo_id": "2026-1",
  "tipo_vinculacion": "NOMBRADO",
  "dedicacion": "COMPLETO",
  "categoria_docente": "ASOCIADO",
  "estado": "ACTIVO",
  "nivel": "MAESTRIA"
}
```

**Campos obligatorios:**

- `profesor_id`
- `periodo_id`
- `tipo_vinculacion`
- `dedicacion`
- `categoria_docente`

**Campos opcionales:**

- `estado` tiene default `ACTIVO`
- `nivel`

**Respuesta `201`:**

```json
{
  "id": "prof_123_2026-1",
  "profesor_id": "prof_123",
  "periodo_id": "2026-1",
  "tipo_vinculacion": "NOMBRADO",
  "dedicacion": "COMPLETO",
  "categoria_docente": "ASOCIADO",
  "estado": "ACTIVO",
  "nivel": "MAESTRIA",
  "createdAt": "2026-08-25T15:00:00.000Z",
  "periodo": {
    "id": "2026-1",
    "periodo": "2026-1",
    "createdAt": "2026-08-25T15:00:00.000Z"
  }
}
```

**Posibles errores:**

- `400` si el profesor no existe
- `400` si el periodo no existe
- `409` si ya existe un registro para ese profesor y periodo

---

#### `GET /api/docente-periodos`

Retorna todos los registros de docente-periodo.

**Respuesta `200`:**

```json
[
  {
    "id": "prof_123_2026-1",
    "profesor_id": "prof_123",
    "periodo_id": "2026-1",
    "tipo_vinculacion": "NOMBRADO",
    "dedicacion": "COMPLETO",
    "categoria_docente": "ASOCIADO",
    "estado": "ACTIVO",
    "nivel": "MAESTRIA",
    "periodo": {
      "id": "2026-1",
      "periodo": "2026-1"
    }
  }
]
```

---

#### `GET /api/docente-periodos/profesor/:profesorId`

Retorna todos los periodos docentes asociados a un profesor específico. La
respuesta incluye la información expandida de cada periodo.

**Ejemplo:**

```text
GET /api/docente-periodos/profesor/10015949
```

Si el profesor no tiene registros asociados, devuelve un arreglo vacío (`[]`).

**Respuesta `200`:**

```json
[
  {
    "id": "10015949_2026-1",
    "profesor_id": "10015949",
    "periodo_id": "2026-1",
    "tipo_vinculacion": "NOMBRADO",
    "dedicacion": "COMPLETO",
    "cargo": "ASISTENTE",
    "nivel": "MAESTRIA",
    "estado": "ACTIVO",
    "periodo": {
      "id": "2026-1",
      "periodo": "2026-1"
    }
  }
]
```

---

#### `GET /api/docente-periodos/:id`

Retorna un registro por su ID compuesto.

**Ejemplo:** `GET /api/docente-periodos/prof_123_2026-1`

**Respuesta `200`:** objeto del docente-periodo con el periodo expandido. **`404`** si no existe.

---

#### `PUT /api/docente-periodos/:id`

Actualiza parcialmente un registro.

**No se permite actualizar:**

- `profesor_id`
- `periodo_id`

**Body (ejemplo):**

```json
{
  "estado": "INACTIVO",
  "dedicacion": "PARCIAL"
}
```

**Respuesta `200`:** objeto actualizado con el periodo expandido.

**Respuesta `400`:**

```json
{
  "message": "No se permite actualizar profesor_id o periodo_id. Elimina y crea un nuevo registro."
}
```

---

#### `DELETE /api/docente-periodos/:id`

Elimina un registro de docente-periodo.

**Respuesta `200`:**

```json
{ "message": "DocentePeriodo eliminado correctamente" }
```

---

### 🧾 Asignaciones

La colección `asignaciones` guarda el detalle de actividades asociadas a un `docente_periodo`.  
El ID del documento se construye automáticamente como:

```txt
<profesor_id>_<docente_periodo_id>
```

#### `POST /api/asignaciones`

Crea una asignación para un profesor en un periodo docente.

**Body:**

```json
{
  "profesor_id": "prof_123",
  "docente_periodo_id": "prof_123_2026-1",
  "tipo_actividad": "Docencia",
  "actividad": "ACTIVIDADES DE DOCENCIA",
  "nombre_actividad": "Cátedra de Bases de Datos",
  "detalle_actividad": "Grupo 01, semestre 2026-1",
  "numero_horas": 8,
  "categoria": "DOCENTE"
}
```

**Campos obligatorios:**

- `profesor_id`
- `docente_periodo_id`
- `tipo_actividad`
- `actividad`

**Campos opcionales:**

- `nombre_actividad`
- `detalle_actividad`
- `numero_horas`
- `categoria`

**Valores válidos para `tipo_actividad`:**

- `Administrativas`
- `Comisión`
- `Complementarias`
- `Docencia`
- `Investigación`
- `Extensión`
- `Intelectual`
- `Sin actividades`

**Valores válidos para `actividad`:**

- `ACTIVIDADES ADMINISTRATIVAS`
- `ACTIVIDADES COMPLEMENTARIAS`
- `ACTIVIDADES DE DOCENCIA`
- `ACTIVIDADES DE EXTENSIÓN`
- `ACTIVIDADES DE INVESTIGACIÓN`
- `ACTIVIDADES INTELECTUALES O ARTISTICAS`
- `DOCENTE EN COMISIÓN`
- `SIN ACTIVIDADES`

**Respuesta `201`:**

```json
{
  "id": "prof_123_prof_123_2026-1",
  "profesor_id": "prof_123",
  "docente_periodo_id": "prof_123_2026-1",
  "tipo_actividad": "Docencia",
  "actividad": "ACTIVIDADES DE DOCENCIA",
  "nombre_actividad": "Cátedra de Bases de Datos",
  "detalle_actividad": "Grupo 01, semestre 2026-1",
  "numero_horas": 8,
  "categoria": "DOCENTE",
  "createdAt": "2026-08-27T15:00:00.000Z",
  "periodo": {
    "id": "2026-1",
    "periodo": "2026-1",
    "createdAt": "2026-08-25T15:00:00.000Z"
  }
}
```

**Posibles errores:**

- `400` si `profesor_id` no existe
- `400` si `docente_periodo_id` no existe
- `409` si ya existe una asignación para ese profesor y periodo

---

#### `GET /api/asignaciones/profesor/:profesorId`

Retorna todas las asignaciones asociadas a un profesor específico.

**Ejemplo:** `GET /api/asignaciones/profesor/prof_123`

**Respuesta `200`:**

```json
[
  {
    "id": "prof_123_prof_123_2026-1",
    "profesor_id": "prof_123",
    "docente_periodo_id": "prof_123_2026-1",
    "tipo_actividad": "Docencia",
    "actividad": "ACTIVIDADES DE DOCENCIA",
    "nombre_actividad": "Cátedra de Bases de Datos",
    "detalle_actividad": "Grupo 01, semestre 2026-1",
    "numero_horas": 8,
    "categoria": "DOCENTE",
    "periodo": {
      "id": "2026-1",
      "periodo": "2026-1"
    }
  }
]
```

---

#### `GET /api/asignaciones/resumen-horas`

Retorna el total de horas de un periodo docente y los totales agrupados por categoría y tipo de actividad.

El parámetro `docente_periodo_id` es obligatorio. Los parámetros `categoria` y `tipo_actividad` son opcionales y permiten limitar el cálculo.

**Ejemplo sin filtros:**

```http
GET /api/asignaciones/resumen-horas?docente_periodo_id=prof_123_2026-1
```

**Ejemplo con filtros:**

```http
GET /api/asignaciones/resumen-horas?docente_periodo_id=prof_123_2026-1&categoria=A&tipo_actividad=Docencia
```

**Respuesta `200`:**

```json
{
  "docente_periodo_id": "prof_123_2026-1",
  "filtros": {
    "categoria": null,
    "tipo_actividad": null
  },
  "total_horas_periodo": 40,
  "horas_por_categoria": {
    "A": 24,
    "B": 16
  },
  "horas_por_tipo_actividad": {
    "Docencia": 20,
    "Investigación": 12,
    "Administrativas": 8
  }
}
```

Cuando se envían filtros, el total y ambas agrupaciones se calculan únicamente con las asignaciones que coinciden con esos filtros.

**Respuesta `400`:**

```json
{ "message": "El parametro docente_periodo_id es obligatorio" }
```

Si el profesor no tiene asignaciones, la respuesta es un arreglo vacío: `[]`.

---

### 🎓 Credenciales

La colección `credenciales` guarda la hoja de vida académica del docente (eventos del CCS y factores de puntaje) en **un solo documento por profesor**. El `id` del documento es el mismo `profesor_id`.

Los arrays internos (`eventos_credenciales`, títulos, experiencia, etc.) no son colecciones aparte: viajan embebidos en ese documento.

#### Eventos credenciales y numeración automática

Un evento credencial es el registro padre de los factores que se presentan en esa
inclusión. El servidor asigna automáticamente `numero_evento`; el frontend no debe
enviar ese campo. También asigna el mismo número a todos los factores enviados en
la misma operación:

| Factor | Referencia al evento |
| --- | --- |
| Pregrado y posgrado | `evento_no` |
| Historial de categoría | `inclusion_no` |
| Experiencia de tiempo parcial | `inclusion_no` |
| Hora cátedra | `evento_no` |
| Productividad académica | `inclusion_no` |
| Premios y patentes | `evento_no` |
| Docencia destacada | `evento_no` |
| Extensión destacada | `evento_no` |

Varios factores pueden pertenecer al mismo evento. Por ejemplo, dos títulos de
pregrado y una categoría pueden tener todos la referencia `2`:

```json
{
  "numero_evento": 2,
  "titulos_universitarios": {
    "pregrado": [
      { "titulo": "Medicina", "evento_no": 2 },
      { "titulo": "Música", "evento_no": 2 }
    ]
  },
  "historial_categoria": [
    { "inclusion_no": 2, "categoria": "A" }
  ]
}
```

`ultimo_numero_evento` es un número entero almacenado en el documento de
credenciales. Empieza en `0` y se actualiza al número asignado más reciente. No es
un arreglo y no debe calcularse ni incrementarse en el frontend.

#### `GET /api/credenciales/:profesorId/proximo-evento`

Devuelve una vista previa del número que probablemente recibirá el siguiente evento.
Esta consulta no reserva ni crea el evento; el número definitivo se asigna al
confirmar mediante una transacción en el servidor.

**Respuesta `200`:**

```json
{
  "ultimo_numero_evento": 1,
  "proximo_numero_evento": 2
}
```

El frontend puede mostrar `Se creará el evento No. 2` antes de abrir el formulario o
antes de pedir confirmación. Si otro usuario crea un evento antes de confirmar, el
frontend debe mostrar el número retornado por la respuesta de creación, que siempre
es la fuente definitiva.

#### Puntajes por evento y acumulados

El servidor calcula los puntajes derivados después de agrupar los registros por su
referencia `evento_no` o `inclusion_no`. Cada evento contiene cuatro factores:

- `puntos_evento`: puntos nuevos que se reconocen en ese evento para el factor.
- `total_acumulado`: suma de los `puntos_evento` de ese factor desde el primer evento
  hasta el evento actual.

Por ejemplo, si categoría obtiene 38 puntos en el evento 1 y 10 puntos en el evento
2, el resultado es:

```json
{
  "evento_1": {
    "categoria": { "puntos_evento": 38, "total_acumulado": 38 }
  },
  "evento_2": {
    "categoria": { "puntos_evento": 10, "total_acumulado": 48 }
  }
}
```

Los totales del evento se calculan así:

```text
eventos_credenciales[].puntos_evento
  = suma de los puntos nuevos de los cuatro factores

eventos_credenciales[].total_acumulado
  = suma de los acumulados actuales de los cuatro factores

resumen_puntos.total_acumulado
  = total acumulado del último evento
```

Los premios, patentes, docencia destacada y extensión destacada hacen parte de
`productividad_academica`. Sus puntos se incluyen tanto en el factor de productividad
de cada evento como en `resumen_puntos.productividad_academica`.

El frontend no debe enviar `factores_puntaje`, `puntos_evento`, `total_acumulado` ni
`resumen_puntos`; el backend los recalcula para evitar acumulados inconsistentes.

#### `POST /api/credenciales/:profesorId/eventos`

Crea un evento y sus factores asociados de forma atómica. Si la petición se repite
simultáneamente, Firestore garantiza que cada transacción reciba un número diferente.

El frontend debe enviar los datos del evento dentro de `evento` y los factores sin
`numero_evento`, `evento_no` ni `inclusion_no`:

```json
{
  "evento": {
    "clase": "Inclusión",
    "dedicacion": "A - T.C.",
    "categoria": "A",
    "soporte": {
      "acta_ccs": "20",
      "fecha": "2026-09-14T00:00:00Z",
      "correo_presidente": "presidente@correounivalle.edu.co"
    }
  },
  "titulos_universitarios": {
    "pregrado": [
      {
        "id": "tit_1",
        "fecha_inicio": "2010-01-01T00:00:00Z",
        "fecha_fin": "2014-04-23T00:00:00Z",
        "titulo": "Medicina",
        "tipo_pregrado": "MEDICINA_O_MUSICA",
        "institucion_lugar": "Universidad del Valle",
        "fecha_grado": "2014-04-23T00:00:00Z"
      },
      {
        "id": "tit_2",
        "fecha_inicio": "2015-01-01T00:00:00Z",
        "fecha_fin": "2019-04-23T00:00:00Z",
        "titulo": "Música",
        "tipo_pregrado": "MEDICINA_O_MUSICA",
        "institucion_lugar": "Universidad del Valle",
        "fecha_grado": "2019-04-23T00:00:00Z"
      }
    ]
  },
  "historial_categoria": [
    {
      "id": "cat_1",
      "fecha": "2026-09-14T00:00:00Z",
      "categoria": "A"
    }
  ]
}
```

**Respuesta `201`:**

```json
{
  "numero_evento": 2,
  "credenciales": {
    "ultimo_numero_evento": 2,
    "eventos_credenciales": [
      { "numero_evento": 2, "clase": "Inclusión" }
    ],
    "titulos_universitarios": {
      "pregrado": [
        { "id": "tit_1", "evento_no": 2 },
        { "id": "tit_2", "evento_no": 2 }
      ]
    },
    "historial_categoria": [
      { "id": "cat_1", "inclusion_no": 2 }
    ]
  }
}
```

El frontend debe usar `numero_evento` de la respuesta para actualizar su estado y
no el valor mostrado previamente en la vista previa.

#### Presidente, firma y notificación por correo

Al crear un evento, `evento.soporte.correo_presidente` se normaliza y se registra
automáticamente en `usuarios` como usuario `ACTIVO` con permiso `PRESIDENTE`, si
no existía. Si el correo ya existe con otro permiso, la creación responde `409`.

Después de guardar el evento, el backend envía una notificación por correo al
presidente. Por ahora no se guardan registros de envío ni se hacen reintentos; si
el correo falla, el evento se conserva y el error se registra en el servidor.

El envío requiere Nodemailer y estas variables en `.env`:

```env
SMTP_USER=notificaciones@gmail.com
SMTP_PASSWORD=contraseña_de_aplicación_de_google
FRONTEND_URL=https://tu-frontend.com
```

Se usa Gmail mediante `service: 'gmail'`. `SMTP_PASSWORD` debe ser una contraseña
de aplicación, no la contraseña normal de la cuenta, y nunca debe subirse al
repositorio.

Para agregar la firma existe una ruta exclusiva:

```http
PATCH /api/credenciales/:profesorId/eventos/:numeroEvento/firma
```

Body:

```json
{ "firma_presidente_url": "https://.../firma.png" }
```

El backend solo permite esta operación a usuarios con permiso `PRESIDENTE` y cuyo
correo coincida con `correo_presidente` del evento. La ruta de generación de
destinos de carga también rechaza `FIRMA_PRESIDENTE` para otros permisos. El
frontend puede ocultar la opción de firma, pero estas validaciones del backend son
las que garantizan la seguridad.

#### `POST /api/credenciales`

Crea las credenciales de un profesor. El `profesor_id` debe existir en `profesores` y no puede repetirse.

**Body (mínimo):**

```json
{
  "profesor_id": "prof_123"
}
```

Los arrays vacíos y objetos por defecto los completa el servidor si no se envían.

**Body (completo, ejemplo):**

```json
{
  "profesor_id": "prof_123",
  "resumen_puntos": {
    "titulos_universitarios": 298.0,
    "categoria": 58.0,
    "experiencia_calificada": 40.27,
    "productividad_academica": 13.47,
    "total_acumulado": 409.7,
    "fecha_ultima_actualizacion": "2026-07-09T00:00:00Z"
  },
  "eventos_credenciales": [
    {
      "numero_evento": 1,
      "clase": "Inclusión",
      "dedicacion": "A - T.C.",
      "factores_puntaje": {
        "titulos_universitarios": { "puntos_evento": 218.0, "total_acumulado": 218.0 },
        "categoria": { "puntos_evento": 37.0, "total_acumulado": 37.0 },
        "experiencia_calificada": { "puntos_evento": 1.27, "total_acumulado": 1.27 },
        "productividad_academica": { "puntos_evento": 6.67, "total_acumulado": 6.67 }
      },
      "puntos_evento": 262.94,
      "total_acumulado": 262.94,
      "soporte": {
        "acta_ccs": "20",
        "fecha": "2022-06-30T00:00:00Z",
        "firma_presidente_url": "https://firebasestorage.googleapis.com/.../firma_20.png"
      }
    }
  ],
  "titulos_universitarios": {
    "pregrado": [
      {
        "id": "tit_1",
        "evento_no": 1,
        "fecha_inicio": "2010-01-01T00:00:00Z",
        "fecha_fin": "2014-04-23T00:00:00Z",
        "titulo": "Nutricionista - Dietista",
        "tipo_pregrado": "OTROS_PROFESIONALES",
        "institucion_lugar": "Universidad Nacional de Colombia, Bogotá",
        "fecha_grado": "2014-04-23T00:00:00Z"
      }
    ],
    "posgrado": [
      {
        "id": "tit_2",
        "evento_no": 1,
        "fecha_inicio": "2018-01-01T00:00:00Z",
        "fecha_fin": "2020-07-17T00:00:00Z",
        "titulo": "Magíster en Políticas Públicas",
        "tipo_posgrado": "MAESTRIA",
        "institucion_lugar": "Universidad del Valle, Cali",
        "fecha_grado": "2020-07-17T00:00:00Z"
      }
    ]
  },
  "historial_categoria": [
    {
      "inclusion_no": 1,
      "fecha": "2022-06-30T00:00:00Z",
      "categoria": "A"
    }
  ],
  "experiencia_calificada": {
    "tiempo_parcial": [
      {
        "id": "exp_tp_1",
        "inclusion_no": 2,
        "fecha_inicio": "2019-01-28T00:00:00Z",
        "fecha_fin": "2019-06-12T00:00:00Z",
        "cargo": "Docente - Ocasional",
        "tipo_experiencia": "DOCENCIA",
        "codigo_dedicacion": "1",
        "institucion_lugar": "Institución Universitaria Escuela Nacional del Deporte",
        "anios_o_meses": "4M"
      }
    ],
    "hora_catedra": [
      {
        "id": "exp_hc_1",
        "evento_no": 1,
        "fecha_inicio": "2022-01-24T00:00:00Z",
        "fecha_fin": "2022-06-05T00:00:00Z",
        "institucion_lugar": "Pontificia Universidad Javeriana - Cali"
      }
    ]
  },
  "productividad_academica": [
    {
      "id": "prod_1",
      "inclusion_no": 1,
      "trabajo_no": 3,
      "titulo": "Prácticas alimentarias de familias afrodescendientes...",
      "publicacion_detalle": "Promoc. Salud. 2022; 27 (1): 143-158",
      "numero_autores": 4,
      "clase": "1",
      "tipo_texto": "Ar",
      "articulo_revista": "B"
    }
  ],
  "premios_y_patentes": [
    {
      "id": "prem_1",
      "evento_no": 1,
      "premio_no": 1,
      "tipo": "PREMIO",
      "descripcion": "Premio Nacional de Investigación",
      "fecha": "2024-05-10T00:00:00Z"
    }
  ],
  "docencia_destacada": [
    {
      "id": "doc_1",
      "evento_no": 5,
      "semestre": 2,
      "anio": 2024,
      "asignatura": "Nutrición y Salud - 402007C",
      "fecha_solicitud": "2025-03-02T00:00:00Z"
    }
  ],
  "extension_destacada": []
}
```

**Campos / valores relevantes (NUEVOS ENUMS PARA CÁLCULO AUTOMÁTICO):**
- `titulos_universitarios.pregrado[].tipo_pregrado`: `MEDICINA_O_MUSICA`, `OTROS_PROFESIONALES`
- `titulos_universitarios.posgrado[].tipo_posgrado`: `ESPECIALIZACION`, `ESPECIALIZACION_CLINICA`, `MAESTRIA`, `DOCTORADO`
- `experiencia_calificada.tiempo_parcial[].tipo_experiencia`: `INVESTIGACION`, `DOCENCIA`, `DIRECCION`, `OTRA_PROFESIONAL`
- `productividad_academica[].tipo_texto`: `L`, `AL`, `Ar`, `T`
- `productividad_academica[].numero_autores`: Número entero, mínimo 1.
- `premios_y_patentes[].tipo`: `PREMIO`, `PATENTE`
- `eventos_credenciales[].clase`: `Inclusión`, `Ascenso`, `Actualización`
- `historial_categoria[].categoria`: `A`, `B`, `C`, `D`
- `experiencia_calificada.tiempo_parcial[].codigo_dedicacion`: `1`, `2`

`experiencia_calificada.tiempo_parcial[].anios_o_meses` se calcula automáticamente
en el backend usando `fecha_inicio` y `fecha_fin`. No es necesario enviarlo en el
body. Si la duración es menor a un año, se devuelve como meses enteros con la
letra `M` (por ejemplo, `6M`). Si es de un año o más, se devuelve en años con
un máximo de un decimal y sin letra (por ejemplo, `1.5`).

> **Nota importante:** El cliente ya NO necesita enviar los campos `puntos`, `acumulado`, `total_con_tope`, ni `resumen_puntos`. Todos estos campos son calculados automáticamente por el `PuntajeService` del servidor.

**Respuesta `201`:**

```json
{
  "id": "prof_123",
  "profesor_id": "prof_123",
  "resumen_puntos": { ... },
  "eventos_credenciales": [ ... ],
  "titulos_universitarios": { "pregrado": [ ... ], "posgrado": [ ... ] },
  "historial_categoria": [ ... ],
  "experiencia_calificada": { "tiempo_parcial": [ ... ], "hora_catedra": [ ... ] },
  "productividad_academica": [ ... ],
  "premios_y_patentes": [],
  "docencia_destacada": [ ... ],
  "extension_destacada": [],
  "updatedAt": "2026-09-01T20:00:00.000Z"
}
```

**Posibles errores:**

- `400` si el profesor no existe
- `409` si ya existen credenciales para ese profesor

---

#### `GET /api/credenciales`

Retorna todas las credenciales registradas.

**Respuesta `200`:** array de documentos de credenciales.

---

#### `GET /api/credenciales/:profesorId`

Retorna las credenciales de un profesor. El parámetro es el **ID del profesor** (mismo `id` del documento en Firestore).

**Ejemplo:** `GET /api/credenciales/prof_123`

**Respuesta `200`:** objeto de credenciales. **`404`** si no existe.

**Ejemplo completo de respuesta `200` (todos los campos posibles):**

```json
{
  "id": "prof_123",
  "profesor_id": "prof_123",
  "resumen_puntos": {
    "titulos_universitarios": 223,
    "categoria": 58,
    "experiencia_calificada": 18,
    "productividad_academica": 26,
    "total_acumulado": 308.5,
    "fecha_ultima_actualizacion": "2026-09-01T20:00:00.000Z"
  },
  "eventos_credenciales": [
    {
      "numero_evento": 1,
      "clase": "Inclusión",
      "dedicacion": "A - T.C.",
      "factores_puntaje": {
        "titulos_universitarios": { "puntos_evento": 218, "total_acumulado": 218 },
        "categoria": { "puntos_evento": 37, "total_acumulado": 37 },
        "experiencia_calificada": { "puntos_evento": 8, "total_acumulado": 8 },
        "productividad_academica": { "puntos_evento": 20, "total_acumulado": 20 }
      },
      "puntos_evento": 283,
      "total_acumulado": 283,
      "soporte": {
        "acta_ccs": "20",
        "fecha": "2022-06-30T00:00:00Z",
        "firma_presidente_url": "https://storage.googleapis.com/.../firma_20.png"
      }
    }
  ],
  "titulos_universitarios": {
    "pregrado": [
      {
        "id": "tit_1",
        "evento_no": 1,
        "fecha_inicio": "2010-01-01T00:00:00Z",
        "fecha_fin": "2014-04-23T00:00:00Z",
        "titulo": "Nutricionista - Dietista",
        "tipo_pregrado": "OTROS_PROFESIONALES",
        "institucion_lugar": "Universidad Nacional de Colombia, Bogotá",
        "fecha_grado": "2014-04-23T00:00:00Z",
        "puntos": 178,
        "acumulado": 178
      }
    ],
    "posgrado": [
      {
        "id": "tit_2",
        "evento_no": 1,
        "fecha_inicio": "2018-01-01T00:00:00Z",
        "fecha_fin": "2020-07-17T00:00:00Z",
        "titulo": "Magíster en Políticas Públicas",
        "tipo_posgrado": "MAESTRIA",
        "institucion_lugar": "Universidad del Valle, Cali",
        "fecha_grado": "2020-07-17T00:00:00Z",
        "puntos": 40,
        "acumulado": 40
      }
    ]
  },
  "historial_categoria": [
    {
      "inclusion_no": 1,
      "fecha": "2022-06-30T00:00:00Z",
      "categoria": "B",
      "puntos": 58
    }
  ],
  "experiencia_calificada": {
    "tiempo_parcial": [
      {
        "id": "exp_tp_1",
        "inclusion_no": 2,
        "fecha_inicio": "2019-01-28T00:00:00Z",
        "fecha_fin": "2019-06-12T00:00:00Z",
        "cargo": "Docente - Ocasional",
        "tipo_experiencia": "DOCENCIA",
        "codigo_dedicacion": "1",
        "institucion_lugar": "Institución Universitaria Escuela Nacional del Deporte",
        "anios_o_meses": "4M",
        "puntos_anio": 4,
        "puntos": 1.5,
        "total_acumulado": 1.5,
        "total_con_tope": 1.5
      }
    ],
    "hora_catedra": [
      {
        "id": "exp_hc_1",
        "evento_no": 1,
        "fecha_inicio": "2022-01-24T00:00:00Z",
        "fecha_fin": "2022-06-05T00:00:00Z",
        "institucion_lugar": "Pontificia Universidad Javeriana - Cali",
        "puntos_h_s_s": 1,
        "total_h_s_s_periodo": 10,
        "puntos": 10,
        "total_acumulado": 10,
        "total_con_tope": 10
      }
    ]
  },
  "productividad_academica": [
    {
      "id": "prod_1",
      "inclusion_no": 1,
      "trabajo_no": 3,
      "titulo": "Prácticas alimentarias de familias afrodescendientes",
      "publicacion_detalle": "Promoc. Salud. 2022; 27 (1): 143-158",
      "numero_autores": 1,
      "clase": "1",
      "tipo_texto": "Ar",
      "articulo_revista": "B",
      "libro": 0,
      "puntaje_acumulado": 15
    }
  ],
  "premios_y_patentes": [
    {
      "id": "prem_1",
      "evento_no": 1,
      "premio_no": 1,
      "tipo": "PREMIO",
      "descripcion": "Premio Nacional de Investigación",
      "fecha": "2024-05-10T00:00:00Z",
      "puntaje_parcial": 15,
      "puntaje_acumulado": 15
    }
  ],
  "docencia_destacada": [
    {
      "id": "doc_1",
      "evento_no": 5,
      "semestre": 2,
      "anio": 2024,
      "asignatura": "Nutrición y Salud - 402007C",
      "fecha_solicitud": "2025-03-02T00:00:00Z",
      "puntos_evento": 3,
      "acumulado_puntos": 3
    }
  ],
  "extension_destacada": [
    {
      "id": "ext_1",
      "evento_no": 5,
      "semestre": 2,
      "anio": 2024,
      "actividad": "Jornada de promoción de la salud",
      "fecha_solicitud": "2025-03-02T00:00:00Z",
      "puntos_evento": 3,
      "acumulado_puntos": 3
    }
  ],
  "createdAt": "2026-09-01T20:00:00.000Z",
  "updatedAt": "2026-09-01T20:00:00.000Z"
}
```

**Ejemplo de respuesta `200`:**

Los campos calculados por el servidor llegan dentro de cada registro del factor. El
campo acumulado de cada registro representa el total acumulado hasta ese registro.

```json
{
  "titulos_universitarios": {
    "pregrado": [
      {
        "tipo_pregrado": "MEDICINA_O_MUSICA",
        "puntos": 183,
        "acumulado": 183
      }
    ],
    "posgrado": [
      {
        "tipo_posgrado": "MAESTRIA",
        "fecha_inicio": "2020-01-01",
        "fecha_fin": "2022-01-01",
        "puntos": 40,
        "acumulado": 40
      }
    ]
  },
  "historial_categoria": [
    {
      "categoria": "B",
      "puntos": 58
    }
  ],
  "experiencia_calificada": {
    "tiempo_parcial": [
      {
        "tipo_experiencia": "DOCENCIA",
        "puntos_anio": 4,
        "puntos": 8,
        "total_acumulado": 8,
        "total_con_tope": 8
      }
    ],
    "hora_catedra": [
      {
        "total_h_s_s_periodo": 10,
        "puntos_h_s_s": 1,
        "puntos": 10,
        "total_acumulado": 10,
        "total_con_tope": 10
      }
    ]
  },
  "productividad_academica": [
    {
      "tipo_texto": "L",
      "numero_autores": 1,
      "puntaje_acumulado": 20
    }
  ],
  "premios_y_patentes": [
    {
      "tipo": "PATENTE",
      "puntaje_parcial": 25,
      "puntaje_acumulado": 25
    }
  ],
  "docencia_destacada": [
    {
      "puntos_evento": 3,
      "acumulado_puntos": 3
    }
  ],
  "extension_destacada": [
    {
      "puntos_evento": 3,
      "acumulado_puntos": 3
    }
  ],
  "resumen_puntos": {
    "titulos_universitarios": 223,
    "categoria": 58,
    "experiencia_calificada": 18,
    "productividad_academica": 26,
    "total_acumulado": 350
  }
}
```

Para consumirlos en el frontend, las rutas principales son:

- Pregrado: `titulos_universitarios.pregrado[].acumulado`
- Posgrado: `titulos_universitarios.posgrado[].acumulado`
- Categoría: `historial_categoria[].puntos`
- Experiencia tiempo parcial: `experiencia_calificada.tiempo_parcial[].total_acumulado` o `total_con_tope`
- Hora cátedra: `experiencia_calificada.hora_catedra[].total_acumulado` o `total_con_tope`
- Productividad: `productividad_academica[].puntaje_acumulado`
- Premios y patentes: `premios_y_patentes[].puntaje_acumulado`
- Docencia destacada: `docencia_destacada[].acumulado_puntos`
- Extensión destacada: `extension_destacada[].acumulado_puntos`
- Total general: `resumen_puntos.total_acumulado`

---

#### `PUT /api/credenciales/:profesorId`

Mantiene compatibilidad con actualizaciones parciales existentes. Todos los campos son opcionales, **excepto que no se permite cambiar `profesor_id`**. Para nuevas integraciones se recomienda usar `PATCH`.

Para agregar un título, un evento o un ítem de experiencia, envía el array (o el objeto anidado) completo con el nuevo elemento incluido.

**Body (ejemplo):**

```json
{
  "resumen_puntos": {
    "titulos_universitarios": 298.0,
    "categoria": 58.0,
    "experiencia_calificada": 40.27,
    "productividad_academica": 13.47,
    "total_acumulado": 409.7,
    "fecha_ultima_actualizacion": "2026-07-09T00:00:00Z"
  },
  "docencia_destacada": [
    {
      "id": "doc_1",
      "evento_no": 5,
      "semestre": 2,
      "anio": 2024,
      "asignatura": "Nutrición y Salud - 402007C",
      "fecha_solicitud": "2025-03-02T00:00:00Z",
      "puntos_evento": 3.0,
      "acumulado_puntos": 5.0
    }
  ]
}
```

**Respuesta `200`:** objeto actualizado con `updatedAt` renovado.

**Respuesta `400`:**

```json
{
  "message": "No se permite actualizar profesor_id. Elimina y crea un nuevo registro."
}
```

#### `PATCH /api/credenciales/:profesorId`

Actualiza parcialmente las credenciales. Esta es la ruta recomendada para guardar un
factor individual, por ejemplo una categoría o un título. Los campos que no se envían
se conservan en el servidor.

Los arrays enviados reemplazan únicamente el array de ese factor. Por ejemplo, para
guardar categorías se envía `historial_categoria`, y no es necesario enviar títulos,
experiencia ni productividad:

```json
{
  "historial_categoria": [
    {
      "id": "cat_1",
      "inclusion_no": 1,
      "fecha": "2022-06-30T00:00:00Z",
      "categoria": "A"
    }
  ]
}
```

Para guardar pregrado se envía el objeto de títulos con el array de pregrado. El
`posgrado` existente se conserva si no se incluye:

```json
{
  "titulos_universitarios": {
    "pregrado": [
      {
        "id": "tit_1",
        "evento_no": 1,
        "fecha_inicio": "2010-01-01T00:00:00Z",
        "fecha_fin": "2014-04-23T00:00:00Z",
        "titulo": "Nutricionista - Dietista",
        "tipo_pregrado": "OTROS_PROFESIONALES",
        "institucion_lugar": "Universidad Nacional de Colombia, Bogotá",
        "fecha_grado": "2014-04-23T00:00:00Z"
      }
    ]
  }
}
```

El backend calcula `puntos`, `acumulado`, `resumen_puntos` y los demás campos
calculados. El frontend no necesita enviarlos. `puntos` en `historial_categoria`
también es opcional y se recalcula según la categoría.

Para crear un evento nuevo se recomienda usar `POST /api/credenciales/:profesorId/eventos`.
En esa ruta el backend asigna automáticamente `numero_evento`, `evento_no` e
`inclusion_no`. La ruta `PATCH` continúa disponible para actualizaciones parciales
de datos existentes; cuando se use directamente, los campos de referencia deben
corresponder a un evento ya existente.

**Premios y patentes:** el identificador depende de `tipo`:

```json
{
  "premios_y_patentes": [
    {
      "id": "prem_1",
      "evento_no": 1,
      "premio_no": 1,
      "tipo": "PREMIO",
      "descripcion": "Premio Nacional de Investigación",
      "fecha": "2024-05-10T00:00:00Z"
    },
    {
      "id": "pat_1",
      "evento_no": 2,
      "patente_no": 1,
      "tipo": "PATENTE",
      "descripcion": "Patente de invención",
      "fecha": "2025-02-10T00:00:00Z"
    }
  ]
}
```

Un registro `PREMIO` requiere `premio_no`; un registro `PATENTE` requiere
`patente_no`. No se debe enviar el campo del otro tipo. Osea que ahora segun el tipo es premio_no o patente_no

---

#### `DELETE /api/credenciales/:profesorId`

Elimina las credenciales del profesor. No elimina al profesor.

**Ejemplo:** `DELETE /api/credenciales/prof_123`

**Respuesta `200`:**

```json
{ "message": "Credenciales eliminadas correctamente" }
```

---

## Respuestas de error comunes

| Código | Causa                                                                  |
| ------ | ---------------------------------------------------------------------- |
| `400`  | Validación fallida (Zod) — la respuesta incluye `errors[]` con detalle |
| `400`  | IDs de dependencia referenciados no existen en Firestore               |
| `400`  | No se enviaron campos para actualizar                                  |
| `401`  | Token ausente, expirado o inválido                                     |
| `403`  | Usuario no en lista blanca o inactivo                                  |
| `404`  | Recurso no encontrado                                                  |
| `409`  | Conflicto de integridad referencial                                    |
| `500`  | Error interno del servidor                                             |

**Formato de error de validación (`400`):**

```json
{
  "message": "Error de validacion",
  "errors": [
    {
      "path": ["email"],
      "message": "Debe ser un correo valido"
    }
  ]
}
```

---

## Reglas de puntaje

1.1. PREGRADO
Por titulos universitarios en:
a. Medicina o composición musical,183 ptos.
b. Demás profesionales, 178 ptos.

1.2 POSTGRADO
(máximo puntaje acumulable 140 ptos)

a. Por titulos de especialización entre 1 y 2
años............................ Hasta 20 ptos.
Por año adicional o varias especializ. ( 10 ptos c/u)
Solo se reconocen hasta 2 especializaciones.
................................................................. Hasta 30 puntos.
En Medicina ( cada año) 15 ptos................Hasta 75 ptos
b. Por Título de Magister o Maestria,....hasta 40 ptos.
Por varios títulos (20 ptos adicionales)...hasta 60 ptos.
Por Magister o Maestria y especializaciónes sólo se
podrá acumular .................................... Hasta 60 puntos.
c. Por título de P¨HD o Doctorado...........hasta 80 ptos.
Varios títulos (40 puntos adicionales)..hasta 12o ptos
d. Para especializaciones clinicas en medicina humana y odontología 15 puntos por año...........hasta 75 ptos.

CATEGORIAS
A. Prof.Auxiliar 37 Ptos B. Prof.Asistente 58 Ptos
C-Prof.Asociado 74 Ptos D. Prof. Titular 96 Ptos.

\*\* C.D. Codigo de Dedicación

1. Tiempo Completo 2. Medio tiempo

2.1. Para quienes ingresan o reingresan:
a. En investigación en Instituciones dedicadas a ésta, en
cualquier campo de la ciencia, la técnica,las humanidades,
el arte o la pedagogía,...................................hasta 6 ptos/año.
b. Docencia Universitaria.......................... hasta 4 ptos/año.
c. En cargos de dirección académica en empresas o enti-
dades de reconocida calidad ................... Hasta 4 ptos/año.
d. Experiencia profesional calificada diferente a la dodente
............................................................................... Hasta 3 ptos/año.
Los años de estudios de postgrado no se contabilizan para
efectos de acreditación de puntaje, salvo para medicina y
odontologia.
El máximo puntaje que se podrá asignar por categoría,
Será:
Prof. Auxiliar 20 ptos. Prof. Asociado 90 ptos.
Prof. Asistente 45 Ptos Prof.Titular 120 Ptos.

Hora Catedra

Los puntos se asignan por cada hora/semana/semestre
(H/S/S)

El máximo puntaje que se podrá asignar por
categoría, será:

Prof. Auxiliar 20 ptos.
Prof. Asistente 45 ptos.
Prof. Asociado 90 ptos.
Prof, Titular 120 ptos.

PUBLICACIONES EN REVISTAS

![Reglas de puntajes](image.png)

CLASE TIPO TEXTO

1. Full Paper L : Libro AL: Artic. Libro |
2. Short Comunication Ar: Artc. Revista
3. Otras modalidades T: traducción
   LIBROS
4. Libros de investigación..............hasta 20 ptos
5. Libros de texto...........................hasta 15 ptos
   3.Libros de ensayo........................hasta 15 ptos
   4, Traducciones de libro................hasta 15 ptos.
   RESTRICCION DE PUNTAJES SEGÚN
   No. DE AUTORES

- Hasta 3 autores : Puntaje total cada uno.
- De 4 a 5 autores: 1/2 del punt.asignado a la public
- 6 ó más autores: Punt. Asig. A la publicación divido
  en la mitad del número de autores.

Por premios Nacionales e Inernacionales

Si el premio tiene diversas categorias o niveles , se graduan
los topes con base en las jerarquías del premio.
Hasta ...................................................................... 15 ptos.

PATENTES
Hasta.................................................................... 25 ptos.

DOCENCIA Y EXTENSION DESTACADAS

LOS PUNTOS OBTENIDOS POR DOCENCIA Y/O EXTENSION DESTACADA SE ADICIONAN AL ITEM DE PRODUCTiVIDAD ACADEMICA EN LA INCLUSION CORRESPONDIENTE QUE SE PRESENTA EN LA PAGINA NO. 1.

Los puntos seran asignados una (1) vez por año teniendo en cuenta la categoría (Res o73 -03 C.A:):

Profesor Titular Hasta 5 Puntos
Profesor Asociado Hasta 4 Puntos
Profesor Asistente Hasta 3 Puntos
Profesor Auxiliar Hasta 2 Puntos

---

---

## Relación entre modelos

```
Dependencia (ESCUELA/OFICINA)
  └── Dependencia (DEPARTAMENTO)  [padre_id → Escuela]
        └── Dependencia (SECCION) [padre_id → Departamento]

Profesor
  └── dependencia_actual → { escuela_o_oficina_id, departamento_id, seccion_id, ancestros }

DocentePeriodo
  └── profesor_id → Profesor

Credenciales (1 documento por profesor; id = profesor_id)
  └── profesor_id → Profesor
  └── eventos, títulos, categoría, experiencia, productividad, premios, docencia y extensión (embebidos)
```

## Reglas de integridad

- No se crea `Profesor` si los IDs en `dependencia_actual` no existen en Firestore.
- No se crea `DocentePeriodo` con `profesor_id` inexistente.
- No se crea `DocentePeriodo` con `periodo_id` inexistente.
- No se elimina `Dependencia` si tiene hijas o profesores asociados.
- No se elimina `Profesor` si tiene periodos docentes asociados.
- No se elimina `Profesor` si tiene credenciales asociadas.
- No se crea `Credenciales` con `profesor_id` inexistente.
- No se crea un segundo documento de `Credenciales` para el mismo profesor.
- En `Credenciales` no se puede cambiar `profesor_id` en update (eliminar y recrear).
- No se elimina `Periodo` si tiene `docente_periodos` asociados.
- En `DocentePeriodo` no se puede cambiar `profesor_id` ni `periodo_id` en update (eliminar y recrear).
- En `Asignaciones` no se puede cambiar `profesor_id` ni `docente_periodo_id` en update (eliminar y recrear).

---

## Ejecutar el proyecto

## Estadísticas del dashboard

El backend mantiene un resumen incremental en la colección Firestore
`estadisticas_dashboard/dashboard`. Este documento se actualiza al crear,
modificar o eliminar credenciales. Los contadores de profesores se calculan
usando el último periodo configurado (por defecto `2026-2`).

### `GET /api/estadisticas/dashboard`

Devuelve el resumen listo para las gráficas:

Admite filtros opcionales combinables mediante query string:

```text
GET /api/estadisticas/dashboard?periodo=2026-2
GET /api/estadisticas/dashboard?periodo=2026-2&dedicacion=COMPLETO
GET /api/estadisticas/dashboard?periodo=2026-2&escuela_id=escuela_1&cargo=ASISTENTE
```

Parámetros disponibles: `periodo`, `escuela_id`, `tipo_vinculacion`,
`dedicacion`, `cargo` y `nivel`. Los valores deben coincidir con los valores
guardados en los modelos, por ejemplo `COMPLETO`, `NOMBRADO`, `ASISTENTE` o
`MAESTRIA`.

Sin filtros, el endpoint devuelve directamente el resumen almacenado. Cuando se
envía al menos un filtro, el backend consulta los docentes del periodo,
selecciona los profesores que cumplen todas las condiciones y recalcula las
estadísticas de profesores, factores y eventos para ese subconjunto. La respuesta
mantiene exactamente la misma estructura, por lo que el frontend no necesita
otra forma de procesarla.

```json
{
  "periodo_profesores": "2026-2",
  "profesores": {
    "total": 1000,
    "por_escuela": { "escuela_id": 25 },
    "por_tipo_vinculacion": { "NOMBRADO": 400 },
    "por_dedicacion": { "COMPLETO": 300 },
    "por_cargo": { "ASISTENTE": 200 },
    "por_nivel": { "MAESTRIA": 350 }
  },
  "factores": {
    "pregrado": 500,
    "posgrado": 700,
    "categoria": 450,
    "tiempo_parcial": 300,
    "hora_catedra": 250,
    "productividad_academica": 600,
    "premios": 80,
    "patentes": 20,
    "extension_destacada": 150,
    "docencia_destacada": 200
  },
  "eventos": {
    "total": 900,
    "por_anio": { "2022": 100, "2023": 180 },
    "por_clase": { "1": 300, "2": 250 },
    "por_anio_y_clase": {
      "2022": { "1": 40, "2": 35, "3": 25 },
      "2023": { "1": 60, "2": 70, "3": 50 }
    }
  },
  "actualizado_en": "2026-10-15T00:00:00.000Z"
}
```

`por_escuela` usa el ID de la dependencia; el frontend puede consultar
`GET /api/dependencias` para mostrar el nombre. Los factores cuentan registros,
no profesores únicos. Por ejemplo, un profesor con dos títulos de posgrado suma
dos en `posgrado`.

`eventos.por_anio_y_clase` permite graficar cuántos eventos de cada clase hubo
por año. Las claves externas son años y las internas son clases. Por ejemplo,
`eventos.por_anio_y_clase["2022"]["1"]` representa los eventos de clase 1
realizados en 2022.

Cuando se crea, edita o elimina un documento de `docente_periodos`, se actualizan
incrementalmente `por_tipo_vinculacion`, `por_dedicacion`, `por_cargo` y
`por_nivel`, siempre que el registro pertenezca al periodo almacenado en
`periodo_profesores` (inicialmente `2026-2`). Los registros de otros periodos no
afectan esos contadores.

Cuando se crea o elimina un profesor, se actualizan incrementalmente `total` y
`por_escuela`. Si se modifica la escuela del profesor, se descuenta de la escuela
anterior y se suma a la nueva.

### `POST /api/estadisticas/dashboard/reconstruir`

Reconstruye todos los contadores leyendo las colecciones fuente. Debe usarse
como endpoint administrativo después de una carga masiva, migración o si se
detecta una inconsistencia.

Body opcional:

```json
{ "periodo": "2026-2" }
```

Si no se envía body, usa `2026-2`. El endpoint devuelve el mismo objeto del
dashboard. Ambos endpoints requieren el token Firebase habitual.

```bash
# Instalar dependencias
npm install

# Desarrollo (con hot reload)
npm run dev

# Producción
npm start
```

El servidor queda disponible en `http://localhost:3000`.
