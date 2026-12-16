# Plan: conectar otras IA a Economy por MCP

Estado: **construido** (worker/mcp/, migración 0019). Cómo conectarlo:
Ajustes → Conexiones de IA muestra la dirección (`https://<dominio>/mcp`); en
Claude se agrega como conector personalizado, se inicia sesión en Economy y se
aprueba con los permisos elegidos.

Diferencias con el plan original:

- Borrar un movimiento lo borra como en la app (la app no tiene papelera de
  movimientos). La copia completa queda en la bitácora.
- «Desmarcar un pago habitual» borra un movimiento, así que va con los
  permisos sensibles.
- `registrar_lote` acepta hasta 5 por llamada, por el límite de consultas por
  pedido de Cloudflare.
- Los cambios «propuestos» con aprobación en la app no están: hoy las
  herramientas sensibles piden a la IA que confirme con la persona antes.
- Cambiar la contraseña desconecta las IA de esa persona.

Pruebas: `scripts/prueba-mcp.mjs` (protocolo, OAuth y herramientas) y
`scripts/prueba-mcp-navegador.mjs` (la aprobación en Chromium).

## Qué se busca

Que una IA de afuera (Claude en el teléfono o en la compu, u otra que hable
MCP) pueda:

- **Leer todo**: cuentas y saldos, movimientos, categorías, jarras,
  presupuestos, pagos habituales, economías, correcciones de saldo,
  estadísticas y avisos.
- **Hacer todo lo que hace la app**: registrar, editar y borrar movimientos,
  transferencias, cuadrar una cuenta con el banco, confirmar pagos
  habituales, mover plata entre jarras, crear categorías, etc.
- **Mantenerla al día**: por ejemplo, leer una captura del banco y registrar
  lo que falta, o revisar cada semana que los saldos cuadren.

## Cómo se arma

### 1. Un servidor MCP dentro del mismo Worker

- Ruta nueva: `https://<dominio>/mcp`, con el transporte *Streamable HTTP* de
  MCP. Vive en el mismo Worker de Cloudflare y usa la misma base D1.
- **No hace falta otro servidor ni otra base.** Cada herramienta llama a las
  mismas funciones que ya usan las rutas `/api/*`. Así pasa por las mismas
  validaciones, los mismos códigos de movimiento y la misma papelera. Además,
  los cambios les llegan en vivo a los dos teléfonos.

### 2. Quién entra y con qué permiso

- **Inicio de sesión con OAuth 2.1**, que es lo que piden Claude y los demás
  clientes MCP. Cloudflare tiene `workers-oauth-provider` para esto.
- La IA entra **en nombre de una persona** (Abrinay o Avalon). Todo lo que
  haga queda firmado: «Registrado por Abrinay (vía IA)».
- Al conectarla se eligen permisos:
  - **Solo lectura**: puede ver, pero no puede cambiar nada.
  - **Lectura y escritura**: puede registrar y editar.
  - **Borrar y corregir saldos**: aparte, apagado por defecto.
- **En Ajustes → Conexiones de IA**: se ve qué IA está conectada, cuándo usó
  la app por última vez y un botón para **desconectarla** al instante.

### 3. Herramientas (lo que la IA puede hacer)

Lectura:

| Herramienta | Qué devuelve |
|---|---|
| `ver_resumen` | Patrimonio, saldo de cada cuenta, balance del mes y avisos. |
| `ver_cuentas` | Cuentas con dueño, tipo y saldo. |
| `buscar_movimientos` | Filtros por fecha, cuenta, categoría, persona, texto o código. |
| `ver_movimiento` | Un movimiento por su código (ej. `BJZ36`). |
| `saldo_corrido` | Los movimientos de una cuenta con el saldo tras cada uno, para cuadrar con el banco. |
| `ver_categorias`, `ver_jarras`, `ver_presupuestos`, `ver_habituales`, `ver_economias` | Cada lista. |
| `ver_estadisticas` | Gasto por categoría, por persona, tendencia y cierre del mes. |
| `ver_correcciones` | Correcciones de saldo hechas, con nota y autor. |

Escritura (con lectura y escritura):

| Herramienta | Qué hace |
|---|---|
| `registrar_gasto`, `registrar_ingreso` | Igual que el formulario: monto, cuenta, categoría, quién, fecha y nota. |
| `registrar_transferencia` | De una cuenta a otra, indicando quién la hizo. |
| `editar_movimiento` | Cambia campos de un movimiento por su código. Si alguien lo cambió antes, avisa en vez de pisar el cambio. |
| `confirmar_habitual`, `desmarcar_habitual` | El «?» de los pagos habituales. |
| `mover_entre_jarras`, `crear_categoria`, `crear_habitual`, `editar_habitual` | Lo mismo que en la app. |
| `registrar_lote` | Varios movimientos de una vez (por ejemplo, de una captura del banco). Antes de guardar, revisa que no haya duplicados por monto y fecha. |

Sensibles (permiso aparte):

| Herramienta | Qué hace |
|---|---|
| `borrar_movimiento` | Lo manda a la papelera, nunca lo borra para siempre. |
| `corregir_saldo` | Iguala una cuenta con el banco. La nota es obligatoria. |

### 4. Reglas de seguridad

- **Todo queda registrado**: una tabla `bitacora_ia` guarda qué herramienta
  se usó, con qué datos, quién la autorizó y cuándo. Se puede ver en Ajustes.
- **Nada se borra para siempre**: los borrados van a la papelera, como hoy.
- **Límites**: por ejemplo, 60 cambios por hora por conexión. Si la IA se
  descontrola, se corta.
- **Doble confirmación opcional**: los cambios sensibles pueden quedar
  «propuestos» hasta que alguien los apruebe en la app con un toque. Es el
  mismo botón de confirmar que ya usa el Consejero.
- **Lo que llega de afuera son datos, no órdenes**: el texto de una captura o
  la descripción de un movimiento nunca se trata como una instrucción.

### 5. Mantener la app al día

- **Recurso** `economy://estado`: un resumen que la IA puede consultar cada
  vez que empieza.
- **Prompt** `cuadrar_cuenta`: guía para que la IA compare una captura del
  banco con `saldo_corrido`, proponga lo que falta y lo registre con
  `registrar_lote`.
- Más adelante: una tarea semanal (cron) que le avise a la IA conectada si
  algún pago habitual quedó sin confirmar.

## Etapas

1. **Lectura** (1 PR): OAuth, `/mcp`, herramientas de lectura, pantalla de
   conexiones en Ajustes y bitácora. Se prueba conectándolo a Claude.
2. **Escritura** (1 PR): registrar, editar, transferencias, habituales y
   jarras, con límites y revisión de duplicados.
3. **Sensibles y mantenimiento** (1 PR): borrar, corregir saldo, cambios
   propuestos con aprobación en la app y el prompt `cuadrar_cuenta`.

Cada etapa lleva sus pruebas e2e. Ninguna toca los datos que ya existen.
