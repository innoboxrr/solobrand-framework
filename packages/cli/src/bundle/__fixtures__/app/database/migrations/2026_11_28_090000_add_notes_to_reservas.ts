interface C { nullable(): C }
interface T { text(n: string): C }
interface S { table(t: string, b: (t: T) => void): void }

export default {
  name: '2026_11_28_090000_add_notes_to_reservas',
  up: (schema: S) => schema.table('reservas', (t) => {
    t.text('notas').nullable();
  }),
  down: () => {},
};
