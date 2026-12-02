import { describe, expect, it } from 'vitest';
import { REGLAS_BASE, evaluar, leerExcel, mesesAtrasados, siguienteMes, tendencia, waLink, type Cliente } from '../src/lib/fidelizacion';

const MESES = ['2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08'];
const cliente = (guias: number[], extra: Partial<Cliente> = {}): Cliente => ({
  id: '1', cliente: 'Tienda de ejemplo', plan: '', pais: 'Colombia', ciudad: '', contacto: '', vitalicio: false, asignada: 0.15, nuevo: false, nota: '',
  guias: Object.fromEntries(guias.map((g, i) => [MESES[i]!, g])), ...extra,
});

describe('bonificación que corresponde', () => {
  it('nunca baja de la mínima de fidelizados', () => {
    const ev = evaluar(cliente([50, 50, 50, 50, 50, 50]), MESES, REGLAS_BASE);
    expect(ev.corresponde).toBe(0.15);
    expect(ev.estado).toBe('correcta');
  });
  it('usa el tramo del país con el promedio mensual', () => {
    expect(evaluar(cliente([1500, 1500, 1500, 1500, 1500, 1500]), MESES, REGLAS_BASE)).toMatchObject({ corresponde: 0.2, estado: 'subir' });
    expect(evaluar(cliente([700, 700, 700, 700, 700, 700], { pais: 'ecuador' }), MESES, REGLAS_BASE).corresponde).toBe(0.15);
    expect(evaluar(cliente([1300, 1300, 1300, 1300, 1300, 1300], { pais: 'Ecuador' }), MESES, REGLAS_BASE).corresponde).toBe(0.2);
  });
  it('pide bajar al que tiene más de lo que le corresponde, salvo vitalicios y nuevos', () => {
    const g = [200, 200, 200, 200, 200, 200];
    expect(evaluar(cliente(g, { asignada: 0.2 }), MESES, REGLAS_BASE)).toMatchObject({ estado: 'bajar', texto: 'Bajar a 15%' });
    expect(evaluar(cliente(g, { asignada: 0.2, vitalicio: true }), MESES, REGLAS_BASE).estado).toBe('vitalicio');
    expect(evaluar(cliente(g, { asignada: 0.2, nuevo: true }), MESES, REGLAS_BASE).estado).toBe('nuevo');
  });
  it('avisa cuando está cerca del siguiente nivel y cuando faltan datos', () => {
    expect(evaluar(cliente([1400, 1400, 1400, 1400, 1400, 1400]), MESES, REGLAS_BASE)).toMatchObject({ estado: 'cerca', cerca: { nivel: 0.2, min: 1500 } });
    expect(evaluar(cliente([]), MESES, REGLAS_BASE).estado).toBe('sin-datos');
    expect(evaluar(cliente([0, 0, 0, 0, 0, 0]), MESES, REGLAS_BASE).estado).toBe('sin-pedidos');
    expect(evaluar(cliente([500, 500, 500, 500, 500, 500], { asignada: null }), MESES, REGLAS_BASE).estado).toBe('sin-asignar');
    expect(evaluar(cliente([500, 500, 500, 500, 500, 500], { pais: 'Perú' }), MESES, REGLAS_BASE).estado).toBe('sin-regla');
  });
  it('solo promedia los meses de la ventana', () => {
    const ev = evaluar(cliente([9000, 9000, 9000, 100, 100, 100]), MESES, { ...REGLAS_BASE, ventana: 3 });
    expect(ev.prom).toBe(100);
  });
});

describe('tendencia de envíos', () => {
  it('compara los últimos 3 meses con los 3 anteriores', () => {
    expect(tendencia(cliente([100, 100, 100, 50, 50, 50]), MESES, REGLAS_BASE)).toMatchObject({ clase: 'cae', varTrim: -50 });
    expect(tendencia(cliente([100, 100, 100, 150, 150, 150]), MESES, REGLAS_BASE).clase).toBe('crece');
    expect(tendencia(cliente([100, 100, 100, 105, 105, 105]), MESES, REGLAS_BASE).clase).toBe('estable');
  });
  it('con huecos usa el último mes contra el anterior; con un solo dato no clasifica', () => {
    const c = cliente([0, 0, 0, 0, 100, 200]);
    delete c.guias['2026-03'];
    expect(tendencia(c, MESES, REGLAS_BASE)).toMatchObject({ varTrim: null, varMes: 100, clase: 'crece' });
    expect(tendencia(cliente([80]), MESES, REGLAS_BASE).clase).toBe('sin-datos');
    expect(tendencia(cliente([0, 0, 0, 0, 0, 40]), MESES, REGLAS_BASE).varMes).toBe(Infinity);
  });
});

describe('fechas y teléfonos', () => {
  it('calcula el mes que sigue y los meses cerrados que faltan', () => {
    expect(siguienteMes(['2026-12'], new Date(2027, 0, 5))).toBe('2027-01');
    expect(siguienteMes([], new Date(2026, 11, 2))).toBe('2026-12');
    expect(mesesAtrasados(['2026-08'], new Date(2026, 11, 2))).toBe(3);
    expect(mesesAtrasados(['2026-11'], new Date(2026, 11, 2))).toBe(0);
  });
  it('arma el enlace de WhatsApp con el indicativo del país', () => {
    expect(waLink('300 000 0000', 'Colombia')).toBe('https://wa.me/573000000000');
    expect(waLink('5000 0000', 'Guatemala')).toBe('https://wa.me/50250000000');
    expect(waLink('', 'Colombia')).toBeNull();
  });
});

describe('lectura del Excel de fidelizados', () => {
  const hojas = [
    { sheet: 'ACTUALIZADO AGOSTO', data: [
      ['ID empresa', 'Cliente', 'PLAN', 'PAIS', 'CIUDAD', 'Numero de contacto', 'VITALICIO', 'BONIFICACION EFFI', 'RESULTADO', 'julio', 'agosto'],
      [101, 'TIENDA UNO', 'PRO', 'Colombia', 'MEDELLIN', '3000000000', 'SI', 0.2, 'Mantener', 1200, '1.350'],
      [102, 'TIENDA DOS', 'PRO', 'Ecuador', 'QUITO', null, 'NO', 15, 'CLIENTE NUEVO', null, 40],
      [null, 'fila sin id', null, null, null, null, null, null, null, 1, 1],
    ] },
    { sheet: 'CLIENTES ACTUALIZADOS', data: [['ID', 'Cliente', 'Bonificación'], [101, 'TIENDA UNO', 0.25]] },
    { sheet: 'ACTUALIZACION CUMPLEAÑOS', data: [
      ['ID', 'Tienda', 'Nombre', 'Fecha', 'Dirección', 'Ciudad', 'Teléfono'],
      [101, 'TIENDA UNO', 'PERSONA DE EJEMPLO', new Date(Date.UTC(1990, 11, 24)), 'Calle 1', 'MEDELLIN', '3000000000'],
      [102, 'TIENDA DOS', 'OTRA PERSONA', '05/03/1988', '', 'QUITO', ''],
      [102, 'TIENDA DOS', 'SIN FECHA', 'no sabe', '', '', ''],
    ] },
  ];
  it('lee clientes, guías por mes, la bonificación asignada y los cumpleaños', () => {
    const r = leerExcel(hojas, 2026);
    expect(r.clientes.meses).toEqual(['2026-07', '2026-08']);
    expect(r.clientes.filas).toHaveLength(2);
    expect(r.clientes.filas[0]).toMatchObject({ id: '101', ciudad: 'Medellin', vitalicio: true, asignada: 0.25, guias: { '2026-07': 1200, '2026-08': 1350 } });
    expect(r.clientes.filas[1]).toMatchObject({ asignada: 0.15, nuevo: true, guias: { '2026-08': 40 } });
    expect(r.cumples.filas.map((c) => [c.mes, c.dia, c.pais])).toEqual([[3, 5, 'Ecuador'], [12, 24, 'Colombia']]);
  });
  it('explica qué falta cuando el archivo no es el esperado', () => {
    expect(() => leerExcel([{ sheet: 'Hoja1', data: [['a', 'b']] }], 2026)).toThrow(/ID empresa/);
    expect(() => leerExcel([], 2026)).toThrow(/hoja de clientes/);
  });
});
