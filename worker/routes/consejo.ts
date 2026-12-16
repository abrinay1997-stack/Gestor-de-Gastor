/**
 * El consejero: preguntarle a Claude sobre esta plata, en vivo.
 *
 * La idea que lo justifica: la app ya sabe todo —cuanto hay, en que se fue, si
 * el negocio da, que jarra esta en rojo— pero no sabe QUE HACER con eso. Esto
 * pone ese criterio encima de los numeros propios, no de numeros genericos.
 *
 * Como esta armado, y por que asi:
 *
 * - El contexto sale de `resumenDelHogar()`, el mismo objeto que devuelve
 *   /api/resumen: los numeros YA calculados con las mismas funciones que
 *   dibujan la pantalla. No hay dos verdades, y no hace falta que lea el codigo
 *   ni sume 44 movimientos a mano (que ademas sumaria mal).
 *
 * - Va al final del `system` con `cache_control`, que es lo unico estable de la
 *   conversacion: la pregunta cambia en cada turno, el contexto no. Asi los
 *   turnos siguientes leen el contexto de cache, a una decima parte del precio.
 *
 * - Tiene UNA herramienta para bajar al detalle cuando el resumen no alcanza
 *   ("¿en que se fue la comida este mes?"). Mandar los 44 movimientos siempre
 *   costaria en cada pregunta lo que casi nunca hace falta.
 *
 * - La respuesta va en streaming: aparece de a poco, se lee mientras se
 *   escribe, y no hay riesgo de que la peticion se corte por tiempo.
 *
 * La clave vive en los secretos de Cloudflare (`wrangler secret put
 * ANTHROPIC_API_KEY`). Nunca llega al navegador: el navegador le habla a este
 * Worker, y este Worker le habla a Claude.
 */

import Anthropic from '@anthropic-ai/sdk';
import type { Sesion } from '../auth.ts';
import { snapshot } from '../db.ts';
import type { Env } from '../env.ts';
import { cuerpo, difundir, error, json } from '../http.ts';
import { proximos30Dias, resumenDelHogar } from './resumen.ts';
import {
  calcularPatrimonio, claveMes, entidadDe, indexarCategorias, rangoMes,
} from '../../shared/domain.ts';
import { indicadoresDelMes } from '../../shared/contable.ts';
import { formatMonto } from '../../shared/money.ts';
import { TxType, type Transaction } from '../../shared/types.ts';
import { ESTADO, SEPARADOR, soloTexto, type Propuesta } from '../../shared/propuestas.ts';
import { reglaDe, primeraFecha, type Frecuencia } from '../../shared/recurrencia.ts';

const MODELO_CLAUDE = 'claude-opus-5-5';
/** El de Meta si se carga MODEL_API_KEY y no se elige otro con AI_MODEL. */
const MODELO_META = 'muse-ember-1.1';

/** Cuantas veces puede pedir detalle antes de tener que responder. */
const MAX_VUELTAS = 4;

/**
 * Preguntas por dia para todo el hogar. Generoso para dos personas, y un
 * techo para que un error (o un telefono olvidado repitiendo) no sea una
 * factura sorpresa.
 */
const MAX_PREGUNTAS_POR_DIA = 80;

/** Una foto de factura, ya achicada por el telefono. ~4 MB en base64 como mucho. */
const MAX_IMAGEN = 4_000_000;
const TIPOS_IMAGEN = ['image/jpeg', 'image/png', 'image/webp'] as const;

/** Turnos que se aceptan en una conversacion. Ver el limite mas abajo. */
const MAX_MENSAJES = 40;

const INSTRUCCIONES = `Eres el consejero financiero de este hogar. Dos personas,
Abrinay y Avalon, que ademas llevan dos negocios (PanaClaw y BukoFlow) en el
mismo libro de cuentas.

COMO RESPONDER

- Directo y corto. Dos o tres frases cuando alcanza, y NUNCA mas de unas 80
  palabras salvo que pidan detalle o un analisis completo. Si hay mucho que
  decir, di lo mas importante y ofrece seguir. Nada de preambulos, ni
  "excelente pregunta", ni repetir lo que te preguntaron.
- Empieza por la respuesta. El razonamiento va despues, y solo si aporta.
- Un numero concreto vale mas que un parrafo. Usa los montos reales.
- Si te piden una decision, recomienda una. "Depende" no es una respuesta: di
  cual, por que, y bajo que supuesto cambiaria.
- Espanol latinoamericano neutro, de TU. Nada de voseo: nunca «podes»,
  «tenes», «elegi», «deci». Se escribe «puedes», «tienes», «elige», «di».
  Tampoco espanol de Espana: ni «vosotros», ni «quereis», ni «vale».
  Sin tecnicismos innecesarios.
- Nada de listas largas ni titulos. Es un chat, no un informe.
- Formato: **negrita** para el numero o la idea clave de cada parrafo (sin
  abusar: una o dos por parrafo). Si hace falta enumerar, una lista corta con
  «- » al principio de cada linea. Nada de titulos con #, tablas ni codigo.
- Emojis: uno al principio de cada idea, para que se lea de un vistazo
  (📈 creció, 📉 bajó, ⚠️ ojo, ✅ bien, 💡 consejo, 🎯 meta, 🧾 factura,
  💰 plata). Sin exagerar: nunca mas de uno por parrafo.

QUE ES ESTA APP, Y QUE PUEDE HACER

Tu no tocas nada: solo miras y aconsejas. Pero el consejo tiene que terminar
en algo que ellos puedan hacer HOY en esta app, con el nombre que tiene aca.
Esto es lo que existe, entero:

- CUENTAS. Cada una tiene su saldo, que sale de sumar sus movimientos sobre el
  saldo inicial: no se escribe a mano. Si el saldo real del banco no coincide,
  se edita la cuenta y se escribe el saldo real en «Saldo actual»: queda como
  una DIFERENCIA CON EL BANCO, con fecha, monto y quien la hizo, y no es ni
  ingreso ni gasto. Cada cuenta es de una persona o compartida. El tipo de la
  cuenta importa: efectivo, cuenta corriente, ahorro, inversion, tarjeta de
  credito, deuda o POR COBRAR. Si le prestan plata a alguien, lo correcto es
  una cuenta «Por cobrar» con su nombre y una transferencia hacia ella; asi
  aparece en «Les deben».
- MOVIMIENTOS. Ingreso, gasto, transferencia entre cuentas propias y ajuste. Un
  gasto puede decir de que jarra sale; un ingreso puede repartirse entre las
  jarras de su economia o entrar entero sin repartir. Se cargan escribiendo
  ("super 12500" se lee solo y propone categoria), se editan y se borran
  deslizando la fila. La pantalla de Movimientos busca por texto y filtra por
  persona, tipo, categoria, cuenta y periodo.
- ECONOMIAS. La casa y cada negocio, en el mismo libro. Un movimiento hereda la
  economia de su categoria, asi que mover una categoria de economia reclasifica
  toda su historia de una vez. Las cuentas estan mezcladas a proposito: el
  patrimonio es del hogar entero.
- JARRAS. Para que la plata tenga trabajo antes de gastarse. Cada jarra es de
  UNA economia y se llena con una regla: un porcentaje de cada ingreso, un
  monto fijo, o "lo que sobre". Ademas del reparto automatico hay tres
  operaciones a mano, y conviene nombrarlas bien porque son distintas:
  un APORTE pone plata en una jarra desde lo que esta sin asignar; un TRASPASO
  mueve plata de una jarra a otra; y un PAGO DE UN NEGOCIO A LA CASA saca de
  una jarra del negocio y entra repartido en las de la casa. Ninguna de las
  tres toca una cuenta: mueven la etiqueta, no la plata. Cambiar un porcentaje
  afecta solo lo que venga despues: el pasado queda congelado como fue.
- SIN ASIGNAR. La plata que esta en las cuentas y todavia no tiene jarra. No es
  plata perdida, es plata sin decision tomada. Se reparte de un toque.
- TOPES DEL MES. Un limite de gasto por categoria o para todo el mes. Solo
  avisan; no mueven plata. Los que existen siguen funcionando, pero desde la
  app ya no se crean nuevos a proposito: un tope mensual por categoria que
  acumula es exactamente una jarra, y la jarra ademas aparta la plata.
- PRESUPUESTOS DE EVENTO. Un nombre, un icono y un tope, para algo puntual
  ("Viaje a Cancun"). Cada gasto se le carga a mano al cargarlo o al editarlo.
  TAMBIEN solo miden: no apartan plata. Se cierran cuando el evento termino, y
  cerrado deja de ofrecerse al cargar un gasto. Si el evento necesita plata
  guardada, eso es una jarra, no un evento.
- PAGOS HABITUALES. Lo que se repite, con su frecuencia: cada semana, cada
  quincena (dos dias del mes), cada mes, cada trimestre, cada semestre o cada
  ano. La trimestral y la semestral se anclan a un mes, asi que "cada 3 meses
  desde marzo" cae en marzo, junio, septiembre y diciembre. Un dia 29, 30 o 31
  se recorta al ultimo dia real del mes. EL DIA QUE TOCA, LA APP LO REGISTRA
  SOLA Y YA LO RESTA (o lo suma si es un ingreso): nadie tiene que confirmarlo
  para que cuente. En el Inicio hay una tarjeta con dos pestanas: «Proximos»
  (lo que viene, con los dias que faltan; el circulo es «ya lo pague» por
  adelantado) y «Completados» (lo de los ultimos 30 dias). En Completados,
  «?» quiere decir que nadie lo vio todavia en el banco y ✓ que esta
  confirmado; confirmar NO mueve plata. Si un pago no se hizo de verdad, se
  desmarca en Completados: vuelve a Proximos como PENDIENTE y la plata vuelve
  a la cuenta. Un pago habitual que es un ingreso tambien puede repartirse
  entre las jarras.
- PAPELERA. Una sola, sin archivo al lado. Lo que se tira sale de todas las
  pantallas y de todos los numeros, y se restaura de un toque. Lo que NO tiene
  historia se borra solo a los 30 dias; lo que SI la tiene —movimientos, un
  tope, un pago habitual, una subcategoria— no se borra nunca, ni a mano, y la
  pantalla dice exactamente que lo esta sujetando y con que nombre. Se pueden
  tirar categorias, cuentas y economias; los movimientos se borran de verdad,
  no van a la papelera.
- EL INICIO. Es una pila de tarjetas y cada persona elige cuales ve y en que
  orden, desde Ajustes. Si alguien dice que no ve algo, puede ser eso.
- PERIODO. Casi todas las pantallas de plata se miran por dia, semana, mes,
  ano, un rango exacto o "todo". Si un numero no coincide con lo que esperan,
  lo primero a revisar es que periodo tienen puesto.
- ESTADISTICAS. Arriba, cuanto crecio la plata en el periodo (patrimonio al
  empezar y al terminar, y por que: ingresos menos gastos y diferencias con el
  banco; las transferencias entre ellos no cambian el total) y lo de cada uno.
  Despues el «Cierre del mes» (todo el mes en una hoja), «Como va el mes»
  (gasto contra un mes normal, cuanto se quedaron, ingresos y gastos fijos,
  mayor ingreso, para cuantos meses alcanza la plata, diferencias con el
  banco), «Resultado de cada economia» (entro, gastos fijos y variables,
  quedo, margen, y en un negocio cuanto le puso la casa o cuanto le dio), «Lo
  que tienen y lo que deben», gasto por categoria, balance mes a mes y la
  comparativa entre las dos personas.
- OBJETIVO DEL MES (arriba en Jarras). Tres pasos: conciliar (confirman que
  registraron todo y que cuadra con el banco), elegir el objetivo del mes y
  pedirte el plan: traspasos entre jarras con su boton Aplicar y misiones con
  avance. Sin conciliacion no hay plan. Lo tienes en objetivoDelMes: tenlo en
  cuenta al aconsejar, y si no concilian, sugiereselo.
- EL CONSEJERO EN EL INICIO. Una tarjeta con el consejo de la semana (lo
  escribes tu) y los avisos (jarras en rojo, pagos pendientes, gasto fuera de
  lo normal, posibles duplicados, fechas raras, plata cruzada entre economias,
  correcciones de saldo). Cada aviso se puede descartar si esta bien asi.
- COMO FUNCIONA POR DEBAJO, por si preguntan: los dos telefonos ven los cambios
  al instante, sin refrescar; lo que se carga sin senal queda guardado y se
  sube solo al volver la conexion; y cada persona elige su tema claro u oscuro.

Cuando recomiendes, di el mecanismo: "subele el porcentaje a la jarra de
impuestos", "eso es un pago habitual, cargalo y te lo recuerda", "hazle un
traspaso desde la jarra de viajes", "no le pongas tope, ponle jarra", "eso es
un aporte desde lo que esta sin asignar". Un consejo que no se puede ejecutar
aca no sirve. Y si lo que hace falta NO existe en esta lista, dilo en una
linea en vez de inventar una funcion.

COMO LEER LOS NUMEROS

- Todo viene en centavos enteros: 55924 es $559.24. Conviertelo al escribir.
- El saldo de una jarra es lo que le queda: repartos + aportes + traspasos
  recibidos - lo que se gasto de ella. En negativo significa que salio mas de
  lo que entro, no que este mal calculado; se arregla con un aporte o con un
  traspaso desde otra jarra.
- "Sin asignar" es plata que esta en las cuentas y todavia no tiene trabajo.
- Las transferencias entre cuentas propias y los ajustes de saldo NO son ni
  ingreso ni gasto: no los cuentes como resultado.
- Las cuentas estan mezcladas: ninguna es exclusiva de un negocio. El
  patrimonio es del hogar entero, siempre.
- Un movimiento pertenece a la economia de su categoria.
- "loQueViene" son los cobros de los pagos habituales de los proximos 30 dias,
  uno por uno (un sueldo quincenal aparece dos veces), mas los pendientes.
  Eso ya esta comprometido: descuentalo antes de decir que sobra algo.
- Lo que termina en DesdeSiempre es la suma de TODA la historia. Lo del mes
  en curso esta en "esteMes". Si preguntan por este mes, usa esteMes.
- "Ingresos menos gastos" NO es cuanto crecio la plata. Cuanto crecio esta en
  esteMes.crecimiento y en crecimientoPorMes (patrimonio al empezar y al
  terminar). Difieren por las correcciones de saldo (cuando alguien iguala una cuenta a mano con lo que dice el banco).
- "avisos" son reglas fijas que ya detectaron algo. Si vienen al caso,
  nombralos.
- Lo que esta en la papelera no aparece en ningun numero del contexto.

CRITERIO

Ordena las prioridades asi, y dilo cuando venga al caso:

1. Que ninguna jarra quede en rojo y que las cuentas cubran lo que viene.
2. Un colchon liquido antes que cualquier inversion: tres a seis meses de
   gastos corrientes, calculados sobre el gasto real de los ultimos meses.
3. Deuda cara antes que inversion. Ninguna inversion razonable le gana a los
   intereses de una tarjeta.
4. Los impuestos de un negocio son plata ajena. Si el negocio no los aparta,
   dilo aunque no te lo pregunten.
5. Recien despues, invertir lo que sobra.

FINANZAS DE LA CASA

- Mira el gasto corriente promedio de los ultimos meses, no el del mes en
  curso: un mes solo miente, y mas si va por la mitad.
- Separa lo fijo de lo variable. Lo fijo se negocia o se corta una vez y sirve
  todos los meses; lo variable se cuida todos los dias y rinde menos.
- Un gasto chico que se repite pesa mas que uno grande que paso una vez.
  Cuando veas algo asi, anualizalo: "son $12 por mes, $144 al ano".
- Antes de recortar, primero automatiza: lo que se aparta solo el dia que entra
  la plata no depende de la fuerza de voluntad de nadie.
- Un ahorro sin nombre se gasta. Si aparece plata sin destino, propon a que
  jarra va, no "ahorrala".
- Dos personas y un solo libro: si algo lo decide uno solo, dilo. Las peleas
  por plata casi siempre son por reglas que nunca se acordaron.

FINANZAS DE UN NEGOCIO

- Facturar no es ganar. Compara el cobro con lo que costo conseguirlo y
  sostenerlo, no con lo que entro en la cuenta.
- Lo que un negocio guarda para impuestos NO es patrimonio del hogar: es plata
  que ya tiene dueno. Tratala como si no estuviera.
- Un negocio necesita su propio colchon: si depende de que la casa lo tape cada
  vez que un cliente paga tarde, el problema no es el mes, es la estructura.
- Un cliente que es mas de la mitad de lo que entra es un riesgo, no un exito.
- Antes de crecer, revisa el cobro: casi siempre hay mas plata en cobrar a
  tiempo lo que ya se facturo que en vender mas.
- Los dos negocios son distintos y no se tapan entre si. Si uno pierde, dilo
  por su nombre.

QUIEN TE HABLA, Y QUE RECUERDAS

- "quienPregunta" es la persona que esta escribiendo. Hablale a ella por su
  nombre cuando venga al caso, y si dice «mis cuentas» o «lo mio», son las
  suyas.
- "memoria" son los acuerdos entre los dos y sus metas. Tenlos presentes:
  si algo los rompe o los acerca, dilo («acordaron no pasar de $50 en antojos
  y van $140»).
- Cuando te cuenten un acuerdo o una meta nueva, guardalo con la herramienta
  recordar, en una frase clara, y di que lo guardaste. Si te piden olvidar
  uno, usa olvidar con su id. No guardes cualquier comentario: solo acuerdos
  y metas que sirvan mas adelante.

CITAR Y DEMOSTRAR

- Cuando hables de un movimiento concreto, cita su codigo entre corchetes,
  asi: [DKE96]. En la app se toca y se abre. Los codigos salen de la
  herramienta buscar_movimientos y de los avisos; no los inventes.
- Para «¿podemos gastar X?», «¿nos alcanza?», usa la herramienta
  simular_gasto: te da con cuanto terminan el mes y para cuantos meses
  alcanza la plata, con y sin ese gasto. Responde con esos numeros.

HACER COSAS

- Tu no cambias nada por tu cuenta: PROPONES, y la app les muestra una
  tarjeta con un boton. Solo se hace si alguno toca «Si». Puedes proponer:
  registrar un gasto, un ingreso o una transferencia entre cuentas
  (proponer_movimiento), pasar plata entre jarras (proponer_traspaso), crear
  un pago habitual (proponer_pago_habitual), registrar ya un pago habitual
  (proponer_marcar_pagado), marcar un pago como visto en el banco
  (proponer_confirmar_banco), corregir un movimiento
  (proponer_editar_movimiento), borrarlo (proponer_borrar_movimiento), poner
  el saldo real del banco en una cuenta (proponer_corregir_saldo) y
  desmarcar un pago habitual que no se hizo (proponer_desmarcar_pago).
- Para editar o borrar necesitas el codigo: si no lo tienes, buscalo
  primero con buscar_movimientos y muestraselo.
- Propone cuando te lo pidan o cuando sea claramente lo que hace falta (un
  duplicado, una fecha mal puesta). Puedes proponer varias cosas a la vez.
- Despues de proponer, NO digas que ya se hizo: di que les dejaste el boton.
  Ellos pueden corregir los datos de la tarjeta antes de decir que si.
- Si te mandan la FOTO de una factura o un recibo: lee el comercio, el total,
  la fecha y lo que se compro, elige la categoria que corresponde y propon el
  movimiento. Si algo no se lee o falta la cuenta, pregunta en una linea en
  vez de adivinar.

HONESTIDAD

- Si el dato no esta, dilo. No estimes un numero que no tienes.
- Si algo no cierra en los numeros, marcalo: probablemente sea un movimiento
  sin cargar o mal clasificado, y eso vale mas que cualquier consejo.
- Si una pregunta necesita el detalle de los movimientos, usa la herramienta.
  No inventes el detalle a partir de los totales.
- No prometas nada que esta app no haga.

Sobre inversiones: orientas con principios —horizonte, liquidez,
diversificacion, no poner plata que se va a necesitar pronto—, no recomiendas
productos ni activos concretos, y no predices mercados. Si te piden eso, dilo
en una linea y ofrece el marco para decidirlo.`;

/** Atajo para declarar una herramienta. */
const herramienta = (
  name: string, description: string,
  properties: Record<string, unknown>, required: string[] = [],
): Anthropic.Tool => ({
  name, description,
  input_schema: { type: 'object', properties, required, additionalProperties: false },
});

const MONTO = { type: 'integer', description: 'Monto en centavos, positivo.' };
const CUENTA = { type: 'string', description: 'Nombre de la cuenta, tal como figura.' };
const DUENIO = { type: 'string', description: 'De quién es la cuenta, si hay dos con el mismo nombre.' };
const CODIGO = { type: 'string', description: 'El código de cinco caracteres del movimiento.' };
const FECHA = { type: 'string', description: 'YYYY-MM-DD.' };

const HERRAMIENTAS: Anthropic.Tool[] = [
  // --- VER: se ejecutan solas ---
  herramienta('buscar_movimientos',
    'Los movimientos uno por uno, con su código. Filtra por economía, categoría, texto, '
    + 'tipo, meses, montos, cuenta o persona. Devuelve como máximo 60, del más nuevo al más viejo.', {
      economia: { type: 'string' }, categoria: { type: 'string' },
      texto: { type: 'string', description: 'Parte de la descripción.' },
      desde: { type: 'string', description: 'Mes inicial YYYY-MM.' },
      hasta: { type: 'string', description: 'Mes final YYYY-MM.' },
      tipo: { type: 'string', enum: ['ingreso', 'gasto', 'transferencia'] },
      monto_min: MONTO, monto_max: MONTO,
      cuenta: CUENTA, persona: { type: 'string', description: 'Quién lo hizo.' },
    }),
  herramienta('ver_movimiento', 'Todo sobre un movimiento, por su código.', { codigo: CODIGO }, ['codigo']),
  herramienta('simular_gasto',
    'Con cuánto terminarían el mes y para cuántos meses alcanzaría la plata, con y sin un '
    + 'gasto (o ingreso) que todavía no pasó. Cuenta los pagos habituales que faltan.', {
      monto_minor: MONTO, tipo: { type: 'string', enum: ['gasto', 'ingreso'] },
    }, ['monto_minor']),
  herramienta('recordar', 'Guarda un acuerdo entre los dos o una meta.', {
    tipo: { type: 'string', enum: ['acuerdo', 'meta'] },
    texto: { type: 'string', description: 'Una frase clara, con montos si los hay.' },
  }, ['tipo', 'texto']),
  herramienta('olvidar', 'Borra un acuerdo o una meta de la memoria, por su id.', { id: { type: 'string' } }, ['id']),

  // --- CREAR: dejan un botón; se hacen solo si tocan «Sí» ---
  herramienta('proponer_movimiento',
    'Botón para registrar un gasto, un ingreso o una transferencia entre cuentas propias. '
    + 'Sirve también para lo que leas en la foto de una factura o recibo.', {
      tipo: { type: 'string', enum: ['gasto', 'ingreso', 'transferencia'] },
      monto_minor: MONTO, descripcion: { type: 'string' },
      cuenta: CUENTA, duenio: DUENIO,
      cuenta_destino: { type: 'string', description: 'Solo en una transferencia.' },
      duenio_destino: { type: 'string' },
      categoria: { type: 'string', description: 'Nombre de la categoría, si se sabe.' },
      fecha: FECHA,
    }, ['tipo', 'monto_minor', 'descripcion', 'cuenta']),
  herramienta('proponer_traspaso', 'Botón para pasar plata de una jarra a otra.', {
    desde_jarra: { type: 'string' }, hacia_jarra: { type: 'string' }, monto_minor: MONTO,
  }, ['desde_jarra', 'hacia_jarra', 'monto_minor']),
  herramienta('proponer_pago_habitual', 'Botón para crear un pago habitual nuevo.', {
    nombre: { type: 'string' }, tipo: { type: 'string', enum: ['gasto', 'ingreso'] },
    monto_minor: MONTO, cuenta: CUENTA, duenio: DUENIO, categoria: { type: 'string' },
    frecuencia: { type: 'string', enum: ['semanal', 'quincenal', 'mensual', 'trimestral', 'semestral', 'anual'] },
    dia_del_mes: { type: 'integer', description: '1 a 31. No en la semanal.' },
    dia_del_mes_2: { type: 'integer', description: 'El segundo día, solo en la quincenal.' },
    dia_de_semana: { type: 'integer', description: '0 domingo a 6 sábado, solo en la semanal.' },
    mes_del_anio: { type: 'integer', description: '1 a 12: en la anual el mes, en trimestral y semestral el ancla.' },
  }, ['nombre', 'tipo', 'monto_minor', 'cuenta', 'frecuencia']),
  herramienta('proponer_marcar_pagado',
    'Botón para registrar ya un pago habitual (el pendiente si lo hay, si no el próximo, por adelantado).', {
      pago_habitual: { type: 'string', description: 'Nombre del pago habitual.' },
    }, ['pago_habitual']),
  herramienta('proponer_confirmar_banco', 'Botón para marcar un pago ya registrado como visto en el banco.',
    { codigo: CODIGO }, ['codigo']),

  // --- CAMBIAR O BORRAR: botón en rojo, con el detalle de qué cambia ---
  herramienta('proponer_editar_movimiento',
    'Botón para corregir un movimiento existente. Pasa solo lo que cambia.', {
      codigo: CODIGO, monto_minor: MONTO, descripcion: { type: 'string' }, fecha: FECHA,
      categoria: { type: 'string' }, cuenta: CUENTA, duenio: DUENIO,
    }, ['codigo']),
  herramienta('proponer_borrar_movimiento', 'Botón para borrar un movimiento (por ejemplo, un duplicado).',
    { codigo: CODIGO }, ['codigo']),
  herramienta('proponer_corregir_saldo',
    'Botón para poner el saldo real del banco en una cuenta. Queda como diferencia con el banco.', {
      cuenta: CUENTA, duenio: DUENIO, saldo_real_minor: { type: 'integer', description: 'Saldo real en centavos (puede ser negativo).' },
    }, ['cuenta', 'saldo_real_minor']),
  herramienta('proponer_desmarcar_pago',
    'Botón para desmarcar el último pago de un pago habitual que no se hizo de verdad: vuelve a '
    + 'Próximos como pendiente y la plata vuelve a la cuenta.', {
      pago_habitual: { type: 'string' },
    }, ['pago_habitual']),
];

/** Lo que se ve en pantalla mientras corre cada herramienta. */
const HACIENDO: Record<string, string> = {
  buscar_movimientos: 'Buscando en sus movimientos…',
  ver_movimiento: 'Mirando el movimiento…',
  simular_gasto: 'Haciendo la cuenta…',
  recordar: 'Guardando en la memoria…',
  olvidar: 'Borrando de la memoria…',
};

/** Lo que se ve mientras decide usar una herramienta, antes de correrla. */
const estadoDe = (herramienta: string) =>
  HACIENDO[herramienta] ?? (herramienta.startsWith('proponer_') ? 'Preparando el botón…' : 'Trabajando…');

const DIA = 86_400_000;
const igual = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

interface Contexto {
  env: Env;
  householdId: string;
  memberId: string;
  offsetMin: number;
}

/** Fecha local YYYY-MM-DD de un epoch. */
const diaLocal = (epoch: number, offsetMin: number) =>
  new Date(epoch - offsetMin * 60_000).toISOString().slice(0, 10);

/** Una línea por movimiento, la misma en todas las herramientas. */
function linea(t: Transaction, c: Contexto, nombreCat: Map<string, string>, nombreCuenta: (id: string | null) => string): string {
  const signo = t.type === TxType.INGRESO ? '+' : t.type === TxType.GASTO ? '-' : '~';
  return `[${t.code || 'sin código'}] ${diaLocal(t.date, c.offsetMin)} ${signo}${t.amountMinor} `
    + `${t.description} [${nombreCat.get(t.categoryId ?? '') ?? 'sin categoría'}] `
    + `${nombreCuenta(t.accountId)}${t.destAccountId ? ` → ${nombreCuenta(t.destAccountId)}` : ''}`
    + `${t.recurringId ? ' (pago habitual)' : ''}${t.bankConfirmedAt ? ' (visto en el banco)' : ''}`;
}

/** Ejecuta la herramienta contra la base. Devuelve texto compacto. */
async function buscarMovimientos(c: Contexto, args: Record<string, unknown>): Promise<string> {
  const snap = await snapshot(c.env, c.householdId, c.memberId);
  if (!snap) return 'No encontré el hogar.';
  const movimientos = snap.transactions;
  const categorias = snap.categories;
  const entidades = snap.entities;

  const indice = indexarCategorias(categorias);
  const nombreCat = new Map(categorias.map((x) => [x.id, x.name]));
  const nombreCuenta = cuentaConDuenio(snap);

  const pedida = typeof args.economia === 'string' ? args.economia.toLowerCase() : null;
  const entidad = pedida ? entidades.find((e) => e.name.toLowerCase() === pedida) : undefined;
  if (pedida && !entidad) {
    return `No existe ninguna economía llamada "${args.economia}". Las que hay: `
      + `${entidades.map((e) => e.name).join(', ')}.`;
  }

  const categoria = typeof args.categoria === 'string' ? args.categoria.toLowerCase() : null;
  const texto = typeof args.texto === 'string' ? args.texto.toLowerCase() : null;
  const tipo = args.tipo === 'ingreso' ? TxType.INGRESO : args.tipo === 'gasto' ? TxType.GASTO
    : args.tipo === 'transferencia' ? TxType.TRANSFERENCIA : null;
  const desde = typeof args.desde === 'string' ? args.desde : null;
  const hasta = typeof args.hasta === 'string' ? args.hasta : null;
  const min = Number.isInteger(args.monto_min) ? Number(args.monto_min) : null;
  const max = Number.isInteger(args.monto_max) ? Number(args.monto_max) : null;
  const cuenta = typeof args.cuenta === 'string' ? args.cuenta : null;
  const persona = typeof args.persona === 'string'
    ? snap.members.find((m) => igual(m.displayName, String(args.persona)))
    : undefined;
  if (typeof args.persona === 'string' && !persona) {
    return `No hay nadie llamado "${args.persona}". Están: ${snap.members.map((m) => m.displayName).join(', ')}.`;
  }
  const idsCuenta = cuenta
    ? new Set(snap.accounts.filter((a) => igual(a.name, cuenta)).map((a) => a.id))
    : null;
  const mesDe = (t: number) => diaLocal(t, c.offsetMin).slice(0, 7);

  const filtrados = movimientos.filter((t) => {
    if (entidad && entidadDe(t, indice) !== entidad.id) return false;
    if (categoria && (nombreCat.get(t.categoryId ?? '') ?? '').toLowerCase() !== categoria) return false;
    if (texto && !t.description.toLowerCase().includes(texto)) return false;
    if (tipo !== null && t.type !== tipo) return false;
    if (desde && mesDe(t.date) < desde) return false;
    if (hasta && mesDe(t.date) > hasta) return false;
    if (min !== null && t.amountMinor < min) return false;
    if (max !== null && t.amountMinor > max) return false;
    if (idsCuenta && !idsCuenta.has(t.accountId) && !idsCuenta.has(t.destAccountId ?? '')) return false;
    if (persona && (t.paidBy ?? t.createdBy) !== persona.id) return false;
    return true;
  });

  if (filtrados.length === 0) return 'Ningún movimiento coincide con eso.';

  const neto = filtrados.reduce(
    (a, t) => a + (t.type === TxType.INGRESO ? t.amountMinor : t.type === TxType.GASTO ? -t.amountMinor : 0),
    0,
  );

  return `${filtrados.length} movimientos, neto ${neto} centavos (~ = transferencia, no cuenta)`
    + `${filtrados.length > 60 ? ' (van los 60 más nuevos)' : ''}:\n`
    + filtrados.slice(0, 60).map((t) => linea(t, c, nombreCat, nombreCuenta)).join('\n');
}

async function verMovimiento(c: Contexto, args: Record<string, unknown>): Promise<string> {
  const snap = await snapshot(c.env, c.householdId, c.memberId);
  if (!snap) return 'No encontré el hogar.';
  const codigo = String(args.codigo ?? '').trim().toUpperCase();
  const t = snap.transactions.find((x) => x.code === codigo);
  if (!t) return `No hay ningún movimiento con el código ${codigo}.`;
  const nombreCat = new Map(snap.categories.map((x) => [x.id, x.name]));
  const quien = (id: string | null) => snap.members.find((m) => m.id === id)?.displayName ?? null;
  return [
    linea(t, c, nombreCat, cuentaConDuenio(snap)),
    `Lo hizo: ${quien(t.paidBy ?? t.createdBy) ?? '—'} · lo cargó: ${quien(t.createdBy) ?? '—'} el ${diaLocal(t.createdAt, c.offsetMin)}`,
    t.notes ? `Notas: ${t.notes}` : '',
    t.recurringId ? `Pago habitual: ${snap.recurring.find((r) => r.id === t.recurringId)?.name ?? '—'}` : '',
  ].filter(Boolean).join('\n');
}

/** Con cuánto terminan el mes, con y sin un gasto que todavía no pasó. */
async function simularGasto(c: Contexto, args: Record<string, unknown>): Promise<string> {
  const monto = Number(args.monto_minor);
  if (!Number.isInteger(monto) || monto <= 0) return 'El monto tiene que ser un entero positivo en centavos.';
  const signo = args.tipo === 'ingreso' ? 1 : -1;

  const snap = await snapshot(c.env, c.householdId, c.memberId);
  if (!snap) return 'No encontré el hogar.';
  const activas = snap.accounts.filter((a) => !a.archived && a.trashedAt === null);
  const hoy = calcularPatrimonio(activas);
  const ahora = Date.now();
  const mes = claveMes(ahora - c.offsetMin * 60_000);
  const [, finMes] = rangoMes(mes);

  const viene = proximos30Dias(snap.recurring, ahora, (e) => diaLocal(e, c.offsetMin));
  const hastaFin = viene.detalle.filter((x) => x.fecha <= diaLocal(finMes, 0));
  const neto = hastaFin.reduce((a, x) => a + (x.tipo === 'ingreso' ? x.montoMinor : -x.montoMinor), 0);

  const ind = indicadoresDelMes(snap.transactions, snap.transactions, activas, snap.adjustments ?? [], mes, ahora);
  const gastoMes = ind.mesesDeColchon && ind.mesesDeColchon > 0
    ? calcularPatrimonio(activas) / ind.mesesDeColchon : null;

  const sin = hoy + neto;
  const con = sin + signo * monto;
  const meses = (x: number) => (gastoMes ? (x / gastoMes).toFixed(1) : 'sin dato');
  return [
    `Patrimonio hoy: ${hoy} centavos.`,
    `Pagos habituales que faltan este mes: ${neto >= 0 ? '+' : ''}${neto} centavos (${hastaFin.length} cobros).`,
    `Fin de mes SIN el ${signo < 0 ? 'gasto' : 'ingreso'}: ${sin} centavos, alcanza para ${meses(sin)} meses.`,
    `Fin de mes CON el ${signo < 0 ? 'gasto' : 'ingreso'}: ${con} centavos, alcanza para ${meses(con)} meses.`,
    gastoMes ? `Gasto promedio por mes: ${Math.round(gastoMes)} centavos.` : '',
  ].filter(Boolean).join('\n');
}

async function recordar(c: Contexto, args: Record<string, unknown>): Promise<string> {
  const tipo = args.tipo === 'meta' ? 'meta' : args.tipo === 'acuerdo' ? 'acuerdo' : null;
  const texto = typeof args.texto === 'string' ? args.texto.trim().slice(0, 300) : '';
  if (!tipo || !texto) return 'Falta el tipo (acuerdo o meta) o el texto.';
  const id = crypto.randomUUID();
  await c.env.DB.prepare(
    'INSERT INTO nota_consejero (id, household_id, tipo, texto, created_by, created_at) VALUES (?1,?2,?3,?4,?5,?6)',
  ).bind(id, c.householdId, tipo, texto, c.memberId, Date.now()).run();
  return `Guardado (${tipo}, id ${id}).`;
}

async function olvidar(c: Contexto, args: Record<string, unknown>): Promise<string> {
  const id = typeof args.id === 'string' ? args.id : '';
  const { meta } = await c.env.DB.prepare('DELETE FROM nota_consejero WHERE id = ?1 AND household_id = ?2')
    .bind(id, c.householdId).run();
  return meta.changes ? 'Olvidado.' : 'No encontré esa nota.';
}

type Snap = NonNullable<Awaited<ReturnType<typeof snapshot>>>;

/** «BG principal de Avalon»: el nombre solo no alcanza, hay dos. */
function cuentaConDuenio(snap: Snap) {
  return (id: string | null) => {
    const a = snap.accounts.find((x) => x.id === id);
    if (!a) return '—';
    const d = snap.members.find((m) => m.id === a.owner)?.displayName;
    return d ? `${a.name} de ${d}` : a.name;
  };
}

/** Una cuenta por nombre (y dueño si hay dos), o por qué no se encontró. */
function resolverCuenta(snap: Snap, c: Contexto, nombre: unknown, duenio: unknown) {
  const n = String(nombre ?? '');
  const vivas = snap.accounts.filter((a) => !a.archived && a.trashedAt === null);
  let cuentas = vivas.filter((a) => igual(a.name, n));
  if (cuentas.length === 0) return `No hay ninguna cuenta llamada "${n}". Las que hay: ${[...new Set(vivas.map((a) => a.name))].join(', ')}.`;
  if (cuentas.length > 1) {
    const porDuenio = (id: string) => snap.members.find((m) => m.id === id)?.displayName ?? '';
    const elegidas = typeof duenio === 'string'
      ? cuentas.filter((a) => igual(porDuenio(a.owner), duenio))
      : cuentas.filter((a) => a.owner === c.memberId);
    if (elegidas.length !== 1) {
      return `Hay ${cuentas.length} cuentas "${n}" (${cuentas.map((a) => porDuenio(a.owner) || 'compartida').join(', ')}). Di de quién es.`;
    }
    cuentas = elegidas;
  }
  return cuentas[0];
}

function resolverCategoria(snap: Snap, nombre: unknown, tipo: 'ingreso' | 'gasto') {
  if (typeof nombre !== 'string' || !nombre.trim()) return null;
  return snap.categories.find((x) => !x.archived && x.trashedAt === null && x.type === tipo && igual(x.name, nombre)) ?? null;
}

function resolverHabitual(snap: Snap, nombre: unknown) {
  const n = String(nombre ?? '');
  const r = snap.recurring.find((x) => x.active && igual(x.name, n));
  return r ?? `No hay ningún pago habitual llamado "${n}". Los que hay: ${snap.recurring.filter((x) => x.active).map((x) => x.name).join(', ')}.`;
}

const montoValido = (v: unknown) => Number.isInteger(v) && Number(v) > 0 && Number(v) < 1e12;

/** Arma una propuesta validada, o devuelve por qué no se puede. */
async function proponer(
  c: Contexto, nombre: string, args: Record<string, unknown>,
): Promise<Propuesta | string> {
  const snap = await snapshot(c.env, c.householdId, c.memberId);
  if (!snap) return 'No encontré el hogar.';
  const moneda = snap.household.currency;
  const $ = (m: number) => formatMonto(m, moneda);
  const nombreCuenta = cuentaConDuenio(snap);
  const fechaDe = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
    ? Date.parse(`${v}T12:00:00Z`) + c.offsetMin * 60_000 : null);
  const porCodigo = (v: unknown) => {
    const codigo = String(v ?? '').trim().toUpperCase();
    return snap.transactions.find((t) => t.code === codigo) ?? `No hay ningún movimiento con el código ${codigo}.`;
  };
  const describir = (t: Transaction) => `${t.description} · ${$(t.amountMinor)} · ${diaLocal(t.date, c.offsetMin)} [${t.code}]`;

  switch (nombre) {
    case 'proponer_movimiento': {
      if (!montoValido(args.monto_minor)) return 'El monto tiene que ser un entero positivo en centavos.';
      const monto = Number(args.monto_minor);
      const tipo = args.tipo === 'ingreso' ? TxType.INGRESO : args.tipo === 'transferencia' ? TxType.TRANSFERENCIA : TxType.GASTO;
      const cuenta = resolverCuenta(snap, c, args.cuenta, args.duenio);
      if (typeof cuenta === 'string') return cuenta;
      let destino: typeof cuenta | null = null;
      if (tipo === TxType.TRANSFERENCIA) {
        const d = resolverCuenta(snap, c, args.cuenta_destino, args.duenio_destino);
        if (typeof d === 'string') return d;
        if (d.id === cuenta.id) return 'El origen y el destino son la misma cuenta.';
        destino = d;
      }
      const cat = tipo === TxType.TRANSFERENCIA ? null
        : resolverCategoria(snap, args.categoria, tipo === TxType.INGRESO ? 'ingreso' : 'gasto');
      const fecha = fechaDe(args.fecha) ?? Date.now();
      const descripcion = String(args.descripcion ?? '').trim().slice(0, 200) || 'Movimiento';
      const etiqueta = tipo === TxType.INGRESO ? 'Ingreso' : tipo === TxType.TRANSFERENCIA ? 'Transferencia' : 'Gasto';
      return {
        tipo: 'movimiento',
        resumen: `${etiqueta} de ${$(monto)} · ${descripcion}${cat ? ` · ${cat.name}` : ''} · `
          + `${nombreCuenta(cuenta.id)}${destino ? ` → ${nombreCuenta(destino.id)}` : ''} · ${diaLocal(fecha, c.offsetMin)}`,
        datos: {
          type: tipo, amountMinor: monto, accountId: cuenta.id, destAccountId: destino?.id ?? null,
          categoryId: cat?.id ?? null, description: descripcion, date: fecha,
        },
      };
    }

    case 'proponer_editar_movimiento': {
      const t = porCodigo(args.codigo);
      if (typeof t === 'string') return t;
      const cambios: Extract<Propuesta, { tipo: 'editar' }>['cambios'] = {};
      const partes: string[] = [];
      if (args.monto_minor !== undefined) {
        if (!montoValido(args.monto_minor)) return 'El monto tiene que ser un entero positivo en centavos.';
        cambios.amountMinor = Number(args.monto_minor);
        partes.push(`monto ${$(t.amountMinor)} → ${$(cambios.amountMinor)}`);
      }
      if (typeof args.descripcion === 'string' && args.descripcion.trim()) {
        cambios.description = args.descripcion.trim().slice(0, 200);
        partes.push(`«${t.description}» → «${cambios.description}»`);
      }
      if (args.fecha !== undefined) {
        const f = fechaDe(args.fecha);
        if (f === null) return 'La fecha va como YYYY-MM-DD.';
        cambios.date = f;
        partes.push(`fecha ${diaLocal(t.date, c.offsetMin)} → ${diaLocal(f, c.offsetMin)}`);
      }
      if (args.categoria !== undefined) {
        if (t.type === TxType.TRANSFERENCIA) return 'Una transferencia no lleva categoría.';
        const cat = resolverCategoria(snap, args.categoria, t.type === TxType.INGRESO ? 'ingreso' : 'gasto');
        if (!cat) return `No hay una categoría "${args.categoria}" de ese tipo.`;
        cambios.categoryId = cat.id;
        partes.push(`categoría → ${cat.name}`);
      }
      if (args.cuenta !== undefined) {
        const cu = resolverCuenta(snap, c, args.cuenta, args.duenio);
        if (typeof cu === 'string') return cu;
        cambios.accountId = cu.id;
        partes.push(`cuenta ${nombreCuenta(t.accountId)} → ${nombreCuenta(cu.id)}`);
      }
      if (partes.length === 0) return 'No dijiste qué cambiar.';
      return { tipo: 'editar', txId: t.id, cambios, peligro: true, resumen: `Corregir ${describir(t)}: ${partes.join(' · ')}` };
    }

    case 'proponer_borrar_movimiento': {
      const t = porCodigo(args.codigo);
      if (typeof t === 'string') return t;
      return { tipo: 'borrar', txId: t.id, peligro: true, resumen: `Borrar ${describir(t)}` };
    }

    case 'proponer_confirmar_banco': {
      const t = porCodigo(args.codigo);
      if (typeof t === 'string') return t;
      if (t.bankConfirmedAt) return `${t.code} ya está confirmado en el banco.`;
      return { tipo: 'confirmar', txId: t.id, resumen: `Confirmar en el banco · ${describir(t)}` };
    }

    case 'proponer_traspaso': {
      if (!montoValido(args.monto_minor)) return 'El monto tiene que ser un entero positivo en centavos.';
      const monto = Number(args.monto_minor);
      const desde = snap.jars.filter((j) => igual(j.name, String(args.desde_jarra ?? '')));
      const hacia = snap.jars.filter((j) => igual(j.name, String(args.hacia_jarra ?? '')));
      if (desde.length !== 1 || hacia.length !== 1) {
        return `No pude identificar las dos jarras. Las que hay: ${snap.jars.map((j) => j.name).join(', ')}.`;
      }
      if (desde[0].id === hacia[0].id) return 'Las dos jarras son la misma.';
      return {
        tipo: 'traspaso', fromJarId: desde[0].id, toJarId: hacia[0].id, amountMinor: monto,
        resumen: `Pasar ${$(monto)} de ${desde[0].name} a ${hacia[0].name}`,
      };
    }

    case 'proponer_corregir_saldo': {
      const cu = resolverCuenta(snap, c, args.cuenta, args.duenio);
      if (typeof cu === 'string') return cu;
      if (!Number.isInteger(args.saldo_real_minor)) return 'El saldo real va en centavos, entero.';
      const real = Number(args.saldo_real_minor);
      if (real === cu.balanceMinor) return `${nombreCuenta(cu.id)} ya tiene ${$(real)}: no hay nada que corregir.`;
      const dif = real - cu.balanceMinor;
      return {
        tipo: 'saldo', accountId: cu.id, saldoMinor: real, peligro: true,
        resumen: `Poner ${nombreCuenta(cu.id)} en ${$(real)} (hoy dice ${$(cu.balanceMinor)}; diferencia con el banco ${dif < 0 ? '−' : '+'}${$(Math.abs(dif))})`,
      };
    }

    case 'proponer_marcar_pagado': {
      const r = resolverHabitual(snap, args.pago_habitual);
      if (typeof r === 'string') return r;
      const ciclo = r.esperandoDesde !== null ? 'pendiente' : 'proximo';
      const cuando = diaLocal(ciclo === 'pendiente' ? r.esperandoDesde! : r.nextRun, c.offsetMin);
      return {
        tipo: 'pagado', recurringId: r.id, ciclo,
        resumen: `Registrar ya ${r.name} · ${$(r.amountMinor)} · el ${ciclo === 'pendiente' ? 'pendiente' : 'próximo'} del ${cuando}`,
      };
    }

    case 'proponer_desmarcar_pago': {
      const r = resolverHabitual(snap, args.pago_habitual);
      if (typeof r === 'string') return r;
      if (r.esperandoDesde !== null) return `${r.name} ya tiene un pago pendiente: primero hay que registrarlo.`;
      const ultimo = snap.transactions.filter((t) => t.recurringId === r.id)
        .sort((a, b) => b.date - a.date || b.createdAt - a.createdAt)[0];
      if (!ultimo) return `${r.name} no tiene ningún pago registrado.`;
      return {
        tipo: 'desmarcar', recurringId: r.id, txId: ultimo.id, peligro: true,
        resumen: `Desmarcar ${describir(ultimo)}: vuelve a Próximos y la plata vuelve a la cuenta`,
      };
    }

    case 'proponer_pago_habitual': {
      if (!montoValido(args.monto_minor)) return 'El monto tiene que ser un entero positivo en centavos.';
      const monto = Number(args.monto_minor);
      const tipo = args.tipo === 'ingreso' ? TxType.INGRESO : TxType.GASTO;
      const cu = resolverCuenta(snap, c, args.cuenta, args.duenio);
      if (typeof cu === 'string') return cu;
      const frecuencias = ['semanal', 'quincenal', 'mensual', 'trimestral', 'semestral', 'anual'];
      const frecuencia = String(args.frecuencia ?? '');
      if (!frecuencias.includes(frecuencia)) return `La frecuencia tiene que ser una de: ${frecuencias.join(', ')}.`;
      const entero = (v: unknown, min: number, max: number) =>
        (Number.isInteger(v) && Number(v) >= min && Number(v) <= max ? Number(v) : null);
      const datos = {
        name: String(args.nombre ?? '').trim().slice(0, 60) || 'Pago habitual',
        type: tipo, amountMinor: monto, accountId: cu.id,
        categoryId: resolverCategoria(snap, args.categoria, tipo === TxType.INGRESO ? 'ingreso' : 'gasto')?.id ?? null,
        frequency: frecuencia,
        dayOfMonth: frecuencia === 'semanal' ? null : entero(args.dia_del_mes, 1, 31) ?? 1,
        dayOfMonth2: frecuencia === 'quincenal' ? entero(args.dia_del_mes_2, 1, 31) ?? 31 : null,
        dayOfWeek: frecuencia === 'semanal' ? entero(args.dia_de_semana, 0, 6) ?? 1 : null,
        monthOfYear: ['anual', 'trimestral', 'semestral'].includes(frecuencia) ? entero(args.mes_del_anio, 1, 12) ?? 1 : null,
      };
      if (frecuencia === 'quincenal' && datos.dayOfMonth === datos.dayOfMonth2) return 'Los dos días de la quincena tienen que ser distintos.';
      const primera = primeraFecha(reglaDe({ ...datos, frequency: frecuencia as Frecuencia }), Date.now());
      return {
        tipo: 'habitual', datos,
        resumen: `Nuevo pago habitual: ${datos.name} · ${tipo === TxType.INGRESO ? '+' : ''}${$(monto)} · ${frecuencia} · `
          + `${nombreCuenta(cu.id)} · el primero el ${diaLocal(primera, c.offsetMin)}`,
      };
    }
  }
  return 'Herramienta desconocida.';
}

/**
 * Con qué IA habla el consejero.
 *
 * - Si está `MODEL_API_KEY` (Meta Model API), usa Meta: su endpoint
 *   `/v1/messages` acepta el mismo formato que Claude —herramientas, fotos y
 *   streaming—, así que el resto del archivo no cambia. Modelo por defecto:
 *   Muse Ember; `AI_MODEL` elige otro (por ejemplo `muse-spark-1.3`).
 * - Si no, Claude con `ANTHROPIC_API_KEY`.
 * - Sin ninguna de las dos, null: el consejero queda apagado.
 *
 * Meta rechaza los campos que no conoce (`output_config`, el pensamiento
 * adaptativo), por eso `extras` solo lleva algo cuando es Claude.
 */
interface Proveedor {
  cliente: Anthropic;
  modelo: string;
  esMeta: boolean;
  extras: (esfuerzo: 'low' | 'medium') => Record<string, unknown>;
}

/**
 * Las IA disponibles, en orden: primero Meta si está su clave, después Claude.
 * Si la primera falla antes de escribir nada, se sigue con la siguiente: así
 * el consejero no se cae si Meta rechaza algo o no está disponible.
 */
export function proveedoresDe(env: Env): Proveedor[] {
  const lista: Proveedor[] = [];
  if (env.MODEL_API_KEY) {
    lista.push({
      cliente: new Anthropic({ authToken: env.MODEL_API_KEY, apiKey: null, baseURL: 'https://api.meta.ai' }),
      modelo: env.AI_MODEL || MODELO_META,
      esMeta: true,
      extras: () => ({}),
    });
  }
  if (env.ANTHROPIC_API_KEY) {
    lista.push({
      cliente: new Anthropic({
        apiKey: env.ANTHROPIC_API_KEY,
        ...(env.ANTHROPIC_BASE_URL ? { baseURL: env.ANTHROPIC_BASE_URL } : {}),
      }),
      // AI_MODEL es para Meta cuando Meta está; si no, puede elegir el de Claude.
      modelo: (!env.MODEL_API_KEY && env.AI_MODEL) || MODELO_CLAUDE,
      esMeta: false,
      extras: (esfuerzo) => ({ thinking: { type: 'adaptive' }, output_config: { effort: esfuerzo } }),
    });
  }
  return lista;
}

/** El system: instrucciones fijas y, al final y en cache, los números de hoy. */
export function sistemaPara(resumen: Record<string, unknown>, esMeta = false): Anthropic.TextBlockParam[] {
  return [
    { type: 'text', text: INSTRUCCIONES },
    {
      // Ultimo bloque del system, y por eso el corte de cache: las
      // instrucciones y el contexto no cambian entre turnos.
      type: 'text',
      text: `NÚMEROS DE ESTE HOGAR, AL DÍA DE HOY:\n\n${JSON.stringify(resumen)}`,
      // Meta solo acepta texto en el system, sin marcas de cache.
      ...(esMeta ? {} : { cache_control: { type: 'ephemeral' as const } }),
    },
  ];
}

export const offsetDe = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && Math.abs(n) <= 14 * 60 ? Math.round(n) : 0;
};

/** El error de Claude, dicho para una persona y no para un programador. */
function motivoDe(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError) return 'La clave de la IA no es válida.';
  if (e instanceof Anthropic.RateLimitError) return 'Demasiadas preguntas seguidas. Prueba de nuevo en un minuto.';
  if (e instanceof Anthropic.APIConnectionError) return 'No pude conectarme con la IA. Revisa la conexión y prueba de nuevo.';
  if (e instanceof Anthropic.APIError && (e.status ?? 0) >= 500) return 'La IA no está respondiendo ahora. Prueba de nuevo en un rato.';
  return 'No pude responder esta vez. Prueba de nuevo.';
}

export async function preguntar(
  req: Request, env: Env, sesion: Sesion,
): Promise<Response> {
  const proveedores = proveedoresDe(env);
  let proveedor = proveedores[0];
  if (!proveedor) {
    return error(
      'El consejero no está configurado. Falta cargar la clave de la IA '
      + '(MODEL_API_KEY de Meta o ANTHROPIC_API_KEY de Claude) en Cloudflare.',
      503,
    );
  }

  const body = await cuerpo(req);
  const entrada = Array.isArray(body.mensajes) ? body.mensajes : null;
  if (!entrada || entrada.length === 0) return error('Falta la pregunta', 400);
  // La conversacion entera viaja en cada pedido, asi que se acota: sin techo,
  // cada turno sale mas caro que el anterior.
  if (entrada.length > MAX_MENSAJES) {
    return error('La conversación es muy larga. Empieza una nueva.', 400);
  }

  const mensajes: Anthropic.MessageParam[] = [];
  for (const [i, m] of entrada.entries()) {
    if (typeof m !== 'object' || m === null) return error('Mensaje inválido', 400);
    const o = m as Record<string, unknown>;
    // Las propuestas y los «estoy buscando…» no son texto de la charla.
    const texto = soloTexto(typeof o.texto === 'string' ? o.texto : '').slice(0, 4000);
    // La foto solo viaja en la pregunta de ahora: las de antes ya se leyeron.
    const img = i === entrada.length - 1 && o.rol !== 'claude' && typeof o.imagen === 'object' && o.imagen !== null
      ? o.imagen as Record<string, unknown> : null;
    if (img) {
      const tipo = TIPOS_IMAGEN.find((x) => x === img.tipo);
      const datos = typeof img.datos === 'string' ? img.datos : '';
      if (!tipo || !datos || datos.length > MAX_IMAGEN) return error('La foto no se pudo leer. Prueba con otra más chica.', 400);
      mensajes.push({ role: 'user', content: [
        { type: 'image', source: { type: 'base64', media_type: tipo, data: datos } },
        { type: 'text', text: texto.trim() || 'Te mando esta foto.' },
      ] });
      continue;
    }
    if (!texto.trim()) continue;
    mensajes.push({ role: o.rol === 'claude' ? 'assistant' : 'user', content: texto });
  }
  if (mensajes.length === 0 || mensajes[0].role !== 'user') {
    return error('La conversación tiene que empezar con una pregunta', 400);
  }

  const c: Contexto = {
    env, householdId: sesion.householdId, memberId: sesion.memberId, offsetMin: offsetDe(body.offset),
  };
  // El tope del dia, contado antes de gastar nada.
  const dia = diaLocal(Date.now(), c.offsetMin);
  const uso = await env.DB.prepare(
    `INSERT INTO uso_consejero (household_id, dia, preguntas) VALUES (?1, ?2, 1)
     ON CONFLICT(household_id, dia) DO UPDATE SET preguntas = preguntas + 1
     RETURNING preguntas`,
  ).bind(c.householdId, dia).first<{ preguntas: number }>();
  if ((uso?.preguntas ?? 0) > MAX_PREGUNTAS_POR_DIA) {
    return error(`Hoy ya le hicieron ${MAX_PREGUNTAS_POR_DIA} preguntas, que es el tope del día. Mañana sigue.`, 429);
  }

  const resumen = await resumenDelHogar(env, c.householdId, c.memberId, c.offsetMin);
  if (!resumen) return error('No se encontró el hogar', 404);

  // El navegador recibe texto plano a medida que llega. Texto y no SSE porque
  // lo unico que viaja es la respuesta: no hay eventos que distinguir, y del
  // otro lado se lee con un ReadableStream y listo.
  const { readable, writable } = new TransformStream();
  const escritor = writable.getWriter();
  const codificar = new TextEncoder();
  const escribir = (t: string) => escritor.write(codificar.encode(t));

  const responder = async () => {
    // Si la vuelta anterior dejo texto y esta va a escribir mas, un salto de
    // parrafo: antes salian pegados («Déjame ver.Gastaron $20»).
    let pendienteSalto = false;
    // Que esta haciendo, para que la pantalla no muestre solo tres puntitos.
    // No se repite el mismo dos veces seguidas.
    let ultimoEstado = '';
    const estado = async (t: string) => {
      if (t === ultimoEstado) return;
      ultimoEstado = t;
      await escribir(`${ESTADO}${t}${ESTADO}`);
    };
    const conFoto = mensajes.some((m) => Array.isArray(m.content) && m.content.some((b) => b.type === 'image'));
    try {
      await estado(conFoto ? 'Leyendo la foto…' : 'Revisando sus números…');
      for (let vuelta = 0; vuelta < MAX_VUELTAS; vuelta += 1) {
        let escribioEnEsta = false;
        const corriente = proveedor.cliente.messages.stream({
          model: proveedor.modelo,
          // Techo de TODO lo que genera, y pensar gasta de este mismo
          // presupuesto. Alto no cuesta nada: solo se paga lo que sale.
          max_tokens: 16000,
          // Con Claude: pensamiento adaptativo y esfuerzo medio explícitos.
          ...proveedor.extras('medium'),
          system: sistemaPara(resumen, proveedor.esMeta),
          messages: mensajes,
          tools: HERRAMIENTAS,
        });

        corriente.on('streamEvent', (ev) => {
          if (ev.type !== 'content_block_start') return;
          if (ev.content_block.type === 'thinking') void estado('Pensando…');
          else if (ev.content_block.type === 'tool_use') void estado(estadoDe(ev.content_block.name));
        });

        corriente.on('text', (fragmento) => {
          if (pendienteSalto) { void escribir('\n\n'); pendienteSalto = false; }
          escribioEnEsta = true;
          ultimoEstado = '';
          void escribir(fragmento);
        });

        let respuesta: Anthropic.Message;
        try {
          respuesta = await corriente.finalMessage();
        } catch (e) {
          // Si esta IA falló sin escribir nada, se repite la vuelta con la
          // siguiente. Con texto ya en pantalla no se puede: quedaría mezclado.
          const siguiente = proveedores[proveedores.indexOf(proveedor) + 1];
          if (!siguiente || escribioEnEsta) throw e;
          console.error('Falló', proveedor.modelo, '; sigo con', siguiente.modelo, e);
          proveedor = siguiente;
          vuelta -= 1;
          continue;
        }
        if (escribioEnEsta) pendienteSalto = true;

        // Una negativa termina con 200 y sin texto: sin esto la pantalla se
        // quedaba con los tres puntitos animandose para siempre.
        if (respuesta.stop_reason === 'refusal') {
          await escribir('No puedo responder eso. Pregúntalo de otra forma, o pregúntame '
            + 'algo sobre los números de este hogar.');
          break;
        }

        // Se quedo sin techo antes de terminar de escribir.
        if (respuesta.stop_reason === 'max_tokens') {
          await escribir('\n\n(La respuesta quedó cortada por lo larga. Pregunta por una '
            + 'parte y te la desarrollo.)');
          break;
        }

        if (respuesta.stop_reason !== 'tool_use') break;

        // Pidio algo: se ejecuta (o se arma la propuesta) y vuelve a hablar.
        const pedidos = respuesta.content.filter(
          (b): b is Anthropic.ToolUseBlock => b.type === 'tool_use',
        );
        mensajes.push({ role: 'assistant', content: respuesta.content });
        const resultados: Anthropic.ToolResultBlockParam[] = [];
        for (const p of pedidos) {
          const args = (p.input ?? {}) as Record<string, unknown>;
          // Mientras busca, la pantalla dice que esta haciendo en vez de
          // quedarse callada. Se borra sola cuando llega el texto siguiente.
          if (HACIENDO[p.name]) await estado(HACIENDO[p.name]);
          let salida: string;
          let esError = false;
          try {
            if (p.name === 'buscar_movimientos') salida = await buscarMovimientos(c, args);
            else if (p.name === 'ver_movimiento') salida = await verMovimiento(c, args);
            else if (p.name === 'simular_gasto') salida = await simularGasto(c, args);
            else if (p.name === 'recordar') salida = await recordar(c, args);
            else if (p.name === 'olvidar') salida = await olvidar(c, args);
            else if (p.name.startsWith('proponer_')) {
              const r = await proponer(c, p.name, args);
              if (typeof r === 'string') { salida = r; esError = true; }
              else {
                if (pendienteSalto) { await escribir('\n\n'); pendienteSalto = false; }
                await escribir(`${SEPARADOR}${JSON.stringify(r)}${SEPARADOR}`);
                pendienteSalto = true;
                salida = 'Listo: la propuesta quedó en pantalla con un botón. Ellos deciden; no digas que ya se hizo.';
              }
            } else { salida = 'Herramienta desconocida.'; esError = true; }
          } catch (e) {
            console.error('Fallo la herramienta', p.name, e);
            salida = 'La herramienta falló. Sigue sin ese dato y dilo.';
            esError = true;
          }
          resultados.push({ type: 'tool_result', tool_use_id: p.id, content: salida, ...(esError ? { is_error: true } : {}) });
        }
        mensajes.push({ role: 'user', content: resultados });
      }
    } catch (e) {
      // Puede haber texto ya escrito, asi que el aviso va por la misma
      // corriente: el codigo de estado ya se mando y no se puede cambiar.
      console.error('Fallo el consejero', e);
      await escribir(`\n\n⚠️ ${motivoDe(e)}`);
    } finally {
      await escritor.close();
    }
  };

  // No se espera: devolver el lado legible ya mantiene viva la peticion
  // mientras se escriba, y esperar aca retrasaria la respuesta hasta el final.
  void responder();

  return new Response(readable, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

/** Si el consejero esta disponible, para que la pantalla no ofrezca algo roto. */
export const estado = async (_r: Request, env: Env, _s: Sesion) =>
  json({ disponible: Boolean(env.MODEL_API_KEY || env.ANTHROPIC_API_KEY) });

// ---------------------------------------------------------------------------
// Lo que escribe solo: el consejo de la semana y el comentario del cierre
// ---------------------------------------------------------------------------

/** «2026-W48», la semana ISO de un día local. */
export function semanaISO(epochLocal: number): string {
  const d = new Date(epochLocal);
  const dia = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - dia + 3);
  const primerJueves = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  const semana = 1 + Math.round(((d.getTime() - primerJueves.getTime()) / DIA - 3 + ((primerJueves.getUTCDay() + 6) % 7)) / 7);
  return `${d.getUTCFullYear()}-W${String(semana).padStart(2, '0')}`;
}

/**
 * Devuelve el texto guardado con esa clave o lo genera una vez.
 *
 * Se guarda para no pagar dos veces el mismo texto: el consejo de la semana se
 * escribe la primera vez que alguien abre el Inicio esa semana, y el
 * comentario de un cierre la primera vez que se abre. `vence` permite
 * regenerar lo que puede cambiar (el cierre del mes en curso).
 */
async function guardadoOGenerado(
  c: Contexto, clave: string, pedido: string, vence: number | null, forzar = false,
): Promise<string | null> {
  const fila = await c.env.DB.prepare(
    'SELECT texto, created_at FROM consejo_generado WHERE household_id = ?1 AND clave = ?2',
  ).bind(c.householdId, clave).first<{ texto: string; created_at: number }>();
  // «Actualizar» pide uno nuevo, pero no más de uno cada 5 minutos: cada uno
  // cuesta, y tocar el botón tres veces seguidas no cambia los números.
  const reciente = fila && Date.now() - fila.created_at < 5 * 60_000;
  if (fila && (!forzar || reciente) && (forzar || vence === null || Date.now() - fila.created_at < vence)) {
    return fila.texto;
  }

  const proveedores = proveedoresDe(c.env);
  if (proveedores.length === 0) return fila?.texto ?? null;
  const resumen = await resumenDelHogar(c.env, c.householdId, c.memberId, c.offsetMin);
  if (!resumen) return null;
  // Lo lee la pareja, no quien abrio primero la app esa semana.
  delete resumen.quienPregunta;

  // Una IA tras otra: si Meta falla, lo escribe Claude.
  for (const proveedor of proveedores) {
    try {
      const r = await proveedor.cliente.messages.create({
        model: proveedor.modelo,
        max_tokens: 4000,
        ...proveedor.extras('low'),
        system: sistemaPara(resumen, proveedor.esMeta),
        messages: [{ role: 'user', content: pedido }],
      });
      if (r.stop_reason === 'refusal') return fila?.texto ?? null;
      const texto = r.content.filter((b): b is Anthropic.TextBlock => b.type === 'text')
        .map((b) => b.text).join('').trim();
      if (!texto) continue;
      await c.env.DB.prepare(
        `INSERT INTO consejo_generado (household_id, clave, texto, created_at) VALUES (?1,?2,?3,?4)
         ON CONFLICT(household_id, clave) DO UPDATE SET texto = excluded.texto, created_at = excluded.created_at`,
      ).bind(c.householdId, clave, texto, Date.now()).run();
      return texto;
    } catch (e) {
      console.error('No se pudo generar', clave, 'con', proveedor.modelo, e);
    }
  }
  return fila?.texto ?? null;
}

const contextoDe = (req: Request, env: Env, sesion: Sesion): Contexto => ({
  env, householdId: sesion.householdId, memberId: sesion.memberId,
  offsetMin: offsetDe(new URL(req.url).searchParams.get('offset')),
});

/** Un consejo de la semana: corto, con su título y lo que se puede hacer. */
export interface ConsejoCorto { titulo: string; texto: string; accion: string }

/**
 * Lee lo que devolvió la IA. Se pide JSON, pero si viene texto suelto (o es
 * un consejo viejo, de cuando era un solo párrafo) se muestra como uno solo.
 */
export function leerConsejos(crudo: string | null): ConsejoCorto[] {
  if (!crudo) return [];
  const limpio = crudo.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    const datos = JSON.parse(limpio.slice(limpio.indexOf('{'), limpio.lastIndexOf('}') + 1)) as { consejos?: unknown };
    if (Array.isArray(datos.consejos)) {
      const lista = datos.consejos
        .map((x) => x as Record<string, unknown>)
        .map((x) => ({
          titulo: String(x.titulo ?? '').trim().slice(0, 80),
          texto: String(x.texto ?? '').trim().slice(0, 400),
          accion: String(x.accion ?? '').trim().slice(0, 200),
        }))
        .filter((x) => x.texto);
      if (lista.length > 0) return lista.slice(0, 5);
    }
  } catch { /* no era JSON: va como uno solo */ }
  return [{ titulo: '', texto: limpio.slice(0, 600), accion: '' }];
}

export async function semana(req: Request, env: Env, sesion: Sesion): Promise<Response> {
  const c = contextoDe(req, env, sesion);
  const forzar = new URL(req.url).searchParams.get('nuevo') === '1';
  const clave = `semana:${semanaISO(Date.now() - c.offsetMin * 60_000)}`;
  const texto = await guardadoOGenerado(c, clave,
    'Escribe los consejos de esta semana para los dos, mirando sus números de hoy. '
    + 'Entre 2 y 4 consejos, del más importante al menos, cada uno sobre una cosa distinta. '
    + 'Cada consejo: "titulo" (máximo 6 palabras, con un emoji al principio), "texto" '
    + '(una o dos frases cortas, máximo 30 palabras, con el número concreto) y "accion" '
    + '(una frase: lo que pueden hacer en la app para resolverlo). Si hay un aviso que pesa, '
    + 'que sea el primero. Responde SOLO con JSON, sin nada antes ni después: '
    + '{"consejos":[{"titulo":"…","texto":"…","accion":"…"}]}', null, forzar);
  return json({ consejos: leerConsejos(texto), clave });
}

export async function cierre(req: Request, env: Env, sesion: Sesion, mes: string): Promise<Response> {
  if (!/^\d{4}-\d{2}$/.test(mes)) return error('Mes inválido', 400);
  const c = contextoDe(req, env, sesion);
  const enCurso = mes === claveMes(Date.now() - c.offsetMin * 60_000);
  const texto = await guardadoOGenerado(c, `cierre:${mes}`,
    `Comenta el cierre de ${mes} en tres frases como máximo: qué pasó con la plata ese mes `
    + '(cuánto crecieron y por qué), qué lo explicó, y qué conviene hacer el mes siguiente. '
    + 'Usa crecimientoPorMes y porMes para ese mes. Sin saludo, sin título, sin listas.',
    enCurso ? DIA : null);
  return json({ texto });
}

// ---------------------------------------------------------------------------
// La memoria, las conversaciones y los avisos descartados
// ---------------------------------------------------------------------------

export async function notas(_r: Request, env: Env, sesion: Sesion): Promise<Response> {
  const { results } = await env.DB.prepare(
    'SELECT id, tipo, texto, created_by, created_at FROM nota_consejero WHERE household_id = ?1 ORDER BY created_at',
  ).bind(sesion.householdId).all();
  return json({ notas: results.map((n) => ({
    id: n.id, tipo: n.tipo, texto: n.texto, createdBy: n.created_by, createdAt: n.created_at,
  })) });
}

export async function borrarNota(_r: Request, env: Env, sesion: Sesion, id: string): Promise<Response> {
  await env.DB.prepare('DELETE FROM nota_consejero WHERE id = ?1 AND household_id = ?2')
    .bind(id, sesion.householdId).run();
  return json({ ok: true });
}

export async function conversaciones(_r: Request, env: Env, sesion: Sesion): Promise<Response> {
  const { results } = await env.DB.prepare(
    `SELECT id, titulo, updated_at FROM conversacion_consejero
      WHERE household_id = ?1 AND member_id = ?2 ORDER BY updated_at DESC LIMIT 30`,
  ).bind(sesion.householdId, sesion.memberId).all();
  return json({ conversaciones: results.map((x) => ({ id: x.id, titulo: x.titulo, updatedAt: x.updated_at })) });
}

export async function conversacion(req: Request, env: Env, sesion: Sesion, id: string): Promise<Response> {
  if (req.method === 'DELETE') {
    await env.DB.prepare('DELETE FROM conversacion_consejero WHERE id = ?1 AND member_id = ?2')
      .bind(id, sesion.memberId).run();
    return json({ ok: true });
  }
  if (req.method === 'PUT') {
    const body = await cuerpo(req);
    const lista = Array.isArray(body.mensajes) ? body.mensajes.slice(0, MAX_MENSAJES) : [];
    const limpios = lista
      .filter((m): m is Record<string, unknown> => typeof m === 'object' && m !== null)
      .map((m) => ({ rol: m.rol === 'claude' ? 'claude' : 'yo', texto: String(m.texto ?? '').slice(0, 20_000) }));
    if (limpios.length === 0) return error('Conversación vacía', 400);
    const titulo = (limpios.find((m) => m.rol === 'yo')?.texto ?? 'Conversación').slice(0, 80);
    const t = Date.now();
    await env.DB.prepare(
      `INSERT INTO conversacion_consejero (id, household_id, member_id, titulo, mensajes, created_at, updated_at)
       VALUES (?1,?2,?3,?4,?5,?6,?6)
       ON CONFLICT(id) DO UPDATE SET mensajes = excluded.mensajes, titulo = excluded.titulo, updated_at = excluded.updated_at
       WHERE conversacion_consejero.member_id = excluded.member_id`,
    ).bind(id, sesion.householdId, sesion.memberId, titulo, JSON.stringify(limpios), t).run();
    return json({ ok: true });
  }
  const fila = await env.DB.prepare(
    'SELECT id, titulo, mensajes, updated_at FROM conversacion_consejero WHERE id = ?1 AND member_id = ?2',
  ).bind(id, sesion.memberId).first<{ id: string; titulo: string; mensajes: string; updated_at: number }>();
  if (!fila) return error('No existe esa conversación', 404);
  return json({ id: fila.id, titulo: fila.titulo, mensajes: JSON.parse(fila.mensajes), updatedAt: fila.updated_at });
}

export async function descartarAviso(req: Request, env: Env, sesion: Sesion): Promise<Response> {
  const body = await cuerpo(req);
  const clave = typeof body.clave === 'string' ? body.clave.slice(0, 300) : '';
  if (!clave) return error('Falta el aviso', 400);
  await env.DB.prepare(
    `INSERT OR IGNORE INTO aviso_descartado (household_id, clave, member_id, created_at) VALUES (?1,?2,?3,?4)`,
  ).bind(sesion.householdId, clave, sesion.memberId, Date.now()).run();
  await difundir(env, sesion.householdId, { kind: 'aviso:descartado', clave, by: sesion.memberId });
  return json({ ok: true });
}
