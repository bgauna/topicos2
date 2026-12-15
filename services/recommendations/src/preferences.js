import { HttpError } from '@ticketera/contracts/http';
import { preferencesDto } from '@ticketera/contracts/recommendations';

export function preferencesStore(connection) {
  const read = async (subject, transaction) => {
    const [rows] = await connection.query(
      'SELECT categories, revision::text AS revision FROM app.preferences WHERE subject_id = $subject',
      { bind: { subject }, transaction },
    );
    return preferencesDto.parse(rows[0] ?? { categories: [], revision: '0' });
  };
  return {
    read,
    replace(subject, categories, budget) {
      return connection.transaction(async (transaction) => {
        budget.require();
        const [rows] = await connection.query(
          `INSERT INTO app.preferences AS current(subject_id, categories, revision)
           VALUES ($subject, $categories::text[], CASE WHEN cardinality($categories::text[]) = 0 THEN 0 ELSE 1 END)
           ON CONFLICT (subject_id) DO UPDATE SET
             categories = EXCLUDED.categories, revision = current.revision + 1
             WHERE current.categories IS DISTINCT FROM EXCLUDED.categories
           RETURNING categories, revision::text AS revision`,
          { bind: { subject, categories }, transaction },
        );
        if (rows[0]) return preferencesDto.parse(rows[0]);
        budget.require();
        return read(subject, transaction);
      });
    },
  };
}

/** El Bloque 2 conectará la proyección local a este contrato de pertenencia. */
export async function validateCategories(categories, directory, context) {
  if (!categories.length) return;
  if (!directory) throw new HttpError('DEPENDENCY_UNAVAILABLE');
  let known;
  try {
    known = await directory.containsAll(categories, context);
  } catch {
    throw new HttpError('DEPENDENCY_UNAVAILABLE');
  }
  if (known === false) throw new HttpError('INVALID_INPUT');
  if (known !== true) throw new HttpError('DEPENDENCY_UNAVAILABLE');
}
