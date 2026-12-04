import { describe, expect, it } from 'vitest';
import { crearXlsx } from '../src/lib/xlsx';
import { filasExcel, SIN_TRANSPORTADORA, conMarcas, textoWallet, POR_COBRAR, SIN_ESTADO, SIN_FILTROS, SIN_MEDIO, agrupar, conciliar, enGrupo, filtrar, filtrosActivos, opciones, ordenar, type Ingreso, type Venta } from '../src/lib/conciliacion';

const venta = (id: string, extra: Partial<Venta> = {}): Venta => ({
  t: 4, sucursal: '1', id, numero: id, fecha: '2026-11-10', cliente: 'Cliente de ejemplo', total: 100, pdte: 0, divisa: 'COP',
  facturada: false, guia: `G${id}`, tiene_guia: true, estado_guia: 'Entregada', forma: 'Contado', medios: [], ...extra,
});
const ingreso = (numero: string, ids: string[], medios: Ingreso['medios'], valor = 100): Ingreso => ({
  sucursal: '1', id: numero, numero, fecha: '2026-11-15', total: valor * ids.length, medios, abonos: ids.map((id) => ({ t: 4, sucursal: '1', id, valor })),
});

describe('conciliación por medio de pago', () => {
  it('agrupa por el medio con el que se pagó la venta y deja aparte lo que falta por cobrar', () => {
    const { filas, grupos } = conciliar([
      venta('1', { medios: [{ id: '6', nombre: 'Pago electrónico', valor: 100 }] }),
      venta('2', { pdte: 100 }),
      venta('3', { pdte: 100, estado_guia: 'En tránsito' }),
      venta('4', { pdte: 100, tiene_guia: false, guia: null, estado_guia: null }),
    ], []);
    expect(grupos.map((g) => [g.clave, g.ventas, g.valor])).toEqual([[POR_COBRAR, 3, 300], ['m-6', 1, 100]]);
    expect(grupos[0]).toMatchObject({ conGuia: 2, sinGuia: 1, conComprobante: 0, sinComprobante: 3 });
    // Solo se sugiere el comprobante de la que ya se entregó.
    expect(filas.filter((f) => f.sugerida).map((f) => f.id)).toEqual(['2']);
  });

  it('una venta abonada con un comprobante de ingreso pasa al medio de pago de ese comprobante', () => {
    const { filas, grupos } = conciliar([venta('1'), venta('2'), venta('3')], [
      ingreso('I-1', ['1'], [{ id: '5', nombre: 'Transferencia bancaria', valor: 100 }]),
      ingreso('I-2', ['2', '3'], [{ id: '1', nombre: 'Efectivo', valor: 200 }]),
    ]);
    expect(grupos.map((g) => [g.nombre, g.ventas, g.valor])).toEqual([['Efectivo', 2, 200], ['Transferencia bancaria', 1, 100]]);
    const f = (id: string) => filas.find((x) => x.id === id)!;
    expect(f('1').comprobantes[0]).toMatchObject({ numero: 'I-1', individual: true, ventas: 1 });
    expect(f('2').comprobantes[0]).toMatchObject({ numero: 'I-2', individual: false, ventas: 2 });
  });

  it('reparte un pago mixto entre sus medios y conserva el saldo de un abono parcial', () => {
    const { filas } = conciliar([venta('1', { pdte: 40 })], [
      ingreso('I-1', ['1'], [{ id: '1', nombre: 'Efectivo', valor: 15 }, { id: '5', nombre: 'Transferencia bancaria', valor: 45 }], 60),
    ]);
    expect(enGrupo(filas[0]!, 'm-1')!.valor).toBeCloseTo(15);
    expect(enGrupo(filas[0]!, 'm-5')!.valor).toBeCloseTo(45);
    expect(enGrupo(filas[0]!, POR_COBRAR)!.valor).toBe(40);
  });

  it('no cuenta dos veces una remisión ya facturada y avisa de las ventas sin medio de pago', () => {
    const { filas, grupos } = conciliar([
      venta('1', { facturada: true, pdte: 0 }),
      venta('9', { t: 1, pdte: 100 }),
      venta('2'),
    ], []);
    expect(filas.map((f) => `${f.t}-${f.id}`).sort()).toEqual(['1-9', '4-2']);
    expect(grupos.find((g) => g.clave === SIN_MEDIO)).toMatchObject({ ventas: 1, valor: 100 });
    // Sin facturas a la vista (la API key no las deja ver), la remisión facturada sí se muestra.
    expect(conciliar([venta('1', { facturada: true })], []).filas).toHaveLength(1);
  });
});

describe('filtros de la conciliación', () => {
  const { filas } = conciliar([
    venta('1', { cliente: 'María Peña', total: 50, pdte: 50, ciudad: 'Cali', sucursal_nombre: 'Principal', fecha: '2026-11-01', liquidada: true, liquidacion: 'con recaudo' }),
    venta('2', { cliente: 'Carlos Ruiz', total: 300, estado_guia: 'En tránsito', pdte: 300, ciudad: 'Bogotá', fecha: '2026-11-20', liquidada: false }),
    venta('3', { cliente: 'Ana Gil', total: 120, tiene_guia: false, guia: null, estado_guia: null, forma: 'Crédito 30 días' }),
    venta('4', { t: 1, cliente: 'Luis Mora', total: 900 }),
  ], [
    ingreso('I-7', ['3'], [{ id: '1', nombre: 'Efectivo', valor: 120 }], 120),
    { ...ingreso('I-8', ['4', '99'], [{ id: '5', nombre: 'Transferencia bancaria', valor: 1800 }], 900), abonos: [{ t: 1, sucursal: '1', id: '4', valor: 900 }, { t: 4, sucursal: '1', id: '99', valor: 900 }] },
  ]);
  const ids = (x: Partial<typeof SIN_FILTROS>) => filtrar(filas, { ...SIN_FILTROS, ...x }).map((f) => f.id).sort();

  it('sin filtros devuelve todo y cada filtro acota por su campo', () => {
    expect(ids({})).toEqual(['1', '2', '3', '4']);
    expect(ids({ q: 'maria' })).toEqual(['1']);
    expect(ids({ q: 'i-8' })).toEqual(['4']);
    expect(ids({ q: 'G2' })).toEqual(['2']);
    expect(ids({ tipo: '1' })).toEqual(['4']);
    expect(ids({ guia: 'sin' })).toEqual(['3']);
    expect(ids({ estados: ['En tránsito', SIN_ESTADO] })).toEqual(['2', '3']);
    expect(ids({ comprobante: 'sin' })).toEqual(['1', '2']);
    expect(ids({ comprobante: 'individual' })).toEqual(['3']);
    expect(ids({ comprobante: 'agrupado' })).toEqual(['4']);
    expect(ids({ saldo: 'con' })).toEqual(['1', '2']);
    expect(ids({ wallet: 'si' })).toEqual(['1']);
    expect(ids({ wallet: 'no' })).toEqual(['2']);
    expect(ids({ wallet: 'na' })).toEqual(['3', '4']);
    expect(ids({ forma: 'Crédito 30 días' })).toEqual(['3']);
    expect(ids({ ciudad: 'Cali' })).toEqual(['1']);
    expect(ids({ sucursal: 'Principal' })).toEqual(['1']);
    expect(ids({ desde: '2026-11-05', hasta: '2026-11-15' })).toEqual(['3', '4']);
    expect(ids({ min: '100', max: '300' })).toEqual(['2', '3']);
  });
  it('los filtros se combinan, se cuentan y los totales por medio se recalculan', () => {
    expect(ids({ saldo: 'con', min: '100' })).toEqual(['2']);
    expect(filtrosActivos({ ...SIN_FILTROS, q: 'a', estados: ['Entregada'], min: '1' })).toBe(3);
    expect(filtrosActivos(SIN_FILTROS)).toBe(0);
    const g = agrupar(filtrar(filas, { ...SIN_FILTROS, saldo: 'con' }));
    expect(g).toHaveLength(1);
    expect(g[0]).toMatchObject({ clave: POR_COBRAR, ventas: 2, valor: 350 });
  });
  it('dice si la guía ya se liquidó en la wallet y sugiere el comprobante de las liquidadas con recaudo', () => {
    expect(textoWallet({ liquidada: true, liquidacion: 'con recaudo' })).toBe('Liquidada · con recaudo');
    expect(textoWallet({ liquidada: false })).toBe('Sin liquidar');
    expect(textoWallet({ liquidada: null })).toBe('—');
    const r = conciliar([venta('1', { pdte: 100, estado_guia: 'En tránsito', liquidada: true, liquidacion: 'con recaudo' }), venta('2', { pdte: 100, estado_guia: 'En tránsito', liquidada: true, liquidacion: 'devolución' })], []);
    expect(r.filas.filter((f) => f.sugerida).map((f) => f.id)).toEqual(['1']);
  });
  it('arma las listas de opciones y ordena', () => {
    expect(opciones(filas, (f) => f.ciudad)).toEqual(['Bogotá', 'Cali']);
    expect(ordenar(filas, 'total').map((f) => f.id)).toEqual(['4', '2', '3', '1']);
    expect(ordenar(filas, 'cliente')[0]!.cliente).toBe('Ana Gil');
  });
});

describe('conciliado y sin conciliar', () => {
  const base = conciliar([
    venta('1', { medios: [{ id: '6', nombre: 'Pago electrónico', valor: 100 }] }), // pagada al vender
    venta('2'),                                                                    // pagada con comprobante
    venta('3', { pdte: 100 }),                                                     // contra entrega sin cobrar
    venta('4', { pdte: 40 }),                                                      // abono parcial
    venta('5'),                                                                    // sin saldo y sin pago a la vista
  ], [
    ingreso('I-1', ['2'], [{ id: '1', nombre: 'Efectivo', valor: 100 }]),
    ingreso('I-2', ['4'], [{ id: '1', nombre: 'Efectivo', valor: 60 }], 60),
  ]).filas;
  it('el estado del pago sale de Effi', () => {
    expect(Object.fromEntries(base.map((f) => [f.id, f.conc]))).toEqual({ 1: 'conciliada', 2: 'conciliada', 3: 'pendiente', 4: 'parcial', 5: 'pendiente' });
    expect(filtrar(base, { ...SIN_FILTROS, pago: 'parcial' }).map((f) => f.id)).toEqual(['4']);
  });
  it('las dos listas las separa lo que el usuario marcó con "Conciliar", no el estado del pago', () => {
    const ids = (filas: typeof base, conc: 'si' | 'no') => filtrar(filas, { ...SIN_FILTROS, conc }).map((f) => f.id).sort();
    // Nada marcado: todo está sin conciliar, aunque ya esté pagado.
    expect(ids(conMarcas(base, new Set()), 'si')).toEqual([]);
    expect(ids(conMarcas(base, new Set()), 'no')).toEqual(['1', '2', '3', '4', '5']);
    const marcadas = conMarcas(base, new Set(['4-1-1', '4-1-3']));
    expect(ids(marcadas, 'si')).toEqual(['1', '3']);
    expect(ids(marcadas, 'no')).toEqual(['2', '4', '5']);
    expect(filtrosActivos({ ...SIN_FILTROS, conc: 'no' })).toBe(0);
  });
});

describe('filtros del encabezado y Excel', () => {
  const v = (id: string, extra: Partial<Venta>): Venta => ({ t: 4, sucursal: '1', id, numero: id, fecha: '2026-11-10', cliente: 'Ana', total: 100, pdte: 100, divisa: 'COP', facturada: false, guia: null, tiene_guia: false, estado_guia: null, forma: '', medios: [], ...extra });
  const { filas } = conciliar([
    v('1', { cliente: 'José Pérez', guia: 'G100', tiene_guia: true, transportadora: 'Envía' }),
    v('2', { cliente: 'Ana Rojas', guia: 'G200', tiene_guia: true, transportadora: 'Coordinadora' }),
    v('3', { cliente: 'Ana Gómez' }),
  ], []);
  it('filtra por transportadora, cliente, número de venta y de guía', () => {
    expect(filtrar(filas, { ...SIN_FILTROS, transportadora: 'Envía' }).map((f) => f.id)).toEqual(['1']);
    expect(filtrar(filas, { ...SIN_FILTROS, transportadora: SIN_TRANSPORTADORA }).map((f) => f.id)).toEqual(['3']);
    expect(filtrar(filas, { ...SIN_FILTROS, cliente: 'jose perez' }).map((f) => f.id)).toEqual(['1']);
    expect(filtrar(filas, { ...SIN_FILTROS, cliente: 'ana' }).map((f) => f.id).sort()).toEqual(['2', '3']);
    expect(filtrar(filas, { ...SIN_FILTROS, guiaq: 'g2' }).map((f) => f.id)).toEqual(['2']);
    expect(filtrar(filas, { ...SIN_FILTROS, venta: 'remisión 3' }).map((f) => f.id)).toEqual(['3']);
  });
  it('el Excel trae títulos, una fila por venta y es un archivo .xlsx válido', () => {
    const hoja = filasExcel(filas);
    expect(hoja).toHaveLength(4);
    expect(hoja[0]).toContain('Transportadora');
    expect(hoja.find((r) => r[4] === '1')![7]).toBe('Envía');
    const x = crearXlsx([['A & <b>', 'Total'], ['José', 1234.5]], 'Conciliación');
    expect([x[0], x[1], x[2], x[3]]).toEqual([0x50, 0x4b, 3, 4]); // firma ZIP
    const texto = new TextDecoder().decode(x);
    expect(texto).toContain('A &amp; &lt;b&gt;');
    expect(texto).toContain('<c r="B2"><v>1234.5</v></c>');
    expect(texto).toContain('xl/worksheets/sheet1.xml');
  });
});
