// Structural types: the fixture does not depend on @solobrand/db.
interface T { id(): unknown; string(n: string, l?: number): unknown; timestamps(): void }
interface S { create(t: string, b: (t: T) => void): void; drop(t: string): void }

export default {
  name: '2026_11_27_100000_create_bookings',
  up: (schema: S) => schema.create('bookings', (t) => {
    t.id();
    t.string('customer', 120);
    t.timestamps();
  }),
  down: (schema: S) => schema.drop('bookings'),
};
