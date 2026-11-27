// Datos de la pantalla Configuración: países, tipos de negocio y avisos en vivo (webhooks) de Effi por tipo de cuenta.
// La lista de eventos es la misma de perfiles/perfiles.json (marca propia y distribuidor comparten la de "tienda").

export type TipoCuenta = "tienda" | "proveeduria";

export const PAISES_CONFIG: { codigo: string; nombre: string }[] = [
  { codigo: "CO", nombre: "Colombia" },
  { codigo: "EC", nombre: "Ecuador" },
  { codigo: "GT", nombre: "Guatemala" },
  { codigo: "CR", nombre: "Costa Rica" },
  { codigo: "DO", nombre: "República Dominicana" },
];

export const NEGOCIOS: { id: string; etiqueta: string; tipo: TipoCuenta }[] = [
  { id: "marca-propia", etiqueta: "Marca propia con e-commerce", tipo: "tienda" },
  { id: "distribuidor", etiqueta: "Distribuidor dropshipping", tipo: "tienda" },
  { id: "proveedor", etiqueta: "Proveedor dropshipping", tipo: "proveeduria" },
];

export const NOMBRE_EVENTO: Record<string, string> = {
  "guia_transporte.tracking": "Cambio de estado de guía de transporte",
  "guia_transporte.crear": "Creación de guía de transporte",
  "guia_transporte.anular": "Anulación de guía de transporte",
  "orden_v.crear": "Creación de orden de venta",
  "orden_v.estado": "Cambio de estado de orden de venta",
  "remision_v.crear": "Creación de remisión de venta",
  "novedad_guia_transporte.crear": "Creación de novedad de guía de transporte",
  "gestion_novedad_guia_transporte.crear": "Solución de novedad de guía de transporte",
  "movimiento_dinero_effi.crear": "Creación de movimiento de wallet",
};

const EVENTOS_PROVEEDURIA = [
  "guia_transporte.tracking",
  "guia_transporte.crear",
  "guia_transporte.anular",
  "remision_v.crear",
  "novedad_guia_transporte.crear",
  "gestion_novedad_guia_transporte.crear",
  "movimiento_dinero_effi.crear",
];
const EVENTOS_TIENDA = [
  "guia_transporte.tracking",
  "guia_transporte.crear",
  "guia_transporte.anular",
  "orden_v.crear",
  "orden_v.estado",
  "remision_v.crear",
  "novedad_guia_transporte.crear",
  "gestion_novedad_guia_transporte.crear",
  "movimiento_dinero_effi.crear",
];
export const eventosDe = (tipo: TipoCuenta) => (tipo === "proveeduria" ? EVENTOS_PROVEEDURIA : EVENTOS_TIENDA);

// Recursos de Effi sobre los que puede avisar un webhook (el evento se llama <recurso>.<acción>). Sirve para armar
// eventos distintos de los recomendados y para mostrar con palabras un evento que llegó. Si Effi agrega recursos
// nuevos no hace falta tocar esta lista: cualquier evento que llegue aparece solo en Configuración con su código.
export const RECURSOS_EFFI: Record<string, string> = {
  guia_transporte: "guía de transporte",
  novedad_guia_transporte: "novedad de guía de transporte",
  gestion_novedad_guia_transporte: "solución de novedad de guía de transporte",
  recoleccion_transportadora: "recolección de transportadora",
  orden_v: "orden de venta",
  remision_v: "remisión de venta",
  factura_v: "factura de venta",
  remision_c: "remisión de compra",
  factura_c: "factura de compra",
  movimiento_dinero_effi: "movimiento de wallet",
  solicitud_retiro_cuenta_effi: "solicitud de retiro de wallet",
  transferencia_cuenta_effi: "transferencia entre wallets",
  cliente: "cliente",
  proveedor: "proveedor",
  contacto: "contacto",
  empleado: "empleado",
  articulo: "artículo",
  categoria_articulo: "categoría de artículos",
  marca_articulo: "marca de artículos",
  lote: "lote de artículos",
  serie: "serie de artículos",
  bodega: "bodega",
  ubicacion_bodega: "ubicación de bodega",
  traslado_inventario: "traslado de inventario",
  tarifa_precio: "tarifa de precio",
  ingreso: "comprobante de ingreso",
  egreso: "comprobante de egreso",
  transferencia_interna_dinero: "transferencia interna de dinero",
  seguimiento_cobro: "seguimiento de cobro",
  caja: "caja",
  cuenta: "cuenta bancaria",
  comprobante_contable: "comprobante contable",
  cuenta_contable: "cuenta contable",
  periodo_contable: "periodo contable",
  oportunidad: "oportunidad comercial",
  seguimiento_comercial: "seguimiento comercial",
  meta_comercial: "meta comercial",
  periodo_comercial: "periodo comercial",
  sucursal: "sucursal",
  centro_costos: "centro de costos",
  transportadora: "transportadora",
  remitente: "remitente",
  ruta_logistica: "ruta logística",
  ecommerce: "integración ecommerce",
  medio_pago: "medio de pago",
  forma_pago: "forma de pago",
  impuesto: "impuesto",
  retencion: "retención",
};

export const ACCIONES_EFFI: Record<string, string> = {
  crear: "Creación",
  modificar: "Modificación",
  anular: "Anulación",
  estado: "Cambio de estado",
  tracking: "Cambio de estado (rastreo)",
};

export const EVENTO_RE = /^[a-z_]+\.[a-z_]+$/;

// Nombre en palabras de un evento: usa el de la lista recomendada o lo arma con el recurso y la acción.
export function nombreEvento(evento: string): string {
  if (NOMBRE_EVENTO[evento]) return NOMBRE_EVENTO[evento];
  const [recurso, accion] = evento.split(".");
  const r = RECURSOS_EFFI[recurso];
  const a = ACCIONES_EFFI[accion];
  if (r && a) return `${a} de ${r}`;
  if (r) return `${r[0].toUpperCase()}${r.slice(1)} (${accion})`;
  return evento;
}

// Lo que el panel hace hoy con cada evento: solo los de guías, novedades, wallet, ventas y compras refrescan datos.
const USA_DATOS_RE = /^(guia_transporte|hist_est_guia_transporte|novedad_guia_transporte|gestion_novedad_guia_transporte|movimiento_dinero_effi|solicitud_retiro_cuenta_effi|transferencia_cuenta_effi|orden_v|remision_v|factura_v|remision_c|factura_c)\./;
export const refrescaPanel = (evento: string) => USA_DATOS_RE.test(evento);

// Nombre corto de la cuenta a partir de la marca y el país: "Mi Marca" + CO -> MI_MARCA_CO.
export function armarSlug(marca: string, pais: string): string {
  const base = marca
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 28);
  return base ? `${base}_${pais}` : "";
}

// La API key de Effi vence a los 360 días de creada. Aquí se cuenta desde que se guardó en el panel (aproximado).
export const DIAS_VIGENCIA_KEY = 360;
