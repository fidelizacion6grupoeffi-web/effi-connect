import { describe, expect, it } from 'vitest';
import { POR_COBRAR, SIN_MEDIO, conciliar, enGrupo, type Ingreso, type Venta } from '../src/lib/conciliacion';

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
