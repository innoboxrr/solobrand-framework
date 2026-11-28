import addNotes from './2026_11_28_090000_add_notes_to_reservas.js';
import createReservas from './2026_11_27_100000_create_reservas.js';

// out of order on purpose: the build sorts by name like the Migrator
export const migrations = [addNotes, createReservas];
