/**
 * Spanish words that show up in database schemas (tables, columns, indexes). `sb verify` refuses
 * an app identifier that contains one: the schema and the code are English; only the text a user
 * reads is Spanish, and it lives in `lang/`.
 *
 * How a word is matched: the identifier is split on `_`, digits and camelCase; each piece is
 * compared whole, case-insensitive and without accents (`teléfono` = `telefono`, `año` = `ano`).
 * A piece also matches the regular Spanish plural of a listed word: vowel + `s` (`pedidos`) and
 * consonant + `es` (`direcciones`, `meses`) — so list the singular.
 *
 * To extend it: add the singular, unaccented, lowercase, under the domain it belongs to. Leave
 * out any word that is also English in a schema (`total`, `color`, `general`, `real`, `final`,
 * `plan`, `social`, `local`, `media`, `menu`, `persona`, `agenda`, `region`, `meta`…), and any
 * consonant-ending word whose `es` plural is English (`rol` → `roles`): a false
 * alarm on English blocks an app for nothing. `schema-english.test.ts` keeps a list of English
 * words that must pass; add yours there when you are unsure.
 */
const WORDS = `
  nombre apellido telefono celular movil correo direccion calle colonia municipio ciudad
  estado pais codigo fecha hora dia mes ano anio semana nacimiento edad sexo genero idioma

  usuario contrasena perfil ajuste configuracion permiso miembro equipo invitacion invitado
  empresa negocio sucursal tienda catalogo marca proveedor empleado puesto sueldo nomina

  cliente prospecto contacto visita consulta cita paciente medico tratamiento servicio horario turno

  producto variante categoria subcategoria etiqueta cantidad clave valor precio costo monto importe
  moneda impuesto descuento cupon oferta promocion compra venta carrito pedido orden factura pago
  cobro reembolso devolucion envio entrega paquete guia inventario existencia almacen bodega resena
  deseo favorito comprador vendedor ganancia gasto ingreso saldo cuenta banco tasa presupuesto

  reserva mesa asiento lugar boleto evento plato platillo receta ingrediente comensal

  propiedad inmueble casa departamento edificio piso habitacion recamara bano terreno superficie
  renta alquiler hipoteca valuacion avaluo notaria escritura contrato documento firma foto imagen
  archivo enlace

  mensaje pagina seccion titulo subtitulo descripcion contenido resumen texto nota comentario
  pregunta respuesta encuesta anuncio campana objetivo tarea proyecto grupo nivel punto premio regalo

  curso leccion alumno estudiante profesor maestro calificacion inscripcion

  vehiculo placa mascota dueno raza

  activo inactivo borrador publicado creado actualizado eliminado borrado pendiente pagado cancelado
  aprobado rechazado enviado recibido leido visto
`;

/** The list, normalized. */
export const SPANISH_SCHEMA_WORDS: ReadonlySet<string> = new Set(WORDS.split(/\s+/).filter((w) => w !== '').map(normalizeWord));

/** Lowercase, without accents (`Teléfono` → `telefono`, `Año` → `ano`). */
export function normalizeWord(word: string): string {
  return word.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** `clienteId`, `fecha_de_pago2` → `['cliente', 'id']`, `['fecha', 'de', 'pago']`. */
export function identifierWords(identifier: string): string[] {
  return identifier
    .replace(/([\p{Ll}\d])(\p{Lu})/gu, '$1 $2')
    .split(/[^\p{L}]+/u)
    .filter((w) => w !== '')
    .map(normalizeWord);
}

const VOWEL = /[aeiou]$/;

/** The listed word `word` is (singular or regular plural), or null. `word` is already normalized. */
export function spanishBase(word: string): string | null {
  if (SPANISH_SCHEMA_WORDS.has(word)) return word;
  if (word.endsWith('es')) {
    const base = word.slice(0, -2);
    if (!VOWEL.test(base) && SPANISH_SCHEMA_WORDS.has(base)) return base;
  }
  if (word.endsWith('s')) {
    const base = word.slice(0, -1);
    if (VOWEL.test(base) && SPANISH_SCHEMA_WORDS.has(base)) return base;
  }
  return null;
}
