import { describe, expect, it } from 'vitest';
import { SIN_FILTROS, SIN_TRANSPORTADORA, contar, etapaDeEstado, filasExcel, filtrar, filtrosActivos, preparar, type Pedido } from '../src/lib/pedidos';

const p = (id: string, extra: Partial<Pedido>): Pedido => ({
  tipo: 'remision', sucursal: '1', id, numero: id, fecha: '2026-11-10 10:00', cliente: 'Ana', telefono: '3001112233', ciudad: 'Medellín', depto: 'Antioquia', direccion: 'Calle 1',
  total: 100, pdte: 100, divisa: 'COP', forma: '', pago_tienda: '', canal: '', vendedor: '', observacion: '', productos: [{ nombre: 'Crema', cantidad: 2 }],
  tiene_guia: false, guia: null, transportadora: '', estado_guia: null, recaudo: 0, ...extra,
});

describe('pedidos', () => {
  it('lleva cada estado de guía a su etapa', () => {
    expect(etapaDeEstado(null)).toBe('generada');
    expect(etapaDeEstado('Generada')).toBe('generada');
    expect(etapaDeEstado('En tránsito')).toBe('transito');
    expect(etapaDeEstado('Disponible en oficina')).toBe('transito');
    expect(etapaDeEstado('ENVIADO')).toBe('transito');
    expect(etapaDeEstado('Novedad')).toBe('novedad');
    expect(etapaDeEstado('No entregado')).toBe('novedad');
    expect(etapaDeEstado('Entregada')).toBe('finalizada');
    expect(etapaDeEstado('Devolución')).toBe('finalizada');
    expect(etapaDeEstado('Indemnizada')).toBe('finalizada');
  });
  const filas = preparar([
    p('1', { tipo: 'orden', pdte: 0, forma: 'Contraentrega', cliente: 'José Pérez' }),
    p('2', { tipo: 'orden', pdte: 0, pago_tienda: 'success' }),
    p('3', {}),
    p('4', { pdte: 0, tiene_guia: true, guia: 'G4', transportadora: 'Envía', estado_guia: 'En tránsito' }),
    p('5', { tiene_guia: true, guia: 'G5', transportadora: 'Inter', estado_guia: 'Entregada', productos: [{ nombre: 'Gel', cantidad: 1 }] }),
  ]);
  const de = (id: string) => filas.find((f) => f.id === id)!;
  it('etapa y forma de pago de cada pedido', () => {
    expect(filas.map((f) => [f.id, f.etapa]).sort()).toEqual([['1', 'remisionar'], ['2', 'remisionar'], ['3', 'guia'], ['4', 'transito'], ['5', 'finalizada']]);
    expect([de('1').pago, de('2').pago, de('3').pago, de('4').pago]).toEqual(['Paga al recibir', 'Ya pagó', 'Paga al recibir', 'Ya pagó']);
    expect(de('1').documento).toBe('Orden 1');
    expect(preparar([p('9', { telefono: '300|300|301' })])[0]!.telefono).toBe('300 · 301');
    expect(de('3').contenido).toBe('2 × Crema');
    expect(contar(filas)).toEqual({ remisionar: 2, guia: 1, generada: 0, transito: 1, novedad: 0, finalizada: 1 });
  });
  it('por defecto muestra lo que falta por enviar; los filtros acotan', () => {
    const ids = (x: Partial<typeof SIN_FILTROS>) => filtrar(filas, { ...SIN_FILTROS, etapa: '', ...x }).map((f) => f.id).sort();
    expect(filtrar(filas, SIN_FILTROS).map((f) => f.id).sort()).toEqual(['1', '2', '3']);
    expect(ids({})).toHaveLength(5);
    expect(ids({ etapa: 'finalizada' })).toEqual(['5']);
    expect(ids({ cliente: 'jose perez' })).toEqual(['1']);
    expect(ids({ producto: 'gel' })).toEqual(['5']);
    expect(ids({ transportadora: 'Envía' })).toEqual(['4']);
    expect(ids({ transportadora: SIN_TRANSPORTADORA })).toEqual(['1', '2', '3']);
    expect(ids({ pago: 'Ya pagó' })).toEqual(['2', '4']);
    expect(ids({ documento: 'orden' })).toEqual(['1', '2']);
    expect(ids({ q: 'g5' })).toEqual(['5']);
    expect(filtrosActivos({ ...SIN_FILTROS, q: 'a', pago: 'Ya pagó' })).toBe(2);
    expect(filtrosActivos(SIN_FILTROS)).toBe(0);
  });
  it('Excel: títulos y una fila por pedido', () => {
    const hoja = filasExcel(filas);
    expect(hoja).toHaveLength(6);
    expect(hoja[0]![1]).toBe('Documento');
    expect(hoja.find((r) => r[1] === 'Remisión 4')![15]).toBe('Envía');
  });
});
